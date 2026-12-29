/**
 * Gestivo Ruta: por qué calle de OpenStreetMap va cada parte del trazado, y el
 * límite de velocidad de cada tramo. Lógica pura.
 */
import { difAngular, type LineaIndexada } from "../operativo/rutas-gps-reglas";
import { distPuntoSegmento, proyector, type Coord } from "../operativo/rutas-kml-reglas";
import { longitudDe, puntoEnAvance, rumboEnAvance } from "./avance-reglas";

export interface CalleOsm {
  id: number;
  /** Nodos de OSM, uno por punto de `linea`: dos calles se cruzan si comparten uno. */
  nodos: number[];
  linea: Coord[];
  nombre: string | null;
  /** Etiqueta `highway`. */
  clase: string;
  /** 1: solo en el orden de los puntos; -1: solo al revés; 0: doble sentido. */
  sentido: 1 | -1 | 0;
  maxKph: number | null;
  carriles: number | null;
  anchoM: number | null;
  puente: boolean;
  glorieta: boolean;
}

interface ElementoOsm {
  type: string;
  id: number;
  nodes?: number[];
  geometry?: { lat: number; lon: number }[];
  tags?: Record<string, string>;
}

const numero = (s: string | undefined): number | null => {
  const n = parseFloat((s ?? "").replace(",", "."));
  return Number.isFinite(n) && n > 0 ? n : null;
};

/** Una vía de Overpass (`out body geom`) como calle; null si no es una vía completa. */
export function calleDeOsm(e: ElementoOsm): CalleOsm | null {
  const t = e.tags ?? {};
  if (e.type !== "way" || !t.highway || !e.nodes || !e.geometry || e.nodes.length < 2 || e.nodes.length !== e.geometry.length) return null;
  const glorieta = t.junction === "roundabout" || t.junction === "circular";
  const unico = t["oneway:bus"] ?? t["oneway:psv"] ?? t.oneway;
  const sentido = unico === "-1" ? -1 : unico === "yes" || unico === "1" || unico === "true" || (glorieta && unico !== "no") ? 1 : 0;
  // «50 mph» no se usa en Colombia: solo números.
  const maxKph = /^\d+$/.test(t.maxspeed ?? "") ? numero(t.maxspeed) : null;
  return {
    id: e.id, nodos: e.nodes, linea: e.geometry.map((g) => [g.lon, g.lat]), nombre: t.name ?? t.ref ?? null, clase: t.highway,
    sentido, maxKph, carriles: numero(t.lanes), anchoM: numero(t.width), puente: Boolean(t.bridge && t.bridge !== "no"), glorieta,
  };
}

/** Cada cuánto se mira por qué calle va el trazado. */
export const MUESTRA_M = 10;
const RADIO_CALLE_M = 25;
const DIF_RUMBO_CALLE = 45;
const CELDA_M = 100;

/** Un pedazo seguido del trazado por la misma vía de OSM. */
export interface TramoCalle {
  desdeM: number;
  hastaM: number;
  /** null: no hay una calle a esa distancia y en ese sentido. */
  calle: CalleOsm | null;
}

/**
 * Asigna una calle a cada parte del trazado. No basta la más cercana: en los
 * cruces y en las calzadas paralelas saltaría de una a otra. Se busca la
 * secuencia completa de menor costo, donde cambiar de calle cuesta.
 */
export function asignarCalles(linea: LineaIndexada, calles: CalleOsm[]): TramoCalle[] {
  const p = proyector(linea.latRef);
  const celdas = new Map<string, { c: CalleOsm; a: [number, number]; b: [number, number]; rumbo: number }[]>();
  const celda = (v: number) => Math.floor(v / CELDA_M);
  for (const c of calles) {
    for (let i = 0; i < c.linea.length - 1; i++) {
      const a = p(c.linea[i]) as [number, number];
      const b = p(c.linea[i + 1]) as [number, number];
      const s = { c, a, b, rumbo: ((Math.atan2(b[0] - a[0], b[1] - a[1]) * 180) / Math.PI + 360) % 360 };
      for (let x = celda(Math.min(a[0], b[0]) - RADIO_CALLE_M); x <= celda(Math.max(a[0], b[0]) + RADIO_CALLE_M); x++) {
        for (let y = celda(Math.min(a[1], b[1]) - RADIO_CALLE_M); y <= celda(Math.max(a[1], b[1]) + RADIO_CALLE_M); y++) {
          const k = `${x},${y}`;
          const l = celdas.get(k);
          if (l) l.push(s);
          else celdas.set(k, [s]);
        }
      }
    }
  }
  const nodosDe = new Map<number, Set<number>>();
  const seCruzan = (a: CalleOsm, b: CalleOsm) => {
    let n = nodosDe.get(a.id);
    if (!n) nodosDe.set(a.id, (n = new Set(a.nodos)));
    return b.nodos.some((x) => n.has(x));
  };
  const cambiar = (a: CalleOsm | null, b: CalleOsm | null): number => {
    if (a === b) return 0;
    if (!a || !b) return 40;
    if (!seCruzan(a, b)) return 80;
    return a.nombre && a.nombre === b.nombre ? 2 : 12;
  };

  const largo = longitudDe(linea);
  const n = Math.max(1, Math.ceil(largo / MUESTRA_M));
  type Opcion = { calle: CalleOsm | null; costo: number; previo: number };
  const pasos: Opcion[][] = [];
  for (let i = 0; i < n; i++) {
    const m = Math.min((i + 0.5) * MUESTRA_M, largo);
    const xy = p(puntoEnAvance(linea, m));
    const r = rumboEnAvance(linea, m);
    const cerca = new Map<CalleOsm, number>();
    for (const s of celdas.get(`${celda(xy[0])},${celda(xy[1])}`) ?? []) {
      const { d } = distPuntoSegmento(xy, s.a, s.b);
      if (d > RADIO_CALLE_M) continue;
      const ida = difAngular(r, s.rumbo);
      const dif = s.c.sentido === 1 ? ida : s.c.sentido === -1 ? 180 - ida : Math.min(ida, 180 - ida);
      if (dif > DIF_RUMBO_CALLE) continue;
      const costo = d + (s.c.clase === "service" ? 10 : 0);
      if (costo < (cerca.get(s.c) ?? Infinity)) cerca.set(s.c, costo);
    }
    const opciones: Opcion[] = [{ calle: null, costo: RADIO_CALLE_M + 10, previo: -1 }];
    for (const [calle, costo] of cerca) opciones.push({ calle, costo, previo: -1 });
    const antes = pasos[i - 1];
    if (antes) {
      for (const o of opciones) {
        let mejor = Infinity;
        antes.forEach((a, j) => {
          const c = a.costo + cambiar(a.calle, o.calle);
          if (c < mejor) {
            mejor = c;
            o.previo = j;
          }
        });
        o.costo += mejor;
      }
    }
    pasos.push(opciones);
  }

  const elegidas: (CalleOsm | null)[] = new Array(n).fill(null);
  let j = pasos[n - 1].reduce((k, o, i, l) => (o.costo < l[k].costo ? i : k), 0);
  for (let i = n - 1; i >= 0; i--) {
    elegidas[i] = pasos[i][j].calle;
    j = pasos[i][j].previo;
  }
  const out: TramoCalle[] = [];
  elegidas.forEach((calle, i) => {
    const hastaM = Math.min((i + 1) * MUESTRA_M, largo);
    const u = out[out.length - 1];
    if (u && u.calle === calle) u.hastaM = hastaM;
    else out.push({ desdeM: i * MUESTRA_M, hastaM, calle });
  });
  return out;
}

