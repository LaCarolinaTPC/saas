/**
 * Gestivo Ruta: lectura y escritura de la guía de una ruta (menú «Guía de
 * rutas», /guia-rutas). Solo servidor.
 *
 * Tablas `ruta_guias`, `ruta_puntos_marcacion` y `ruta_fotos`, y bucket
 * privado `ruta-fotos` (migración 20261228162150). La ruta es su nombre exacto
 * de GEMA, como en `operativo_rutas_kml`.
 */
import { createHash, randomUUID } from "crypto";
import { createAdminClient } from "@/lib/supabase/admin";
import { hoyBogota } from "@/lib/operativo/constants";
import { sumarDias } from "@/lib/operativo/velocidad-reglas";
import { indexarLinea } from "@/lib/operativo/rutas-gps-reglas";
import type { Coord } from "@/lib/operativo/rutas-kml-reglas";
import { longitudDe } from "./avance-reglas";
import type { PasosGuia } from "./pasos-reglas";
import type { GiroGuia, LimiteGuia } from "./propuesta-reglas";
import {
  moverPunto, planillaDesdeGema, ubicarEnOrden, type FilaGema, type Geocerca, type OrigenPunto, type PuntoPlanilla,
} from "./marcacion-reglas";

const BUCKET_FOTOS = "ruta-fotos";
const URL_FIRMADA_SEG = 60 * 60;
/** Días de planilla para sacar el minuto programado más común. */
const DIAS_PLANILLA = 30;
/** Días de geocercas vistas en GEMA. */
const DIAS_GEOCERCAS = 14;
/** Hasta cuántas fotos lleva cada cosa. */
const FOTOS_MAX = { punto: 2, salida: 2, aviso: 3 } as const;
export const FOTO_MAX_BYTES = 600 * 1024;
export const TIEMPO_AVISOS = ["tarde_y_adelanto", "solo_tarde", "apagado"] as const;
export type TiempoAviso = (typeof TIEMPO_AVISOS)[number];

export interface GuiaRuta {
  ruta: string;
  kml_id: number | null;
  salida_texto: string | null;
  tiempo_aviso: TiempoAviso;
  tiempo_margen_min: number;
  /** La tableta avisa cuando el sol da de frente. */
  sol_aviso: boolean;
  estado: string;
  giros: GiroGuia[];
  limites: LimiteGuia[];
  /** Comparación con los buses; null si no se ha hecho. */
  pasos_diferencias: PasosGuia | null;
  updated_by: string | null;
  updated_at: string;
}

export interface PuntoMarcacion {
  id: string;
  ruta: string;
  abreviatura: string;
  nombre: string;
  orden: number;
  lat: number;
  lon: number;
  radio_m: number;
  avance_m: number;
  origen: OrigenPunto;
  confirmado: boolean;
  confirmado_por: string | null;
  confirmado_at: string | null;
}

export interface FotoGuia {
  id: string;
  punto_id: string | null;
  salida_ruta: string | null;
  aviso_id: string | null;
  orden: number;
  /** URL firmada de una hora; null si no se pudo firmar. */
  url: string | null;
  ancho: number | null;
  alto: number | null;
  tomada_at: string | null;
  created_by: string | null;
  created_at: string;
}

export interface TrazadoGuia {
  id: number;
  version: number;
  linea: Coord[];
  longitudM: number;
}

export interface DatosGuia {
  ruta: string;
  trazado: TrazadoGuia | null;
  guia: GuiaRuta | null;
  puntos: PuntoMarcacion[];
  fotos: FotoGuia[];
  /** Planilla de GEMA de los últimos 30 días (minutos programados). */
  planilla: PuntoPlanilla[];
}

const COLS_GUIA = "ruta, kml_id, salida_texto, tiempo_aviso, tiempo_margen_min, sol_aviso, estado, giros, limites, pasos_diferencias, updated_by, updated_at";
const COLS_PUNTO = "id, ruta, abreviatura, nombre, orden, lat, lon, radio_m, avance_m, origen, confirmado, confirmado_por, confirmado_at";
export const COLS_FOTO = "id, punto_id, salida_ruta, aviso_id, orden, archivo, ancho, alto, tomada_at, created_by, created_at";

