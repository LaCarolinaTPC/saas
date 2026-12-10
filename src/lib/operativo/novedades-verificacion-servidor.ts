/**
 * Búsqueda en la web de una novedad de la operación (4-dic-2026). Solo servidor.
 *
 * Con la clave de OpenRouter (la de producción) va por su complemento de búsqueda web
 * («plugins: web») con Claude Haiku; sin ella, con la de Anthropic y la herramienta de
 * búsqueda web de Claude.
 *
 * Una fuente cuenta si su enlace salió en los resultados de la búsqueda o si, al abrirlo, la
 * página tiene el titular que dijo la IA (OpenRouter no devuelve los enlaces de la búsqueda
 * cuando la respuesta es solo JSON, y hay medios que contestan «200» con su portada a un
 * enlace que no existe). Costo medido el 4-dic-2026: ~USD 0,025 por novedad.
 */
import Anthropic from "@anthropic-ai/sdk";
import { getClavesIA } from "@/lib/ia/claves";
import { errorProveedorLegible, fallaDeRed } from "@/lib/ia/errores";
import { costoClaude, errorAnthropicLegible } from "@/lib/comunicaciones/agente/proveedores";
import { cargarPreciosIa } from "@/lib/seleccion/precios-ia-servidor";
import { medirLlamada } from "@/lib/servicios/registro-llamadas";
import type { Novedad } from "./novedades-reglas";
import {
  SISTEMA_VERIFICACION, consultaVerificacion, decidirVerificacion, leerRespuesta, titulosDeHtml, tituloCoincide, urlComparable,
  type EstadoVerificacion, type FuenteNovedad,
} from "./novedades-verificacion";

const MODELO_OPENROUTER = "anthropic/claude-haiku-5.5";
const MODELO_CLAUDE = "claude-haiku-5-5";
const TIMEOUT_MS = 90_000;

export interface ResultadoBusqueda {
  estado: EstadoVerificacion;
  fuentes: FuenteNovedad[];
  resumen: string | null;
  modelo: string;
}

type Vista = { url: string; titulo: string | null };

/** Lo que gastó una búsqueda (10-dic-2026): se registra aparte, como «novedades». */
type Gasto = { tokensEntrada: number; tokensSalida: number; costoUsd: number | null };

/** Una búsqueda web de Claude cuesta US$ 10 por cada mil (precio de Anthropic y de OpenRouter, 10-dic-2026). */
const USD_BUSQUEDA_WEB = 0.01;

