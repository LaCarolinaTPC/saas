/**
 * Alerta por correo cuando un servicio externo está fallando (24-nov-2026).
 * La revisión periódica (cron seguimiento-whatsapp, cada 15 min) le escribe a
 * Gestión Humana cuando Croma, la IA, WhatsApp o el correo empiezan a fallar
 * (según src/lib/estado-servicios.ts), le recuerda a las 6 horas y después una vez al día si sigue igual
 * y le avisa cuando vuelve a funcionar. Desde el 10-dic-2026 dice qué falla (la
 * fuente de Croma o el uso de la IA, no «Croma» entero) y no inunda el buzón: el
 * episodio se cierra solo con evidencia (2 respuestas buenas seguidas de lo que
 * fallaba y ningún error en 30 minutos), así una falla intermitente o unas horas
 * sin consultas no mandan «volvió a funcionar» y enseguida «está fallando». Destinatarios: ajuste
 * `alerta_servicios_correos` (vacío = no se envía). Cada episodio queda en la
 * tabla `alertas_servicios` (migración 20261124191635): sin ella no se envía
 * nada, para no repetir el correo en cada revisión. Desde el entorno de
 * pruebas el correo sale igual, marcado como de pruebas.
 *
 * armarCorreoAlerta es puro; lo demás, solo servidor.
 */
import type { EstadoServicio, IdServicio, ParteServicio } from "./estado-servicios";
import type { CreditosCroma } from "./verificacion/creditos-croma";
import { textoSaldo, type SaldoPrepago } from "./servicios/saldos";

export type TipoAlerta = "falla" | "recordatorio" | "recuperado" | "prueba";

/** Horas hasta el primer recordatorio mientras sigue fallando. */
export const HORAS_RECORDATORIO = 6;
/** Después, uno al día (10-dic-2026): una caída de días mandaba 4 correos diarios (la IA llegó a 14). */
export const HORAS_RECORDATORIO_DIARIO = 24;

/** Horas para el siguiente recordatorio: `avisos` = correos ya enviados en el episodio (el primero cuenta). Pura. */
export function horasParaRecordar(avisos: number): number {
  return avisos <= 1 ? HORAS_RECORDATORIO : HORAS_RECORDATORIO_DIARIO;
}

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

function fechaHora(iso: string | null | undefined): string {
  if (!iso) return "—";
  return new Intl.DateTimeFormat("es-CO", { timeZone: "America/Bogota", dateStyle: "medium", timeStyle: "short" }).format(new Date(iso));
}