export function calleEnAvance(tramos: TramoCalle[], m: number): CalleOsm | null {
  return tramos.find((t) => t.desdeM <= m && m < t.hastaM)?.calle ?? null;
}

// ── Límite de velocidad ─────────────────────────────────────────────────────

/** Ley 2251 de 2022: tope en vías urbanas, y en zonas escolares y residenciales. */
export const LEY_URBANA_KPH = 50;
export const LEY_ZONA_30_KPH = 30;
const RESIDENCIALES = new Set(["residential", "living_street"]);
/** Un pedazo más corto que esto toma el límite del anterior (o del siguiente, si es menor). */
const LIMITE_MIN_M = 60;

export interface LimiteTramo {
  desde_m: number;
  hasta_m: number;
  kph: number;
  fuente: "osm" | "ley";
}

/** El menor entre OSM y la ley. `zonasEscolares`: tramos cerca de un colegio. */
export function limitesDeTramos(tramos: TramoCalle[], zonasEscolares: { desdeM: number; hastaM: number }[]): LimiteTramo[] {
  const largo = tramos[tramos.length - 1]?.hastaM ?? 0;
  const cortes = new Set<number>([0, largo]);
  for (const t of [...tramos, ...zonasEscolares]) {
    cortes.add(Math.min(Math.max(t.desdeM, 0), largo));
    cortes.add(Math.min(Math.max(t.hastaM, 0), largo));
  }
  const orden = [...cortes].sort((a, b) => a - b);
  const out: LimiteTramo[] = [];
  const agregar = (l: LimiteTramo) => {
    const u = out[out.length - 1];
    if (u && u.kph === l.kph && u.fuente === l.fuente) u.hasta_m = l.hasta_m;
    else out.push({ ...l });
  };
  for (let i = 0; i < orden.length - 1; i++) {
    const m = (orden[i] + orden[i + 1]) / 2;
    const calle = calleEnAvance(tramos, m);
    const escolar = zonasEscolares.some((z) => z.desdeM <= m && m < z.hastaM);
    const ley = escolar || (calle && RESIDENCIALES.has(calle.clase)) ? LEY_ZONA_30_KPH : LEY_URBANA_KPH;
    const osm = calle?.maxKph ?? null;
    agregar({ desde_m: orden[i], hasta_m: orden[i + 1], ...(osm != null && osm <= ley ? { kph: osm, fuente: "osm" as const } : { kph: ley, fuente: "ley" as const }) });
  }
  // Los pedazos cortos harían saltar el número en la pantalla. Se toma el menor.
  const corto = (l: LimiteTramo) => l.hasta_m - l.desde_m < LIMITE_MIN_M;
  const suaves = out.map((l) => ({ ...l }));
  for (let i = 0; i < suaves.length; i++) {
    if (!corto(suaves[i])) continue;
    const vecinos = [suaves[i - 1], out[i + 1]].filter((v) => v != null);
    const menor = vecinos.sort((a, b) => a.kph - b.kph)[0];
    // Un pedazo corto más lento que sus vecinos se respeta.
    if (menor && menor.kph < suaves[i].kph) Object.assign(suaves[i], { kph: menor.kph, fuente: menor.fuente });
  }
  out.length = 0;
  suaves.forEach(agregar);
  return out.map((l) => ({ ...l, desde_m: Math.round(l.desde_m), hasta_m: Math.round(l.hasta_m) }));
}
