/**
 * Correo a quien aprueba los pagos del Plan Padrino (pedido de Gestión Humana,
 * 29-dic-2026): cada hito que queda «por aprobar» se avisa una vez, con un
 * enlace que abre su aprobación. PURO.
 *
 * El enlace NO aprueba por sí solo: los filtros de correo abren los enlaces, y
 * cualquiera con el correo reenviado podría aprobar un pago. Se aprueba en
 * Gestivo, con la sesión y el permiso de siempre.
 */
import { estadoHito } from "./hitos";

export const CLAVE_CORREOS_APROBACION = "padrino_aprobacion_correos";
/** En copia del aviso, y a quienes se les avisa cuando el pago se aprueba (seguimiento del pago). */
export const CLAVE_CORREOS_COPIA = "padrino_aprobacion_copia";
/** Acción de la bitácora: ya se avisó que ese hito se aprobó. */
export const ACCION_AVISO_APROBADO = "hito_aviso_aprobado";
/** Acción de la bitácora (padrino_eventos) que dice que ese hito ya se avisó. */
export const ACCION_AVISO = "hito_aviso_aprobacion";
export const RUTA_HITOS = "/candidatos/plan-padrino/hitos";

export interface HitoAviso {
  id: string;
  descripcion: string;
  valor: number;
  fechaCausacion: string;
  beneficiario: "padrino" | "referido";
  padrino: string | null;
  referido: string | null;
}

export const enlaceHito = (base: string, id: string) => `${base}${RUTA_HITOS}?hito=${encodeURIComponent(id)}`;

/** Los pagos aprobados que faltan por pagar. */
export const enlacePorPagar = (base: string) => `${base}${RUTA_HITOS}?vista=aprobado`;

/** El id de un hito tal como viene en la dirección, o null si no tiene forma de id. */
export const idDeHito = (v: string | null | undefined) => (v && /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(v) ? v : null);

/**
 * A dónde volver después de iniciar sesión, si la dirección es un enlace de
 * estos correos; null si no. Solo arma esas rutas internas.
 */
export function retornoDeAviso(pathname: string, params: URLSearchParams): string | null {
  if (pathname !== RUTA_HITOS) return null;
  const id = idDeHito(params.get("hito"));
  if (id) return enlaceHito("", id);
  return params.get("vista") === "aprobado" ? enlacePorPagar("") : null;
}

/** Por qué el hito del enlace no se puede decidir ya; null si se puede. */
export function motivoNoSeDecide(
  h: { estado: string; aprobado_por_email: string | null; referido: { created_by: string | null } } | null,
  o: { puedeAprobar: boolean; usuarioId: string | null }
): string | null {
  if (!h) return "El pago de este enlace no existe, su registro se anuló o es uno que usted no puede gestionar.";
  if (h.estado !== "por_aprobar") {
    const quien = h.aprobado_por_email ? ` (${h.aprobado_por_email})` : "";
    return `El pago de este enlace ya no está por aprobar: quedó «${estadoHito(h.estado)?.label ?? h.estado}»${quien}.`;
  }
  if (!o.puedeAprobar) return "Su usuario no tiene permiso para aprobar pagos del Plan Padrino.";
  if (o.usuarioId && h.referido.created_by === o.usuarioId) return "Usted registró este referido: el pago lo aprueba otra persona.";
  return null;
}

const pesos = (v: number) => `$${Math.round(v).toLocaleString("es-CO")}`;
const fecha = (f: string) => f.slice(0, 10).split("-").reverse().join("/");
const titulo = (h: HitoAviso) => `${pesos(h.valor)} para ${(h.beneficiario === "referido" ? h.referido : h.padrino) ?? "sin nombre"} (${h.beneficiario})`;
const esc = (s: string) => s.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");

