/**
 * Avisos por correo de las sincronizaciones (14-dic-2026): cuándo se escribe y
 * qué dice el correo. PURO. Qué es un problema está en problemas.ts; lo que lee
 * y envía, en servidor.ts.
 */
import { SISTEMAS, fechaHora, fechaHoraFin, type Problema } from "./problemas";

/** Lista de correos (texto separado por comas) y último aviso, en `app_settings`. */
export const CLAVE_CORREOS = "sincronizacion.avisos_correos";
export const CLAVE_ESTADO = "sincronizacion.avisos_estado";

/** Lo último que se avisó (en `app_settings`). */
export interface EstadoAviso {
  claves: string[];
  desdeAt: string;
  avisoAt: string;
}

export type TipoAviso = "falla" | "recordatorio" | "resuelto";

/** Casi un día: la revisión es cada hora y no cae siempre al mismo segundo. */
const RECORDATORIO_MS = 23.5 * 60 * 60_000;

/**
 * ¿Se escribe ahora? Con algo nuevo, enseguida; si sigue igual, una vez al día;
 * cuando todo queda al día, un correo que lo dice. Si no, nada.
 */
export function decidirAviso(estado: EstadoAviso | null, problemas: Pick<Problema, "clave">[], ahora: Date): TipoAviso | null {
  const antes = estado?.claves ?? [];
  if (!problemas.length) return antes.length ? "resuelto" : null;
  if (!estado || problemas.some((p) => !antes.includes(p.clave))) return "falla";
  return ahora.getTime() - Date.parse(estado.avisoAt) >= RECORDATORIO_MS ? "recordatorio" : null;
}

/** Lee el estado guardado; algo ilegible cuenta como «nunca se ha avisado». */
export function leerEstadoAviso(valor: string | null): EstadoAviso | null {
  try {
    const v = JSON.parse(valor || "null") as Partial<EstadoAviso> | null;
    if (!v || !Array.isArray(v.claves) || !v.avisoAt || Number.isNaN(Date.parse(v.avisoAt))) return null;
    return { claves: v.claves.map(String), desdeAt: v.desdeAt ?? v.avisoAt, avisoAt: v.avisoAt };
  } catch {
    return null;
  }
}

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

export function armarCorreo(
  tipo: TipoAviso | "prueba",
  problemas: Problema[],
  o: { url: string; desarrollo: boolean; desdeAt?: string | null; enviadaPor?: string | null }
): { asunto: string; texto: string; html: string } {
  const titulo =
    tipo === "resuelto"
      ? "Las sincronizaciones volvieron a estar al día"
      : tipo === "prueba"
        ? "Correo de prueba de los avisos de sincronización"
        : problemas.length === 1
          ? problemas[0].titulo
          : `${problemas.length} problemas en las sincronizaciones`;
  const marca = `${o.desarrollo ? "[Desarrollo] " : ""}${tipo === "prueba" ? "[Prueba] " : tipo === "recordatorio" ? "[Sigue pendiente] " : ""}`;
  const intro =
    tipo === "resuelto"
      ? `Ya no hay problemas pendientes${o.desdeAt ? ` (se avisó por primera vez el ${fechaHora(o.desdeAt)})` : ""}. No hay que hacer nada.`
      : tipo === "prueba"
        ? `Así llegan los avisos cuando falla una sincronización (${Object.values(SISTEMAS).join(", ")}).${o.enviadaPor ? ` Lo envió ${o.enviadaPor} desde Parámetros.` : ""} No hay que hacer nada.`
        : tipo === "recordatorio" && o.desdeAt
          ? `Sigue sin resolverse desde el ${fechaHoraFin(o.desdeAt)}.`
          : null;
  const lista = tipo === "resuelto" || tipo === "prueba" ? [] : problemas;
  const varios = lista.length > 1;
  const pie = "Se avisa cuando aparece un problema, una vez al día mientras siga y cuando se resuelve. Los correos se cambian en Tesorería › Parámetros.";
  const texto = [
    titulo,
    ...(intro ? ["", intro] : []),
    ...lista.flatMap((p) => ["", ...(varios ? [`• ${SISTEMAS[p.sistema]}: ${p.titulo}`] : []), p.detalle, `Qué hacer: ${p.queHacer}`]),
    "",
    `Abrir Parámetros: ${o.url}`,
    "",
    pie,
    "Gestivo · Transportes La Carolina",
  ].join("\n");
  const color = tipo === "resuelto" ? "#047857" : tipo === "prueba" ? "#4338ca" : "#b91c1c";
  const bloques = lista.map(
    (p) => `<div style="border-left:3px solid #f59e0b;padding:2px 0 2px 12px;margin:0 0 14px">
${varios ? `<p style="margin:0 0 4px"><span style="color:#64748b">${esc(SISTEMAS[p.sistema])}</span><br><b>${esc(p.titulo)}</b></p>` : ""}
<p style="margin:0 0 4px">${esc(p.detalle)}</p>
<p style="margin:0"><b>Qué hacer:</b> ${esc(p.queHacer)}</p>
</div>`
  );
  const html = `<div style="font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:1.5;color:#0f172a;max-width:600px">
<h2 style="font-size:18px;margin:0 0 10px;color:${color}">${esc(titulo)}</h2>
${intro ? `<p style="margin:0 0 12px">${esc(intro)}</p>` : ""}
${bloques.join("\n")}
<p style="margin:18px 0"><a href="${esc(o.url)}" style="background:#4f46e5;color:#ffffff;text-decoration:none;padding:10px 18px;border-radius:8px;display:inline-block;font-weight:bold">Abrir Parámetros</a></p>
<p style="font-size:12px;color:#64748b">${esc(pie)}<br>Gestivo · Transportes La Carolina</p>
</div>`;
  return { asunto: `${marca}Gestivo · Sincronización: ${titulo}`.slice(0, 200), texto, html };
}

/** Separa y valida lo que se escribió en la caja. Acepta comas, punto y coma, espacios o renglones. */
export function leerCorreos(texto: string): { correos: string[]; malos: string[] } {
  const partes = [...new Set(texto.split(/[,;\s]+/).map((x) => x.trim().toLowerCase()).filter(Boolean))];
  const valido = (x: string) => /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(x);
  return { correos: partes.filter(valido), malos: partes.filter((x) => !valido(x)) };
}
