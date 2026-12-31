/**
 * Gestivo Ruta: las prácticas de los aspirantes. La tableta las sube al volver
 * al wifi (`POST /api/ruta/practicas`) y se ven en Reconocimiento y en la
 * ficha. Solo servidor; quien llama revisa los permisos.
 *
 * Tabla `ruta_practicas` y bucket privado `ruta-recorridos` (migración 20261231212103).
 */
import { createAdminClient } from "@/lib/supabase/admin";
import type { Coord } from "@/lib/operativo/rutas-kml-reglas";
import type { PuntoPaquete } from "./paquete";
import type { AspiranteLista, Practica } from "./practica-reglas";
import { leerPaquete } from "./publicadas-servidor";

const BUCKET = "ruta-recorridos";
const URL_FIRMADA_SEG = 10 * 60;
/** Las mismas etapas de la pantalla de Reconocimiento (reconocimiento-servidor.ts). */
const ETAPAS = ["en_examenes", "en_examenes_fase2", "reconocimiento_ruta"];

/** Los que están aprendiendo rutas: nombre y proceso, nada más. */
export async function aspirantesParaEquipo(): Promise<AspiranteLista[]> {
  const { data, error } = await createAdminClient()
    .from("procesos_contratacion").select("id, nombre, origen, reingreso, reconocimiento_estado").in("estado", ETAPAS).order("nombre").limit(300);
  if (error) throw new Error(`procesos_contratacion: ${error.message}`);
  return data
    .filter((p) => p.reingreso !== true && p.origen !== "chat_prueba" && p.reconocimiento_estado !== "finalizado" && p.nombre)
    .map((p) => ({ procesoId: p.id as string, nombre: p.nombre as string }));
}

/** «sin_proceso»: borraron al candidato; la tableta ya no debe guardarla. */
export async function guardarPractica(equipoId: string, p: Practica, recorrido: Buffer | null): Promise<"guardada" | "sin_proceso"> {
  const db = createAdminClient();
  const { data: proceso, error } = await db.from("procesos_contratacion").select("id").eq("id", p.procesoId).maybeSingle();
  if (error) throw new Error(`procesos_contratacion: ${error.message}`);
  if (!proceso) return "sin_proceso";
  const { data: ya, error: e1 } = await db.from("ruta_practicas").select("id").eq("id", p.id).maybeSingle();
  if (e1) throw new Error(`ruta_practicas: ${e1.message}`);
  if (ya) return "guardada";
  // Primero el archivo: una fila que lo nombra siempre lo tiene.
  const archivo = recorrido ? `${p.procesoId}/${p.id}.json.gz` : null;
  if (recorrido && archivo) {
    const s = await db.storage.from(BUCKET).upload(archivo, recorrido, { contentType: "application/gzip", upsert: true });
    if (s.error) throw new Error(`No se pudo guardar el recorrido: ${s.error.message}`);
  }
  const { error: e2 } = await db.from("ruta_practicas").insert({
    id: p.id, tableta_id: equipoId, proceso_id: p.procesoId, ruta: p.ruta, version: p.version, modo: p.modo, inicio: p.inicio, fin: p.fin, porcentaje: p.porcentaje, termino: p.termino,
    distancia_m: p.distanciaM, hora_despacho: p.hora, llovia: p.llovia, puntos: p.puntos, tramos: p.tramos, salidas: p.salidas, recorrido_archivo: archivo, recorrido_tamano: recorrido?.length ?? null,
    app_version: p.app,
  });
  // 23505: el mismo envío llegó dos veces a la vez.
  if (e2 && e2.code !== "23505") throw new Error(`ruta_practicas: ${e2.message}`);
  return "guardada";
}

// ── Desde Gestivo ──

export type PracticaVista = Omit<Practica, "procesoId" | "app"> & { tieneRecorrido: boolean; equipo: string | null };

export async function practicasDeProceso(procesoId: string): Promise<PracticaVista[]> {
  const { data, error } = await createAdminClient()
    .from("ruta_practicas")
    .select("id, ruta, version, modo, inicio, fin, porcentaje, termino, distancia_m, hora_despacho, llovia, puntos, tramos, salidas, recorrido_archivo, ruta_tabletas(numero, nombre)")
    .eq("proceso_id", procesoId).order("inicio", { ascending: false }).limit(100);
  // Sin la migración no hay prácticas: la pantalla sigue sirviendo.
  if (error) {
    if (error.code === "42P01" || error.code === "PGRST205") return [];
    throw new Error(`ruta_practicas: ${error.message}`);
  }
  return data.map((x) => {
    const t = x.ruta_tabletas as unknown as { numero: number; nombre: string } | null;
    return {
      id: x.id, ruta: x.ruta, version: x.version, modo: x.modo, inicio: x.inicio, fin: x.fin, porcentaje: x.porcentaje, termino: x.termino, distanciaM: x.distancia_m, hora: x.hora_despacho,
      llovia: x.llovia, puntos: x.puntos, tramos: x.tramos, salidas: x.salidas, tieneRecorrido: x.recorrido_archivo != null, equipo: t ? `${t.numero}. ${t.nombre}` : null,
    };
  });
}

export interface RecorridoVista {
  /** Archivo comprimido, por 10 minutos. */
  url: string;
  /** La ruta con la que practicó; null si esa versión ya no está. */
  ruta: { linea: Coord[]; puntos: PuntoPaquete[] } | null;
}

export async function recorridoDePractica(id: string): Promise<RecorridoVista | null> {
  const db = createAdminClient();
  const { data: p, error } = await db.from("ruta_practicas").select("ruta, version, recorrido_archivo").eq("id", id).maybeSingle();
  if (error) throw new Error(`ruta_practicas: ${error.message}`);
  if (!p?.recorrido_archivo) return null;
  const [firma, pub] = await Promise.all([
    db.storage.from(BUCKET).createSignedUrl(p.recorrido_archivo, URL_FIRMADA_SEG),
    db.from("ruta_publicaciones").select("archivo, sha256").eq("ruta", p.ruta).eq("version", p.version).maybeSingle(),
  ]);
  if (firma.error) throw new Error(`No se pudo abrir el recorrido: ${firma.error.message}`);
  const paquete = pub.data ? await leerPaquete(pub.data.archivo, pub.data.sha256).catch(() => null) : null;
  return { url: firma.data.signedUrl, ruta: paquete && { linea: paquete.linea, puntos: paquete.puntos } };
}

/** Los recorridos de un candidato que se va a borrar: las filas se van con él, los archivos no. */
export async function archivosDePracticas(procesoId: string): Promise<string[]> {
  const { data } = await createAdminClient().from("ruta_practicas").select("recorrido_archivo").eq("proceso_id", procesoId).not("recorrido_archivo", "is", null);
  return (data ?? []).map((x) => x.recorrido_archivo as string);
}
export async function borrarRecorridos(archivos: string[]): Promise<void> {
  if (!archivos.length) return;
  const { error } = await createAdminClient().storage.from(BUCKET).remove(archivos);
  if (error) console.error("[ruta] recorridos sin borrar:", archivos.length, error.message);
}
