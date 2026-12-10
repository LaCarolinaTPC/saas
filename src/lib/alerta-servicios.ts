/**
 * Alerta por correo cuando un servicio externo está fallando (24-nov-2026).
 * La revisión periódica (cron seguimiento-whatsapp, cada 15 min) le escribe a
 * Gestión Humana cuando Croma, la IA, WhatsApp o el correo empiezan a fallar
 * (según src/lib/estado-servicios.ts), le recuerda cada 6 horas si sigue igual
 * y le avisa cuando vuelve a funcionar. Destinatarios: ajuste
 * `alerta_servicios_correos` (vacío = no se envía). Cada episodio queda en la
 * tabla `alertas_servicios` (migración 20261124191635): sin ella no se envía
 * nada, para no repetir el correo en cada revisión. Desde el entorno de
 * pruebas el correo sale igual, marcado como de pruebas.
 *
 * armarCorreoAlerta es puro; lo demás, solo servidor.
 */
import type { EstadoServicio, IdServicio } from "./estado-servicios";
import type { CreditosCroma } from "./verificacion/creditos-croma";
import { textoSaldo, type SaldoPrepago } from "./servicios/saldos";

export type TipoAlerta = "falla" | "recordatorio" | "recuperado" | "prueba";

/** Horas entre recordatorios mientras sigue fallando. */
export const HORAS_RECORDATORIO = 6;

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

function fechaHora(iso: string | null | undefined): string {
  if (!iso) return "—";
  return new Intl.DateTimeFormat("es-CO", { timeZone: "America/Bogota", dateStyle: "medium", timeStyle: "short" }).format(new Date(iso));
}

/** El correo de la alerta. En pruebas lo dice en el asunto y al comienzo. */
export function armarCorreoAlerta(
  tipo: TipoAlerta,
  s: Pick<EstadoServicio, "nombre" | "seguidos" | "errores24h" | "total24h" | "ultimoError" | "ultimoOkAt" | "consejo">,
  o: { desarrollo: boolean; url: string; desdeAt?: string | null }
): { asunto: string; texto: string; html: string } {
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
    lineas.push(`${s.nombre} volvió a responder bien${o.desdeAt ? ` (fallaba desde ${fechaHora(o.desdeAt)})` : ""}.`);
    lineas.push("Gestivo retoma solo lo que había quedado pendiente. Lo que se revisó a mano mientras tanto queda como está.");
  } else {
    if (tipo === "prueba") lineas.push("Así se ve la alerta que Gestivo envía cuando un servicio externo está fallando. Este es un ejemplo con los datos de hoy.");
    lineas.push(
      `${s.seguidos > 0 ? `${s.seguidos} error${s.seguidos === 1 ? "" : "es"} seguido${s.seguidos === 1 ? "" : "s"}` : `${s.errores24h} error${s.errores24h === 1 ? "" : "es"}`} · ${s.errores24h} de ${s.total24h} intentos fallaron en las últimas 24 horas.`
    );
    if (s.ultimoError) lineas.push(`Último error (${fechaHora(s.ultimoError.at)}): ${s.ultimoError.texto}`);
    lineas.push(`Último que salió bien: ${fechaHora(s.ultimoOkAt)}.`);
    if (s.consejo) lineas.push(s.consejo);
    if (tipo === "recordatorio") lineas.push(`Se vuelve a avisar cada ${HORAS_RECORDATORIO} horas mientras siga así, y cuando vuelva a funcionar.`);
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

/**
 * ¿Falla algo que no estaba en el último aviso? (7-dic-2026.) La IA puede llevar días con las notas
 * de voz caídas: si en ese episodio cae también el chat, se avisa de una vez y no en el próximo
 * recordatorio. `guardado`: lo que quedó en `ultimo_error`, que empieza con los usos que fallaban. Pura.
 */
export function usosNuevosIa(s: Pick<EstadoServicio, "id" | "partes">, guardado: string | null): string[] {
  if (s.id !== "ia") return [];
  const antes = new Set(/^\[([^\]]*)\]/.exec(guardado ?? "")?.[1].split(",") ?? []);
  return (s.partes ?? []).filter((p) => p.nivel === "fallando" && !antes.has(p.id)).map((p) => p.id);
}

