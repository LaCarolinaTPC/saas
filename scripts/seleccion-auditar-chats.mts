/**
 * Mide los chats de Selección sin IA y sin escribir en la base: embudo, dónde
 * se caen, quién quedó sin respuesta, pases a persona, errores y señales de
 * mala conversación. Deja cada chat en un archivo de texto para leerlo.
 *
 *   npx tsx --env-file=.env.local --tsconfig tsconfig.json scripts/seleccion-auditar-chats.mts <carpeta> [--desde AAAA-MM-DD] [--original conversaciones-original.json]
 *
 * <carpeta> debe estar FUERA del repositorio (que es público): lleva datos personales.
 * --original: estado real de los chats en producción (lo deja
 * seleccion-copiar-de-produccion.mts, que en desarrollo los pone en pausa).
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { isAbsolute, join, relative, resolve } from "node:path";
import { createAdminClient } from "@/lib/supabase/admin";
import { normalizar, pareceAvisoDeRevision } from "@/lib/comunicaciones/agente/motor";

type Fila = Record<string, unknown>;
interface Mensaje {
  id: string;
  conversacion_id: string;
  direccion: "entrante" | "saliente";
  contenido: string | null;
  media_tipo: string | null;
  media_path: string | null;
  plantilla: string | null;
  enviado_por: string | null;
  generado_por_ia: boolean;
  estado: string | null;
  error_codigo: number | null;
  error_mensaje: string | null;
  transcripcion: string | null;
  lectura: Fila | null;
  created_at: string;
}

const args = process.argv.slice(2);
const opcion = (n: string) => (args.indexOf(`--${n}`) >= 0 ? args[args.indexOf(`--${n}`) + 1] : undefined);
const carpeta = args[0];
if (!carpeta || carpeta.startsWith("--")) throw new Error("Indique la carpeta de salida (fuera del repositorio).");
const rel = relative(process.cwd(), resolve(carpeta));
if (!rel.startsWith("..") && !isAbsolute(rel)) throw new Error("La carpeta debe estar fuera del repositorio: lleva datos personales.");
if (process.env.GESTIVO_ENTORNO?.trim().toLowerCase() !== "desarrollo") throw new Error("Solo corre con GESTIVO_ENTORNO=desarrollo.");
const desde = `${opcion("desde") ?? "2026-11-30"}T05:00:00Z`;
const db = createAdminClient();

async function leer(tabla: string, columnas: string, desdeFecha?: string): Promise<Fila[]> {
  const filas: Fila[] = [];
  let ultimo: string | null = null;
  for (;;) {
    let q = db.from(tabla).select(columnas).order("id", { ascending: true }).limit(1000);
    if (desdeFecha) q = q.gte("created_at", desdeFecha);
    if (ultimo) q = q.gt("id", ultimo);
    const { data, error } = await q;
    if (error) throw new Error(`${tabla}: ${error.message}`);
    const pagina = (data ?? []) as unknown as Fila[];
    if (!pagina.length) return filas;
    filas.push(...pagina);
    ultimo = String(pagina[pagina.length - 1].id);
  }
}

const original = opcion("original");
const convs = ((original ? JSON.parse(readFileSync(original, "utf8")) : await leer("wa_conversaciones", "*")) as Fila[]).filter((c) => String(c.created_at) >= desde);
const enAlcance = new Set(convs.map((c) => String(c.id)));
const mensajes = (await leer(
  "wa_mensajes",
  "id, conversacion_id, direccion, contenido, media_tipo, media_path, plantilla, enviado_por, generado_por_ia, estado, error_codigo, error_mensaje, transcripcion, lectura, created_at",
  desde
)) as unknown as Mensaje[];
const contactos = new Map((await leer("wa_contactos", "id, telefono, nombre, tipo")).map((c) => [String(c.id), c]));
const procesos = new Map((await leer("procesos_contratacion", "*")).map((p) => [String(p.id), p]));
const ejecuciones = (await leer("wa_agente_ejecuciones", "*", desde)).filter((e) => enAlcance.has(String(e.conversacion_id)));
const consumos = await leer("seleccion_consumos", "*", desde);
const citas = await leer("seleccion_citas", "*");

const porConv = new Map<string, Mensaje[]>();
for (const m of mensajes) if (enAlcance.has(m.conversacion_id)) porConv.set(m.conversacion_id, [...(porConv.get(m.conversacion_id) ?? []), m]);
for (const ms of porConv.values()) ms.sort((a, b) => (a.created_at < b.created_at ? -1 : 1));

const grupo = <T,>(xs: T[], f: (x: T) => string) => {
  const m = new Map<string, number>();
  for (const x of xs) m.set(f(x), (m.get(f(x)) ?? 0) + 1);
  return [...m].sort((a, b) => b[1] - a[1]);
};
const percentil = (xs: number[], p: number) => (xs.length ? [...xs].sort((a, b) => a - b)[Math.min(xs.length - 1, Math.floor(xs.length * p))] : 0);
const pct = (n: number, d: number) => (d ? `${Math.round((n / d) * 1000) / 10} %` : "—");
const hora = (iso: string) => new Intl.DateTimeFormat("sv-SE", { timeZone: "America/Bogota", dateStyle: "short", timeStyle: "short" }).format(new Date(iso));

/** Qué estaba pidiendo un mensaje nuestro (para saber ante qué se callan). Puede pedir varias cosas. */
const PIDE: [string, RegExp][] = [
  ["autorización", /ley 1581|autorizaci[oó]n para tratar/i],
  ["recomendado", /recomendad[oa] por/i],
  ["traslado", /por (tus|sus) propios medios|te trasladar[ií]as|corre (completamente )?por (tu|su) cuenta/i],
  ["espera de la revisión", /mientras consultamos/i],
  ["cita", /puedes venir el|nos confirmas que vienes/i],
  ["cédula", /c[eé]dula/i],
  ["edad", /fecha de nacimiento|qu[eé] edad|tu edad|su edad/i],
  ["hoja de vida", /hoja de vida/i],
  ["licencia", /foto de (tu|la|su) licencia/i],
  ["experiencia", /cu[aá]nto tiempo llevas|qu[eé] (tipo de )?veh[ií]culos? (has|manej)/i],
  ["disponibilidad", /desde cu[aá]ndo (podr[ií]as|puedes)|cu[aá]ndo podr[ií]as empezar/i],
  ["ciudad", /qu[eé] ciudad|d[oó]nde vives/i],
];
const quePide = (t: string) => PIDE.filter(([, r]) => r.test(t)).map(([n]) => n);
const ETAPAS = ["0 escribió", "1 ciudad", "2 edad", "3 cédula", "4 autorización", "5 hoja de vida", "6 proceso creado", "7 cita"];

