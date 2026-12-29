/**
 * Gestivo Ruta: comprueba que el mapa sin internet y la red de calles cubren
 * toda la ruta y la franja por donde la puede mandar el regreso. Pura.
 */
import type { LineaIndexada } from "../operativo/rutas-gps-reglas";
import { longitudDe, puntoEnAvance } from "./avance-reglas";
import { REGRESO_ADELANTE_M, callesCerca, type RedIndexada } from "./regreso-reglas";

export interface TramoFuera {
  desdeM: number;
  hastaM: number;
  motivo: "mapa" | "calles";
}

const PASO_M = 100;
const RADIO_CALLE_M = 40;
/** Un hueco corto es una calle que a OSM le falta, no una zona sin mapa. */
const HUECO_MAX_M = 300;

export function tramosSinCobertura(linea: LineaIndexada, zona: [number, number, number, number], red: RedIndexada): TramoFuera[] {
  const mLat = 111_320;
  const mLon = mLat * Math.cos((linea.latRef * Math.PI) / 180);
  const [dx, dy] = [REGRESO_ADELANTE_M / mLon, REGRESO_ADELANTE_M / mLat];
  const out: TramoFuera[] = [];
  const largo = longitudDe(linea);
  for (let m = 0; m < largo; m += PASO_M) {
    const [x, y] = puntoEnAvance(linea, m);
    const enMapa = x - dx >= zona[0] && y - dy >= zona[1] && x + dx <= zona[2] && y + dy <= zona[3];
    const motivo = !enMapa ? "mapa" : callesCerca(red, [x, y], RADIO_CALLE_M).length ? null : "calles";
    if (!motivo) continue;
    const u = out[out.length - 1];
    if (u && u.motivo === motivo && m - u.hastaM < 1) u.hastaM = Math.min(largo, m + PASO_M);
    else out.push({ desdeM: m, hastaM: Math.min(largo, m + PASO_M), motivo });
  }
  return out.filter((t) => t.motivo === "mapa" || t.hastaM - t.desdeM >= HUECO_MAX_M);
}