type FilaPunto = Omit<PuntoMarcacion, "avance_m"> & { avance_m: number | string };
const aPunto = (p: FilaPunto): PuntoMarcacion => ({ ...p, avance_m: Number(p.avance_m) });

export type FilaFoto = Omit<FotoGuia, "url"> & { archivo: string };

/** Cambia el nombre del archivo por una URL firmada de una hora. */
export async function firmarFotos(filas: FilaFoto[]): Promise<FotoGuia[]> {
  if (!filas.length) return [];
  const urls = new Map<string, string>();
  const { data, error } = await createAdminClient().storage.from(BUCKET_FOTOS).createSignedUrls(filas.map((f) => f.archivo), URL_FIRMADA_SEG);
  if (error) console.error("storage ruta-fotos (firmar):", error.message);
  for (const f of data ?? []) if (f.path && f.signedUrl) urls.set(f.path, f.signedUrl);
  return filas.map(({ archivo, ...f }) => ({ ...f, url: urls.get(archivo) ?? null }));
}

export async function borrarArchivosDeFotos(archivos: string[]): Promise<void> {
  if (!archivos.length) return;
  const { error } = await createAdminClient().storage.from(BUCKET_FOTOS).remove(archivos);
  if (error) console.error("storage ruta-fotos (borrar):", error.message);
}

async function trazadoVigente(ruta: string): Promise<TrazadoGuia | null> {
  const { data, error } = await createAdminClient()
    .from("operativo_rutas_kml")
    .select("id, version, linea")
    .eq("ruta", ruta)
    .eq("vigente", true)
    .maybeSingle();
  if (error) throw new Error(`operativo_rutas_kml: ${error.message}`);
  if (!data) return null;
  const linea = data.linea as Coord[];
  return { id: data.id, version: data.version, linea, longitudM: longitudDe(indexarLinea(linea)) };
}

async function planillaDeGema(ruta: string): Promise<PuntoPlanilla[]> {
  const { data, error } = await createAdminClient().rpc("ruta_marcacion_gema", {
    p_ruta: ruta,
    p_desde: sumarDias(hoyBogota(), -DIAS_PLANILLA),
  });
  if (error) throw new Error(`ruta_marcacion_gema: ${error.message}`);
  return planillaDesdeGema((data ?? []) as FilaGema[]);
}

async function puntosDe(ruta: string): Promise<PuntoMarcacion[]> {
  const { data, error } = await createAdminClient().from("ruta_puntos_marcacion").select(COLS_PUNTO).eq("ruta", ruta).order("orden");
  if (error) throw new Error(`ruta_puntos_marcacion: ${error.message}`);
  return ((data ?? []) as FilaPunto[]).map(aPunto);
}

/** Todo lo que muestra la pantalla de la guía de una ruta. */
export async function getDatosGuia(ruta: string): Promise<DatosGuia> {
  const db = createAdminClient();
  const [trazado, guiaRes, puntos, planilla] = await Promise.all([
    trazadoVigente(ruta),
    db.from("ruta_guias").select(COLS_GUIA).eq("ruta", ruta).maybeSingle(),
    puntosDe(ruta),
    planillaDeGema(ruta),
  ]);
  if (guiaRes.error) throw new Error(`ruta_guias: ${guiaRes.error.message}`);

  // Fotos de la salida y de los puntos de esta ruta.
  const ids = puntos.map((p) => p.id);
  const filtro = ids.length ? `salida_ruta.eq."${ruta.replace(/"/g, '\\"')}",punto_id.in.(${ids.join(",")})` : null;
  let consulta = db.from("ruta_fotos").select(COLS_FOTO).eq("estado", "activa").order("orden").order("created_at");
  consulta = filtro ? consulta.or(filtro) : consulta.eq("salida_ruta", ruta);
  const { data: filasFotos, error: eFotos } = await consulta;
  if (eFotos) throw new Error(`ruta_fotos: ${eFotos.message}`);
  const fotos = await firmarFotos((filasFotos ?? []) as FilaFoto[]);

  return { ruta, trazado, guia: (guiaRes.data as GuiaRuta | null) ?? null, puntos, fotos, planilla };
}

