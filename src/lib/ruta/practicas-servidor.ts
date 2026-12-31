/**
 * Gestivo Ruta: las prácticas de los aspirantes y de los conductores. La tableta
 * las sube al volver al wifi (`POST /api/ruta/practicas`). Las del aspirante se
 * ven en Reconocimiento y en su ficha; las del conductor, en Tabletas y en la
 * suya. Solo servidor; quien llama revisa los permisos.
 *
 * Tabla `ruta_practicas` y bucket privado `ruta-recorridos` (migraciones
 * 20261231212103 y gestivo_ruta_practicas_de_los_conductores).
 */
import { createAdminClient } from "@/lib/supabase/admin";
import type { Coord } from "@/lib/operativo/rutas-kml-reglas";
import type { PuntoPaquete } from "./paquete";
import { corteRecorridos, type AspiranteLista, type Practica, type Quien } from "./practica-reglas";
import { leerPaquete } from "./publicadas-servidor";
import { decodificarRecorrido } from "./recorrido";
import { caminoDeSalida, type CualSalida, type PracticaSalidas } from "./salidas-reglas";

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

/** De quién queda en la base; null si ya no existe. La cédula del conductor sale de su préstamo. */
async function duenoDe(p: Quien): Promise<{ proceso_id: string } | { cedula: string; prestamo_id: string } | null> {
  const db = createAdminClient();
  if (p.procesoId != null) {
    const { data, error } = await db.from("procesos_contratacion").select("id").eq("id", p.procesoId).maybeSingle();
    if (error) throw new Error(`procesos_contratacion: ${error.message}`);
    return data && { proceso_id: p.procesoId };
  }
  const cedula = await cedulaDePrestamo(p.prestamoId);
  return cedula == null ? null : { cedula, prestamo_id: p.prestamoId };
}
/** Null si no existe o no se le entregó a un conductor. */
async function cedulaDePrestamo(id: string): Promise<string | null> {
  const { data, error } = await createAdminClient().from("ruta_prestamos").select("cedula").eq("id", id).eq("persona_tipo", "conductor").maybeSingle();
  if (error) throw new Error(`ruta_prestamos: ${error.message}`);
  return (data?.cedula as string | null | undefined) ?? null;
}

/** «sin_persona»: borraron al candidato o el préstamo; la tableta ya no debe guardarla. */
export async function guardarPractica(equipoId: string, p: Practica, recorrido: Buffer | null): Promise<"guardada" | "sin_persona"> {
  const db = createAdminClient();
  const dueno = await duenoDe(p);
  if (!dueno) return "sin_persona";
  const { data: ya, error: e1 } = await db.from("ruta_practicas").select("id").eq("id", p.id).maybeSingle();
  if (e1) throw new Error(`ruta_practicas: ${e1.message}`);
  if (ya) return "guardada";
  // Primero el archivo: una fila que lo nombra siempre lo tiene.
  const archivo = recorrido ? `${p.procesoId ?? `conductores/${p.prestamoId}`}/${p.id}.json.gz` : null;
  if (recorrido && archivo) {
    const s = await db.storage.from(BUCKET).upload(archivo, recorrido, { contentType: "application/gzip", upsert: true });
    if (s.error) throw new Error(`No se pudo guardar el recorrido: ${s.error.message}`);
  }
  const { error: e2 } = await db.from("ruta_practicas").insert({
    ...dueno, id: p.id, tableta_id: equipoId, ruta: p.ruta, version: p.version, modo: p.modo, inicio: p.inicio, fin: p.fin, porcentaje: p.porcentaje, termino: p.termino,
    distancia_m: p.distanciaM, hora_despacho: p.hora, llovia: p.llovia, puntos: p.puntos, tramos: p.tramos, salidas: p.salidas, recorrido_archivo: archivo, recorrido_tamano: recorrido?.length ?? null,
    app_version: p.app,
  });
  // 23505: el mismo envío llegó dos veces a la vez.
  if (e2 && e2.code !== "23505") throw new Error(`ruta_practicas: ${e2.message}`);
  return "guardada";
}

// ── Desde Gestivo ──

/** De quién se quieren ver: el préstamo muestra todas las de ese conductor. */
export type DeQuien = { procesoId: string } | { cedula: string } | { prestamoId: string };
export type PracticaVista = Omit<Practica, "procesoId" | "prestamoId" | "app"> & { tieneRecorrido: boolean; /** Lo borró la limpieza por antigüedad. */ recorridoBorrado: boolean; equipo: string | null };

/** Sin la migración no hay prácticas: la pantalla sigue sirviendo. */
const sinMigracion = (e: { code?: string }) => ["42P01", "42703", "PGRST205"].includes(e.code ?? "");

export async function hayPracticasDeConductor(cedula: string): Promise<boolean> {
  const { data, error } = await createAdminClient().from("ruta_practicas").select("id").eq("cedula", cedula).limit(1);
  if (error && !sinMigracion(error)) throw new Error(`ruta_practicas: ${error.message}`);
  return Boolean(data?.length);
}
/** Null si no existe. */
export async function esDeConductor(practicaId: string): Promise<boolean | null> {
  const { data, error } = await createAdminClient().from("ruta_practicas").select("proceso_id").eq("id", practicaId).maybeSingle();
  if (error) throw new Error(`ruta_practicas: ${error.message}`);
  return data && data.proceso_id == null;
}

