/**
 * Gestivo Ruta: publica la guía de una ruta. Arma el archivo que baja la
 * tableta, comprueba que sirve sin internet y lo guarda como versión nueva.
 * Solo servidor.
 *
 * Tabla `ruta_publicaciones` (migración 20261229232009) y bucket privado
 * `ruta-paquetes`. Las fotos y las voces se copian allá con su sha256 por
 * nombre: quitar una foto de la guía no daña una versión ya publicada.
 */
import { createHash } from "crypto";
import { indexarLinea } from "@/lib/operativo/rutas-gps-reglas";
import { createAdminClient } from "@/lib/supabase/admin";
import { getAvisosRuta } from "./avisos-servidor";
import { tramosSinCobertura } from "./cobertura-reglas";
import { fichaDe } from "./dificultad-reglas";
import { recorrerCompleta } from "./estudio-reglas";
import { prepararGuia } from "./guia-reglas";
import { getDatosGuia } from "./guia-servidor";
import { validarOrden } from "./marcacion-reglas";
import { armarPaquete, huellaDe, type MedioPaquete, type PaqueteRuta } from "./paquete";
import { leerRed } from "./red-reglas";
import { indexarRed } from "./regreso-reglas";

const BUCKET = "ruta-paquetes";

export interface Publicacion {
  version: number;
  huella: string;
  tamano: number;
  vigente: boolean;
  publicado_por: string | null;
  publicado_at: string;
}

export interface ResultadoPublicar {
  version: number;
  /** Con fotos y voces. */
  tamano: number;
}

const sha = (b: Buffer) => createHash("sha256").update(b).digest("hex");
const km = (m: number) => (m / 1000).toFixed(1).replace(".", ",");

/** Las últimas publicaciones, de la más nueva a la más vieja. */
export async function getPublicaciones(ruta: string): Promise<Publicacion[]> {
  const { data, error } = await createAdminClient()
    .from("ruta_publicaciones")
    .select("version, huella, tamano, vigente, publicado_por, publicado_at")
    .eq("ruta", ruta)
    .order("version", { ascending: false })
    .limit(10);
  if (error) throw new Error(`ruta_publicaciones: ${error.message}`);
  return (data ?? []) as Publicacion[];
}

async function bajar(bucket: string, archivo: string): Promise<Buffer> {
  const { data, error } = await createAdminClient().storage.from(bucket).download(archivo);
  if (error || !data) throw new Error(`No se pudo leer ${bucket}/${archivo}: ${error?.message ?? "vacío"}`);
  return Buffer.from(await data.arrayBuffer());
}

/** Copia las fotos y las voces que usa la ruta y dice con qué huella bajarlas. */
async function copiarMedios(p: PaqueteRuta): Promise<MedioPaquete[]> {
  const db = createAdminClient();
  const fotos = [...new Set([...p.salida.fotos, ...p.puntos.flatMap((x) => x.fotos), ...p.avisos.flatMap((x) => x.fotos)])];
  const voces = [...new Set(p.avisos.flatMap((x) => (x.vozAudio ? [x.vozAudio] : [])))];
  const vacio = Promise.resolve({ data: [], error: null });
  const [f, v] = await Promise.all([
    fotos.length ? db.from("ruta_fotos").select("id, archivo, sha256").in("id", fotos) : vacio,
    voces.length ? db.from("ruta_avisos").select("id, voz_audio, voz_audio_sha256").in("id", voces) : vacio,
  ]);
  if (f.error) throw new Error(`ruta_fotos: ${f.error.message}`);
  if (v.error) throw new Error(`ruta_avisos: ${v.error.message}`);
  const origen = [
    ...(f.data ?? []).map((x) => ({ id: x.id as string, tipo: "foto" as const, bucket: "ruta-fotos", archivo: x.archivo as string, sha256: x.sha256 as string })),
    ...(v.data ?? []).map((x) => ({ id: x.id as string, tipo: "audio" as const, bucket: "ruta-audios", archivo: x.voz_audio as string, sha256: x.voz_audio_sha256 as string })),
  ];
  if (origen.length !== fotos.length + voces.length || origen.some((o) => !o.archivo)) {
    throw new Error("Falta una foto o una grabación de la guía. Recargue la página y revise los avisos.");
  }
  const out: MedioPaquete[] = [];
  for (const o of origen) {
    const b = await bajar(o.bucket, o.archivo);
    if (sha(b) !== o.sha256) throw new Error(`El archivo ${o.archivo} está dañado: vuelva a subirlo.`);
    const archivo = `medios/${o.sha256}${o.archivo.slice(o.archivo.lastIndexOf("."))}`;
    const { error } = await db.storage.from(BUCKET).upload(archivo, b, { upsert: true });
    if (error) throw new Error(`No se pudo copiar ${o.archivo}: ${error.message}`);
    out.push({ id: o.id, tipo: o.tipo, archivo, sha256: o.sha256, tamano: b.length });
  }
  return out;
}