/** Crea la fila de la guía si no existe y anota quién la tocó. */
async function tocarGuia(ruta: string, email: string | null, cambios: Record<string, unknown> = {}): Promise<string> {
  const ahora = new Date().toISOString();
  const { error } = await createAdminClient()
    .from("ruta_guias")
    .upsert({ ruta, ...cambios, updated_by: email, updated_at: ahora }, { onConflict: "ruta" });
  if (error) throw new Error(`ruta_guias: ${error.message}`);
  return ahora;
}

export interface ResultadoProponer {
  nuevos: number;
  actualizados: number;
  /** Ya confirmados o movidos a mano: no se tocan. */
  respetados: number;
  quitados: number;
  /** Puntos que hay que mirar: sin geocerca o con la geocerca lejos del trazado. */
  avisos: string[];
}

/** Geocerca a más de esto del trazado: se avisa. */
const GEOCERCA_LEJOS_M = 40;

/**
 * Propone los puntos de marcación desde GEMA: la planilla (cuáles, orden y
 * minutos) y las geocercas (dónde). No pisa lo que una persona ya confirmó o
 * movió; de esos solo actualiza el nombre y el orden.
 */
export async function proponerDesdeGema(ruta: string, email: string | null): Promise<ResultadoProponer> {
  const db = createAdminClient();
  const hoy = hoyBogota();
  const [trazado, planilla, geoRes, actuales] = await Promise.all([
    trazadoVigente(ruta),
    planillaDeGema(ruta),
    db.rpc("get_mapa_calor_puntos", { p_desde: sumarDias(hoy, -DIAS_GEOCERCAS), p_hasta: hoy }),
    puntosDe(ruta),
  ]);
  if (!trazado) throw new Error("La ruta no tiene trazado vigente: cárguelo primero en Operativo › Rutas.");
  if (!planilla.length) throw new Error(`GEMA no trae planilla de tiempos de esta ruta en los últimos ${DIAS_PLANILLA} días.`);
  if (geoRes.error) throw new Error(`get_mapa_calor_puntos: ${geoRes.error.message}`);
  const geocercas: Geocerca[] = ((geoRes.data ?? []) as { nombre: string; lat: number | string; lng: number | string }[]).map((g) => ({
    nombre: g.nombre,
    lat: Number(g.lat),
    lon: Number(g.lng),
  }));

  const ubicados = ubicarEnOrden(indexarLinea(trazado.linea), planilla, geocercas);
  const porAbrev = new Map(actuales.map((p) => [p.abreviatura, p]));
  const res: ResultadoProponer = { nuevos: 0, actualizados: 0, respetados: 0, quitados: 0, avisos: [] };
  const ahora = new Date().toISOString();

  for (const u of ubicados) {
    const actual = porAbrev.get(u.abreviatura);
    if (actual && (actual.confirmado || actual.origen === "manual")) {
      res.respetados++;
      if (actual.nombre !== u.nombre || actual.orden !== u.orden) {
        const { error } = await db.from("ruta_puntos_marcacion").update({ nombre: u.nombre, orden: u.orden, updated_at: ahora }).eq("id", actual.id);
        if (error) throw new Error(error.message);
      }
      continue;
    }
    const fila = {
      ruta,
      abreviatura: u.abreviatura,
      nombre: u.nombre,
      orden: u.orden,
      lat: u.lat,
      lon: u.lon,
      avance_m: Math.round(u.avanceM * 10) / 10,
      origen: u.origen,
      updated_by: email,
      updated_at: ahora,
    };
    const { error } = await db.from("ruta_puntos_marcacion").upsert(fila, { onConflict: "ruta,abreviatura" });
    if (error) throw new Error(error.message);
    if (actual) res.actualizados++;
    else res.nuevos++;
    if (u.origen === "final") res.avisos.push(`«${u.nombre}» no tiene geocerca en GEMA: quedó al final del trazado. Revíselo.`);
    else if (u.origen === "interpolado") res.avisos.push(`«${u.nombre}» no tiene geocerca en GEMA: quedó repartido por minutos entre sus vecinos. Muévalo a su sitio.`);
    else if ((u.distanciaM ?? 0) > GEOCERCA_LEJOS_M) res.avisos.push(`«${u.nombre}»: la geocerca de GEMA está a ${Math.round(u.distanciaM!)} m del trazado. Revise el punto o el trazado.`);
  }

  // Lo que ya no está en la planilla y nadie confirmó, se quita.
  const vigentes = new Set(ubicados.map((u) => u.abreviatura));
  const sobran = actuales.filter((p) => !vigentes.has(p.abreviatura) && !p.confirmado && p.origen !== "manual");
  if (sobran.length) {
    const { error } = await db.from("ruta_puntos_marcacion").delete().in("id", sobran.map((p) => p.id));
    if (error) throw new Error(error.message);
    res.quitados = sobran.length;
  }
  await tocarGuia(ruta, email, { kml_id: trazado.id });
  return res;
}

