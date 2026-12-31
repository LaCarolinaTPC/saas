/**
 * Gestivo Ruta: camino para volver a la ruta por las calles, sin internet.
 * Respeta el sentido de las vías y los giros prohibidos, no propone vueltas en
 * U y prefiere las vías principales. Pura.
 */
import { difAngular, indexarLinea, rumbo, type LineaIndexada } from "../operativo/rutas-gps-reglas";
import { distPuntoSegmento, proyector, type Coord } from "../operativo/rutas-kml-reglas";
import { candidatos, longitudDe, puntoEnAvance, rumboEnAvance, tramoDeLinea } from "./avance-reglas";
import type { Maniobra } from "./giros-reglas";
import type { ClaseRed, RedCalles } from "./red-reglas";

/** Vuelve desde un poco antes de donde se salió hasta más adelante. */
export const REGRESO_ATRAS_M = 300;
export const REGRESO_ADELANTE_M = 1500;
const LARGO_MAX_M = 6000;
/** Hasta dónde se busca la calle en que está el bus. */
const RADIO_CALLE_M = 60;
/** Una calle es de la ruta si va encima y en el mismo sentido. */
const SOBRE_RUTA_M = 20;
const SOBRE_RUTA_GRADOS = 45;
const CELDA = 0.002;
const PESO: Record<ClaseRed, number> = { principal: 1, secundaria: 1, terciaria: 1, local: 1.5, servicio: 3 };

/** Una arista en un sentido: `2·i` va de `desde` a `hasta`; `2·i + 1`, al revés. */
export type Arco = number;

export interface RedIndexada {
  red: RedCalles;
  /** Arcos que salen de cada nodo. */
  salen: Arco[][];
  celdas: Map<string, number[]>;
  /** «arista que llega|nodo»: aristas por donde no se puede salir. */
  prohibidos: Map<string, Set<number>>;
  /** «arista que llega|nodo»: únicas aristas por donde se puede salir. */
  obligados: Map<string, Set<number>>;
}

export const lineaDe = (red: RedCalles, arco: Arco): Coord[] => {
  const a = red.aristas[arco >> 1];
  const l = [red.nodos[a.desde], ...a.forma, red.nodos[a.hasta]];
  return arco & 1 ? l.reverse() : l;
};
export const finDe = (red: RedCalles, arco: Arco) => (arco & 1 ? red.aristas[arco >> 1].desde : red.aristas[arco >> 1].hasta);
export const permitido = (red: RedCalles, arco: Arco) => (arco & 1 ? red.aristas[arco >> 1].vuelta : red.aristas[arco >> 1].ida);

export function indexarRed(red: RedCalles): RedIndexada {
  const salen: Arco[][] = red.nodos.map(() => []);
  const celdas = new Map<string, number[]>();
  red.aristas.forEach((a, i) => {
    if (a.ida) salen[a.desde].push(2 * i);
    if (a.vuelta) salen[a.hasta].push(2 * i + 1);
    const pts = [red.nodos[a.desde], ...a.forma, red.nodos[a.hasta]];
    const xs = pts.map((p) => p[0]);
    const ys = pts.map((p) => p[1]);
    for (let x = Math.floor(Math.min(...xs) / CELDA); x <= Math.floor(Math.max(...xs) / CELDA); x++) {
      for (let y = Math.floor(Math.min(...ys) / CELDA); y <= Math.floor(Math.max(...ys) / CELDA); y++) {
        const k = `${x},${y}`;
        const l = celdas.get(k);
        if (l) l.push(i);
        else celdas.set(k, [i]);
      }
    }
  });
  const prohibidos = new Map<string, Set<number>>();
  const obligados = new Map<string, Set<number>>();
  for (const r of red.prohibiciones) {
    const m = r.solo ? obligados : prohibidos;
    const k = `${r.de}|${r.nodo}`;
    m.set(k, (m.get(k) ?? new Set()).add(r.a));
  }
  return { red, salen, celdas, prohibidos, obligados };
}

export interface CalleCerca {
  arista: number;
  distanciaM: number;
  /** Dónde va por la arista, de 0 (`desde`) a 1 (`hasta`), y hacia dónde va ella ahí. */
  parte: number;
  rumbo: number;
}

