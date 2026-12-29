/**
 * Gestivo Ruta: avisos propios de una ruta y su voz (menú «Guía de rutas»,
 * pestaña Avisos). Solo servidor.
 *
 * Tablas `ruta_avisos` y `ruta_avisos_anclas`, y bucket privado `ruta-audios`
 * (migración 20261228174949). La grabación llega ya lista del navegador
 * (`audio-navegador.ts`): aquí se revisa el formato, el peso y la duración.
 */
import { createHash, randomUUID } from "crypto";
import { createAdminClient } from "@/lib/supabase/admin";
import { indexarLinea } from "@/lib/operativo/rutas-gps-reglas";
import type { Coord } from "@/lib/operativo/rutas-kml-reglas";
import { longitudDe, puntoEnAvance } from "./avance-reglas";
import { COLS_FOTO, borrarArchivosDeFotos, firmarFotos, type FilaFoto, type FotoGuia } from "./guia-servidor";
import {
  AUDIO_MAX_BYTES, AUDIO_MAX_SEG, AUDIO_TOLERANCIA_SEG, formatoDeAudio, validarAviso,
  type EntradaAviso, type EstadoAviso, type IconoAviso, type TipoAviso, type VozModo,
} from "./avisos-reglas";

const BUCKET_AUDIOS = "ruta-audios";
const URL_FIRMADA_SEG = 60 * 60;

export interface AnclaGuia {
  id: string;
  avance_m: number;
  avance_fin_m: number | null;
  por_revisar: boolean;
}

export interface AvisoGuia {
  id: string;
  origen: "manual" | "auto";
  /** Peligro combinado: suena también a 50 m. */
  critico: boolean;
  tipo: TipoAviso;
  icono: IconoAviso;
  texto: string;
  voz_modo: VozModo;
  voz_texto: string | null;
  /** URL firmada de una hora de la grabación; null si no tiene o no se pudo firmar. */
  audioUrl: string | null;
  voz_audio_seg: number | null;
  solo_con_lluvia: boolean;
  metros_antes: number;
  repetir_cada_m: number | null;
  estado: "borrador" | EstadoAviso;
  lat: number;
  lon: number;
  /** Dónde suena en esta ruta, en orden de avance. */
  anclas: AnclaGuia[];
  /** Del sitio, para reconocerlo. */
  fotos: FotoGuia[];
  updated_by: string | null;
  updated_at: string;
}

const COLS_AVISO =
  "id, origen, critico, tipo, icono, texto, voz_modo, voz_texto, voz_audio, voz_audio_seg, solo_con_lluvia, metros_antes, repetir_cada_m, estado, lat, lon, updated_by, updated_at";

/** Los avisos que suenan en una ruta, en el orden en que se encuentran. */
export async function getAvisosRuta(ruta: string): Promise<AvisoGuia[]> {
  const db = createAdminClient();
  const { data: filasAnclas, error: eAnclas } = await db
    .from("ruta_avisos_anclas")
    .select("id, aviso_id, avance_m, avance_fin_m, por_revisar")
    .eq("ruta", ruta)
    .order("avance_m");
  if (eAnclas) throw new Error(`ruta_avisos_anclas: ${eAnclas.message}`);
  const anclasDe = new Map<string, AnclaGuia[]>();
  for (const a of filasAnclas ?? []) {
    const lista = anclasDe.get(a.aviso_id) ?? [];
    lista.push({
      id: a.id,
      avance_m: Number(a.avance_m),
      avance_fin_m: a.avance_fin_m == null ? null : Number(a.avance_fin_m),
      por_revisar: a.por_revisar,
    });
    anclasDe.set(a.aviso_id, lista);
  }
  if (!anclasDe.size) return [];

  const { data: filas, error } = await db.from("ruta_avisos").select(`${COLS_AVISO}, ruta_fotos(${COLS_FOTO}, estado)` as "*").in("id", [...anclasDe.keys()]);
  if (error) throw new Error(`ruta_avisos: ${error.message}`);
  const audios = (filas ?? []).map((f) => f.voz_audio as string | null).filter((a): a is string => Boolean(a));
  type ConFotos = { ruta_fotos: (FilaFoto & { estado: string })[] };
  const fotos = await firmarFotos(
    (filas ?? [])
      .flatMap((f) => (f as unknown as ConFotos).ruta_fotos)
      .filter((f) => f.estado === "activa")
      .sort((a, b) => a.orden - b.orden)
  );
  const urls = new Map<string, string>();
  if (audios.length) {
    const { data: firmadas, error: eFirma } = await db.storage.from(BUCKET_AUDIOS).createSignedUrls(audios, URL_FIRMADA_SEG);
    if (eFirma) console.error("storage ruta-audios (firmar):", eFirma.message);
    for (const f of firmadas ?? []) if (f.path && f.signedUrl) urls.set(f.path, f.signedUrl);
  }
  return (filas ?? [])
    .map(({ voz_audio, voz_audio_seg, ...f }) => ({
      ...(f as Omit<AvisoGuia, "audioUrl" | "anclas" | "fotos" | "voz_audio_seg">),
      audioUrl: voz_audio ? urls.get(voz_audio as string) ?? null : null,
      voz_audio_seg: voz_audio_seg == null ? null : Number(voz_audio_seg),
      anclas: anclasDe.get(f.id as string) ?? [],
      fotos: fotos.filter((x) => x.aviso_id === f.id),
      ruta_fotos: undefined,
    }))
    .sort((a, b) => (a.anclas[0]?.avance_m ?? 0) - (b.anclas[0]?.avance_m ?? 0));
}

