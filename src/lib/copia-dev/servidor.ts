/**
 * Copia de producción a desarrollo, tabla por tabla. Solo servidor y solo con
 * GESTIVO_ENTORNO=desarrollo (ver plan.ts para qué se copia de cada una).
 *
 * De producción solo se LEE, y solo por `leerProduccion` (GET). Lo leído pasa
 * a desarrollo como texto, sin interpretarlo, para no perder decimales. Las
 * funciones `dev_copia_*` que escriben existen únicamente en desarrollo
 * (scripts/copia-dev/instalar-en-desarrollo.sql): contra otra base, fallan.
 */
import { enDesarrollo } from "@/lib/entorno-pruebas";
import {
  CURSOR_INICIAL,
  FILAS_POR_PAGINA,
  POR_DOCUMENTO,
  POR_RANGO,
  faltaEnDesarrollo,
  filasDelRango,
  filtroCompleta,
  partesDelRango,
  partesPorDocumento,
  porRevisar,
  seVacia,
  tipoDeCopia,
  type Cursor,
  type PorRevisar,
  type Rango,
  type TipoCopia,
} from "./plan";

/** Páginas de una misma tabla a la vez: más no acelera y carga el servidor que comparten las dos bases. */
const A_LA_VEZ = 3;
const ESPERA_MS = 120_000;
/** Una lectura normal tarda uno o dos segundos: si se cuelga, mejor volver a pedirla pronto. */
const ESPERA_LECTURA_MS = 30_000;

interface Base {
  url: string;
  llave: string;
}

const limpia = (v: string | undefined) => v?.trim().replace(/\/+$/, "") ?? "";

/** Las dos bases, o por qué no se puede copiar. */
export function basesDeCopia(env: Record<string, string | undefined> = process.env):
  | { ok: true; prod: Base; dev: Base }
  | { ok: false; motivo: string } {
  if (!enDesarrollo(env.GESTIVO_ENTORNO)) return { ok: false, motivo: "Esta copia solo existe en la base de desarrollo." };
  const prod = { url: limpia(env.PROD_SUPABASE_URL), llave: limpia(env.PROD_SUPABASE_SERVICE_ROLE_KEY) };
  const dev = { url: limpia(env.NEXT_PUBLIC_SUPABASE_URL), llave: limpia(env.SUPABASE_SERVICE_ROLE_KEY) };
  if (!prod.url || !prod.llave) {
    return { ok: false, motivo: "Faltan PROD_SUPABASE_URL y PROD_SUPABASE_SERVICE_ROLE_KEY en el .env.local de este computador. Agréguelas y reinicie el servidor (npm run dev)." };
  }
  if (!dev.url || !dev.llave) return { ok: false, motivo: "Falta la conexión a la base de desarrollo en el .env.local." };
  if (prod.url.toLowerCase() === dev.url.toLowerCase() || prod.llave === dev.llave) {
    return { ok: false, motivo: "PROD_SUPABASE_URL apunta a la misma base de desarrollo. Revise el .env.local." };
  }
  return { ok: true, prod, dev };
}

function bases() {
  const b = basesDeCopia();
  if (!b.ok) throw new Error(b.motivo);
  return b;
}

const cabeceras = (b: Base) => ({ apikey: b.llave, Authorization: `Bearer ${b.llave}` });

async function mensajeDeError(r: Response): Promise<string> {
  const t = await r.text().catch(() => "");
  try {
    const j = JSON.parse(t) as { message?: string; code?: string };
    if (j.message) return j.message;
  } catch {
    // No era JSON: sirve el texto.
  }
  return t.slice(0, 200) || `respuesta ${r.status}`;
}

