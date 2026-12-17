/**
 * Lectura de las novedades de la operación (Operativo › Novedades). Solo servidor.
 * Sin la migración 20261130205244 las tablas no existen: se devuelve el error
 * para que la pantalla lo diga en vez de caerse.
 */
import { createAdminClient } from "@/lib/supabase/admin";
import { guardadoCompartido } from "@/lib/cache-compartido";
import { normalizarDireccion, type DireccionCo } from "@/lib/direccion-colombia";
import { rutasDistintas, type Novedad } from "./novedades-reglas";
import { leerEstado, leerFuentes } from "./novedades-verificacion";
import { faltaDireccionGoogle, leerDireccionGoogle } from "./novedades-direccion";

const restarDias = (f: string, dias: number) => new Date(Date.parse(`${f}T12:00:00Z`) - dias * 864e5).toISOString().slice(0, 10);

/**
 * Las rutas de GEMA (3-dic-2026): las de la última semana de programación y las de los
 * últimos días de despacho (ruta programada y reprogramada), en las copias que
 * sincroniza Gestivo. Son pocas (4 hoy) y cambian rara vez: se guardan una hora.
 * Si GEMA no responde se devuelve la lista vacía y la validación lo dice.
 */
async function leerRutasGema(hoy: string): Promise<string[]> {
  const db = createAdminClient();
  // Desde la última programación que haya (no desde hoy): si la sincronización con GEMA se
  // atrasa unos días, las rutas siguen saliendo.
  const [ultProg, ultDesp] = await Promise.all([
    db.from("programacion").select("fecha").lte("fecha", hoy).order("fecha", { ascending: false }).limit(1).maybeSingle(),
    db.from("historico_despacho").select("fecha_viaje").lte("fecha_viaje", hoy).order("fecha_viaje", { ascending: false }).limit(1).maybeSingle(),
  ]);
  const fProg = (ultProg.data?.fecha as string | undefined) ?? hoy;
  const fDesp = (ultDesp.data?.fecha_viaje as string | undefined) ?? hoy;
  const [prog, desp] = await Promise.all([
    db.from("programacion").select("ruta").gte("fecha", restarDias(fProg, 7)).lte("fecha", fProg).limit(1000),
    db.from("historico_despacho").select("ruta_programada, ruta_reprogramada").gte("fecha_viaje", restarDias(fDesp, 2)).lte("fecha_viaje", fDesp).limit(1000),
  ]);
  if (prog.error && desp.error) throw new Error(`rutas de GEMA: ${prog.error.message}`);
  return rutasDistintas([
    ...(prog.data ?? []).map((r) => r.ruta as string | null),
    ...(desp.data ?? []).flatMap((r) => [r.ruta_programada as string | null, r.ruta_reprogramada as string | null]),
  ]);
}

const rutasGemaGuardadas = guardadoCompartido(leerRutasGema, "operativo-rutas-gema", 3600);

export async function getRutasGema(hoy: string): Promise<string[]> {
  return rutasGemaGuardadas(hoy).catch(() => []);
}

export const MIGRACIONES_NOVEDADES =
  "Falta aplicar las migraciones de las novedades de la operación (20261130205244 y 20261203193103, la de la dirección y la ciudad).";

const COLUMNAS = "id, fecha, categoria, lugar, rutas, ciudad, direccion_dian, direccion, creado_por_email, created_at, anulada_at, anulada_por_email, anulada_motivo, operativo_novedades_detalles(id, hora, detalle, creado_por_email, created_at)";
const COLUMNAS_VERIFICACION = ", verificacion_estado, verificacion_fuentes, verificacion_resumen, verificada_at, verificada_por_email";

/** El error es porque faltan las columnas de la verificación en la web (migración 20261204171301). */
export function faltaVerificacion(msg: string): boolean {
  return /verificacion_|verificada_/.test(msg) && /(does not exist|schema cache|Could not find)/i.test(msg);
}

export const MIGRACION_VERIFICACION = "Falta aplicar la migración 20261204171301 (verificación de las novedades en la web).";

export async function getNovedades(
  desde: string,
  hasta: string,
  opciones: { incluirAnuladas?: boolean } = {}
): Promise<{
  novedades: (Novedad & { anulada: { at: string; por: string | null; motivo: string | null } | null })[];
  error: string | null;
  /** Sin la migración de la verificación: la lista sale igual, sin verificar. */
  sinVerificacion: boolean;
  /** Sin la migración 20261217153257: la lista sale igual, sin la dirección verificada en Google. */
  sinDireccionGoogle: boolean;
}> {
  const db = createAdminClient();
  const consultar = (columnas: string) => {
    let q = db.from("operativo_novedades").select(columnas).gte("fecha", desde).lte("fecha", hasta).order("fecha", { ascending: false }).limit(2000);
    if (!opciones.incluirAnuladas) q = q.is("anulada_at", null);
    return q;
  };
  let sinVerificacion = false;
  let sinDireccionGoogle = false;
  const columnas = () => COLUMNAS + (sinVerificacion ? "" : COLUMNAS_VERIFICACION) + (sinDireccionGoogle ? "" : ", direccion_google");
  let { data, error } = await consultar(columnas());
  // Cada migración que falte quita sus columnas y se vuelve a leer (a lo sumo dos veces más).
  for (let i = 0; i < 2 && error; i++) {
    if (!sinDireccionGoogle && faltaDireccionGoogle(error.message)) sinDireccionGoogle = true;
    else if (!sinVerificacion && faltaVerificacion(error.message)) sinVerificacion = true;
    else break;
    ({ data, error } = await consultar(columnas()));
  }
  if (error) {
    const falta = /operativo_novedades/.test(error.message) && /(does not exist|schema cache|Could not find)/i.test(error.message);
    return { novedades: [], error: falta ? MIGRACIONES_NOVEDADES : error.message, sinVerificacion, sinDireccionGoogle };
  }
  const filas = (data ?? []) as unknown as Record<string, unknown>[];
  return {
    error: null,
    sinVerificacion,
    sinDireccionGoogle,
    novedades: filas.map((f) => ({
      id: f.id as string,
      fecha: f.fecha as string,
      categoria: f.categoria as string,
      lugar: (f.lugar as string | null) ?? null,
      rutas: (f.rutas as string | null) ?? null,
      ciudad: (f.ciudad as string | null) ?? null,
      direccionDian: (f.direccion_dian as string | null) ?? null,
      direccion: f.direccion ? normalizarDireccion(f.direccion as Partial<DireccionCo>) : null,
      autor: (f.creado_por_email as string | null) ?? null,
      creadoAt: f.created_at as string,
      anulada: f.anulada_at ? { at: f.anulada_at as string, por: (f.anulada_por_email as string | null) ?? null, motivo: (f.anulada_motivo as string | null) ?? null } : null,
      verificacion: leerEstado(f.verificacion_estado)
        ? {
            estado: leerEstado(f.verificacion_estado)!,
            fuentes: leerFuentes(f.verificacion_fuentes),
            resumen: (f.verificacion_resumen as string | null) ?? null,
            at: (f.verificada_at as string | null) ?? "",
            por: (f.verificada_por_email as string | null) ?? null,
          }
        : null,
      direccionGoogle: leerDireccionGoogle(f.direccion_google),
      detalles: ((f.operativo_novedades_detalles as Record<string, unknown>[] | null) ?? []).map((d) => ({
        id: d.id as string,
        hora: String(d.hora ?? "").slice(0, 5),
        detalle: d.detalle as string,
        autor: (d.creado_por_email as string | null) ?? null,
        creadoAt: d.created_at as string,
      })),
    })),
  };
}