/** El correo de la alerta. En pruebas lo dice en el asunto y al comienzo. */
export function armarCorreoAlerta(
  tipo: TipoAlerta,
  s: Pick<EstadoServicio, "nombre" | "seguidos" | "errores24h" | "total24h" | "ultimoError" | "ultimoOkAt" | "consejo">,
  o: {
    desarrollo: boolean;
    url: string;
    desdeAt?: string | null;
    /** Croma y la IA: lo que falla (o lo que volvió a funcionar), cada uno con lo suyo. */
    partes?: Pick<ParteServicio, "nombre" | "seguidos" | "ultimoError" | "ultimoOkAt">[];
  }
): { asunto: string; texto: string; html: string } {
  const partes = o.partes ?? [];
  const prefijo = o.desarrollo ? "[PRUEBAS] " : "";
  const titulo =
    tipo === "recuperado"
      ? `${s.nombre} volvió a funcionar`
      : tipo === "recordatorio"
        ? `${s.nombre} sigue fallando`
        : tipo === "prueba"
          ? `Correo de prueba de las alertas de Gestivo (${s.nombre})`
          : `${s.nombre} está fallando`;
  const asunto = `${prefijo}Gestivo: ${titulo}`;
  const aviso = o.desarrollo
    ? "Este correo viene del ENTORNO DE PRUEBAS de Gestivo (copia de producción), no del sistema real. No hay que hacer nada."
    : null;
  const lineas: string[] = [];
  if (tipo === "recuperado") {
    lineas.push(`${partes.length ? partes.map((p) => p.nombre).join(" y ") : s.nombre} volvió a responder bien${o.desdeAt ? ` (fallaba desde ${fechaHora(o.desdeAt)})` : ""}.`);
    lineas.push("Gestivo retoma solo lo que había quedado pendiente. Lo que se revisó a mano mientras tanto queda como está.");
  } else {
    if (tipo === "recordatorio" && o.desdeAt) lineas.push(`Falla desde ${fechaHora(o.desdeAt)}.`);
    if (tipo === "prueba") lineas.push("Así se ve la alerta que Gestivo envía cuando un servicio externo está fallando. Este es un ejemplo con los datos de hoy.");
    if (partes.length) {
      // Cada fuente (o uso) con lo suyo: los totales de todo Croma mezclan lo que sí responde.
      for (const p of partes) {
        // Se miran los últimos 30 intentos de cada fuente: sin ninguno bueno, son 30 o más.
        const cuantos = p.seguidos >= 30 && !p.ultimoOkAt ? "30 errores seguidos o más" : `${p.seguidos} error${p.seguidos === 1 ? "" : "es"} seguido${p.seguidos === 1 ? "" : "s"}`;
        lineas.push(
          `• ${p.nombre}: ${cuantos}${p.ultimoOkAt ? `, sin responder bien desde ${fechaHora(p.ultimoOkAt)}` : ""}.${p.ultimoError ? ` Último error (${fechaHora(p.ultimoError.at)}): ${p.ultimoError.texto}` : ""}`
        );
      }
    } else {
      lineas.push(
        `${s.seguidos > 0 ? `${s.seguidos} error${s.seguidos === 1 ? "" : "es"} seguido${s.seguidos === 1 ? "" : "s"}` : `${s.errores24h} error${s.errores24h === 1 ? "" : "es"}`} · ${s.errores24h} de ${s.total24h} intentos fallaron en las últimas 24 horas.`
      );
      if (s.ultimoError) lineas.push(`Último error (${fechaHora(s.ultimoError.at)}): ${s.ultimoError.texto}`);
      lineas.push(`Último que salió bien: ${fechaHora(s.ultimoOkAt)}.`);
    }
    if (s.consejo) lineas.push(s.consejo);
    if (tipo === "recordatorio") lineas.push("Se vuelve a avisar una vez al día mientras siga así, y cuando vuelva a funcionar.");
    else if (tipo === "falla") lineas.push(`No se repite cada vez que falla: se recuerda a las ${HORAS_RECORDATORIO} horas y después una vez al día si sigue así, y se avisa cuando vuelva a responder bien.`);
  }
  const texto = [...(aviso ? [aviso, ""] : []), titulo, "", ...lineas, "", `Ver el estado: ${o.url}`, "", "Gestivo · Transportes La Carolina"].join("\n");
  const html = `<div style="font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:1.5;color:#0f172a;max-width:560px">
${aviso ? `<p style="background:#fef3c7;border:1px solid #f59e0b;border-radius:6px;padding:8px 10px;color:#92400e;font-weight:bold">${esc(aviso)}</p>` : ""}
<h2 style="font-size:17px;margin:12px 0 8px;color:${tipo === "recuperado" ? "#047857" : "#b91c1c"}">${esc(titulo)}</h2>
${lineas.map((l) => `<p style="margin:6px 0">${esc(l)}</p>`).join("\n")}
<p style="margin:16px 0"><a href="${esc(o.url)}" style="background:#4f46e5;color:#fff;text-decoration:none;padding:9px 16px;border-radius:6px;display:inline-block">Ver el estado de los servicios</a></p>
<p style="font-size:12px;color:#64748b">Gestivo · Transportes La Carolina. Los destinatarios se cambian en Selección › Tiempos y reglas › Verificaciones con Croma.</p>
</div>`;
  return { asunto, texto, html };
}