const ahora = Date.now();
const filas = convs
  .filter((c) => (contactos.get(String(c.contacto_id))?.tipo ?? "persona") === "persona" && porConv.has(String(c.id)))
  .map((c) => {
    const id = String(c.id);
    const ms = porConv.get(id)!;
    const pre = (c.prefiltro ?? {}) as Fila;
    const proceso = c.proceso_id ? procesos.get(String(c.proceso_id)) : undefined;
    const misCitas = citas.filter((x) => x.proceso_id === c.proceso_id && c.proceso_id);
    const entrantes = ms.filter((m) => m.direccion === "entrante");
    const ia = ms.filter((m) => m.generado_por_ia);
    const humanos = ms.filter((m) => m.direccion === "saliente" && !m.generado_por_ia && /@/.test(m.enviado_por ?? ""));

    let etapa = 0;
    if (pre.ciudad) etapa = 1;
    if (pre.edad || pre.fecha_nacimiento) etapa = 2;
    if (pre.cedula) etapa = 3;
    if (pre.autorizacion === "si") etapa = 4;
    if (etapa >= 4 && pre.hoja_vida) etapa = 5;
    if (proceso) etapa = Math.max(etapa, 6);
    if (misCitas.length) etapa = 7;

    const senales: string[] = [];
    // Respuesta a cada tanda de la persona (último entrante de la tanda → primer saliente).
    const latencias: number[] = [];
    for (let i = 0; i < ms.length - 1; i++)
      if (ms[i].direccion === "entrante" && ms[i + 1].direccion === "saliente") latencias.push((Date.parse(ms[i + 1].created_at) - Date.parse(ms[i].created_at)) / 1000);
    if (latencias.some((l) => l > 600)) senales.push("respuesta de más de 10 min");
    const ultimo = ms[ms.length - 1];
    const sinRespuesta = ultimo.direccion === "entrante" && ahora - Date.parse(ultimo.created_at) > 10 * 60_000;
    if (sinRespuesta) senales.push(c.agente_pausado ? "sin respuesta (en pausa)" : "sin respuesta (IA activa)");
    const fallidos = ms.filter((m) => m.direccion === "saliente" && m.estado === "failed");
    if (fallidos.length) senales.push("envío fallido");
    // Repeticiones de la IA (mismo texto) y de la persona.
    const textosIa = ia.map((m) => normalizar(m.contenido ?? "")).filter((t) => t.length > 40);
    if (new Set(textosIa).size < textosIa.length) senales.push("la IA repite un mensaje idéntico");
    const pedidos = grupo(ia.flatMap((m) => quePide(m.contenido ?? "").filter((p) => p !== "espera de la revisión").map((p) => ({ p }))), (x) => x.p);
    for (const [p, n] of pedidos) if (n >= 4) senales.push(`pide ${n >= 6 ? "6+" : "4+"} veces: ${p}`);
    const autorizaciones = ia.filter((m) => /ley 1581/i.test(m.contenido ?? "")).length;
    if (autorizaciones > 1) senales.push("texto legal repetido");
    const largos = ia.slice(1).filter((m) => (m.contenido ?? "").length > 600 && !/ley 1581/i.test(m.contenido ?? "")).length;
    if (largos) senales.push("mensajes largos");
    if (entrantes.some((m) => /^\W*(hola+|alo|buenas)\W*\?+|me (van a )?respond|no (me )?(contesta|responde)|siguen? ah[ií]/i.test(m.contenido ?? ""))) senales.push("reclama respuesta");
    if (entrantes.some((m) => /ya (te|le|les|se) (lo |la |los )?(dije|envi[eé]|mand[eé]|di|respond[ií])|otra vez|ya la (envi|mand)/i.test(m.contenido ?? ""))) senales.push("dice que ya lo dio");
    if (entrantes.some((m) => /robot|m[aá]quina|\bbot\b|inteligencia artificial/i.test(m.contenido ?? ""))) senales.push("habla de robot");
    if (entrantes.some((m) => /estafa|fraude|enga[nñ]o|desconf|es (esto )?(real|verdad)/i.test(m.contenido ?? ""))) senales.push("desconfía");
    if (entrantes.some((m) => /\[unsupported\]/i.test(m.contenido ?? ""))) senales.push("archivo que WhatsApp no entrega");
    if (entrantes.some((m) => m.media_tipo && m.media_tipo !== "sticker" && !m.media_path)) senales.push("archivo sin descargar");
    if (entrantes.some((m) => m.media_tipo === "audio" && !m.transcripcion)) senales.push("audio sin transcribir");
    // Anunció la revisión y después no salió el resultado.
    ms.forEach((m, i) => {
      if (m.generado_por_ia && pareceAvisoDeRevision(m.contenido ?? "") && !ms.slice(i + 1).some((x) => x.generado_por_ia)) senales.push("anunció la revisión y no dio resultado");
    });
    if (pre.cedula && pre.autorizacion === "si" && !proceso) senales.push("autorizó con cédula y no hay proceso");
    if (entrantes.length >= 12 && etapa < 4) senales.push("12+ mensajes sin llegar a la autorización");
    if (c.requiere_humano && !humanos.length) senales.push("requiere humano y nadie respondió");

    const ultimaIa = [...ms].reverse().find((m) => m.generado_por_ia && !m.plantilla);
    const despues = ultimaIa ? ms.slice(ms.indexOf(ultimaIa) + 1).some((m) => m.direccion === "entrante") : true;
    return {
      id, c, ms, pre, proceso, misCitas, entrantes, ia, humanos, etapa, latencias, sinRespuesta, fallidos,
      senales: [...new Set(senales)],
      calladoAnte: !despues && ultimaIa ? quePide(ultimaIa.contenido ?? "") : [],
      callado: !despues,
    };
  });

