/**
 * Gestivo Ruta: puntos de marcación (dónde se marca la cartulina). Lógica
 * pura, compartida por Gestivo y por la app de la tableta.
 *
 *  - Cuáles, en qué orden y a qué minuto: de la planilla de GEMA
 *    (`cumplimientos`, agrupada por la función `ruta_marcacion_gema`).
 *  - Dónde quedan: de las geocercas de `puntos_virtuales` con el mismo nombre.
 *  - Sobre el trazado: obligando el orden de la planilla. Cuando la ida y la
 *    vuelta van por la misma calle la posición sola no basta: en la A -- 16,
 *    K8-C38B se proyectaba en la vuelta siendo el primer punto.
 */
import { proyectar, type LineaIndexada } from "../operativo/rutas-gps-reglas";
import type { Coord } from "../operativo/rutas-kml-reglas";
import { candidatos, longitudDe, puntoEnAvance, type Candidato } from "./avance-reglas";

/** Una fila de `ruta_marcacion_gema`: viajes con ese minuto programado. */
export interface FilaGema {
  abreviatura: string;
  punto_control: string;
  /** Hora de despacho (0 a 23). */
  hora: number;
  /** Minutos programados desde el despacho hasta el reloj. */
  minutos: number;
  viajes: number;
}

export interface PuntoPlanilla {
  abreviatura: string;
  nombre: string;
  /** 1 = el primero después de salir. */
  orden: number;
  /** Minuto programado más común, sin mirar la hora. */
  minutos: number;
  /** Minuto programado más común para cada hora de despacho. */
  minutosPorHora: Record<string, number>;
  viajes: number;
}

/** Un punto que sale en menos de esta parte de los viajes es ruido (reprogramaciones). */
const PARTE_MINIMA_VIAJES = 0.2;

/** El valor con más viajes; si empatan, el menor. */
function masComun(conteo: Map<number, number>): number {
  let mejor = 0;
  let max = -1;
  for (const [valor, n] of conteo) {
    if (n > max || (n === max && valor < mejor)) {
      mejor = valor;
      max = n;
    }
  }
  return mejor;
}

/** Planilla de la ruta: sus puntos en orden, con los minutos programados. */
export function planillaDesdeGema(filas: FilaGema[]): PuntoPlanilla[] {
  const porPunto = new Map<string, { nombre: string; viajes: number; total: Map<number, number>; porHora: Map<number, Map<number, number>> }>();
  for (const f of filas) {
    const abreviatura = (f.abreviatura ?? "").trim();
    const viajes = Number(f.viajes) || 0;
    const minutos = Number(f.minutos);
    const hora = Number(f.hora);
    if (!abreviatura || viajes <= 0 || !Number.isFinite(minutos) || !Number.isFinite(hora)) continue;
    let p = porPunto.get(abreviatura);
    if (!p) {
      p = { nombre: (f.punto_control ?? "").trim() || abreviatura, viajes: 0, total: new Map(), porHora: new Map() };
      porPunto.set(abreviatura, p);
    }
    p.viajes += viajes;
    p.total.set(minutos, (p.total.get(minutos) ?? 0) + viajes);
    const h = p.porHora.get(hora) ?? new Map<number, number>();
    h.set(minutos, (h.get(minutos) ?? 0) + viajes);
    p.porHora.set(hora, h);
  }
  const maxViajes = Math.max(0, ...[...porPunto.values()].map((p) => p.viajes));
  const puntos = [...porPunto.entries()]
    .filter(([, p]) => p.viajes >= maxViajes * PARTE_MINIMA_VIAJES)
    .map(([abreviatura, p]) => ({
      abreviatura,
      nombre: p.nombre,
      orden: 0,
      minutos: masComun(p.total),
      minutosPorHora: Object.fromEntries([...p.porHora.entries()].sort((a, b) => a[0] - b[0]).map(([h, c]) => [String(h), masComun(c)])),
      viajes: p.viajes,
    }))
    .sort((a, b) => a.minutos - b.minutos || a.abreviatura.localeCompare(b.abreviatura));
  puntos.forEach((p, i) => (p.orden = i + 1));
  return puntos;
}

export interface Geocerca {
  nombre: string;
  lat: number;
  lon: number;
}

export type OrigenPunto = "geocerca" | "final" | "interpolado" | "manual";

