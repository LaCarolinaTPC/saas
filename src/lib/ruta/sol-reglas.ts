/**
 * Gestivo Ruta: posición del sol y tramos donde le da de frente al conductor.
 * Fórmulas del almanaque (error de menos de medio grado). Pura.
 */
import { difAngular, type LineaIndexada } from "../operativo/rutas-gps-reglas";
import type { Coord } from "../operativo/rutas-kml-reglas";
import { longitudDe, puntoEnAvance, rumboEnAvance } from "./avance-reglas";

const RAD = Math.PI / 180;

/** Altura sobre el horizonte y acimut (0 = norte, horario), en grados. */
export function posicionSol(t: number, [lon, lat]: Coord): { altura: number; acimut: number } {
  const d = t / 86_400_000 + 2440587.5 - 2451545;
  const g = (357.529 + 0.98560028 * d) * RAD;
  const q = 280.459 + 0.98564736 * d;
  const l = (q + 1.915 * Math.sin(g) + 0.02 * Math.sin(2 * g)) * RAD;
  const e = (23.439 - 0.00000036 * d) * RAD;
  const ra = Math.atan2(Math.cos(e) * Math.sin(l), Math.cos(l));
  const dec = Math.asin(Math.sin(e) * Math.sin(l));
  const horario = (((18.697374558 + 24.06570982441908 * d) * 15 + lon) * RAD) - ra;
  const f = lat * RAD;
  const altura = Math.asin(Math.sin(f) * Math.sin(dec) + Math.cos(f) * Math.cos(dec) * Math.cos(horario));
  const acimut = Math.atan2(-Math.sin(horario), Math.tan(dec) * Math.cos(f) - Math.sin(f) * Math.cos(horario));
  return { altura: altura / RAD, acimut: ((acimut / RAD) % 360 + 360) % 360 };
}

export const SOL_ALTURA_MAX = 15;
export const SOL_FRENTE_GRADOS = 25;
/** Un pedazo más corto no alcanza a molestar. */
export const SOL_TRAMO_MIN_M = 200;
const PASO_M = 25;

/** Hasta qué avance le da el sol de frente desde `avanceM`; null si no le da, o por muy poco. */
export function solDeFrenteHasta(linea: LineaIndexada, avanceM: number, t: number): number | null {
  const sol = posicionSol(t, puntoEnAvance(linea, avanceM));
  if (sol.altura <= 0 || sol.altura >= SOL_ALTURA_MAX) return null;
  const largo = longitudDe(linea);
  let m = avanceM;
  while (m < largo && difAngular(rumboEnAvance(linea, m), sol.acimut) < SOL_FRENTE_GRADOS) m += PASO_M;
  return m - avanceM >= SOL_TRAMO_MIN_M ? Math.min(m, largo) : null;
}
