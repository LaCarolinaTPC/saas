/**
 * Gestivo Ruta: qué se hace con cada lectura del GPS. Una mala no mueve el
 * bus; muchas malas seguidas sí, para que no se quede congelado. Pura.
 */
import type { Coord } from "../operativo/rutas-kml-reglas";

export interface Lectura {
  /** Hora de la lectura (la del GPS si la trae), en milisegundos. */
  t: number;
  punto: Coord;
  /** Error que declara el GPS, en metros; null si no lo dice. */
  precisionM: number | null;
  kph: number | null;
  rumbo: number | null;
}

/** Con malas por más de esto, se usan igual para seguir sobre la línea. */
export const GPS_DEBIL_MS = 10_000;

export type UsoLectura = "buena" | "debil" | "ignorar";

/** `malasDesde`: hora de la primera mala de la racha; null si la última fue buena. */
export function usoDeLectura(malasDesde: number | null, l: Lectura, umbralM: number): { uso: UsoLectura; malasDesde: number | null } {
  if (l.precisionM == null || l.precisionM <= umbralM) return { uso: "buena", malasDesde: null };
  const desde = malasDesde ?? l.t;
  return { uso: l.t - desde > GPS_DEBIL_MS ? "debil" : "ignorar", malasDesde: desde };
}