// ── Un archivo por chat ──────────────────────────────────────────────────────
const dirChats = join(carpeta, "chats");
mkdirSync(dirChats, { recursive: true });
for (const f of filas) {
  const ct = contactos.get(String(f.c.contacto_id));
  const p = f.proceso;
  const lineas = [
    `CHAT ${f.id} · WhatsApp: ${ct?.nombre ?? "sin nombre"} · etapa: ${ETAPAS[f.etapa]}`,
    `Señales: ${f.senales.join(" · ") || "ninguna"}`,
    `Estado en producción: pausa=${f.c.agente_pausado} (${f.c.agente_motivo_pausa ?? "-"}) · requiere_humano=${f.c.requiere_humano} · recordatorios=${f.c.seguimiento_conteo} · reactivación=${f.c.reactivacion_paso}`,
    `Datos leídos del chat: ${JSON.stringify(Object.fromEntries(Object.entries(f.pre).filter(([k, v]) => v != null && !/mensaje|_at$/.test(k))))}`,
    p ? `Proceso: estado=${p.estado ?? p.status} · ${JSON.stringify(Object.fromEntries(Object.entries(p).filter(([k, v]) => v != null && /estado|causa|motivo|preseleccion$|observ/i.test(k)))).slice(0, 900)}` : "Proceso: no tiene",
    ...f.misCitas.map((x) => `Cita: ${x.tipo} ${x.fecha} ${x.hora} · ${x.estado}`),
    "",
  ];
  for (const m of f.ms) {
    const quien = m.direccion === "entrante" ? "ASPIRANTE" : m.generado_por_ia ? "IA" : /@/.test(m.enviado_por ?? "") ? "PERSONA DEL EQUIPO" : `AUTOMÁTICO (${m.enviado_por ?? "?"}${m.plantilla ? `, plantilla ${m.plantilla}` : ""})`;
    const extra = [
      m.media_tipo ? `[${m.media_tipo}${m.media_path ? "" : ", no descargado"}]` : "",
      m.transcripcion ? `[transcripción: ${m.transcripcion}]` : "",
      m.lectura ? `[lectura: ${JSON.stringify(m.lectura).slice(0, 400)}]` : "",
      m.estado === "failed" ? `[NO SALIÓ: ${m.error_codigo} ${m.error_mensaje ?? ""}]` : "",
    ].filter(Boolean).join(" ");
    lineas.push(`${hora(m.created_at)} ${quien}: ${extra ? `${extra} ` : ""}${(m.contenido ?? "").trim()}`);
  }
  writeFileSync(join(dirChats, `${f.id}.txt`), lineas.join("\n"), "utf8");
}
writeFileSync(
  join(carpeta, "indice.json"),
  JSON.stringify(filas.map((f) => ({ id: f.id, etapa: f.etapa, entrantes: f.entrantes.length, ia: f.ia.length, humanos: f.humanos.length, senales: f.senales, calladoAnte: f.calladoAnte, callado: f.callado, caracteres: f.ms.reduce((s, m) => s + (m.contenido?.length ?? 0), 0) })), null, 1),
  "utf8"
);