async function puntoPorId(id: string): Promise<PuntoMarcacion> {
  const { data, error } = await createAdminClient().from("ruta_puntos_marcacion").select(COLS_PUNTO).eq("id", id).maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) throw new Error("El punto no existe.");
  return aPunto(data as FilaPunto);
}

/** Mueve un punto sobre el trazado. No deja guardar fuera del orden de la planilla. */
export async function moverPuntoMarcacion(id: string, lat: number, lon: number, email: string | null): Promise<PuntoMarcacion> {
  const punto = await puntoPorId(id);
  const [trazado, puntos] = await Promise.all([trazadoVigente(punto.ruta), puntosDe(punto.ruta)]);
  if (!trazado) throw new Error("La ruta no tiene trazado vigente.");
  const r = moverPunto(
    indexarLinea(trazado.linea),
    puntos.map((p) => ({ id: p.id, nombre: p.nombre, orden: p.orden, avanceM: p.avance_m })),
    id,
    [lon, lat]
  );
  if (!r.ok) throw new Error(r.error);
  const { data, error } = await createAdminClient()
    .from("ruta_puntos_marcacion")
    .update({
      lat: r.lat,
      lon: r.lon,
      avance_m: Math.round(r.avanceM * 10) / 10,
      origen: "manual",
      // Al moverlo hay que volver a confirmarlo.
      confirmado: false,
      confirmado_por: null,
      confirmado_at: null,
      updated_by: email,
      updated_at: new Date().toISOString(),
    })
    .eq("id", id)
    .select(COLS_PUNTO)
    .single();
  if (error) throw new Error(error.message);
  await tocarGuia(punto.ruta, email);
  return aPunto(data as FilaPunto);
}

export async function confirmarPuntoMarcacion(id: string, confirmado: boolean, email: string | null): Promise<void> {
  const punto = await puntoPorId(id);
  const ahora = new Date().toISOString();
  const { error } = await createAdminClient()
    .from("ruta_puntos_marcacion")
    .update({
      confirmado,
      confirmado_por: confirmado ? email : null,
      confirmado_at: confirmado ? ahora : null,
      updated_by: email,
      updated_at: ahora,
    })
    .eq("id", id);
  if (error) throw new Error(error.message);
  await tocarGuia(punto.ruta, email);
}

export async function cambiarRadioPunto(id: string, radioM: number, email: string | null): Promise<void> {
  const punto = await puntoPorId(id);
  const { error } = await createAdminClient()
    .from("ruta_puntos_marcacion")
    .update({ radio_m: radioM, updated_by: email, updated_at: new Date().toISOString() })
    .eq("id", id);
  if (error) throw new Error(error.message);
  await tocarGuia(punto.ruta, email);
}

export async function guardarAjustesGuia(
  ruta: string,
  ajustes: { salidaTexto: string | null; tiempoAviso: TiempoAviso; tiempoMargenMin: number },
  email: string | null
): Promise<void> {
  await tocarGuia(ruta, email, {
    salida_texto: ajustes.salidaTexto,
    tiempo_aviso: ajustes.tiempoAviso,
    tiempo_margen_min: ajustes.tiempoMargenMin,
  });
}

export const cambiarSolAviso = (ruta: string, encendido: boolean, email: string | null): Promise<string> => tocarGuia(ruta, email, { sol_aviso: encendido });

/** Las rutas donde suena un aviso. */
async function rutasDelAviso(id: string): Promise<string[]> {
  const { data, error } = await createAdminClient().from("ruta_avisos_anclas").select("ruta").eq("aviso_id", id);
  if (error) throw new Error(`ruta_avisos_anclas: ${error.message}`);
  return [...new Set((data ?? []).map((a) => a.ruta as string))];
}

