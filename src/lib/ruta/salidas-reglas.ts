/**
 * Gestivo Ruta: dónde se sale la gente de una ruta, juntando las prácticas en
 * la calle. Sirve para saber dónde falta un aviso. Pura.
 */
import type { LineaIndexada } from "../operativo/rutas-gps-reglas";
import { distanciaM, type Coord } from "../operativo/rutas-kml-reglas";
import { candidatos, longitudDe } from "./avance-reglas";
import type { SalidaPractica } from "./practica-reglas";
import type { PuntoRecorrido } from "./recorrido";

/** Una práctica en la calle, sin decir de quién. */
export interface PracticaSalidas {
  id: string;
  /** El mismo número, la misma persona. */
  persona: number;
  inicio: string;
  porcentaje: number;
  salidas: SalidaPractica[];
  tieneRecorrido: boolean;
}
/** Una salida, para pedir por dónde se fue. */
export interface CualSalida {
  practicaId: string;
  hora: string;
}
export interface SitioSalida {
  id: string;
  /** Metros desde el inicio de la ruta de hoy. */
  avanceM: number;
  veces: number;
  personas: number;
  /** Cuántas personas llegaron hasta ese sitio. */
  pasaron: number;
  /** Cuánto más adelante vuelven, de ordinario; null si nadie volvió. */
  vuelveM: number | null;
  ultima: string;
  /** Las que tienen recorrido, de la más nueva a la más vieja. */
  recorridos: CualSalida[];
}

/** Dos salidas a menos de esto son el mismo sitio. */
const JUNTAS_M = 150;
/** Más lejos del trazado de hoy, ese pedazo de la ruta ya no existe. */
const EN_LA_RUTA_M = 60;

const mediana = (x: number[]) => [...x].sort((a, b) => a - b)[x.length >> 1];

/** Los sitios, primero donde se sale más gente. `viejas`: salidas donde la ruta ya no pasa. */
export function sitiosDeSalida(linea: LineaIndexada, practicas: PracticaSalidas[]): { sitios: SitioSalida[]; viejas: number } {
  const largo = longitudDe(linea);
  let viejas = 0;
  const todas = practicas
    .flatMap((p) =>
      p.salidas.flatMap((s) => {
        // La práctica pudo ser con otro trazado: se ubica por el sitio, y el avance dice si iba o venía.
        const c = candidatos(linea, [s.lon, s.lat], EN_LA_RUTA_M).sort((a, b) => Math.abs(a.avanceM - s.avanceM) - Math.abs(b.avanceM - s.avanceM))[0];
        if (!c) {
          viejas++;
          return [];
        }
        return [{ p, s, m: c.avanceM }];
      })
    )
    .sort((a, b) => a.m - b.m);

  const grupos: (typeof todas)[] = [];
  for (const x of todas) {
    const g = grupos.at(-1);
    // Desde la primera del grupo: una cadena de salidas seguidas no se vuelve un solo sitio.
    if (g && x.m - g[0].m <= JUNTAS_M) g.push(x);
    else grupos.push([x]);
  }
  const personas = (x: { persona: number }[]) => new Set(x.map((y) => y.persona)).size;
  const sitios = grupos.map((g): SitioSalida => {
    const avanceM = Math.round(mediana(g.map((x) => x.m)));
    const adelante = g.flatMap(({ s }) => (s.vuelveM == null ? [] : [s.vuelveM - s.avanceM]));
    const nuevas = [...g].sort((a, b) => b.s.hora.localeCompare(a.s.hora));
    const seSalieron = g.map((x) => x.p);
    return {
      id: String(avanceM), avanceM, veces: g.length, personas: personas(seSalieron),
      // El porcentaje va redondeado: quien se salió ahí, llegó ahí.
      pasaron: personas([...seSalieron, ...practicas.filter((p) => (p.porcentaje / 100) * largo >= avanceM)]),
      vuelveM: adelante.length ? Math.round(mediana(adelante)) : null, ultima: nuevas[0].s.hora,
      recorridos: nuevas.filter((x) => x.p.tieneRecorrido).map((x) => ({ practicaId: x.p.id, hora: x.s.hora })),
    };
  });
  return { sitios: sitios.sort((a, b) => b.personas - a.personas || b.veces - a.veces || a.avanceM - b.avanceM), viejas };
}

/** La guía tarda unos segundos en estar segura de que se salió. */
const ANTES_MS = 15_000;
const PASO_M = 15;

/** Por dónde se fue en esa salida, hasta volver a la ruta; null si no está en el recorrido. */
export function caminoDeSalida(puntos: PuntoRecorrido[], hora: string): Coord[] | null {
  const t = Date.parse(hora);
  // El recorrido guarda la hora en segundos.
  const i = puntos.findIndex((p) => p.t >= t - 1000 && p.estado === 1);
  if (i < 0 || puntos[i].t - t > 5000) return null;
  let desde = i;
  while (desde > 0 && puntos[desde - 1].t >= puntos[i].t - ANTES_MS) desde--;
  let hasta = i;
  while (hasta + 1 < puntos.length && puntos[hasta].estado === 1) hasta++;
  const out: Coord[] = [];
  for (const p of puntos.slice(desde, hasta + 1)) {
    if (p.precisionM != null && p.precisionM > 45) continue;
    const c: Coord = [p.lon, p.lat];
    if (!out.length || distanciaM(out[out.length - 1], c) >= PASO_M) out.push(c);
  }
  return out.length > 1 ? out : null;
}