/** Las calles a menos de `radioM` de un punto, de la más cercana a la más lejana. */
export function callesCerca({ red, celdas }: RedIndexada, punto: Coord, radioM = RADIO_CALLE_M): CalleCerca[] {
  const vistas = new Set<number>();
  const [cx, cy] = [Math.floor(punto[0] / CELDA), Math.floor(punto[1] / CELDA)];
  const p = proyector(punto[1]);
  const xy = p(punto);
  const out: CalleCerca[] = [];
  for (let x = cx - 1; x <= cx + 1; x++) {
    for (let y = cy - 1; y <= cy + 1; y++) {
      for (const i of celdas.get(`${x},${y}`) ?? []) {
        if (vistas.has(i)) continue;
        vistas.add(i);
        const l = indexarLinea(lineaDe(red, 2 * i));
        let mejor = { d: Infinity, m: 0, r: 0 };
        for (let k = 0; k < l.coords.length - 1; k++) {
          const { d, t } = distPuntoSegmento(xy, p(l.coords[k]), p(l.coords[k + 1]));
          if (d < mejor.d) mejor = { d, m: l.acumM[k] + t * (l.acumM[k + 1] - l.acumM[k]), r: l.rumbos[k] };
        }
        if (mejor.d <= radioM) out.push({ arista: i, distanciaM: mejor.d, parte: longitudDe(l) > 0 ? mejor.m / longitudDe(l) : 0, rumbo: mejor.r });
      }
    }
  }
  return out.sort((a, b) => a.distanciaM - b.distanciaM);
}

export interface GiroRegreso {
  /** Metros desde donde se calculó el camino. */
  avanceM: number;
  maniobra: Maniobra;
  calle: string | null;
}

export interface Regreso {
  linea: Coord[];
  largoM: number;
  giros: GiroRegreso[];
  /** Avance de la ruta donde vuelve a tomarla. */
  vuelveM: number;
}

export function maniobraDe(anguloGrados: number): Maniobra | null {
  const a = Math.abs(anguloGrados);
  if (a < 35) return null;
  if (a >= 150) return "retorno";
  const lado = anguloGrados < 0 ? "izquierda" : "derecha";
  return a <= 55 ? `leve_${lado}` : lado;
}

/** Cola de prioridad mínima. */
class Cola {
  private h: [number, Arco][] = [];
  get vacia() {
    return this.h.length === 0;
  }
  meter(c: number, a: Arco) {
    const h = this.h;
    let i = h.push([c, a]) - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (h[p][0] <= h[i][0]) break;
      [h[p], h[i]] = [h[i], h[p]];
      i = p;
    }
  }
  sacar(): [number, Arco] {
    const h = this.h;
    const r = h[0];
    const u = h.pop()!;
    if (h.length) {
      h[0] = u;
      for (let i = 0; ; ) {
        let m = i;
        for (const k of [2 * i + 1, 2 * i + 2]) if (k < h.length && h[k][0] < h[m][0]) m = k;
        if (m === i) break;
        [h[m], h[i]] = [h[i], h[m]];
        i = m;
      }
    }
    return r;
  }
}

/**
 * El camino más corto desde donde está el bus hasta una calle de la ruta, en
 * el sentido de la ruta. `rumboBus` null: puede arrancar hacia cualquier lado.
 */