export interface PuntoUbicado {
  abreviatura: string;
  nombre: string;
  orden: number;
  lat: number;
  lon: number;
  avanceM: number;
  /** De la geocerca al trazado; null si no hay geocerca. */
  distanciaM: number | null;
  origen: OrigenPunto;
}

/** Radio en que se buscan las pasadas de la ruta cerca de una geocerca. */
export const RADIO_GEOCERCA_M = 80;
/** Separación mínima entre dos puntos seguidos sobre el trazado. */
const SEPARACION_MIN_M = 1;

const normal = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/\s+/g, " ").trim().toUpperCase();

/**
 * Ubica los puntos de la planilla sobre el trazado, en su orden.
 *
 * Cada punto con geocerca tiene una o más pasadas candidatas (ida, vuelta);
 * se escoge la combinación con avance siempre creciente que queda más cerca
 * de las geocercas. Un punto sin geocerca se pone al final del trazado si es
 * el último (la terminal) o repartido por minutos entre sus vecinos.
 */
export function ubicarEnOrden(
  linea: LineaIndexada,
  planilla: PuntoPlanilla[],
  geocercas: Geocerca[],
  radioM: number = RADIO_GEOCERCA_M
): PuntoUbicado[] {
  const puntos = [...planilla].sort((a, b) => a.orden - b.orden);
  const largo = longitudDe(linea);
  if (linea.coords.length < 2) return [];

  // Pasadas candidatas de cada punto con geocerca.
  const opciones: (Candidato[] | null)[] = puntos.map((p) => {
    const suyas = geocercas.filter((g) => normal(g.nombre) === normal(p.nombre));
    if (!suyas.length) return null;
    const out: Candidato[] = [];
    for (const g of suyas) {
      const cerca = candidatos(linea, [g.lon, g.lat], radioM);
      if (cerca.length) out.push(...cerca);
      else {
        // Geocerca lejos del trazado: se toma el sitio más cercano, y la
        // distancia queda a la vista para que alguien lo revise.
        const pr = proyectar(linea, [g.lon, g.lat]);
        out.push({ avanceM: pr.avanceM, distanciaM: pr.distanciaM, tramo: pr.tramo });
      }
    }
    return out.sort((a, b) => a.avanceM - b.avanceM);
  });

  // Programación dinámica sobre los puntos con geocerca: costo mínimo con
  // avance estrictamente creciente.
  const conGeo = puntos.map((_, i) => i).filter((i) => opciones[i]);
  const costo: number[][] = [];
  const previo: number[][] = [];
  conGeo.forEach((i, k) => {
    const ops = opciones[i]!;
    costo.push(ops.map(() => Infinity));
    previo.push(ops.map(() => -1));
    ops.forEach((c, j) => {
      if (k === 0) {
        costo[k][j] = c.distanciaM;
        return;
      }
      const antes = opciones[conGeo[k - 1]]!;
      antes.forEach((a, ja) => {
        if (a.avanceM + SEPARACION_MIN_M > c.avanceM) return;
        const total = costo[k - 1][ja] + c.distanciaM;
        if (total < costo[k][j]) {
          costo[k][j] = total;
          previo[k][j] = ja;
        }
      });
    });
  });

  const elegido = new Map<number, Candidato>();
  if (conGeo.length) {
    const ultimo = conGeo.length - 1;
    let j = costo[ultimo].reduce((m, c, idx) => (c < costo[ultimo][m] ? idx : m), 0);
    if (Number.isFinite(costo[ultimo][j])) {
      for (let k = ultimo; k >= 0; k--) {
        elegido.set(conGeo[k], opciones[conGeo[k]]![j]);
        j = previo[k][j];
      }
    } else {
      // Ninguna combinación respeta el orden (geocercas mal puestas): cada
      // uno en su sitio más cercano; `validarOrden` lo va a señalar.
      for (const i of conGeo) {
        elegido.set(i, opciones[i]!.reduce((m, c) => (c.distanciaM < m.distanciaM ? c : m)));
      }
    }
  }

  return puntos.map((p, i) => {
    const c = elegido.get(i);
    if (c) {
      const [lon, lat] = puntoEnAvance(linea, c.avanceM);
      return { abreviatura: p.abreviatura, nombre: p.nombre, orden: p.orden, lat, lon, avanceM: c.avanceM, distanciaM: c.distanciaM, origen: "geocerca" as const };
    }
    // Sin geocerca: vecinos ya ubicados (o los extremos del trazado).
    let antes = { avanceM: 0, minutos: 0 };
    for (let k = i - 1; k >= 0; k--) {
      const e = elegido.get(k);
      if (e) {
        antes = { avanceM: e.avanceM, minutos: puntos[k].minutos };
        break;
      }
    }
    let despues: { avanceM: number; minutos: number } | null = null;
    for (let k = i + 1; k < puntos.length; k++) {
      const e = elegido.get(k);
      if (e) {
        despues = { avanceM: e.avanceM, minutos: puntos[k].minutos };
        break;
      }
    }
    const esUltimo = i === puntos.length - 1;
    let avanceM: number;
    let origen: OrigenPunto;
    if (esUltimo) {
      avanceM = largo;
      origen = "final";
    } else {
      // El último de la planilla (aunque tampoco tenga geocerca) va al final.
      const fin = despues ?? { avanceM: largo, minutos: puntos[puntos.length - 1].minutos };
      const tramoMin = fin.minutos - antes.minutos;
      const parte = tramoMin > 0 ? (p.minutos - antes.minutos) / tramoMin : 0.5;
      avanceM = antes.avanceM + Math.min(Math.max(parte, 0.02), 0.98) * (fin.avanceM - antes.avanceM);
      origen = "interpolado";
    }
    const [lon, lat] = puntoEnAvance(linea, avanceM);
    return { abreviatura: p.abreviatura, nombre: p.nombre, orden: p.orden, lat, lon, avanceM, distanciaM: null, origen };
  });
}