export async function publicarRuta(ruta: string, huella: string, email: string | null): Promise<ResultadoPublicar> {
  const db = createAdminClient();
  const [d, avisos, base, ultimas] = await Promise.all([
    getDatosGuia(ruta),
    getAvisosRuta(ruta),
    db.from("ruta_base").select("version, zona, red_archivo, red_sha256").eq("vigente", true).maybeSingle(),
    getPublicaciones(ruta),
  ]);
  if (!d.trazado) throw new Error("La ruta no tiene trazado vigente: cárguelo primero en Operativo › Rutas.");
  if (!d.puntos.length) throw new Error("Faltan los puntos de marcación: tráigalos con «Proponer desde GEMA».");
  if (!d.guia?.giros.length) throw new Error("Faltan los giros: use «Calcular con el mapa».");
  if (d.guia.giros.some((g) => g.kml_id !== d.trazado!.id) || d.guia.kml_id !== d.trazado.id) {
    throw new Error("El trazado cambió: vuelva a proponer los puntos y a calcular con el mapa antes de publicar.");
  }
  const orden = validarOrden(d.puntos.map((p) => ({ id: p.id, nombre: p.nombre, orden: p.orden, avanceM: p.avance_m })));
  if (orden) throw new Error(`Orden de los puntos: ${orden}`);
  if (base.error) throw new Error(`ruta_base: ${base.error.message}`);
  if (!base.data) throw new Error("Falta el mapa sin internet (scripts/ruta/preparar-base.mts).");

  const paquete = armarPaquete({ ruta, trazado: d.trazado, guia: d.guia, puntos: d.puntos, planilla: d.planilla, fotos: d.fotos, avisos }, new Date().toISOString());
  if (huellaDe(paquete) !== huella) throw new Error("La guía cambió desde que la recorrió. Recargue la página y mire lo que cambió.");
  if (ultimas[0]?.huella === huella) throw new Error(`No hay cambios: es igual a la versión ${ultimas[0].version}.`);

  const redBytes = await bajar(BUCKET, base.data.red_archivo as string);
  if (sha(redBytes) !== base.data.red_sha256) throw new Error("La red de calles guardada está dañada: hay que volver a prepararla.");
  const fuera = tramosSinCobertura(indexarLinea(paquete.linea), base.data.zona as [number, number, number, number], indexarRed(leerRed(new Uint8Array(redBytes))));
  if (fuera.length) {
    const donde = fuera.map((t) => `km ${km(t.desdeM)} a ${km(t.hastaM)} (${t.motivo === "mapa" ? "sin mapa" : "sin calles"})`).join(", ");
    throw new Error(`El mapa sin internet no cubre toda la ruta: ${donde}.`);
  }
  const revision = recorrerCompleta(prepararGuia(paquete, { modo: "estudio", llueve: false, despachoT: null, red: null }));
  if (!revision.termino) throw new Error(`La guía no llega al final: se queda en el km ${km(revision.avanceM)}. Revise el trazado.`);

  paquete.version = (ultimas[0]?.version ?? 0) + 1;
  paquete.baseVersion = base.data.version as number;
  paquete.medios = await copiarMedios(paquete);
  paquete.dificultad = fichaDe(paquete);
  const bytes = Buffer.from(JSON.stringify(paquete));
  const sha256 = sha(bytes);
  const archivo = `rutas/${sha(Buffer.from(ruta)).slice(0, 32)}/v${paquete.version}-${sha256.slice(0, 12)}.json`;
  const subida = await db.storage.from(BUCKET).upload(archivo, bytes, { contentType: "application/json", upsert: true });
  if (subida.error) throw new Error(`No se pudo guardar el archivo: ${subida.error.message}`);
  const { error } = await db.rpc("ruta_publicar", {
    p_ruta: ruta, p_version: paquete.version, p_kml_id: paquete.kmlId, p_base_version: paquete.baseVersion,
    p_archivo: archivo, p_sha256: sha256, p_tamano: bytes.length, p_huella: huella, p_email: email,
  });
  if (error) {
    await db.storage.from(BUCKET).remove([archivo]);
    throw new Error(error.code === "23505" ? "Otra persona publicó esta ruta al mismo tiempo. Recargue la página." : `ruta_publicar: ${error.message}`);
  }
  // Copia para las listas; si falla, se calcula del archivo.
  const ficha = await db.from("ruta_guias").update({ dificultad: paquete.dificultad }).eq("ruta", ruta);
  if (ficha.error) console.error("ruta_guias (dificultad):", ficha.error.message);
  return { version: paquete.version, tamano: bytes.length + paquete.medios.reduce((s, m) => s + m.tamano, 0) };
}