export function armarCorreoAprobacion(hitos: HitoAviso[], o: { base: string; desarrollo?: boolean }): { asunto: string; texto: string; html: string } {
  const total = pesos(hitos.reduce((s, h) => s + h.valor, 0));
  const que = hitos.length === 1 ? "1 pago pendiente por aprobar" : `${hitos.length} pagos pendientes por aprobar`;
  const filas = hitos.map((h) => ({
    titulo: titulo(h),
    detalle: `Padrino: ${h.padrino ?? "—"} · Referido: ${h.referido ?? "—"} · ${h.descripcion} · Se causó el ${fecha(h.fechaCausacion)}`,
    enlace: enlaceHito(o.base, h.id),
  }));
  const intro = `Plan Padrino tiene ${que}, por ${total} en total.`;
  const pie = "Si Gestivo le pide iniciar sesión, al entrar abre la misma aprobación. Aviso automático de Gestivo (Plan Padrino).";
  const tarjetas = filas.map(
    (f) => `<div style="border:1px solid #e2e8f0;border-radius:8px;padding:14px 16px;margin:0 0 12px">
<p style="margin:0 0 4px"><b>${esc(f.titulo)}</b></p>
<p style="margin:0 0 12px;color:#475569;font-size:14px">${esc(f.detalle)}</p>
<a href="${esc(f.enlace)}" style="background:#4f46e5;color:#ffffff;text-decoration:none;padding:10px 18px;border-radius:8px;display:inline-block;font-weight:bold">Revisar y aprobar</a>
</div>`
  );
  return {
    asunto: `${o.desarrollo ? "[Desarrollo] " : ""}Plan Padrino: ${que} (${total})`,
    texto: [intro, ...filas.map((f) => `\n${f.titulo}\n${f.detalle}\nRevisar y aprobar: ${f.enlace}`), `\n${pie}`].join("\n"),
    html: `<div style="font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:1.5;color:#0f172a;max-width:600px">
<p>${esc(intro)}</p>
${tarjetas.join("\n")}
<p style="font-size:12px;color:#64748b">${esc(pie)}</p>
</div>`,
  };
}

export interface HitoAprobado extends HitoAviso {
  aprobadoPor: string | null;
  aprobadoAt: string | null;
  observacion: string | null;
}

/** Para quien hace seguimiento: ya se aprobó, falta que se pague. */
export function armarCorreoAprobado(hitos: HitoAprobado[], o: { base: string; desarrollo?: boolean }): { asunto: string; texto: string; html: string } {
  const total = pesos(hitos.reduce((s, h) => s + h.valor, 0));
  const que = hitos.length === 1 ? "1 pago aprobado" : `${hitos.length} pagos aprobados`;
  const cuando = (f: string) => new Date(f).toLocaleString("es-CO", { timeZone: "America/Bogota", day: "2-digit", month: "2-digit", year: "numeric", hour: "numeric", minute: "2-digit" });
  const filas = hitos.map((h) => ({
    titulo: titulo(h),
    detalle: `Padrino: ${h.padrino ?? "—"} · Referido: ${h.referido ?? "—"} · ${h.descripcion} · Se causó el ${fecha(h.fechaCausacion)}`,
    aprobo: `Aprobó: ${h.aprobadoPor ?? "—"}${h.aprobadoAt ? `, ${cuando(h.aprobadoAt)}` : ""}${h.observacion ? ` · Observación: ${h.observacion}` : ""}`,
  }));
  const intro = `Plan Padrino tiene ${que}, por ${total} en total. Queda pendiente el pago.`;
  const pie = "Al pagarse, se marca como pagado en Gestivo y sale de esa lista. Aviso automático de Gestivo (Plan Padrino).";
  const enlace = enlacePorPagar(o.base);
  return {
    asunto: `${o.desarrollo ? "[Desarrollo] " : ""}Plan Padrino: ${que}, pendiente de pago (${total})`,
    texto: [intro, ...filas.map((f) => `\n${f.titulo}\n${f.detalle}\n${f.aprobo}`), `\nVer los aprobados por pagar: ${enlace}`, `\n${pie}`].join("\n"),
    html: `<div style="font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:1.5;color:#0f172a;max-width:600px">
<p>${esc(intro)}</p>
${filas
  .map(
    (f) => `<div style="border:1px solid #e2e8f0;border-radius:8px;padding:14px 16px;margin:0 0 12px">
<p style="margin:0 0 4px"><b>${esc(f.titulo)}</b></p>
<p style="margin:0 0 4px;color:#475569;font-size:14px">${esc(f.detalle)}</p>
<p style="margin:0;color:#047857;font-size:14px">${esc(f.aprobo)}</p>
</div>`
  )
  .join("\n")}
<p><a href="${esc(enlace)}" style="background:#4f46e5;color:#ffffff;text-decoration:none;padding:10px 18px;border-radius:8px;display:inline-block;font-weight:bold">Ver los aprobados por pagar</a></p>
<p style="font-size:12px;color:#64748b">${esc(pie)}</p>
</div>`,
  };
}