export function buscarRegreso(idx: RedIndexada, ruta: LineaIndexada, punto: Coord, rumboBus: number | null, salidaM: number): Regreso | null {
  const { red, salen, prohibidos, obligados } = idx;
  const iniM = Math.max(0, salidaM - REGRESO_ATRAS_M);
  const meta = indexarLinea(tramoDeLinea(ruta, iniM, Math.min(longitudDe(ruta), salidaM + REGRESO_ADELANTE_M)));

  const vistas = new Map<Arco, number | null>();
  /** Avance de la ruta donde empieza ese arco, si va por ella; null si no. */
  const enRuta = (arco: Arco): number | null => {
    const ya = vistas.get(arco);
    if (ya !== undefined) return ya;
    const l = indexarLinea(lineaDe(red, arco));
    const largo = longitudDe(l);
    let inicio: number | null = null;
    // Empieza, sigue y termina encima de la ruta, avanzando.
    const pasadas = [0.1, 0.5, 0.9].map((f) =>
      candidatos(meta, puntoEnAvance(l, largo * f), SOBRE_RUTA_M).filter(
        (c) => difAngular(rumboEnAvance(l, largo * f), rumboEnAvance(meta, c.avanceM)) <= SOBRE_RUTA_GRADOS
      )
    );
    for (const c of pasadas[1]) {
      const cerca = (cs: typeof pasadas[0], m: number) => cs.some((x) => Math.abs(x.avanceM - m) <= largo * 0.2 + SOBRE_RUTA_M);
      if (cerca(pasadas[0], c.avanceM - 0.4 * largo) && cerca(pasadas[2], c.avanceM + 0.4 * largo)) {
        inicio = iniM + Math.max(0, c.avanceM - 0.5 * largo);
        break;
      }
    }
    vistas.set(arco, inicio);
    return inicio;
  };

  const costo = new Map<Arco, number>();
  const largoHasta = new Map<Arco, number>();
  const previo = new Map<Arco, Arco | null>();
  const parteIni = new Map<Arco, number>();
  const cola = new Cola();
  const cerca = callesCerca(idx, punto);
  for (const c of cerca) {
    // Solo la calle en que va: una paralela a 50 m no es donde está el bus.
    if (c.distanciaM > cerca[0].distanciaM + 15) break;
    for (const arco of [2 * c.arista, 2 * c.arista + 1]) {
      if (!permitido(red, arco)) continue;
      const r = arco & 1 ? (c.rumbo + 180) % 360 : c.rumbo;
      if (rumboBus != null && difAngular(r, rumboBus) > 60) continue;
      const parte = arco & 1 ? 1 - c.parte : c.parte;
      const a = red.aristas[c.arista];
      const falta = a.largoM * (1 - parte);
      const total = falta * PESO[a.clase] + c.distanciaM * 2;
      if (total >= (costo.get(arco) ?? Infinity)) continue;
      costo.set(arco, total);
      largoHasta.set(arco, falta);
      previo.set(arco, null);
      parteIni.set(arco, parte);
      cola.meter(total, arco);
    }
  }

  const cerrados = new Set<Arco>();
  let llega: Arco | null = null;
  while (!cola.vacia) {
    const [c, arco] = cola.sacar();
    if (cerrados.has(arco)) continue;
    cerrados.add(arco);
    if (enRuta(arco) != null) {
      llega = arco;
      break;
    }
    if (largoHasta.get(arco)! > LARGO_MAX_M) continue;
    const nodo = finDe(red, arco);
    const k = `${arco >> 1}|${nodo}`;
    const [no, solo] = [prohibidos.get(k), obligados.get(k)];
    for (const s of salen[nodo]) {
      if (s === (arco ^ 1) || cerrados.has(s) || no?.has(s >> 1) || (solo && !solo.has(s >> 1))) continue;
      const a = red.aristas[s >> 1];
      const total = c + a.largoM * PESO[a.clase];
      if (total >= (costo.get(s) ?? Infinity)) continue;
      costo.set(s, total);
      largoHasta.set(s, largoHasta.get(arco)! + a.largoM);
      previo.set(s, arco);
      cola.meter(total, s);
    }
  }
  if (llega == null) return null;

  const arcos: Arco[] = [];
  for (let a: Arco | null = llega; a != null; a = previo.get(a) ?? null) arcos.unshift(a);
  const linea: Coord[] = [punto];
  const giros: GiroRegreso[] = [];
  let largoM = 0;
  arcos.forEach((arco, i) => {
    const l = indexarLinea(lineaDe(red, arco));
    const total = longitudDe(l);
    const tramo = i === 0 ? tramoDeLinea(l, total * parteIni.get(arco)!, total) : l.coords;
    if (i > 0) {
      const antes = linea[linea.length - 2];
      const angulo = antes ? ((rumbo(antes, l.coords[0]) - rumboEnAvance(l, 0) + 540) % 360) - 180 : 0;
      const maniobra = maniobraDe(-angulo);
      const calle = red.aristas[arco >> 1].nombre;
      if (red.aristas[arco >> 1].glorieta) {
        if (!red.aristas[arcos[i - 1] >> 1].glorieta) giros.push({ avanceM: largoM, maniobra: "glorieta", calle: null });
      } else if (maniobra) giros.push({ avanceM: largoM, maniobra, calle });
    }
    linea.push(...(i === 0 ? tramo : tramo.slice(1)));
    largoM = longitudDe(indexarLinea(linea));
  });
  return { linea, largoM, giros, vuelveM: enRuta(llega)! };
}