export interface PuntoEnRuta {
  id: string;
  nombre: string;
  orden: number;
  avanceM: number;
}

/** Mensaje si los puntos no quedan en el orden de la planilla; null si están bien. */
export function validarOrden(puntos: PuntoEnRuta[]): string | null {
  const orden = [...puntos].sort((a, b) => a.orden - b.orden);
  for (let i = 1; i < orden.length; i++) {
    if (orden[i].avanceM <= orden[i - 1].avanceM) {
      return `«${orden[i].nombre}» (${orden[i].orden}) queda antes de «${orden[i - 1].nombre}» (${orden[i - 1].orden}) sobre el trazado.`;
    }
  }
  return null;
}

/** Hasta dónde puede quedar del trazado el sitio donde se suelta un punto. */
export const RADIO_MOVER_M = 60;

export type ResultadoMover =
  | { ok: true; avanceM: number; lat: number; lon: number; distanciaM: number }
  | { ok: false; error: string };

/**
 * Mueve un punto al sitio del trazado más cercano a `destino`, sin dejarlo
 * fuera del orden de la planilla: tiene que quedar después del punto anterior
 * y antes del siguiente. Si la ruta pasa dos veces por ahí, toma la pasada
 * que respeta el orden.
 */
export function moverPunto(
  linea: LineaIndexada,
  puntos: PuntoEnRuta[],
  id: string,
  destino: Coord,
  radioM: number = RADIO_MOVER_M
): ResultadoMover {
  const orden = [...puntos].sort((a, b) => a.orden - b.orden);
  const i = orden.findIndex((p) => p.id === id);
  if (i < 0) return { ok: false, error: "El punto no existe." };
  const cerca = candidatos(linea, destino, radioM);
  if (!cerca.length) {
    const d = linea.coords.length > 1 ? Math.round(proyectar(linea, destino).distanciaM) : null;
    return { ok: false, error: `Suelte el punto sobre el trazado${d != null ? ` (quedó a ${d} m)` : ""}.` };
  }
  const antes = orden[i - 1] ?? null;
  const despues = orden[i + 1] ?? null;
  const validos = cerca.filter(
    (c) => (!antes || c.avanceM > antes.avanceM + SEPARACION_MIN_M) && (!despues || c.avanceM < despues.avanceM - SEPARACION_MIN_M)
  );
  if (!validos.length) {
    const limites = [antes && `después de «${antes.nombre}»`, despues && `antes de «${despues.nombre}»`].filter(Boolean).join(" y ");
    return { ok: false, error: `Ahí queda fuera del orden de la planilla: «${orden[i].nombre}» debe ir ${limites}.` };
  }
  const mejor = validos.reduce((m, c) => (c.distanciaM < m.distanciaM ? c : m));
  const [lon, lat] = puntoEnAvance(linea, mejor.avanceM);
  return { ok: true, avanceM: mejor.avanceM, lat, lon, distanciaM: mejor.distanciaM };
}
