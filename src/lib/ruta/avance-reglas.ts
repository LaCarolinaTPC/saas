/**
 * Gestivo Ruta: posición sobre el trazado cuando la ruta pasa más de una vez
 * por la misma calle (la ida y la vuelta). Lógica pura, compartida por
 * Gestivo y por la app de la tableta: sin red, sin base y sin DOM.
 *
 * `proyectar` (Operativo, en vivo) busca en toda la línea y no se toca. Aquí:
 *  - `candidatos`: cada pasada de la ruta cerca de un punto, para escoger la
 *    que respeta un orden (puntos de marcación).
 *  - `proyectarEnVentana`: solo entre unos metros atrás y adelante del último
 *    avance (guía en la calle).
 */
import {
  DIF_RUMBO_MAX_GRADOS, VELOCIDAD_MIN_RUMBO_KPH, difAngular, type LineaIndexada, type Proyeccion,
} from "../operativo/rutas-gps-reglas";
import { distPuntoSegmento, proyector, type Coord } from "../operativo/rutas-kml-reglas";

export const longitudDe = (linea: LineaIndexada): number => linea.acumM[linea.acumM.length - 1] ?? 0;

/** Una pasada de la ruta cerca de un punto. */
export interface Candidato {
  avanceM: number;
  distanciaM: number;
  tramo: number;
}

/**
 * Las pasadas de la línea a `radioM` o menos del punto: una por cada vez que
 * la ruta se acerca, con el sitio más cercano de cada una. Ordenadas por
 * avance. Tramos seguidos dentro del radio son la misma pasada, salvo que sus
 * sitios más cercanos queden lejos entre sí sobre la línea: es un retorno
 * dibujado con dos tramos largos (va hasta la punta y vuelve).
 */
export function candidatos(linea: LineaIndexada, punto: Coord, radioM: number): Candidato[] {
  const p = proyector(linea.latRef);
  const xy = p(punto);
  const out: Candidato[] = [];
  let actual: Candidato | null = null;
  let ultimoAvanceM = 0;
  let a = p(linea.coords[0]);
  for (let i = 0; i < linea.coords.length - 1; i++) {
    const b = p(linea.coords[i + 1]);
    const { d, t } = distPuntoSegmento(xy, a, b);
    if (d <= radioM) {
      const avanceM = linea.acumM[i] + t * (linea.acumM[i + 1] - linea.acumM[i]);
      if (actual && avanceM - ultimoAvanceM > 2 * radioM) {
        out.push(actual);
        actual = null;
      }
      if (!actual || d < actual.distanciaM) actual = { avanceM, distanciaM: d, tramo: i };
      ultimoAvanceM = avanceM;
    } else if (actual) {
      out.push(actual);
      actual = null;
    }
    a = b;
  }
  if (actual) out.push(actual);
  return out;
}

/** Índice del tramo que contiene ese avance (búsqueda binaria). */
export function tramoEnAvance(linea: LineaIndexada, avanceM: number): number {
  const n = linea.acumM.length;
  if (n < 2) return 0;
  let lo = 0;
  let hi = n - 2;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (linea.acumM[mid] <= avanceM) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

/** Coordenada del trazado a esos metros del inicio (se recorta a la línea). */
export function puntoEnAvance(linea: LineaIndexada, avanceM: number): Coord {
  if (linea.coords.length === 0) return [0, 0];
  if (linea.coords.length === 1) return linea.coords[0];
  const m = Math.min(Math.max(avanceM, 0), longitudDe(linea));
  const i = tramoEnAvance(linea, m);
  const largo = linea.acumM[i + 1] - linea.acumM[i];
  const t = largo > 0 ? (m - linea.acumM[i]) / largo : 0;
  const [a, b] = [linea.coords[i], linea.coords[i + 1]];
  return [a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1])];
}

/** Sentido de la ruta (0 = norte, horario) en ese avance. */
export function rumboEnAvance(linea: LineaIndexada, avanceM: number): number {
  return linea.rumbos[tramoEnAvance(linea, Math.min(Math.max(avanceM, 0), longitudDe(linea)))] ?? 0;
}

