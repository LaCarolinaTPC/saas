/**
 * Gestivo Ruta: lee las rutas publicadas, para estudiarlas en el computador y
 * para la hoja de ruta. Solo servidor y solo lectura.
 */
import { createHash } from "crypto";
import { createAdminClient } from "@/lib/supabase/admin";
import { fichaDe, type FichaDificultad } from "./dificultad-reglas";
import { FORMATO_PAQUETE, type PaqueteRuta } from "./paquete";

export const BUCKET_PAQUETES = "ruta-paquetes";
const BUCKET = BUCKET_PAQUETES;
const URL_FIRMADA_SEG = 60 * 60;

export interface RutaPublicada {
  ruta: string;
  version: number;
  publicado_at: string;
  ficha: FichaDificultad;
}

export interface RutaParaEstudiar {
  paquete: PaqueteRuta;
  /** URL firmada de una hora de cada foto y grabación, por su id. */
  urls: Record<string, string>;
  /** La red de calles, para los mapas de la hoja. */
  redUrl: string;
}

export async function leerPaquete(archivo: string, sha256: string): Promise<PaqueteRuta> {
  const { data, error } = await createAdminClient().storage.from(BUCKET).download(archivo);
  if (error || !data) throw new Error(`No se pudo leer la ruta publicada: ${error?.message ?? "vacía"}`);
  const b = Buffer.from(await data.arrayBuffer());
  if (createHash("sha256").update(b).digest("hex") !== sha256) throw new Error("El archivo de la ruta está dañado: publíquela de nuevo.");
  const p = JSON.parse(b.toString()) as PaqueteRuta;
  if (p.formato !== FORMATO_PAQUETE) throw new Error("La ruta se publicó con otra versión de Gestivo: publíquela de nuevo.");
  return p;
}

export async function getRutasPublicadas(): Promise<RutaPublicada[]> {
  const db = createAdminClient();
  const [pub, guias] = await Promise.all([
    db.from("ruta_publicaciones").select("ruta, version, publicado_at, archivo, sha256").eq("vigente", true),
    db.from("ruta_guias").select("ruta, dificultad"),
  ]);
  if (pub.error) throw new Error(`ruta_publicaciones: ${pub.error.message}`);
  if (guias.error) throw new Error(`ruta_guias: ${guias.error.message}`);
  const fichas = new Map((guias.data ?? []).map((g) => [g.ruta as string, g.dificultad as FichaDificultad | null]));
  const filas = await Promise.all(
    (pub.data ?? []).map(async ({ archivo, sha256, ...f }) => ({ ...f, ficha: fichas.get(f.ruta) ?? fichaDe(await leerPaquete(archivo, sha256)) }))
  );
  return filas.sort((a, b) => a.ruta.localeCompare(b.ruta, "es", { numeric: true }));
}

export async function getRutaParaEstudiar(ruta: string): Promise<RutaParaEstudiar | null> {
  const db = createAdminClient();
  const [pub, base] = await Promise.all([
    db.from("ruta_publicaciones").select("archivo, sha256").eq("ruta", ruta).eq("vigente", true).maybeSingle(),
    db.from("ruta_base").select("red_archivo").eq("vigente", true).maybeSingle(),
  ]);
  if (pub.error) throw new Error(`ruta_publicaciones: ${pub.error.message}`);
  if (base.error) throw new Error(`ruta_base: ${base.error.message}`);
  if (!pub.data) return null;
  if (!base.data) throw new Error("Falta el mapa de calles (scripts/ruta/preparar-base.mts).");
  const paquete = await leerPaquete(pub.data.archivo, pub.data.sha256);
  const { data, error } = await db.storage.from(BUCKET).createSignedUrls([base.data.red_archivo, ...paquete.medios.map((m) => m.archivo)], URL_FIRMADA_SEG);
  if (error) throw new Error(`No se pudieron preparar los archivos: ${error.message}`);
  const porArchivo = new Map((data ?? []).map((x) => [x.path, x.signedUrl]));
  const redUrl = porArchivo.get(base.data.red_archivo);
  if (!redUrl) throw new Error("No se pudo preparar el mapa de calles.");
  const urls = Object.fromEntries(paquete.medios.flatMap((m) => (porArchivo.get(m.archivo) ? [[m.id, porArchivo.get(m.archivo)!]] : [])));
  return { paquete, urls, redUrl };
}
