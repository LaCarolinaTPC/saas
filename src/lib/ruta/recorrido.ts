/**
 * Gestivo Ruta: el recorrido completo de una práctica, una lectura del GPS por
 * segundo. La tableta lo escribe y Gestivo lo lee. Va como diferencias entre
 * lecturas y comprimido: 3,4 horas pesan unos 100 KB.
 */
import { distanciaM } from "../operativo/rutas-kml-reglas";

export const FORMATO_RECORRIDO = 1;
/** 0: en la ruta; 1: por fuera; 2: todavía no había llegado a la ruta; 3: en la ruta y por encima del límite. */
export type EstadoPunto = 0 | 1 | 2 | 3;

export interface PuntoRecorrido {
  /** Milisegundos. */
  t: number;
  lat: number;
  lon: number;
  precisionM: number | null;
  kph: number | null;
  estado: EstadoPunto;
}

interface ArchivoRecorrido {
  formato: number;
  /** Segundos desde 1970 de la primera lectura. */
  inicio: number;
  /** Diferencias con la lectura anterior: segundos, y millonésimas de grado desde cero. */
  t: number[];
  lat: number[];
  lon: number[];
  precision: (number | null)[];
  kph: (number | null)[];
  estado: number[];
}

const E6 = 1e6;
const entero = (x: number | null) => (x == null ? null : Math.round(x));

// ── Mientras se graba: una línea por lectura, para no perderla si la app se cierra ──

export const lineaDePunto = (p: PuntoRecorrido): string =>
  `${[p.t, Math.round(p.lat * E6), Math.round(p.lon * E6), entero(p.precisionM) ?? "", entero(p.kph) ?? "", p.estado].join(",")}\n`;

/** Una línea que quedó a medio escribir se descarta. */
export function leerLineas(texto: string): PuntoRecorrido[] {
  const out: PuntoRecorrido[] = [];
  for (const l of texto.split("\n").slice(0, -1)) {
    const c = l.split(",");
    const n = c.map((x) => (x === "" ? null : Number(x)));
    if (c.length !== 6 || n.some((x) => x != null && !Number.isFinite(x)) || n[0] == null || n[1] == null || n[2] == null || ![0, 1, 2, 3].includes(n[5] ?? -1)) continue;
    out.push({ t: n[0], lat: n[1] / E6, lon: n[2] / E6, precisionM: n[3], kph: n[4], estado: n[5] as EstadoPunto });
  }
  return out;
}

// ── El archivo ──

const diferencias = (x: number[], desde = 0) => x.map((v, i) => v - (i ? x[i - 1] : desde));
const sumas = (x: number[], desde = 0) => {
  let s = desde;
  return x.map((v) => (s += v));
};
const porFlujo = async (b: Uint8Array<ArrayBuffer>, f: CompressionStream | DecompressionStream) => new Uint8Array(await new Response(new Blob([b]).stream().pipeThrough(f)).arrayBuffer());

export async function codificarRecorrido(puntos: PuntoRecorrido[]): Promise<Uint8Array<ArrayBuffer>> {
  const s = puntos.map((p) => Math.round(p.t / 1000));
  const inicio = s[0] ?? 0;
  const a: ArchivoRecorrido = {
    formato: FORMATO_RECORRIDO, inicio, t: diferencias(s, inicio),
    lat: diferencias(puntos.map((p) => Math.round(p.lat * E6))), lon: diferencias(puntos.map((p) => Math.round(p.lon * E6))),
    precision: puntos.map((p) => entero(p.precisionM)), kph: puntos.map((p) => entero(p.kph)), estado: puntos.map((p) => p.estado),
  };
  return porFlujo(new TextEncoder().encode(JSON.stringify(a)), new CompressionStream("gzip"));
}

export async function decodificarRecorrido(b: Uint8Array<ArrayBuffer>): Promise<PuntoRecorrido[]> {
  const a = JSON.parse(new TextDecoder().decode(await porFlujo(b, new DecompressionStream("gzip")))) as ArchivoRecorrido;
  if (a.formato !== FORMATO_RECORRIDO) throw new Error("El recorrido es de otra versión de Gestivo Ruta.");
  const n = a.t?.length;
  if (![a.lat, a.lon, a.precision, a.kph, a.estado].every((x) => Array.isArray(x) && x.length === n)) throw new Error("El recorrido está incompleto.");
  const [t, lat, lon] = [sumas(a.t, a.inicio), sumas(a.lat), sumas(a.lon)];
  return t.map((s, i) => ({ t: s * 1000, lat: lat[i] / E6, lon: lon[i] / E6, precisionM: a.precision[i], kph: a.kph[i], estado: a.estado[i] as EstadoPunto }));
}

/** Lo que anduvo. El temblor del GPS detenido no cuenta. */
export function distanciaRecorrida(puntos: PuntoRecorrido[]): number {
  let total = 0;
  let antes: PuntoRecorrido | null = null;
  for (const p of puntos) {
    if (p.precisionM != null && p.precisionM > 45) continue;
    const m = antes ? distanciaM([antes.lon, antes.lat], [p.lon, p.lat]) : 0;
    if (!antes || m >= 15) {
      total += m;
      antes = p;
    }
  }
  return Math.round(total);
}

export interface Parada {
  desdeT: number;
  hastaT: number;
  lat: number;
  lon: number;
}
/** Donde estuvo quieto más de `minimoMs`. */
export function paradas(puntos: PuntoRecorrido[], minimoMs = 180_000, radioM = 30): Parada[] {
  const out: Parada[] = [];
  for (let i = 0; i < puntos.length; ) {
    let j = i;
    while (j + 1 < puntos.length && distanciaM([puntos[i].lon, puntos[i].lat], [puntos[j + 1].lon, puntos[j + 1].lat]) <= radioM) j++;
    if (puntos[j].t - puntos[i].t >= minimoMs) {
      out.push({ desdeT: puntos[i].t, hastaT: puntos[j].t, lat: puntos[i].lat, lon: puntos[i].lon });
      i = j + 1;
    } else i++;
  }
  return out;
}