export interface Ventana {
  /** Metros hacia atrás del último avance donde todavía se busca. */
  atrasM?: number;
  /** Metros hacia adelante. */
  adelanteM?: number;
  rumbo?: number | null;
  velocidadKph?: number | null;
}

export const VENTANA_ATRAS_M = 100;
export const VENTANA_ADELANTE_M = 500;

/**
 * Proyecta un punto solo sobre la parte de la línea que va de `atrasM` antes
 * a `adelanteM` después del último avance. Así la vuelta por la misma calle no
 * se confunde con la ida. Con rumbo confiable prefiere el tramo que va en el
 * mismo sentido. Null si la línea no tiene tramos.
 *
 * El que llama decide qué hacer si la distancia es grande (varias lecturas
 * así: buscar en toda la línea con `proyectar`).
 */
export function proyectarEnVentana(
  linea: LineaIndexada,
  punto: Coord,
  avancePrevioM: number,
  { atrasM = VENTANA_ATRAS_M, adelanteM = VENTANA_ADELANTE_M, rumbo = null, velocidadKph = null }: Ventana = {}
): Proyeccion | null {
  if (linea.coords.length < 2) return null;
  const desde = Math.max(0, avancePrevioM - atrasM);
  const hasta = Math.min(longitudDe(linea), avancePrevioM + adelanteM);
  const iDesde = tramoEnAvance(linea, desde);
  const iHasta = tramoEnAvance(linea, hasta);
  const p = proyector(linea.latRef);
  const xy = p(punto);
  const usarRumbo = rumbo != null && (velocidadKph ?? 0) >= VELOCIDAD_MIN_RUMBO_KPH;

  let mejor: Candidato | null = null;
  let mejorSentido: Candidato | null = null;
  for (let i = iDesde; i <= iHasta; i++) {
    const largo = linea.acumM[i + 1] - linea.acumM[i];
    const { d: dLibre, t: tLibre } = distPuntoSegmento(xy, p(linea.coords[i]), p(linea.coords[i + 1]));
    // El sitio más cercano del tramo, sin salirse de la ventana.
    let avanceM = linea.acumM[i] + tLibre * largo;
    let d = dLibre;
    if (avanceM < desde || avanceM > hasta) {
      avanceM = Math.min(Math.max(avanceM, desde), hasta);
      const [x, y] = p(puntoEnAvance(linea, avanceM));
      d = Math.hypot(xy[0] - x, xy[1] - y);
    }
    const c: Candidato = { avanceM, distanciaM: d, tramo: i };
    if (!mejor || d < mejor.distanciaM) mejor = c;
    if (usarRumbo && difAngular(rumbo!, linea.rumbos[i]) <= DIF_RUMBO_MAX_GRADOS && (!mejorSentido || d < mejorSentido.distanciaM)) {
      mejorSentido = c;
    }
  }
  if (!mejor) return null;
  // Mismo criterio de `proyectar`: un tramo en el mismo sentido, apenas más
  // lejos, es el que corresponde.
  let elegido = mejor;
  let sentidoOk: boolean | null = null;
  if (usarRumbo) {
    if (mejorSentido && mejorSentido.distanciaM <= mejor.distanciaM + 60) {
      elegido = mejorSentido;
      sentidoOk = true;
    } else {
      sentidoOk = false;
    }
  }
  return { distanciaM: elegido.distanciaM, avanceM: elegido.avanceM, tramo: elegido.tramo, sentidoOk };
}

/**
 * El pedazo del trazado entre dos avances, con sus extremos exactos: para
 * dibujar un tramo (un aviso que dura varios metros).
 */
export function tramoDeLinea(linea: LineaIndexada, desdeM: number, hastaM: number): Coord[] {
  const largo = longitudDe(linea);
  const a = Math.min(Math.max(Math.min(desdeM, hastaM), 0), largo);
  const b = Math.min(Math.max(Math.max(desdeM, hastaM), 0), largo);
  if (linea.coords.length < 2) return [];
  const out: Coord[] = [puntoEnAvance(linea, a)];
  for (let i = tramoEnAvance(linea, a) + 1; i < linea.coords.length && linea.acumM[i] < b; i++) {
    if (linea.acumM[i] > a) out.push(linea.coords[i]);
  }
  out.push(puntoEnAvance(linea, b));
  return out;
}