/** Pide con hasta tres intentos si se corta la red o el servidor está ocupado. */
async function pedir(url: string, init: RequestInit): Promise<Response> {
  const lectura = init.method === "GET";
  for (let intento = 1; ; intento++) {
    try {
      const r = await fetch(url, { ...init, cache: "no-store", signal: AbortSignal.timeout(lectura ? ESPERA_LECTURA_MS : ESPERA_MS) });
      // El cuerpo también se puede cortar a mitad: se lee aquí para que cuente en los intentos.
      if (lectura && r.ok) return new Response(await r.arrayBuffer(), { status: r.status, headers: r.headers });
      if (r.ok || ![502, 503, 504].includes(r.status) || intento === 3) return r;
    } catch (e) {
      if (intento === 3) throw new Error(`Sin conexión con la base (${e instanceof Error ? e.message : String(e)}).`);
    }
    await new Promise((s) => setTimeout(s, intento * 2000));
  }
}

/** La única puerta a producción: siempre GET. */
async function leerProduccion(ruta: string, extra: Record<string, string> = {}): Promise<Response> {
  const { prod } = bases();
  const r = await pedir(`${prod.url}/rest/v1/${ruta}`, { method: "GET", headers: { ...cabeceras(prod), ...extra } });
  if (!r.ok) throw new Error(`Producción no dejó leer: ${await mensajeDeError(r)}`);
  return r;
}

async function enDev(ruta: string, cuerpo: string | null, extra: Record<string, string> = {}): Promise<Response> {
  const { dev } = bases();
  const r = await pedir(`${dev.url}/rest/v1/${ruta}`, {
    method: cuerpo === null ? "GET" : "POST",
    headers: { ...cabeceras(dev), ...(cuerpo === null ? {} : { "Content-Type": "application/json" }), ...extra },
    ...(cuerpo === null ? {} : { body: cuerpo }),
  });
  if (!r.ok) {
    const m = await mensajeDeError(r);
    if (r.status === 404 && /dev_copia_/.test(m)) throw new FaltaInstalar();
    throw new Error(m);
  }
  return r;
}

/** Las funciones de apoyo no están en la base de desarrollo. */
export class FaltaInstalar extends Error {
  constructor() {
    super("Falta instalar las funciones de la copia en la base de desarrollo.");
  }
}

// ── Tablas ───────────────────────────────────────────────────────────────────

interface TablaDev {
  tabla: string;
  llave: string[];
  filas: number;
  bytes: number;
}

const tablasDeDesarrollo = async (): Promise<TablaDev[]> => (await enDev("rpc/dev_copia_tablas", "{}")).json();

export interface EstadoCopia {
  tabla: string;
  estado: string;
  desde: string | null;
  hasta: string | null;
  filas: number;
  rechazadas: number;
  detalle: string | null;
  actualizada_at: string;
}

export interface TablaCopiable {
  tabla: string;
  tipo: TipoCopia;
  filas: number;
  bytes: number;
  copia: EstadoCopia | null;
  /** Nueva y sin clasificar: no va escogida. */
  revisar: PorRevisar | null;
}

/** Tablas y vistas que publica la API de una base, con sus columnas. */
async function esquemaDe(r: Response): Promise<Record<string, string[]>> {
  const api = (await r.json()) as { definitions?: Record<string, { properties?: Record<string, unknown> }> };
  return Object.fromEntries(Object.entries(api.definitions ?? {}).map(([t, d]) => [t, Object.keys(d.properties ?? {})]));
}

let conteos: { hasta: number; filas: Promise<Map<string, number>> } | null = null;

/**
 * Filas aproximadas en producción (las que estima Postgres, sin contarlas).
 * Una tabla nueva está vacía en desarrollo, así que allá no se ve su peso.
 * Diez minutos en memoria. Lo que no se pueda leer no sale.
 */
function filasEnProduccion(tablas: string[]): Promise<Map<string, number>> {
  if (conteos && conteos.hasta > Date.now()) return conteos.filas;
  const filas = (async () => {
    const salida = new Map<string, number>();
    const cola = [...tablas];
    await Promise.all(
      Array.from({ length: 8 }, async () => {
        for (let t = cola.pop(); t; t = cola.pop()) {
          try {
            const r = await leerProduccion(`${t}?select=*&limit=1`, { Prefer: "count=planned" });
            const total = Number(r.headers.get("content-range")?.split("/")[1]);
            if (Number.isFinite(total)) salida.set(t, total);
          } catch {
            // Sin el dato no se marca como pesada; al copiarla se verá el error.
          }
        }
      })
    );
    return salida;
  })();
  conteos = { hasta: Date.now() + 10 * 60_000, filas };
  return filas;
}