async function trazadoDe(ruta: string): Promise<{ id: number; linea: Coord[] }> {
  const { data, error } = await createAdminClient()
    .from("operativo_rutas_kml")
    .select("id, linea")
    .eq("ruta", ruta)
    .eq("vigente", true)
    .maybeSingle();
  if (error) throw new Error(`operativo_rutas_kml: ${error.message}`);
  if (!data) throw new Error("La ruta no tiene trazado vigente: cárguelo primero en Operativo › Rutas.");
  return { id: data.id, linea: data.linea as Coord[] };
}

/** Anota en la guía de la ruta quién la tocó (crea la fila si falta). */
async function tocarGuia(ruta: string, email: string | null): Promise<string> {
  const ahora = new Date().toISOString();
  const { error } = await createAdminClient()
    .from("ruta_guias")
    .upsert({ ruta, updated_by: email, updated_at: ahora }, { onConflict: "ruta" });
  if (error) console.error("ruta_guias (tocar):", error.message);
  return ahora;
}

async function borrarAudio(archivo: string | null | undefined): Promise<void> {
  if (!archivo) return;
  const { error } = await createAdminClient().storage.from(BUCKET_AUDIOS).remove([archivo]);
  if (error) console.error("storage ruta-audios (borrar):", error.message);
}

/** El aviso, si suena en esa ruta. */
async function avisoDeRuta(id: string, ruta: string): Promise<{ id: string; origen: string; voz_audio: string | null; voz_audio_seg: number | null; voz_audio_sha256: string | null }> {
  const db = createAdminClient();
  const [{ data, error }, { data: anclas, error: eAnclas }] = await Promise.all([
    db.from("ruta_avisos").select("id, origen, voz_audio, voz_audio_seg, voz_audio_sha256").eq("id", id).maybeSingle(),
    db.from("ruta_avisos_anclas").select("id").eq("aviso_id", id).eq("ruta", ruta).limit(1),
  ]);
  if (error || eAnclas) throw new Error((error ?? eAnclas)!.message);
  if (!data || !anclas?.length) throw new Error("El aviso no existe en esta ruta.");
  return data;
}

/**
 * Crea un aviso propio, o cambia uno (también los automáticos: al cambiarlos
 * quedan con autor y el cálculo ya no los toca). `audio` es la grabación nueva
 * (del micrófono o de un archivo), ya lista; sin ella se conserva la que
 * tenía. Si la voz deja de ser «grabada», la grabación se borra.
 */