/** Lo que se guarda del episodio: el último error y, en la IA, adelante los usos que fallan. */
export function errorDeEpisodio(s: Pick<EstadoServicio, "id" | "partes" | "ultimoError">): string | null {
  const texto = s.ultimoError?.texto ?? null;
  if (s.id !== "ia") return texto;
  return `[${(s.partes ?? []).filter((p) => p.nivel === "fallando").map((p) => p.id).join(",")}] ${texto ?? ""}`.trim();
}

/** Los destinatarios de la alerta (ajuste editable). */
export async function destinatariosAlerta(): Promise<string[]> {
  return listaAjuste("alerta_servicios_correos");
}

/** Con copia (ajuste `alerta_servicios_copia`, soporte por defecto), para que verifiquen. Sin repetir los destinatarios. */
export async function copiaAlerta(para: string[]): Promise<string[]> {
  return (await listaAjuste("alerta_servicios_copia")).filter((c) => !para.includes(c));
}

async function enviar(tipo: TipoAlerta, s: EstadoServicio, para: string[], desdeAt?: string | null, copia?: string[]): Promise<{ ok: boolean; error?: string }> {
  const { enviarCorreo } = await import("@/lib/correo/enviar");
  const c = armarCorreoAlerta(tipo, s, { desarrollo: enDesarrollo(), url: urlEstado(), desdeAt });
  const cc = copia ?? (await copiaAlerta(para));
  // Sale también desde pruebas, marcado como de pruebas (pedido del 24-nov-2026).
  const r = await enviarCorreo({ para, copia: cc.length ? cc : undefined, asunto: c.asunto, texto: c.texto, html: c.html, salirEnDesarrollo: true });
  return r.ok ? { ok: true } : { ok: false, error: r.error };
}

/**
 * La revisión periódica: abre un episodio y avisa cuando un servicio empieza a
 * fallar, recuerda cada 6 horas y avisa cuando vuelve a funcionar. Croma en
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
    if (s.nivel === "fallando") {
      if (!a) {
        const { error: eIns } = await db
          .from("alertas_servicios")
          .insert({ servicio: s.id, ultimo_error: errorDeEpisodio(s), destinatarios: para, inicio_at: ahora.toISOString(), ultimo_aviso_at: ahora.toISOString() });
        if (eIns) continue; // Otra revisión ya lo abrió (índice único).
        if ((await enviar("falla", s, para)).ok) r.avisos++;
      } else if (usosNuevosIa(s, a.ultimo_error).length || ahora.getTime() - new Date(a.ultimo_aviso_at).getTime() >= HORAS_RECORDATORIO * 3_600_000) {
        const nuevo = usosNuevosIa(s, a.ultimo_error).length > 0;
        const { data: tomada } = await db
          .from("alertas_servicios")
          .update({ ultimo_aviso_at: ahora.toISOString(), avisos: a.avisos + 1, ultimo_error: errorDeEpisodio(s) })
          .eq("id", a.id)
          .eq("ultimo_aviso_at", a.ultimo_aviso_at)
          .select("id");
        if (tomada?.length && (await enviar(nuevo ? "falla" : "recordatorio", s, para)).ok) r.avisos++;
      }
    } else if (a && s.nivel === "ok") {
      const { data: tomada } = await db.from("alertas_servicios").update({ fin_at: ahora.toISOString() }).eq("id", a.id).is("fin_at", null).select("id");
      if (tomada?.length && (await enviar("recuperado", s, para, a.inicio_at)).ok) r.recuperados++;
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
