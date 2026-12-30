/**
 * Gestivo Ruta: la lista del menú «Guía de rutas» (/guia-rutas), con el avance
 * de la guía de cada ruta. Solo servidor.
 */
import { createAdminClient } from "@/lib/supabase/admin";
import type { FichaDificultad, Nivel } from "./dificultad-reglas";

/** Una ruta en la lista del menú «Guía de rutas». */
export interface ResumenGuia {
  ruta: string;
  /** Trazado vigente; null si la ruta no lo tiene (no se puede armar la guía). */
  trazado: { version: number; longitudKm: number } | null;
  puntos: number;
  confirmados: number;
  /** Puntos que ya tienen al menos una foto. */
  conFoto: number;
  estado: string | null;
  actualizada: string | null;
  /** Versión que baja la tableta; null si no se ha publicado. */
  publicada: number | null;
  /** De la versión publicada. */
  nivel: Nivel | null;
}

/**
 * Las rutas con trazado vigente y las que ya tienen guía, con el avance de
 * cada una. Cinco consultas, sin importar cuántas rutas haya.
 */
export async function listarGuias(): Promise<ResumenGuia[]> {
  const db = createAdminClient();
  const [kml, guias, puntos, fotos, publicaciones] = await Promise.all([
    db.from("operativo_rutas_kml").select("ruta, version, longitud_km").eq("vigente", true),
    db.from("ruta_guias").select("ruta, estado, updated_at, dificultad"),
    db.from("ruta_puntos_marcacion").select("id, ruta, confirmado"),
    db.from("ruta_fotos").select("punto_id").eq("estado", "activa").not("punto_id", "is", null),
    // Tiene su propia migración: si falta, la lista sigue sirviendo.
    db.from("ruta_publicaciones").select("ruta, version").eq("vigente", true),
  ]);
  for (const r of [kml, guias, puntos, fotos]) if (r.error) throw new Error(r.error.message);

  const porRuta = new Map<string, ResumenGuia>();
  const de = (ruta: string) => {
    let r = porRuta.get(ruta);
    if (!r) {
      r = { ruta, trazado: null, puntos: 0, confirmados: 0, conFoto: 0, estado: null, actualizada: null, publicada: null, nivel: null };
      porRuta.set(ruta, r);
    }
    return r;
  };
  for (const k of kml.data ?? []) de(k.ruta).trazado = { version: k.version, longitudKm: Number(k.longitud_km) };
  for (const g of guias.data ?? []) Object.assign(de(g.ruta), { estado: g.estado, actualizada: g.updated_at, nivel: (g.dificultad as FichaDificultad | null)?.nivel ?? null });
  for (const p of publicaciones.data ?? []) de(p.ruta).publicada = p.version;
  const conFoto = new Set((fotos.data ?? []).map((f) => f.punto_id as string));
  for (const p of puntos.data ?? []) {
    const r = de(p.ruta);
    r.puntos++;
    if (p.confirmado) r.confirmados++;
    if (conFoto.has(p.id)) r.conFoto++;
  }
  return [...porRuta.values()].sort((a, b) => a.ruta.localeCompare(b.ruta, "es", { numeric: true }));
}
