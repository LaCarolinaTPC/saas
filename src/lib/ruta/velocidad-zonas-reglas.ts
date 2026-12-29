/**
 * Gestivo Ruta: zonas del trazado donde los buses suelen ir a 60 km/h o más.
 * Sirven para avisar «controle la velocidad», no para saber el límite. Pura.
 *
 * Los registros no dicen hacia dónde iba el bus: si la ida y la vuelta van por
 * la misma calle, la zona sale en las dos pasadas.
 */
import type { LineaIndexada } from "../operativo/rutas-gps-reglas";
import { candidatos, longitudDe } from "./avance-reglas";
import type { AvisoPropuesto } from "./peligros-reglas";

/** Excesos en un sitio y un día: longitud, latitud, fecha, registros. */
export type ExcesoSitio = [number, number, string, number];

const RADIO_M = 25;
const PASO_M = 100;
/** En 100 m de ruta y 30 días: menos que esto son casos sueltos. */
const REGISTROS_MIN = 60;
const DIAS_MIN = 10;
/** Dos trozos separados por menos de esto son la misma zona. */
const JUNTAR_M = 300;
/** Al volver a calcular, una zona que empieza a menos de esto es la misma. */
const MISMA_ZONA_M = 500;

export interface ZonaVelocidad {
  desdeM: number;
  hastaM: number;
}

export function zonasVelocidad(linea: LineaIndexada, excesos: ExcesoSitio[]): ZonaVelocidad[] {
  const trozos = new Map<number, { n: number; dias: Set<string> }>();
  const pasadas = new Map<string, number[]>();
  for (const [lon, lat, dia, n] of excesos) {
    const sitio = `${lon},${lat}`;
    let ks = pasadas.get(sitio);
    if (!ks) {
      ks = candidatos(linea, [lon, lat], RADIO_M).map((c) => Math.floor(c.avanceM / PASO_M));
      pasadas.set(sitio, ks);
    }
    for (const k of ks) {
      const t = trozos.get(k) ?? { n: 0, dias: new Set<string>() };
      t.n += n;
      t.dias.add(dia);
      trozos.set(k, t);
    }
  }
  const largo = Math.floor(longitudDe(linea));
  const out: ZonaVelocidad[] = [];
  for (const [k] of [...trozos].filter(([, t]) => t.n >= REGISTROS_MIN && t.dias.size >= DIAS_MIN).sort((a, b) => a[0] - b[0])) {
    const u = out[out.length - 1];
    const hastaM = Math.min(largo, (k + 1) * PASO_M);
    if (u && k * PASO_M - u.hastaM < JUNTAR_M) u.hastaM = hastaM;
    else out.push({ desdeM: k * PASO_M, hastaM });
  }
  return out;
}

/**
 * Un aviso por zona. `previos`: las zonas que la ruta ya tenía; una que se
 * corrió un poco conserva su llave, para no revivir la que alguien apagó.
 */
export function avisosDeVelocidad(ruta: string, zonas: ZonaVelocidad[], previos: { ref: string; avanceM: number }[]): AvisoPropuesto[] {
  const libres = [...previos];
  const usadas = new Set<string>(previos.map((p) => p.ref));
  // Primero se reparten las parejas más cercanas.
  const parejas = zonas
    .flatMap((z, i) => libres.map((p) => ({ i, ref: p.ref, d: Math.abs(p.avanceM - z.desdeM) })))
    .filter((x) => x.d <= MISMA_ZONA_M)
    .sort((a, b) => a.d - b.d);
  const refDe = new Map<number, string>();
  const dadas = new Set<string>();
  for (const x of parejas) {
    if (refDe.has(x.i) || dadas.has(x.ref)) continue;
    refDe.set(x.i, x.ref);
    dadas.add(x.ref);
  }
  return zonas.map((z, i) => {
    let ref = refDe.get(i);
    if (!ref) {
      ref = `${ruta}|${z.desdeM}`;
      for (let n = 2; usadas.has(ref); n++) ref = `${ruta}|${z.desdeM}-${n}`;
      usadas.add(ref);
    }
    return {
      fuente: "vel_zona", ref, tipo: "advertencia", icono: "velocidad", texto: "Controle la velocidad",
      critico: false, apagado: false, avancesM: [z.desdeM], finM: z.hastaM,
    };
  });
}