export async function practicasDe(q: DeQuien): Promise<PracticaVista[]> {
  const [columna, valor] = "procesoId" in q ? ["proceso_id", q.procesoId] : ["cedula", "cedula" in q ? q.cedula : await cedulaDePrestamo(q.prestamoId)];
  if (!valor) return [];
  const { data, error } = await createAdminClient()
    .from("ruta_practicas")
    .select("id, ruta, version, modo, inicio, fin, porcentaje, termino, distancia_m, hora_despacho, llovia, puntos, tramos, salidas, recorrido_archivo, recorrido_tamano, ruta_tabletas(numero, nombre)")
    .eq(columna, valor).order("inicio", { ascending: false }).limit(100);
  if (error) {
    if (sinMigracion(error)) return [];
    throw new Error(`ruta_practicas: ${error.message}`);
  }
  return data.map((x) => {
    const t = x.ruta_tabletas as unknown as { numero: number; nombre: string } | null;
    return {
      id: x.id, ruta: x.ruta, version: x.version, modo: x.modo, inicio: x.inicio, fin: x.fin, porcentaje: x.porcentaje, termino: x.termino, distanciaM: x.distancia_m, hora: x.hora_despacho,
      llovia: x.llovia, puntos: x.puntos, tramos: x.tramos, salidas: x.salidas, tieneRecorrido: x.recorrido_archivo != null,
      recorridoBorrado: x.recorrido_archivo == null && x.recorrido_tamano != null, equipo: t ? `${t.numero}. ${t.nombre}` : null,
    };
  });
}

// ── Dónde se salen ──

/** Las prácticas en la calle de una ruta, sin decir de quién. Las 500 más nuevas. */
export async function practicasDeRuta(ruta: string): Promise<PracticaSalidas[]> {
  const { data, error } = await createAdminClient()
    .from("ruta_practicas").select("id, proceso_id, cedula, inicio, porcentaje, salidas, recorrido_archivo")
    .eq("ruta", ruta).eq("modo", "calle").order("inicio", { ascending: false }).limit(500);
  if (error) {
    if (sinMigracion(error)) return [];
    throw new Error(`ruta_practicas: ${error.message}`);
  }
  const numeros = new Map<string, number>();
  const numero = (quien: string) => numeros.get(quien) ?? numeros.set(quien, numeros.size + 1).size;
  return data.map((x) => ({
    id: x.id, persona: numero(x.proceso_id ?? x.cedula), inicio: x.inicio, porcentaje: x.porcentaje, salidas: x.salidas, tieneRecorrido: x.recorrido_archivo != null,
  }));
}

/** Bajar un recorrido por salida: con estos se ve bien por dónde se van. */
const CAMINOS_MAX = 20;
/** Por dónde se fueron en esas salidas. Un recorrido que no se puede leer se salta. */
export async function caminosDeSalidas(ruta: string, cuales: CualSalida[]): Promise<Coord[][]> {
  const db = createAdminClient();
  const pedidas = cuales.slice(0, CAMINOS_MAX);
  const { data, error } = await db.from("ruta_practicas").select("id, recorrido_archivo").eq("ruta", ruta).in("id", [...new Set(pedidas.map((x) => x.practicaId))]).not("recorrido_archivo", "is", null);
  if (error) throw new Error(`ruta_practicas: ${error.message}`);
  const caminos = await Promise.all(
    data.map(async (p) => {
      try {
        const r = await db.storage.from(BUCKET).download(p.recorrido_archivo as string);
        if (r.error) throw r.error;
        const puntos = await decodificarRecorrido(new Uint8Array(await r.data.arrayBuffer()));
        return pedidas.filter((x) => x.practicaId === p.id).map((x) => caminoDeSalida(puntos, x.hora));
      } catch (e) {
        console.error("[ruta] recorrido", p.id, e);
        return [];
      }
    })
  );
  return caminos.flat().filter((c) => c != null);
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

// ── Limpieza ──

const LOTE = 100;
const LOTES_MAX = 20;
/**
 * Borra los recorridos de más de seis meses; la fila y su resumen quedan, con el
 * tamaño que tenía. Primero el archivo: si algo falla, la fila lo sigue nombrando
 * y la corrida siguiente lo repite. Devuelve cuántos borró.
 */
export async function limpiarRecorridosViejos(ahora = Date.now()): Promise<number> {
  const db = createAdminClient();
  const corte = corteRecorridos(ahora);
  let borrados = 0;
  for (let i = 0; i < LOTES_MAX; i++) {
    const { data, error } = await db.from("ruta_practicas").select("id, recorrido_archivo").lt("inicio", corte).not("recorrido_archivo", "is", null).order("inicio").limit(LOTE);
    if (error) {
      if (sinMigracion(error)) return borrados;
      throw new Error(`ruta_practicas: ${error.message}`);
    }
    if (!data.length) break;
    const s = await db.storage.from(BUCKET).remove(data.map((x) => x.recorrido_archivo as string));
    if (s.error) throw new Error(`No se pudieron borrar los recorridos: ${s.error.message}`);
    const { error: e2 } = await db.from("ruta_practicas").update({ recorrido_archivo: null }).in("id", data.map((x) => x.id));
    if (e2) throw new Error(`ruta_practicas: ${e2.message}`);
    borrados += data.length;
  }
  return borrados;
}
