/**
 * Lectura de las novedades de la operación (Operativo › Novedades). Solo servidor.
 * Sin la migración 20261130205244 las tablas no existen: se devuelve el error
 * para que la pantalla lo diga en vez de caerse.
 */
import { createAdminClient } from "@/lib/supabase/admin";
import type { Novedad } from "./novedades-reglas";

export async function getNovedades(
  desde: string,
  hasta: string,
  opciones: { incluirAnuladas?: boolean } = {}
): Promise<{ novedades: (Novedad & { anulada: { at: string; por: string | null; motivo: string | null } | null })[]; error: string | null }> {
  const db = createAdminClient();
  let consulta = db
    .from("operativo_novedades")
    .select("id, fecha, categoria, lugar, rutas, creado_por_email, created_at, anulada_at, anulada_por_email, anulada_motivo, operativo_novedades_detalles(id, hora, detalle, creado_por_email, created_at)")
    .gte("fecha", desde)
    .lte("fecha", hasta)
    .order("fecha", { ascending: false })
    .limit(2000);
  if (!opciones.incluirAnuladas) consulta = consulta.is("anulada_at", null);
  const { data, error } = await consulta;
  if (error) {
    const falta = /operativo_novedades/.test(error.message) && /(does not exist|schema cache|Could not find)/i.test(error.message);
    return { novedades: [], error: falta ? "Falta aplicar la migración de las novedades de la operación (20261130205244)." : error.message };
  }
  return {
    error: null,
    novedades: (data ?? []).map((f) => ({
      id: f.id as string,
      fecha: f.fecha as string,
      categoria: f.categoria as string,
      lugar: (f.lugar as string | null) ?? null,
      rutas: (f.rutas as string | null) ?? null,
      autor: (f.creado_por_email as string | null) ?? null,
      creadoAt: f.created_at as string,
      anulada: f.anulada_at ? { at: f.anulada_at as string, por: (f.anulada_por_email as string | null) ?? null, motivo: (f.anulada_motivo as string | null) ?? null } : null,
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