const esWebp = (b: Buffer) => b.length > 12 && b.toString("latin1", 0, 4) === "RIFF" && b.toString("latin1", 8, 12) === "WEBP";
const esJpeg = (b: Buffer) => b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff;

/**
 * Guarda una foto ya reducida en el navegador. `destino` es un punto de
 * marcación, la salida de una ruta o un aviso. Si la fila falla, el archivo
 * se borra.
 */
export async function subirFotoGuia(input: {
  destino: { puntoId: string } | { salidaRuta: string } | { avisoId: string };
  archivo: Buffer;
  ancho: number | null;
  alto: number | null;
  tomadaAt: string | null;
  email: string | null;
}): Promise<void> {
  const db = createAdminClient();
  const webp = esWebp(input.archivo);
  if (!webp && !esJpeg(input.archivo)) throw new Error("La foto debe ser una imagen WebP o JPEG.");
  if (input.archivo.length > FOTO_MAX_BYTES) throw new Error("La foto pesa demasiado después de reducirla.");

  const d = input.destino;
  let rutas: string[];
  let dueno: { punto_id: string } | { salida_ruta: string } | { aviso_id: string };
  let maximo: number;
  if ("puntoId" in d) {
    rutas = [(await puntoPorId(d.puntoId)).ruta];
    dueno = { punto_id: d.puntoId };
    maximo = FOTOS_MAX.punto;
  } else if ("avisoId" in d) {
    rutas = await rutasDelAviso(d.avisoId);
    if (!rutas.length) throw new Error("El aviso ya no existe: recargue la página.");
    dueno = { aviso_id: d.avisoId };
    maximo = FOTOS_MAX.aviso;
  } else {
    rutas = [d.salidaRuta];
    dueno = { salida_ruta: d.salidaRuta };
    maximo = FOTOS_MAX.salida;
  }
  const { data: previas, error: ePrevias } = await db.from("ruta_fotos").select("orden").eq("estado", "activa").match(dueno);
  if (ePrevias) throw new Error(ePrevias.message);
  if ((previas?.length ?? 0) >= maximo) throw new Error(`Ya tiene ${maximo} fotos: quite una para subir otra.`);

  const archivo = `${randomUUID()}.${webp ? "webp" : "jpg"}`;
  const { error: eSubir } = await db.storage
    .from(BUCKET_FOTOS)
    .upload(archivo, input.archivo, { contentType: webp ? "image/webp" : "image/jpeg", upsert: false });
  if (eSubir) throw new Error(`No se pudo guardar la foto: ${eSubir.message}`);

  const { error } = await db.from("ruta_fotos").insert({
    ...dueno,
    orden: Math.max(0, ...(previas ?? []).map((p) => p.orden as number)) + 1,
    archivo,
    sha256: createHash("sha256").update(input.archivo).digest("hex"),
    tamano: input.archivo.length,
    ancho: input.ancho,
    alto: input.alto,
    tomada_at: input.tomadaAt,
    created_by: input.email,
  });
  if (error) {
    await borrarArchivosDeFotos([archivo]);
    throw new Error(error.message);
  }
  if ("avisoId" in d) {
    // Con foto, un aviso del mapa ya es de una persona: el cálculo no lo borra.
    const { error: eAviso } = await db.from("ruta_avisos").update({ updated_by: input.email, updated_at: new Date().toISOString() }).eq("id", d.avisoId);
    if (eAviso) throw new Error(`ruta_avisos: ${eAviso.message}`);
  }
  for (const r of rutas) await tocarGuia(r, input.email);
}

export async function quitarFotoGuia(id: string, email: string | null): Promise<void> {
  const db = createAdminClient();
  const { data, error } = await db.from("ruta_fotos").delete().eq("id", id).select("archivo, punto_id, salida_ruta, aviso_id").maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) throw new Error("La foto no existe.");
  await borrarArchivosDeFotos([data.archivo]);
  const rutas = data.aviso_id ? await rutasDelAviso(data.aviso_id) : [data.salida_ruta ?? (await puntoPorId(data.punto_id)).ruta];
  for (const r of rutas) await tocarGuia(r, email);
}
