/**
 * Gestivo Ruta: los equipos (tabletas y celulares) que bajan las rutas. Solo
 * servidor. Mismo mecanismo de los televisores (src/lib/pantalla/dispositivos.ts):
 *
 *   1. La app pide un código (`iniciarVinculo`) y lo muestra.
 *   2. Alguien con permiso lo escribe en /tabletas (`vincularEquipo`).
 *   3. La app pregunta (`estadoVinculo`) y recibe su clave una sola vez; en la
 *      base queda el SHA-256. La manda en `x-ruta-key`.
 *
 * Tablas `ruta_tabletas` y `ruta_vinculaciones` (migración 20261231201142).
 */
import { randomBytes, randomInt } from "crypto";
import { hashApiKey } from "@/lib/external/api-keys";
import { CODIGO_VIDA_MS, Limitador, generarCodigo, normalizarCodigo, segundosRestantes } from "@/lib/pantalla/vinculacion-reglas";
import { createAdminClient } from "@/lib/supabase/admin";
import type { ListaRutas } from "./descarga-reglas";
import { BUCKET_PAQUETES, leerPaquete } from "./publicadas-servidor";
import type { MedioPaquete } from "./paquete";
import { prestamoDeEquipo } from "./prestamos-servidor";
import { estadoDeEquipo, mapaAtrasado, rutasAtrasadas, siguienteNumero, type EstadoEquipo, type Informe, type RutaVersion, type Situacion } from "./tabletas-reglas";

const PREFIJO = "rta_";
export const HEADER_CLAVE_RUTA = "x-ruta-key";
/** Bajar todo con un wifi lento toma su tiempo. */
const URL_FIRMADA_SEG = 2 * 60 * 60;

export const limiteIniciar = new Limitador(10, 60_000);
export const limiteEstado = new Limitador(30, 60_000);

const falla = (tabla: string, e: { message: string }) => new Error(`${tabla}: ${e.message}`);

// ── Vincular, desde la app ──

export async function iniciarVinculo(ip: string | null): Promise<{ codigo: string; token: string; expiraEnSeg: number }> {
  const db = createAdminClient();
  await db.from("ruta_vinculaciones").delete().lt("expira_at", new Date().toISOString());
  const token = randomBytes(32).toString("base64url");
  const expira_at = new Date(Date.now() + CODIGO_VIDA_MS).toISOString();
  for (let i = 0; i < 5; i++) {
    const codigo = generarCodigo(() => randomInt(1_000_000));
    const { error } = await db.from("ruta_vinculaciones").insert({ codigo, token_hash: hashApiKey(token), expira_at, ip: ip?.slice(0, 64) ?? null });
    if (!error) return { codigo, token, expiraEnSeg: CODIGO_VIDA_MS / 1000 };
    // 23505: otro equipo muestra ese código ahora.
    if (error.code !== "23505") throw falla("ruta_vinculaciones", error);
  }
  throw new Error("No se pudo generar un código.");
}

export type EstadoVinculo =
  | { estado: "pendiente"; expiraEnSeg: number }
  | { estado: "completada"; clave: string; equipo: { numero: number; nombre: string } }
  | { estado: "desconocida" };

export async function estadoVinculo(token: string): Promise<EstadoVinculo> {
  const db = createAdminClient();
  const { data: v, error } = await db.from("ruta_vinculaciones").select("id, estado, expira_at, tableta_id").eq("token_hash", hashApiKey(token)).maybeSingle();
  if (error) throw falla("ruta_vinculaciones", error);
  const ahora = new Date();
  if (!v || new Date(v.expira_at) <= ahora) return { estado: "desconocida" };
  if (v.estado === "pendiente") return { estado: "pendiente", expiraEnSeg: segundosRestantes(v, ahora) };
  // Se entrega una sola vez: solo si el equipo todavía no tiene clave.
  const clave = `${PREFIJO}${randomBytes(24).toString("base64url")}`;
  const { data: t, error: e2 } = await db
    .from("ruta_tabletas")
    .update({ key_hash: hashApiKey(clave), key_prefix: clave.slice(0, PREFIJO.length + 6), vinculado_at: ahora.toISOString(), last_seen_at: ahora.toISOString() })
    .eq("id", v.tableta_id)
    .is("key_hash", null)
    .neq("situacion", "desautorizada")
    .select("numero, nombre")
    .maybeSingle();
  if (e2) throw falla("ruta_tabletas", e2);
  if (!t) return { estado: "desconocida" };
  await db.from("ruta_vinculaciones").delete().eq("id", v.id);
  return { estado: "completada", clave, equipo: t };
}