export interface Copiables {
  tablas: TablaCopiable[];
  protegidas: string[];
  soloDesarrollo: string[];
  faltan: ReturnType<typeof faltaEnDesarrollo>;
  bytes: number;
}

/** Las tablas que están en las dos bases y se pueden copiar, con su última copia y lo que hay que revisar. */
export async function tablasCopiables(): Promise<Copiables> {
  const [dev, esquemaProd, esquemaDev, estados] = await Promise.all([
    tablasDeDesarrollo(),
    leerProduccion("").then(esquemaDe),
    enDev("", null).then(esquemaDe),
    enDev("dev_copia_estado?select=*", null).then((r) => r.json() as Promise<EstadoCopia[]>),
  ]);
  const enProd = new Set(Object.keys(esquemaProd));
  const filasProd = await filasEnProduccion(
    dev.filter((t) => enProd.has(t.tabla) && tipoDeCopia(t.tabla) === "completa").map((t) => t.tabla)
  );
  const copias = new Map(estados.map((e) => [e.tabla, e]));
  const tablas: TablaCopiable[] = [];
  const protegidas: string[] = [];
  const soloDesarrollo: string[] = [];
  for (const t of dev) {
    const tipo = tipoDeCopia(t.tabla);
    if (!tipo) protegidas.push(t.tabla);
    else if (!enProd.has(t.tabla)) soloDesarrollo.push(t.tabla);
    else tablas.push({ tabla: t.tabla, tipo, filas: t.filas, bytes: t.bytes, copia: copias.get(t.tabla) ?? null, revisar: porRevisar(t.tabla, esquemaProd[t.tabla], filasProd.get(t.tabla) ?? null) });
  }
  return { tablas, protegidas, soloDesarrollo, faltan: faltaEnDesarrollo(esquemaProd, esquemaDev), bytes: dev.reduce((s, t) => s + t.bytes, 0) };
}

// ── Un paso ──────────────────────────────────────────────────────────────────

async function documentosDelRango(cabeza: string, rango: Rango, hoy: string) {
  const salida: { empresa: string; llave_doc: string | null }[] = [];
  for (const filtro of partesDelRango(cabeza, rango, hoy)) {
    for (let desde = 0; ; desde += FILAS_POR_PAGINA) {
      const r = await leerProduccion(
        `${cabeza}?select=empresa,llave_doc&${filtro}&order=empresa,ide&limit=${FILAS_POR_PAGINA}&offset=${desde}`
      );
      const filas = (await r.json()) as typeof salida;
      salida.push(...filas);
      if (filas.length < FILAS_POR_PAGINA) break;
    }
  }
  return salida;
}

async function partesDe(tabla: string, rango: Rango, hoy: string): Promise<string[]> {
  if (tabla in POR_DOCUMENTO) return partesPorDocumento(await documentosDelRango(POR_DOCUMENTO[tabla], rango, hoy));
  if (tabla in POR_RANGO) return partesDelRango(tabla, rango, hoy);
  return [filtroCompleta(tabla)];
}

interface Lote {
  leidas: number;
  filas: number;
  rechazadas: number;
  motivo: string | null;
}

async function copiarPagina(tabla: string, filtro: string, orden: string, pagina: number): Promise<Lote> {
  const r = await leerProduccion(
    `${tabla}?select=*${filtro ? `&${filtro}` : ""}${orden ? `&order=${orden}` : ""}&limit=${FILAS_POR_PAGINA}&offset=${pagina * FILAS_POR_PAGINA}`
  );
  const leidas = filasDelRango(r.headers.get("content-range"));
  const texto = await r.text();
  if (!leidas) return { leidas: 0, filas: 0, rechazadas: 0, motivo: null };
  const g = (await (await enDev("rpc/dev_copia_cargar", `{"p_tabla":${JSON.stringify(tabla)},"p_filas":${texto}}`)).json()) as {
    filas: number;
    rechazadas: number;
    motivo?: string;
  };
  return { leidas, filas: g.filas, rechazadas: g.rechazadas, motivo: g.motivo ?? null };
}