async function conOpenRouter(clave: string, consulta: string): Promise<{ texto: string; vistas: Vista[]; modelo: string; gasto: Gasto }> {
  const res = await fetch("https://openrouter.ai/api/v1/chat/completions", {
    method: "POST",
    headers: { Authorization: `Bearer ${clave}`, "Content-Type": "application/json", "X-Title": "Gestivo" },
    body: JSON.stringify({
      model: MODELO_OPENROUTER,
      messages: [
        { role: "system", content: SISTEMA_VERIFICACION },
        { role: "user", content: consulta },
      ],
      plugins: [{ id: "web", max_results: 8 }],
      // Haiku razona antes de responder y ese razonamiento sale del mismo tope: con 1.500 el JSON quedaba cortado.
      max_tokens: 4000,
      usage: { include: true },
    }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  }).catch((e: unknown) => {
    const red = fallaDeRed(e);
    throw red ? new Error(errorProveedorLegible({ proveedor: "openrouter", ...red })) : e;
  });
  const j = (await res.json().catch(() => ({}))) as {
    model?: string;
    choices?: { message?: { content?: string | null; annotations?: { type?: string; url_citation?: { url?: string; title?: string } }[] } }[];
    error?: { message?: string; code?: string | number };
    usage?: { prompt_tokens?: number; completion_tokens?: number; cost?: number };
  };
  if (!res.ok) {
    const codigo = j.error?.code;
    throw new Error(errorProveedorLegible({ proveedor: "openrouter", status: res.status, mensaje: j.error?.message, codigo: typeof codigo === "string" ? codigo : undefined, modelo: MODELO_OPENROUTER }));
  }
  const m = j.choices?.[0]?.message;
  const vistas = (m?.annotations ?? [])
    .filter((a) => a.type === "url_citation" && a.url_citation?.url)
    .map((a) => ({ url: a.url_citation!.url!, titulo: a.url_citation?.title ?? null }));
  // El costo que cobró OpenRouter (con la búsqueda web incluida), si lo informa.
  const costo = Number(j.usage?.cost);
  const gasto = { tokensEntrada: Number(j.usage?.prompt_tokens) || 0, tokensSalida: Number(j.usage?.completion_tokens) || 0, costoUsd: Number.isFinite(costo) && costo >= 0 && j.usage?.cost != null ? costo : null };
  return { texto: m?.content ?? "", vistas, modelo: j.model ?? MODELO_OPENROUTER, gasto };
}

async function conClaude(clave: string, consulta: string): Promise<{ texto: string; vistas: Vista[]; modelo: string; gasto: Gasto }> {
  const client = new Anthropic({ apiKey: clave, timeout: TIMEOUT_MS, maxRetries: 1 });
  const mensajes: Anthropic.MessageParam[] = [{ role: "user", content: consulta }];
  const vistas: Vista[] = [];
  let texto = "";
  let modelo = MODELO_CLAUDE;
  const gasto = { tokensEntrada: 0, tokensSalida: 0, costoUsd: 0 };
  await cargarPreciosIa();
  // «pause_turn»: el servidor cortó un turno largo de búsquedas; se le devuelve tal cual para que siga.
  for (let vuelta = 0; vuelta < 3; vuelta++) {
    const r = await client.messages
      .create({
        model: MODELO_CLAUDE,
        max_tokens: 4000,
        system: SISTEMA_VERIFICACION,
        messages: mensajes,
        tools: [
          {
            type: "web_search_20250305",
            name: "web_search",
            max_uses: 3,
            user_location: { type: "approximate", city: "Barranquilla", region: "Atlántico", country: "CO", timezone: "America/Bogota" },
          },
        ],
      })
      .catch((e: unknown) => {
        throw new Error(errorAnthropicLegible(e, MODELO_CLAUDE));
      });
    modelo = r.model;
    // Cada vuelta con los precios de Claude del día, más las búsquedas web que hizo.
    const u = r.usage;
    gasto.tokensEntrada += u.input_tokens + (u.cache_read_input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0);
    gasto.tokensSalida += u.output_tokens;
    gasto.costoUsd += costoClaude(r.model, u) + (u.server_tool_use?.web_search_requests ?? 0) * USD_BUSQUEDA_WEB;
    for (const b of r.content) {
      // Un error de la búsqueda llega como objeto (no como lista): se ignora.
      if (b.type === "web_search_tool_result" && Array.isArray(b.content)) {
        for (const res of b.content) vistas.push({ url: res.url, titulo: res.title });
      }
      if (b.type === "text") texto += b.text;
    }
    if (r.stop_reason === "refusal") throw new Error("Claude no quiso buscar esta novedad.");
    if (r.stop_reason !== "pause_turn") break;
    mensajes.push({ role: "assistant", content: r.content });
  }
  return { texto, vistas, modelo, gasto: { ...gasto, costoUsd: Math.round(gasto.costoUsd * 1_000_000) / 1_000_000 } };
}

/** Abre el enlace y dice si la página tiene ese titular. null si no abre, no es HTML o no coincide. */
async function comprobarEnlace(url: string, titulo: string): Promise<Vista | null> {
  try {
    const res = await fetch(url, {
      redirect: "follow",
      headers: { "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130 Safari/537.36", Accept: "text/html" },
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok || !/html/i.test(res.headers.get("content-type") ?? "")) return null;
    // Los titulares están arriba: basta el comienzo de la página.
    const html = (await res.text()).slice(0, 400_000);
    const titulos = titulosDeHtml(html);
    return tituloCoincide(titulo, titulos) ? { url, titulo: titulos[0] ?? titulo } : null;
  } catch {
    return null;
  }
}

/** Busca en la web una novedad y dice si quedó verificada, con sus fuentes. Lanza si no hay clave o el proveedor falla. */
export async function buscarNovedadEnWeb(n: Pick<Novedad, "fecha" | "categoria" | "lugar" | "ciudad" | "rutas" | "detalles">): Promise<ResultadoBusqueda> {
  const claves = await getClavesIA();
  const proveedor = claves.openrouter ? "openrouter" : claves.anthropic ? "anthropic" : null;
  if (!proveedor) throw new Error("Falta la API key de OpenRouter o de Anthropic (Configuración → Proveedores de IA).");
  const consulta = consultaVerificacion(n);
  const r = await medirLlamada(
    { servicio: "ia", proveedor, fuente: "novedades", modelo: proveedor === "openrouter" ? MODELO_OPENROUTER : MODELO_CLAUDE },
    () => (proveedor === "openrouter" ? conOpenRouter(claves.openrouter!, consulta) : conClaude(claves.anthropic!, consulta)),
    (x) => ({ ok: true, modelo: x.modelo })
  );
  // Lo que gastó (10-dic-2026): aparte, como «novedades»; no suma al costo de la selección ni al tope.
  try {
    const { registrarConsumo } = await import("@/lib/seleccion/consumos-servidor");
    await registrarConsumo({ concepto: "novedades", proveedor, modelo: r.modelo, tokensEntrada: r.gasto.tokensEntrada, tokensSalida: r.gasto.tokensSalida, costoUsd: r.gasto.costoUsd ?? undefined });
  } catch {
    // Sin la migración 20261210180425 no se registra.
  }
  const leida = leerRespuesta(r.texto);
  if (!leida) throw new Error("La respuesta de la búsqueda no se entendió. Intente de nuevo.");
  const enBusqueda = new Set(r.vistas.map((v) => urlComparable(v.url)));
  const abiertas = await Promise.all(
    leida.candidatas.filter((c) => !enBusqueda.has(urlComparable(c.url))).map((c) => comprobarEnlace(c.url, c.titulo))
  );
  const validas = [...r.vistas, ...abiertas.filter((x): x is Vista => !!x)];
  return { ...decidirVerificacion(leida, validas), modelo: r.modelo };
}