/** El equipo que pregunta; null si su clave no existe o se la quitaron. Si la base falla, lanza: un 401 le borraría las rutas. */
export async function identificarEquipo(request: Request): Promise<{ id: string; numero: number; nombre: string } | null> {
  const clave = request.headers.get(HEADER_CLAVE_RUTA)?.trim() ?? "";
  if (!/^rta_[A-Za-z0-9_-]{32}$/.test(clave)) return null;
  const db = createAdminClient();
  const { data, error } = await db
    .from("ruta_tabletas").update({ last_seen_at: new Date().toISOString() })
    .eq("key_hash", hashApiKey(clave)).neq("situacion", "desautorizada")
    .select("id, numero, nombre").maybeSingle();
  if (error) throw falla("ruta_tabletas", error);
  return data;
}

// ── Lo que baja ──

/** Los medios de cada versión no cambian: se leen del archivo una vez. */
const mediosDeVersion = new Map<string, MedioPaquete[]>();

async function publicadas() {
  const { data, error } = await createAdminClient().from("ruta_publicaciones").select("ruta, version, publicado_at, archivo, sha256, tamano").eq("vigente", true).order("ruta");
  if (error) throw falla("ruta_publicaciones", error);
  return data;
}
/** El mapa y la red de calles vigentes; null si todavía no se han subido. */
async function baseVigente() {
  const { data, error } = await createAdminClient()
    .from("ruta_base").select("version, created_at, mapa_archivo, mapa_sha256, mapa_tamano, red_archivo, red_sha256, red_tamano").eq("vigente", true).maybeSingle();
  if (error) throw falla("ruta_base", error);
  return data;
}

export async function listaParaEquipo(): Promise<ListaRutas> {
  const [rutas, base] = await Promise.all([publicadas(), baseVigente()]);
  const conMedios = await Promise.all(
    rutas.map(async (r) => {
      let medios = mediosDeVersion.get(r.sha256);
      if (!medios) mediosDeVersion.set(r.sha256, (medios = (await leerPaquete(r.archivo, r.sha256)).medios));
      return { ...r, medios };
    })
  );
  const archivos = [...new Set(conMedios.flatMap((r) => [r.archivo, ...r.medios.map((m) => m.archivo)]).concat(base ? [base.mapa_archivo, base.red_archivo] : []))];
  const urls = new Map<string, string>();
  if (archivos.length) {
    const { data, error } = await createAdminClient().storage.from(BUCKET_PAQUETES).createSignedUrls(archivos, URL_FIRMADA_SEG);
    if (error) throw new Error(`No se pudieron preparar los archivos: ${error.message}`);
    for (const x of data) if (x.path && x.signedUrl) urls.set(x.path, x.signedUrl);
  }
  // Uno que no está en el bucket va con una dirección que no baja: la app lo cuenta como faltante.
  const url = (archivo: string) => urls.get(archivo) ?? "/api/ruta/falta";
  const medio = (m: MedioPaquete) => ({ id: m.id, url: url(m.archivo), sha256: m.sha256, tamano: m.tamano });
  return {
    generado: new Date().toISOString(),
    rutas: conMedios.map((r) => ({
      ruta: r.ruta, version: r.version, publicado: r.publicado_at, url: url(r.archivo), sha256: r.sha256, tamano: r.tamano,
      fotos: r.medios.filter((m) => m.tipo === "foto").map(medio), audios: r.medios.filter((m) => m.tipo === "audio").map(medio),
    })),
    base: base && {
      version: base.version,
      mapa: { url: url(base.mapa_archivo), sha256: base.mapa_sha256, tamano: base.mapa_tamano },
      red: { url: url(base.red_archivo), sha256: base.red_sha256, tamano: base.red_tamano },
    },
  };
}

export async function recibirInforme(id: string, i: Informe): Promise<void> {
  const { error } = await createAdminClient()
    .from("ruta_tabletas")
    .update({ app_version: i.app, bateria: i.bateria, rutas: i.rutas, faltan: i.faltan, actualizado_at: new Date().toISOString() })
    .eq("id", id);
  if (error) throw falla("ruta_tabletas", error);
}

// ── Desde Gestivo ──

export interface Equipo {
  id: string;
  numero: number;
  nombre: string;
  estado: EstadoEquipo;
  vinculadoAt: string | null;
  vistoAt: string | null;
  actualizadoAt: string | null;
  appVersion: string | null;
  bateria: number | null;
  atrasadas: string[];
  mapaAtrasado: boolean;
  faltan: number;
  creadoPor: string | null;
}