export async function guardarAviso(input: {
  ruta: string;
  id: string | null;
  entrada: EntradaAviso;
  audio: { archivo: Buffer; seg: number } | null;
  email: string | null;
}): Promise<string> {
  const db = createAdminClient();
  const [trazado, previo] = await Promise.all([
    trazadoDe(input.ruta),
    input.id ? avisoDeRuta(input.id, input.ruta) : Promise.resolve(null),
  ]);
  const linea = indexarLinea(trazado.linea);
  const grabada = input.entrada.vozModo === "grabada";
  const audioNuevo = grabada ? input.audio : null;
  const v = validarAviso(input.entrada, longitudDe(linea), Boolean(audioNuevo || previo?.voz_audio));
  if (!v.ok) throw new Error(v.error);
  const a = v.aviso;

  // La grabación nueva se sube primero: si algo falla después, se borra.
  let voz: { voz_audio: string | null; voz_audio_sha256: string | null; voz_audio_seg: number | null } = grabada
    ? { voz_audio: previo?.voz_audio ?? null, voz_audio_sha256: previo?.voz_audio_sha256 ?? null, voz_audio_seg: previo?.voz_audio_seg ?? null }
    : { voz_audio: null, voz_audio_sha256: null, voz_audio_seg: null };
  let subido: string | null = null;
  if (audioNuevo) {
    const formato = formatoDeAudio(audioNuevo.archivo);
    if (!formato) throw new Error("El audio no es de un formato que suene en la tableta (WebM, OGG, M4A o MP3).");
    if (audioNuevo.archivo.length > AUDIO_MAX_BYTES) throw new Error("El audio pesa demasiado.");
    if (!Number.isFinite(audioNuevo.seg) || audioNuevo.seg <= 0 || audioNuevo.seg > AUDIO_MAX_SEG + AUDIO_TOLERANCIA_SEG) {
      throw new Error(`El audio no puede durar más de ${AUDIO_MAX_SEG} segundos.`);
    }
    subido = `${randomUUID()}.${formato.ext}`;
    const { error: eSubir } = await db.storage.from(BUCKET_AUDIOS).upload(subido, audioNuevo.archivo, { contentType: formato.mime, upsert: false });
    if (eSubir) throw new Error(`No se pudo guardar el audio: ${eSubir.message}`);
    voz = {
      voz_audio: subido,
      voz_audio_sha256: createHash("sha256").update(audioNuevo.archivo).digest("hex"),
      voz_audio_seg: Math.round(Math.min(audioNuevo.seg, AUDIO_MAX_SEG) * 10) / 10,
    };
  }

  try {
    const [lon, lat] = puntoEnAvance(linea, a.anclas[0].avanceM);
    const fin = a.anclas[0].avanceFinM == null ? null : puntoEnAvance(linea, a.anclas[0].avanceFinM);
    const ahora = new Date().toISOString();
    const fila = {
      tipo: a.tipo,
      icono: a.icono,
      texto: a.texto,
      voz_modo: a.vozModo,
      voz_texto: a.vozTexto,
      ...voz,
      solo_con_lluvia: a.soloConLluvia,
      metros_antes: a.metrosAntes,
      repetir_cada_m: a.repetirCadaM,
      estado: a.estado,
      lat,
      lon,
      lat_fin: fin ? fin[1] : null,
      lon_fin: fin ? fin[0] : null,
      updated_by: input.email,
      updated_at: ahora,
    };
    let id = input.id;
    if (id) {
      const { error } = await db.from("ruta_avisos").update(fila).eq("id", id);
      if (error) throw new Error(error.message);
      const { error: eQuitar } = await db.from("ruta_avisos_anclas").delete().eq("aviso_id", id).eq("ruta", input.ruta);
      if (eQuitar) throw new Error(eQuitar.message);
    } else {
      const { data, error } = await db.from("ruta_avisos").insert({ ...fila, origen: "manual", created_by: input.email }).select("id").single();
      if (error) throw new Error(error.message);
      id = data.id as string;
    }
    const { error: eAnclas } = await db.from("ruta_avisos_anclas").insert(
      a.anclas.map((x) => ({ aviso_id: id, ruta: input.ruta, avance_m: x.avanceM, avance_fin_m: x.avanceFinM, kml_id: trazado.id }))
    );
    if (eAnclas) {
      // Un aviso nuevo sin ancla no se vería en ninguna ruta: se quita.
      if (!input.id) await db.from("ruta_avisos").delete().eq("id", id);
      throw new Error(eAnclas.message);
    }
    // La grabación anterior ya no se usa.
    if (previo?.voz_audio && previo.voz_audio !== voz.voz_audio) await borrarAudio(previo.voz_audio);
    await tocarGuia(input.ruta, input.email);
    return id!;
  } catch (e) {
    await borrarAudio(subido);
    throw e;
  }
}

export async function cambiarEstadoAviso(id: string, ruta: string, estado: EstadoAviso, email: string | null): Promise<string> {
  await avisoDeRuta(id, ruta);
  const { error } = await createAdminClient()
    .from("ruta_avisos")
    .update({ estado, updated_by: email, updated_at: new Date().toISOString() })
    .eq("id", id);
  if (error) throw new Error(error.message);
  return tocarGuia(ruta, email);
}

/** Borra un aviso propio, con su grabación y sus fotos. */
export async function quitarAviso(id: string, ruta: string, email: string | null): Promise<void> {
  const previo = await avisoDeRuta(id, ruta);
  // Borrado volvería a salir al recalcular.
  if (previo.origen !== "manual") throw new Error("Este aviso sale del mapa: apáguelo en vez de eliminarlo.");
  const db = createAdminClient();
  // Las filas de las fotos se van con el aviso; los archivos hay que borrarlos.
  const { data: fotos, error: eFotos } = await db.from("ruta_fotos").select("archivo").eq("aviso_id", id);
  if (eFotos) throw new Error(`ruta_fotos: ${eFotos.message}`);
  const { error } = await db.from("ruta_avisos").delete().eq("id", id);
  if (error) throw new Error(error.message);
  await borrarArchivosDeFotos((fotos ?? []).map((f) => f.archivo as string));
  await borrarAudio(previo.voz_audio);
  await tocarGuia(ruta, email);
}