// ── Resumen (sin datos personales) ───────────────────────────────────────────
const n = filas.length;
const out: string[] = [`# Chats nuevos desde ${desde.slice(0, 10)}: ${n}`, ""];
const tabla = (titulo: string, pares: [string, number][], total = n) => out.push(`## ${titulo}`, ...pares.map(([k, v]) => `- ${k}: ${v} (${pct(v, total)})`), "");
tabla("Embudo: llegaron al menos a", ETAPAS.map((e, i) => [e, filas.filter((f) => f.etapa >= i).length]));
tabla("Se quedaron en", grupo(filas, (f) => ETAPAS[f.etapa]));
tabla("Mensajes que escribió la persona", [["1", 1, 1], ["2-3", 2, 3], ["4-8", 4, 8], ["9-15", 9, 15], ["16+", 16, 1e9]].map(([e, a, b]) => [e as string, filas.filter((f) => f.entrantes.length >= (a as number) && f.entrantes.length <= (b as number)).length]));
const callados = filas.filter((f) => f.callado);
tabla(`Se callaron después de un mensaje de la IA (${callados.length}); ese mensaje pedía (puede pedir varias cosas)`, grupo(callados.flatMap((f) => (f.calladoAnte.length ? f.calladoAnte : ["(otra cosa)"])), (x) => x), callados.length);
tabla("Señales", grupo(filas.flatMap((f) => f.senales), (x) => x));
const lat = filas.flatMap((f) => f.latencias);
out.push("## Tiempo de respuesta (s)", `- p50 ${Math.round(percentil(lat, 0.5))} · p90 ${Math.round(percentil(lat, 0.9))} · p95 ${Math.round(percentil(lat, 0.95))} · p99 ${Math.round(percentil(lat, 0.99))} · más de 10 min: ${lat.filter((l) => l > 600).length} de ${lat.length}`, "");
tabla("Ejecuciones de la IA por resultado", grupo(ejecuciones, (e) => `${e.resultado}`), ejecuciones.length);
tabla("Errores y transferencias: detalle", grupo(ejecuciones.filter((e) => e.resultado !== "respondido"), (e) => `${e.resultado}: ${String(e.error ?? "(marca del modelo)").slice(0, 120)}`), ejecuciones.length);
tabla("Ejecuciones sin tokens (¿qué las crea?)", grupo(ejecuciones.filter((e) => !e.tokens_entrada), (e) => `${e.resultado} · ${e.proveedor} · ${e.modelo_usado ?? "sin modelo"}`), ejecuciones.length);
const todos = [...porConv.values()].flat();
tabla("Salientes por remitente", grupo(todos.filter((m) => m.direccion === "saliente"), (m) => (m.generado_por_ia ? "IA" : /@/.test(m.enviado_por ?? "") ? "persona del equipo" : `automático: ${m.enviado_por}`)), todos.filter((m) => m.direccion === "saliente").length);
tabla("Envíos fallidos", grupo(todos.filter((m) => m.estado === "failed"), (m) => `${m.error_codigo} ${m.error_mensaje?.slice(0, 80)} · ${m.plantilla ?? "texto"}`), todos.length);
tabla("Archivos recibidos", grupo(todos.filter((m) => m.direccion === "entrante" && m.media_tipo), (m) => `${m.media_tipo}${m.media_path ? "" : " (sin descargar)"}`), todos.filter((m) => m.direccion === "entrante").length);
const con = ejecuciones.filter((e) => e.tokens_entrada);
out.push(
  "## Tokens por respuesta",
  `- entrada p50 ${percentil(con.map((e) => Number(e.tokens_entrada)), 0.5)} · p95 ${percentil(con.map((e) => Number(e.tokens_entrada)), 0.95)} · salida p50 ${percentil(con.map((e) => Number(e.tokens_salida)), 0.5)} · duración p50 ${percentil(con.map((e) => Number(e.duracion_ms)), 0.5)} ms · p95 ${percentil(con.map((e) => Number(e.duracion_ms)), 0.95)} ms`,
  ""
);
const gasto = new Map<string, { n: number; usd: number; entrada: number; salida: number }>();
for (const x of consumos) {
  const k = `${x.concepto} · ${x.proveedor} · ${x.modelo ?? "-"}`;
  const g = gasto.get(k) ?? { n: 0, usd: 0, entrada: 0, salida: 0 };
  g.n++;
  g.usd += Number(x.costo_usd ?? 0);
  g.entrada += Number(x.tokens_entrada ?? 0);
  g.salida += Number(x.tokens_salida ?? 0);
  gasto.set(k, g);
}
out.push("## Consumo del periodo (todos los chats, también los anteriores que siguen escribiendo)", ...[...gasto].sort((a, b) => b[1].usd - a[1].usd).map(([k, g]) => `- ${k}: ${g.n} usos · US$ ${g.usd.toFixed(2)} · ${g.entrada} tokens de entrada · ${g.salida} de salida`), "");
const conProceso = filas.filter((f) => f.proceso);
tabla("Procesos creados por estado", grupo(conProceso, (f) => String(f.proceso!.estado ?? f.proceso!.status)), conProceso.length);
tabla("Citas de esos procesos", grupo(conProceso.flatMap((f) => f.misCitas), (x) => `${x.tipo} · ${x.estado}`), conProceso.length);
writeFileSync(join(carpeta, "resumen.md"), out.join("\n"), "utf8");
console.log(out.join("\n"));