export async function listarEquipos(): Promise<{ equipos: Equipo[]; publicadas: RutaVersion[]; siguiente: number }> {
  const [t, pub, base] = await Promise.all([
    createAdminClient().from("ruta_tabletas").select("id, numero, nombre, situacion, key_prefix, vinculado_at, last_seen_at, actualizado_at, app_version, bateria, rutas, faltan, created_by_email").order("numero"),
    publicadas(),
    baseVigente(),
  ]);
  const mapaAt = base?.created_at ?? null;
  if (t.error) throw falla("ruta_tabletas", t.error);
  const equipos = t.data.map((x): Equipo => {
    const rutas = x.rutas as RutaVersion[];
    return {
      id: x.id, numero: x.numero, nombre: x.nombre, vinculadoAt: x.vinculado_at, vistoAt: x.last_seen_at, actualizadoAt: x.actualizado_at,
      appVersion: x.app_version, bateria: x.bateria, faltan: x.faltan, creadoPor: x.created_by_email, atrasadas: rutasAtrasadas(rutas, pub), mapaAtrasado: mapaAtrasado(x.actualizado_at, mapaAt),
      estado: estadoDeEquipo({ situacion: x.situacion as Situacion, vinculado: x.key_prefix != null, actualizadoAt: x.actualizado_at, rutas, faltan: x.faltan }, pub, mapaAt),
    };
  });
  const orden = (e: Equipo) => (e.estado === "desautorizada" ? 1 : 0);
  return {
    equipos: equipos.sort((a, b) => orden(a) - orden(b) || a.numero - b.numero),
    publicadas: pub.map(({ ruta, version }) => ({ ruta, version })),
    siguiente: siguienteNumero(equipos.filter((e) => e.estado !== "desautorizada").map((e) => e.numero)),
  };
}

export async function vincularEquipo(codigoEscrito: string, numero: number, nombre: string, email: string | null): Promise<void> {
  const codigo = normalizarCodigo(codigoEscrito);
  if (!codigo) throw new Error("El código son 6 dígitos.");
  const db = createAdminClient();
  const { data: v, error } = await db.from("ruta_vinculaciones").select("id").eq("codigo", codigo).eq("estado", "pendiente").gt("expira_at", new Date().toISOString()).maybeSingle();
  if (error) throw falla("ruta_vinculaciones", error);
  if (!v) throw new Error("Ese código no existe o ya venció. Escriba el que muestra el equipo ahora.");
  const { data: t, error: e2 } = await db.from("ruta_tabletas").insert({ numero, nombre, created_by_email: email }).select("id").single();
  if (e2) throw e2.code === "23505" ? new Error(`Ya hay un equipo con el número ${numero}.`) : falla("ruta_tabletas", e2);
  const { data: hecha, error: e3 } = await db
    .from("ruta_vinculaciones").update({ estado: "completada", tableta_id: t.id })
    .eq("id", v.id).eq("estado", "pendiente").select("id").maybeSingle();
  if (e3 || !hecha) {
    await db.from("ruta_tabletas").delete().eq("id", t.id);
    throw e3 ? falla("ruta_vinculaciones", e3) : new Error("Otra persona acaba de usar ese código.");
  }
}

export async function cambiarEquipo(id: string, numero: number, nombre: string): Promise<void> {
  const { error } = await createAdminClient().from("ruta_tabletas").update({ numero, nombre }).eq("id", id);
  if (error) throw error.code === "23505" ? new Error(`Ya hay un equipo con el número ${numero}.`) : falla("ruta_tabletas", error);
}

/** Desautorizar le quita la clave: no se puede devolver, hay que vincularlo de nuevo. */
export async function cambiarSituacion(id: string, situacion: Situacion): Promise<void> {
  if (situacion === "con_sistemas" && (await prestamoDeEquipo(id))) throw new Error("Ese equipo está prestado: primero recíbalo.");
  const quitar = situacion === "desautorizada" ? { key_hash: null, key_prefix: null, desautorizada_at: new Date().toISOString() } : {};
  const { data, error } = await createAdminClient().from("ruta_tabletas").update({ situacion, ...quitar }).eq("id", id).neq("situacion", "desautorizada").select("id").maybeSingle();
  if (error) throw falla("ruta_tabletas", error);
  if (!data) throw new Error("Ese equipo ya no está autorizado: vincúlelo de nuevo.");
}