function urlEstado(): string {
  const base =
    process.env.NEXT_PUBLIC_SITE_URL?.trim().replace(/\/+$/, "") ||
    (process.env.GESTIVO_ENTORNO === "desarrollo" ? "http://localhost:3000" : process.env.VERCEL_PROJECT_PRODUCTION_URL ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}` : "https://saas-six-vert.vercel.app");
  return `${base}/candidatos/seleccion?pestana=tiempos`;
}

const enDesarrollo = () => process.env.GESTIVO_ENTORNO?.trim().toLowerCase() === "desarrollo";

async function listaAjuste(clave: string): Promise<string[]> {
  const { leerAjustes, valorAjuste } = await import("@/lib/seleccion/servidor");
  const v = valorAjuste<unknown>(await leerAjustes().catch(() => []), clave, []);
  return (Array.isArray(v) ? v.map(String) : String(v ?? "").split(/[,;\s]+/)).map((x) => x.trim().toLowerCase()).filter((x) => x.includes("@"));
}

/** Croma (por fuente) y la IA (por uso) se avisan por partes. */
const porPartes = (id: IdServicio) => id === "croma" || id === "ia";

/** Las partes que fallan: fuentes de Croma o usos de la IA. Vacío en los demás servicios. Pura. */
export function partesQueFallan(s: Pick<EstadoServicio, "id" | "partes">): ParteServicio[] {
  return porPartes(s.id) ? (s.partes ?? []).filter((p) => p.nivel === "fallando") : [];
}

/** Las partes guardadas en el episodio (`[procuraduria,rnmc] …`); null si se guardó sin ellas (episodios viejos). */
function partesGuardadas(guardado: string | null): string[] | null {
  const m = /^\[([^\]]*)\]/.exec(guardado ?? "");
  return m ? m[1].split(",").filter(Boolean) : null;
}

/**
 * ¿Falla algo que no estaba en el último aviso? (7-dic-2026 en la IA; 10-dic-2026 también las fuentes
 * de Croma.) Si en un episodio de la Procuraduría cae también el RNMC, se avisa de una vez y no en el
 * próximo recordatorio. `guardado`: lo que quedó en `ultimo_error`. Pura.
 */
export function partesNuevas(s: Pick<EstadoServicio, "id" | "partes">, guardado: string | null): string[] {
  const antes = partesGuardadas(guardado);
  // Un episodio guardado sin las partes (antes del 10-dic) no sabe qué fallaba: no se repite el aviso.
  if (!antes) return s.id === "ia" ? partesQueFallan(s).map((p) => p.id) : [];
  return partesQueFallan(s)
    .filter((p) => !antes.includes(p.id))
    .map((p) => p.id);
}

/** Lo mismo, solo para la IA (nombre de antes). */
export function usosNuevosIa(s: Pick<EstadoServicio, "id" | "partes">, guardado: string | null): string[] {
  return s.id === "ia" ? partesNuevas(s, guardado) : [];
}

/** Lo que se guarda del episodio: el último error y, en Croma y la IA, adelante las partes que fallan. */
export function errorDeEpisodio(s: Pick<EstadoServicio, "id" | "partes" | "ultimoError">): string | null {
  const texto = s.ultimoError?.texto ?? null;
  if (!porPartes(s.id)) return texto;
  return `[${partesQueFallan(s)
    .map((p) => p.id)
    .join(",")}] ${texto ?? ""}`.trim();
}

/** Respuestas buenas seguidas para dar por recuperado lo que fallaba. */
export const OK_PARA_RECUPERADO = 2;
/** Y sin ningún error en este tiempo. */
const SIN_ERROR_PARA_RECUPERADO_MS = 30 * 60_000;
/** Sin fallar y sin evidencia de que se recuperó (no se ha vuelto a consultar): se cierra sin correo. */
const DIAS_SIN_EVIDENCIA = 3;

/**
 * Qué pasa con un episodio abierto cuando el servicio ya no está «fallando» (10-dic-2026). Antes
 * bastaba con no estar fallando: unas horas sin consultas a la Procuraduría (de noche) o una sola
 * respuesta buena entre errores mandaban «volvió a funcionar» y enseguida «está fallando». Ahora:
 * - «recuperado»: lo que fallaba respondió bien 2 veces seguidas y sin errores en 30 minutos;
 * - «cerrar»: lleva 3 días sin fallar ni recuperarse (no se ha vuelto a usar): se cierra sin correo;
 * - «sigue»: todavía no hay evidencia; no se avisa nada. Pura.
 */
export function cierreDelEpisodio(
  s: Pick<EstadoServicio, "id" | "nivel" | "partes" | "okSeguidos" | "ultimoError">,
  a: { ultimo_error: string | null; ultimo_aviso_at: string },
  ahora: Date
): { accion: "recuperado" | "cerrar" | "sigue"; partes: ParteServicio[] } {
  const ids = porPartes(s.id) ? partesGuardadas(a.ultimo_error) : null;
  const partes = ids?.length ? ids.map((id) => (s.partes ?? []).find((p) => p.id === id) ?? null) : null;
  const sano = (x: Pick<ParteServicio, "okSeguidos" | "ultimoError"> | null) =>
    !!x && (x.okSeguidos ?? 0) >= OK_PARA_RECUPERADO && (!x.ultimoError || ahora.getTime() - Date.parse(x.ultimoError.at) >= SIN_ERROR_PARA_RECUPERADO_MS);
  const recuperado = s.nivel === "ok" && (partes ? partes.every(sano) : sano(s));
  if (recuperado) return { accion: "recuperado", partes: (partes ?? []).filter((p): p is ParteServicio => !!p) };
  if (ahora.getTime() - Date.parse(a.ultimo_aviso_at) >= DIAS_SIN_EVIDENCIA * 24 * 3_600_000) return { accion: "cerrar", partes: [] };
  return { accion: "sigue", partes: [] };
}

/** El nombre de lo que volvió a funcionar: «Croma › Procuraduría» en vez de «Croma» entero. */
export function nombreRecuperado(s: Pick<EstadoServicio, "id" | "nombre">, partes: Pick<ParteServicio, "nombre">[]): string {
  if (!partes.length || partes.length >= 3) return s.nombre;
  return `${s.id === "croma" ? "Croma" : "IA"} › ${partes.map((p) => p.nombre).join(" y ")}`;
}

/** Los destinatarios de la alerta (ajuste editable). */
export async function destinatariosAlerta(): Promise<string[]> {
  return listaAjuste("alerta_servicios_correos");
}

/** Con copia (ajuste `alerta_servicios_copia`, soporte por defecto), para que verifiquen. Sin repetir los destinatarios. */
export async function copiaAlerta(para: string[]): Promise<string[]> {
  return (await listaAjuste("alerta_servicios_copia")).filter((c) => !para.includes(c));
}

async function enviar(
  tipo: TipoAlerta,
  s: EstadoServicio,
  para: string[],
  desdeAt?: string | null,
  copia?: string[],
  partes: ParteServicio[] = tipo === "recuperado" ? [] : partesQueFallan(s)
): Promise<{ ok: boolean; error?: string }> {
  const { enviarCorreo } = await import("@/lib/correo/enviar");
  const nombre = tipo === "recuperado" ? nombreRecuperado(s, partes) : s.nombre;
  const c = armarCorreoAlerta(tipo, { ...s, nombre }, { desarrollo: enDesarrollo(), url: urlEstado(), desdeAt, partes });
  const cc = copia ?? (await copiaAlerta(para));
  // Sale también desde pruebas, marcado como de pruebas (pedido del 24-nov-2026).
  const r = await enviarCorreo({ para, copia: cc.length ? cc : undefined, asunto: c.asunto, texto: c.texto, html: c.html, salirEnDesarrollo: true });
  return r.ok ? { ok: true } : { ok: false, error: r.error };
}

/**
 * La revisión periódica: abre un episodio y avisa cuando un servicio empieza a
 * fallar, recuerda a las 6 horas y después una vez al día, y avisa cuando vuelve a funcionar. Croma en
 * pausa no cuenta ni como falla ni como recuperado.
 */
export async function alertarServicios(ahora = new Date()): Promise<{ avisos: number; recuperados: number; omitida?: string }> {
  const r = { avisos: 0, recuperados: 0 };
  const para = await destinatariosAlerta();
  if (!para.length) return { ...r, omitida: "sin destinatarios" };
  const { createAdminClient } = await import("@/lib/supabase/admin");
  const { leerEstadoServicios, olvidarEstadoServicios } = await import("./estado-servicios");
  const db = createAdminClient();
  const { data: abiertas, error } = await db.from("alertas_servicios").select("id, servicio, inicio_at, ultimo_aviso_at, avisos, ultimo_error").is("fin_at", null);
  // Sin la tabla no se sabe qué ya se avisó: mejor no enviar que enviar cada 15 minutos.
  if (error) return { ...r, omitida: "falta la migración 20261124191635" };
  olvidarEstadoServicios();
  const estados = await leerEstadoServicios();
  const abierta = new Map(((abiertas ?? []) as { id: string; servicio: IdServicio; inicio_at: string; ultimo_aviso_at: string; avisos: number; ultimo_error: string | null }[]).map((a) => [a.servicio, a]));
  for (const s of estados) {
    const a = abierta.get(s.id);
    // Episodio abierto antes del 10-dic-2026 sin las partes guardadas: se le anotan (sin correo), para
    // que se cierre cuando se recupere lo que falla y no cuando respondan las demás fuentes.
    if (a && s.nivel === "fallando" && porPartes(s.id) && !partesGuardadas(a.ultimo_error)) {
      a.ultimo_error = errorDeEpisodio(s);
      await db.from("alertas_servicios").update({ ultimo_error: a.ultimo_error }).eq("id", a.id);
    }
    if (s.nivel === "fallando") {
      if (!a) {
        const { error: eIns } = await db
          .from("alertas_servicios")
          .insert({ servicio: s.id, ultimo_error: errorDeEpisodio(s), destinatarios: para, inicio_at: ahora.toISOString(), ultimo_aviso_at: ahora.toISOString() });
        if (eIns) continue; // Otra revisión ya lo abrió (índice único).
        if ((await enviar("falla", s, para)).ok) r.avisos++;
      } else if (partesNuevas(s, a.ultimo_error).length || ahora.getTime() - new Date(a.ultimo_aviso_at).getTime() >= horasParaRecordar(a.avisos) * 3_600_000) {
        const nuevo = partesNuevas(s, a.ultimo_error).length > 0;
        const { data: tomada } = await db
          .from("alertas_servicios")
          .update({ ultimo_aviso_at: ahora.toISOString(), avisos: a.avisos + 1, ultimo_error: errorDeEpisodio(s) })
          .eq("id", a.id)
          .eq("ultimo_aviso_at", a.ultimo_aviso_at)
          .select("id");
        if (tomada?.length && (await enviar(nuevo ? "falla" : "recordatorio", s, para, a.inicio_at)).ok) r.avisos++;
      }
    } else if (a && s.nivel !== "pausado") {
      // Croma en pausa no cuenta ni como falla ni como recuperado.
      const c = cierreDelEpisodio(s, a, ahora);
      if (c.accion === "sigue") continue;
      const { data: tomada } = await db.from("alertas_servicios").update({ fin_at: ahora.toISOString() }).eq("id", a.id).is("fin_at", null).select("id");
      if (tomada?.length && c.accion === "recuperado" && (await enviar("recuperado", s, para, a.inicio_at, undefined, c.partes)).ok) r.recuperados++;
    }
  }

  // Saldos (10-dic-2026): un episodio aparte de «está fallando», porque el proveedor sigue
  // respondiendo mientras le queda. Avisa al bajar del porcentaje, recuerda cada 24 h y avisa al
  // recargar. Si el saldo no se pudo leer, el episodio sigue como está. Sin la migración que
  // admite el servicio (20261210154458 para Croma, 20261210171603 para Claude y OpenRouter), el
  // insert falla y no se avisa.
  const lista = (abiertas ?? []) as { id: string; servicio: string; inicio_at: string; ultimo_aviso_at: string; avisos: number }[];
  const episodio = async (servicio: string, leido: boolean, bajo: boolean, resumen: string, avisar: (tipo: TipoAlertaCreditos) => Promise<{ ok: boolean }>) => {
    const ac = lista.find((a) => a.servicio === servicio);
    if (leido && bajo) {
      if (!ac) {
        const { error: eIns } = await db.from("alertas_servicios").insert({ servicio, ultimo_error: resumen, destinatarios: para, inicio_at: ahora.toISOString(), ultimo_aviso_at: ahora.toISOString() });
        if (!eIns && (await avisar("bajo")).ok) r.avisos++;
      } else if (ahora.getTime() - new Date(ac.ultimo_aviso_at).getTime() >= HORAS_RECORDATORIO_CREDITOS * 3_600_000) {
        const { data: tomada } = await db
          .from("alertas_servicios")
          .update({ ultimo_aviso_at: ahora.toISOString(), avisos: ac.avisos + 1, ultimo_error: resumen })
          .eq("id", ac.id)
          .eq("ultimo_aviso_at", ac.ultimo_aviso_at)
          .select("id");
        if (tomada?.length && (await avisar("recordatorio")).ok) r.avisos++;
      }
    } else if (ac && leido) {
      const { data: tomada } = await db.from("alertas_servicios").update({ fin_at: ahora.toISOString() }).eq("id", ac.id).is("fin_at", null).select("id");
      if (tomada?.length && (await avisar("recargado")).ok) r.recuperados++;
    }
  };
  const creditos = estados.find((e) => e.id === "croma")?.creditos ?? null;
  await episodio("croma_creditos", !!creditos, !!creditos?.bajo, creditos ? resumenCreditos(creditos) : "", (t) => enviarAviso(armarCorreoCreditos(t, creditos!, { desarrollo: enDesarrollo(), url: urlEstado() }), para));
  const saldos = estados.find((e) => e.id === "ia")?.saldos ?? [];
  for (const id of ["claude", "openrouter"] as const) {
    const x = saldos.find((s) => s.id === id) ?? null;
    await episodio(`saldo_${id}`, !!x, !!x?.bajo, x ? textoSaldo(x) : "", (t) => enviarAviso(armarCorreoSaldo(t, x!, { desarrollo: enDesarrollo(), url: urlEstado() }), para));
  }
  return r;
}

/** Horas entre recordatorios de créditos bajos: no cambia de una hora para otra. */
export const HORAS_RECORDATORIO_CREDITOS = 24;

export type TipoAlertaCreditos = "bajo" | "recordatorio" | "recargado";

const num = (n: number) => n.toLocaleString("es-CO");

function fechaCorta(iso: string | null | undefined): string {
  if (!iso) return "—";
  return new Intl.DateTimeFormat("es-CO", { timeZone: "America/Bogota", day: "numeric", month: "long" }).format(new Date(iso));
}

/** El saldo en una línea («1.230 de 1.500 créditos (82 %): alcanzan para 123 consultas»). Pura. */
export function resumenCreditos(c: Pick<CreditosCroma, "restantes" | "limite" | "pct" | "consultas">): string {
  return `${num(c.restantes)}${c.limite ? ` de ${num(c.limite)}` : ""} créditos${c.pct != null ? ` (${String(c.pct).replace(".", ",")} %)` : ""}: alcanzan para ${num(c.consultas)} consulta${c.consultas === 1 ? "" : "s"}`;
}

/** El correo del saldo de créditos de Croma. Puro. */
export function armarCorreoCreditos(tipo: TipoAlertaCreditos, c: CreditosCroma, o: { desarrollo: boolean; url: string }): { asunto: string; texto: string; html: string } {
  const prefijo = o.desarrollo ? "[PRUEBAS] " : "";
  const titulo =
    tipo === "recargado"
      ? "Croma volvió a tener créditos"
      : c.consultas < 1
        ? "Croma se quedó sin créditos"
        : tipo === "recordatorio"
          ? "A Croma le siguen quedando pocos créditos"
          : "A Croma le quedan pocos créditos";
  const asunto = `${prefijo}Gestivo: ${titulo}`;
  const aviso = o.desarrollo ? "Este correo viene del ENTORNO DE PRUEBAS de Gestivo (copia de producción), no del sistema real. No hay que hacer nada." : null;
  const lineas: string[] = [`Saldo: ${resumenCreditos(c)} (leído ${fechaHora(c.at)}).`];
  if (tipo === "recargado") {
    lineas.push("Las consultas a Croma siguen solas.");
  } else {
    if (c.reinicioAt) lineas.push(`El plan se recarga el ${fechaCorta(c.reinicioAt)}.`);
    if (c.agotaAt) lineas.push(`Al ritmo de este mes se acaban hacia el ${fechaCorta(c.agotaAt)}, antes de la recarga.`);
    lineas.push(
      c.consultas < 1
        ? "Sin créditos Croma no responde: el RNMC pasa al portal de la Policía y lo demás queda para revisar a mano en la ficha («Lo revisé a mano»). Para seguir, suba de plan o compre créditos en la consola de Croma (platform.usecroma.com/billing)."
        : "Si no alcanzan hasta la recarga, suba de plan o compre créditos en la consola de Croma (platform.usecroma.com/billing). Cuando se acaban, el RNMC pasa al portal de la Policía y lo demás queda para revisar a mano."
    );
    if (tipo === "recordatorio") lineas.push(`Se vuelve a avisar cada ${HORAS_RECORDATORIO_CREDITOS} horas mientras siga así, y cuando haya créditos de nuevo.`);
  }
  const texto = [...(aviso ? [aviso, ""] : []), titulo, "", ...lineas, "", `Ver el estado: ${o.url}`, "", "Gestivo · Transportes La Carolina"].join("\n");
  const html = `<div style="font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:1.5;color:#0f172a;max-width:560px">
${aviso ? `<p style="background:#fef3c7;border:1px solid #f59e0b;border-radius:6px;padding:8px 10px;color:#92400e;font-weight:bold">${esc(aviso)}</p>` : ""}
<h2 style="font-size:17px;margin:12px 0 8px;color:${tipo === "recargado" ? "#047857" : "#b45309"}">${esc(titulo)}</h2>
${lineas.map((l) => `<p style="margin:6px 0">${esc(l)}</p>`).join("\n")}
<p style="margin:16px 0"><a href="${esc(o.url)}" style="background:#4f46e5;color:#fff;text-decoration:none;padding:9px 16px;border-radius:6px;display:inline-block">Ver el estado de los servicios</a></p>
<p style="font-size:12px;color:#64748b">Gestivo · Transportes La Carolina. El porcentaje del aviso y el valor del plan se cambian en Selección › Tiempos y reglas › Proveedores: saldo y avisos.</p>
</div>`;
  return { asunto, texto, html };
}

const CONSECUENCIA_SALDO: Record<SaldoPrepago["id"], string> = {
  claude: "Sin saldo, el asistente de Selección y la lectura de documentos con Claude dejan de responder.",
  openrouter: "Sin saldo, las notas de voz dejan de transcribirse.",
};

/** El correo del saldo de Claude o de OpenRouter. Puro. */
export function armarCorreoSaldo(tipo: TipoAlertaCreditos, x: SaldoPrepago, o: { desarrollo: boolean; url: string }): { asunto: string; texto: string; html: string } {
  const prefijo = o.desarrollo ? "[PRUEBAS] " : "";
  const sinNada = x.restanteUsd <= 0;
  const titulo =
    tipo === "recargado"
      ? `${x.nombre} volvió a tener saldo`
      : sinNada
        ? `${x.nombre} se quedó sin saldo`
        : tipo === "recordatorio"
          ? `A ${x.nombre} le sigue quedando poco saldo`
          : `A ${x.nombre} le queda poco saldo`;
  const asunto = `${prefijo}Gestivo: ${titulo}`;
  const aviso = o.desarrollo ? "Este correo viene del ENTORNO DE PRUEBAS de Gestivo (copia de producción), no del sistema real. No hay que hacer nada." : null;
  const lineas: string[] = [`Saldo: ${textoSaldo(x)} (leído ${fechaHora(x.at)}). Se avisa por debajo del ${x.avisoPct} %.`];
  if (tipo === "recargado") {
    lineas.push("La IA sigue sola.");
  } else {
    lineas.push(CONSECUENCIA_SALDO[x.id]);
    lineas.push(
      x.id === "claude"
        ? `Recárguelo en ${x.recarga} y escriba el saldo nuevo en Selección › Tiempos y reglas › Proveedores: saldo y avisos (Gestivo no puede leer el saldo de Claude; descuenta lo que la IA registra desde que se escribió).`
        : `Recárguelo en ${x.recarga}; Gestivo nota la recarga solo.`
    );
    if (tipo === "recordatorio") lineas.push(`Se vuelve a avisar cada ${HORAS_RECORDATORIO_CREDITOS} horas mientras siga así, y cuando se recargue.`);
  }
  const texto = [...(aviso ? [aviso, ""] : []), titulo, "", ...lineas, "", `Ver el estado: ${o.url}`, "", "Gestivo · Transportes La Carolina"].join("\n");
  const html = `<div style="font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:1.5;color:#0f172a;max-width:560px">
${aviso ? `<p style="background:#fef3c7;border:1px solid #f59e0b;border-radius:6px;padding:8px 10px;color:#92400e;font-weight:bold">${esc(aviso)}</p>` : ""}
<h2 style="font-size:17px;margin:12px 0 8px;color:${tipo === "recargado" ? "#047857" : "#b45309"}">${esc(titulo)}</h2>
${lineas.map((l) => `<p style="margin:6px 0">${esc(l)}</p>`).join("\n")}
<p style="margin:16px 0"><a href="${esc(o.url)}" style="background:#4f46e5;color:#fff;text-decoration:none;padding:9px 16px;border-radius:6px;display:inline-block">Ver el estado de los servicios</a></p>
<p style="font-size:12px;color:#64748b">Gestivo · Transportes La Carolina. El porcentaje del aviso y los destinatarios se cambian en Selección › Tiempos y reglas › Proveedores: saldo y avisos.</p>
</div>`;
  return { asunto, texto, html };
}

async function enviarAviso(correo: { asunto: string; texto: string; html: string }, para: string[]): Promise<{ ok: boolean; error?: string }> {
  const { enviarCorreo } = await import("@/lib/correo/enviar");
  const cc = await copiaAlerta(para);
  const r = await enviarCorreo({ para, copia: cc.length ? cc : undefined, asunto: correo.asunto, texto: correo.texto, html: correo.html, salirEnDesarrollo: true });
  return r.ok ? { ok: true } : { ok: false, error: r.error };
}

/**
 * Un correo de prueba a los destinatarios configurados, con copia, y el estado
 * de hoy. Con `para`, solo a esos (sin copia): lo usan los scripts de prueba.
 */
export async function enviarAlertaDePrueba(para?: string[]): Promise<{ ok: boolean; error?: string; para?: string[]; copia?: string[] }> {
  const destino = para?.length ? para : await destinatariosAlerta();
  const copia = para?.length ? [] : await copiaAlerta(destino);
  if (!destino.length) return { ok: false, error: "No hay correos configurados para la alerta." };
  const { leerEstadoServicios, olvidarEstadoServicios } = await import("./estado-servicios");
  olvidarEstadoServicios();
  const estados = await leerEstadoServicios();
  const s = estados.find((e) => e.nivel === "fallando") ?? estados.find((e) => e.id === "croma") ?? estados[0];
  if (!s) return { ok: false, error: "No se pudo leer el estado de los servicios." };
  const r = await enviar("prueba", s, destino, null, copia);
  return { ...r, para: destino, copia };
}
