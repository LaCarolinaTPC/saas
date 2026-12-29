/**
 * Envía el aviso de los hitos por aprobar (reglas en aviso-aprobacion.ts). Solo
 * servidor. Lo llaman el cron de GEMA y «Evaluar ahora», después de evaluar: se
 * basa en lo que está por aprobar y sin avisar, así que un correo que no salió
 * se reintenta solo en la siguiente corrida. Al aprobar, avisa a quienes van en
 * copia (seguimiento del pago).
 */
import { createAdminClient } from "@/lib/supabase/admin";
import { enviarCorreo } from "@/lib/correo/enviar";
import { urlApp } from "@/lib/seleccion/notificaciones-servidor";
import { leerCorreos } from "@/lib/sincronizacion/aviso";
import {
  ACCION_AVISO, ACCION_AVISO_APROBADO, armarCorreoAprobacion, armarCorreoAprobado, CLAVE_CORREOS_APROBACION, CLAVE_CORREOS_COPIA,
  type HitoAprobado,
} from "./aviso-aprobacion";
import { bitacoraHitosLote } from "./servidor";

type Actor = { userId: string | null; userEmail: string | null };

export interface ResultadoAviso {
  /** Hitos incluidos en el correo (0: no había nada nuevo o no salió). */
  avisados: number;
  para: string[];
  copia?: string[];
  /** Por qué no salió, si había algo que avisar. */
  error?: string;
}

const COLS = "*, padrino_referidos!inner(nombre_padrino, nombre_referido, anulado_at)";
type Fila = Record<string, unknown>;
/** Días hacia atrás en que se reintenta el aviso de un aprobado: no avisa los de antes de existir esto. */
const DIAS_REINTENTO = 3;

/** Quién aprueba (`para`) y quién hace seguimiento (`copia`). Lanza si no se puede leer. */
export async function correosAprobacion(): Promise<{ para: string[]; copia: string[] }> {
  const { data, error } = await createAdminClient().from("app_settings").select("key, value").in("key", [CLAVE_CORREOS_APROBACION, CLAVE_CORREOS_COPIA]);
  if (error) throw new Error(`leer los correos de aprobación: ${error.message}`);
  const de = (k: string) => leerCorreos((data?.find((x) => x.key === k)?.value as string | null | undefined) ?? "").correos;
  const para = de(CLAVE_CORREOS_APROBACION);
  return { para, copia: de(CLAVE_CORREOS_COPIA) };
}

/** Los que no tienen ese evento en la bitácora. */
async function sinAvisar(filas: Fila[], accion: string): Promise<Fila[]> {
  const avisados = new Set<string>();
  for (let i = 0; i < filas.length; i += 100) {
    const { data, error } = await createAdminClient()
      .from("padrino_eventos")
      .select("hito_id")
      .eq("accion", accion)
      .in("hito_id", filas.slice(i, i + 100).map((h) => h.id as string));
    if (error) throw new Error(error.message);
    for (const x of data ?? []) avisados.add(x.hito_id as string);
  }
  return filas.filter((h) => !avisados.has(h.id as string));
}

function aHito(h: Fila): HitoAprobado {
  const ref = (Array.isArray(h.padrino_referidos) ? h.padrino_referidos[0] : h.padrino_referidos) as { nombre_padrino: string | null; nombre_referido: string | null };
  return {
    id: h.id as string,
    descripcion: h.descripcion as string,
    valor: Number(h.valor),
    fechaCausacion: h.fecha_causacion as string,
    beneficiario: h.beneficiario === "referido" ? "referido" : "padrino",
    padrino: ref.nombre_padrino,
    referido: ref.nombre_referido,
    aprobadoPor: h.aprobado_por_email as string | null,
    aprobadoAt: h.aprobado_at as string | null,
    observacion: h.observacion_aprobacion as string | null,
  };
}

const opciones = () => ({ base: urlApp(), desarrollo: process.env.GESTIVO_ENTORNO?.trim().toLowerCase() === "desarrollo" });

async function anotar(filas: Fila[], accion: string, detalle: Record<string, unknown>, actor: Actor) {
  await bitacoraHitosLote(filas.map((h) => ({ referidoId: h.referido_id as string, hitoId: h.id as string })), accion, detalle, actor);
}

function fallo(que: string, e: unknown): ResultadoAviso {
  const error = e instanceof Error ? e.message : String(e);
  console.error(`[padrino] aviso de hitos ${que}:`, error);
  return { avisados: 0, para: [], error };
}

/** `reenviar`: todos los que están por aprobar, aunque ya se hayan avisado. Nunca lanza. */
export async function avisarHitosPorAprobar(actor: Actor, o: { reenviar?: boolean } = {}): Promise<ResultadoAviso> {
  try {
    const { data, error } = await createAdminClient()
      .from("padrino_hitos")
      .select(COLS)
      .eq("estado", "por_aprobar")
      .is("padrino_referidos.anulado_at", null)
      .order("fecha_causacion");
    if (error) throw new Error(error.message);
    const filas = o.reenviar ? ((data ?? []) as Fila[]) : await sinAvisar((data ?? []) as Fila[], ACCION_AVISO);
    if (!filas.length) return { avisados: 0, para: [] };
    const c = await correosAprobacion();
    if (!c.para.length) return { avisados: 0, para: [], error: "No hay correos configurados (Hitos y pagos › Avisos por correo)." };
    const copia = c.copia.filter((x) => !c.para.includes(x));
    const r = await enviarCorreo({ para: c.para, copia, ...armarCorreoAprobacion(filas.map(aHito), opciones()) });
    if (!r.ok) throw new Error(r.error);
    await anotar(filas, ACCION_AVISO, { para: c.para, copia }, actor);
    return { avisados: filas.length, para: c.para, copia };
  } catch (e) {
    return fallo("por aprobar", e);
  }
}

/**
 * Avisa a quienes van en copia que se aprobó, para que sigan el pago. Con
 * `hitoId`, el que se acaba de aprobar; sin él (cron), los de los últimos días
 * que siguen sin pagar y cuyo aviso no salió. Nunca lanza.
 */
export async function avisarHitosAprobados(actor: Actor, hitoId?: string): Promise<ResultadoAviso> {
  try {
    const { copia } = await correosAprobacion();
    if (!copia.length) return { avisados: 0, para: [] };
    let q = createAdminClient()
      .from("padrino_hitos")
      .select(COLS)
      .eq("estado", "aprobado")
      .is("padrino_referidos.anulado_at", null)
      .gte("aprobado_at", new Date(Date.now() - DIAS_REINTENTO * 86_400_000).toISOString())
      .order("aprobado_at");
    if (hitoId) q = q.eq("id", hitoId);
    const { data, error } = await q;
    if (error) throw new Error(error.message);
    const filas = await sinAvisar((data ?? []) as Fila[], ACCION_AVISO_APROBADO);
    if (!filas.length) return { avisados: 0, para: [] };
    const r = await enviarCorreo({ para: copia, ...armarCorreoAprobado(filas.map(aHito), opciones()) });
    if (!r.ok) throw new Error(r.error);
    await anotar(filas, ACCION_AVISO_APROBADO, { para: copia }, actor);
    return { avisados: filas.length, para: copia };
  } catch (e) {
    return fallo("aprobados", e);
  }
}