async function anotar(tabla: string, estado: string, rango: Rango | null, c: Cursor, detalle: string | null) {
  await enDev(
    "dev_copia_estado",
    JSON.stringify({
      tabla,
      estado,
      desde: rango?.desde ?? null,
      hasta: rango?.hasta ?? null,
      filas: c.filas,
      rechazadas: c.rechazadas,
      detalle,
      actualizada_at: new Date().toISOString(),
    }),
    { Prefer: "resolution=merge-duplicates,return=minimal" }
  );
}

export interface PedidoDeCopia {
  tabla: string;
  rango: Rango;
  reemplazar: boolean;
  cursor: Cursor | null;
}

export interface AvanceDeCopia {
  cursor: Cursor;
  terminada: boolean;
  /** De 0 a 1, o null si no se sabe (tabla completa). */
  avance: number | null;
}

/**
 * Copia una tabla hasta terminarla o hasta `limite` (ms). Si no alcanza,
 * devuelve por dónde va y se vuelve a llamar con ese cursor. Al repetir un
 * lote no se duplica nada (se actualiza por la llave); una tabla sin llave que
 * falla a medias se vuelve a empezar desde cero.
 */
export async function copiarTabla(p: PedidoDeCopia, limite: number, hoy: string): Promise<AvanceDeCopia> {
  const tipo = tipoDeCopia(p.tabla);
  const info = tipo ? (await tablasDeDesarrollo()).find((t) => t.tabla === p.tabla) : undefined;
  if (!tipo || !info) throw new Error(`La tabla ${p.tabla} no se copia.`);
  const rango = tipo === "rango" ? p.rango : null;

  let c: Cursor = { ...(p.cursor ?? CURSOR_INICIAL) };
  try {
    // Antes de vaciar: si producción no responde, desarrollo queda como estaba.
    const partes = await partesDe(p.tabla, p.rango, hoy);
    // Sin llave no se sabe qué fila ya está: no se puede retomar ni repetir.
    const orden = info.llave.join(",");
    if (!p.cursor) {
      if (partes.length) await leerProduccion(`${p.tabla}?select=*${partes[0] ? `&${partes[0]}` : ""}&limit=1`);
      if (seVacia(p.tabla, p.reemplazar, info.llave.length > 0)) await enDev("rpc/dev_copia_vaciar", JSON.stringify({ p_tabla: p.tabla }));
      await anotar(p.tabla, "copiando", rango, c, null);
    }

    while (c.parte < partes.length && Date.now() < limite) {
      // La primera página sola: casi todas las partes caben en una.
      const cuantas = c.pagina === 0 ? 1 : A_LA_VEZ;
      const lotes = await Promise.all(
        Array.from({ length: cuantas }, (_, i) => copiarPagina(p.tabla, partes[c.parte], orden, c.pagina + i))
      );
      const acabo = lotes.some((l) => l.leidas < FILAS_POR_PAGINA);
      c = {
        parte: acabo ? c.parte + 1 : c.parte,
        pagina: acabo ? 0 : c.pagina + cuantas,
        filas: c.filas + lotes.reduce((s, l) => s + l.filas, 0),
        rechazadas: c.rechazadas + lotes.reduce((s, l) => s + l.rechazadas, 0),
        motivo: lotes.find((l) => l.motivo)?.motivo ?? c.motivo,
      };
    }

    const terminada = c.parte >= partes.length;
    if (terminada) await enDev("rpc/dev_copia_cerrar", JSON.stringify({ p_tabla: p.tabla }));
    await anotar(p.tabla, terminada ? "lista" : "copiando", rango, c, c.motivo);
    return { cursor: c, terminada, avance: partes.length > 1 ? c.parte / partes.length : null };
  } catch (e) {
    if (!(e instanceof FaltaInstalar)) {
      await anotar(p.tabla, "error", rango, c, e instanceof Error ? e.message : String(e)).catch(() => {});
    }
    throw e;
  }
}
