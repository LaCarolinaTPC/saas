/**
 * Gestivo Ruta: los giros de una ruta, a partir de la forma del trazado y de
 * los cruces de OpenStreetMap. Lógica pura.
 *
 * El trazado se dibuja a mano: una curva de la misma calle no es un giro. Hay
 * giro si cambia el rumbo Y ahí hay un cruce donde se puede coger por otra parte.
 */
import { rumbo, type LineaIndexada } from "../operativo/rutas-gps-reglas";
import { distanciaM, type Coord } from "../operativo/rutas-kml-reglas";
import { longitudDe, puntoEnAvance } from "./avance-reglas";
import { calleEnAvance, type CalleOsm, type TramoCalle } from "./calles-reglas";

export const MANIOBRAS = ["izquierda", "derecha", "leve_izquierda", "leve_derecha", "retorno", "glorieta"] as const;
export type Maniobra = (typeof MANIOBRAS)[number];

export interface GiroPropuesto {
  avanceM: number;
  maniobra: Maniobra;
  /** Grados; negativo a la izquierda. */
  anguloGrados: number;
  /** Calle a la que se entra. */
  calle: string | null;
}

/** Cambio de rumbo desde el que se avisa. */
export const GIRO_MIN_GRADOS = 35;
/** Hasta aquí es un giro leve. */
const LEVE_MAX_GRADOS = 55;
const RETORNO_MIN_GRADOS = 150;
/** Si sigue por la misma calle, solo se avisa cuando el quiebre es así de fuerte. */
const MISMA_CALLE_MIN_GRADOS = 60;
const CRUCE_CERCA_M = 30;
const PASO_M = 5;
/** Dos giros a menos de esto son uno (se queda el más fuerte). */
const SEPARAR_M = 40;

/** Cambio de rumbo del trazado en ese avance, de -180 a 180 (negativo: izquierda). */
export function quiebreEnAvance(linea: LineaIndexada, m: number, brazoM = 30): number {
  const en = (x: number) => puntoEnAvance(linea, x);
  const antes = rumbo(en(m - brazoM), en(m - 6));
  const despues = rumbo(en(m + 6), en(m + brazoM));
  return ((despues - antes + 540) % 360) - 180;
}

/** Los sitios donde el trazado más se quiebra, de a uno por esquina. */
export function quiebres(linea: LineaIndexada, minimoGrados: number): { avanceM: number; anguloGrados: number }[] {
  const largo = longitudDe(linea);
  const todos: { avanceM: number; anguloGrados: number }[] = [];
  for (let m = 30; m <= largo - 30; m += PASO_M) {
    const g = quiebreEnAvance(linea, m);
    if (Math.abs(g) >= minimoGrados) todos.push({ avanceM: m, anguloGrados: g });
  }
  const out: typeof todos = [];
  for (const q of [...todos].sort((a, b) => Math.abs(b.anguloGrados) - Math.abs(a.anguloGrados))) {
    if (out.every((o) => Math.abs(o.avanceM - q.avanceM) >= SEPARAR_M)) out.push(q);
  }
  return out.sort((a, b) => a.avanceM - b.avanceM);
}

/** Nodos donde se juntan tres o más brazos de calle (sin contar entradas de servicio). */
export function cruces(calles: CalleOsm[]): Coord[] {
  const brazos = new Map<number, { n: number; en: Coord }>();
  for (const c of calles) {
    if (c.clase === "service") continue;
    c.nodos.forEach((id, i) => {
      const suma = i === 0 || i === c.nodos.length - 1 ? 1 : 2;
      const b = brazos.get(id);
      if (b) b.n += suma;
      else brazos.set(id, { n: suma, en: c.linea[i] });
    });
  }
  return [...brazos.values()].filter((b) => b.n >= 3).map((b) => b.en);
}

export function proponerGiros(linea: LineaIndexada, tramos: TramoCalle[], calles: CalleOsm[]): GiroPropuesto[] {
  const enCruce = cruces(calles);
  const glorietas = tramosGlorieta(tramos);
  const out: GiroPropuesto[] = [];

  for (const q of quiebres(linea, GIRO_MIN_GRADOS)) {
    // Los quiebres de entrar y salir de una glorieta son parte de ella.
    if (glorietas.some((g) => q.avanceM >= g.desdeM - 30 && q.avanceM <= g.hastaM + 30)) continue;
    const punto = puntoEnAvance(linea, q.avanceM);
    if (!enCruce.some((c) => Math.abs(c[1] - punto[1]) < 0.0004 && distanciaM(c, punto) <= CRUCE_CERCA_M)) continue;
    const antes = calleEnAvance(tramos, q.avanceM - 30);
    const despues = calleEnAvance(tramos, q.avanceM + 30);
    const fuerza = Math.abs(q.anguloGrados);
    const misma = antes != null && despues != null && (antes === despues || (antes.nombre != null && antes.nombre === despues.nombre));
    if (misma && fuerza < MISMA_CALLE_MIN_GRADOS) continue;
    const lado = q.anguloGrados < 0 ? "izquierda" : "derecha";
    out.push({
      avanceM: q.avanceM,
      maniobra: fuerza >= RETORNO_MIN_GRADOS ? "retorno" : fuerza < LEVE_MAX_GRADOS ? `leve_${lado}` : lado,
      anguloGrados: Math.round(q.anguloGrados),
      calle: despues?.nombre ?? null,
    });
  }
  for (const g of glorietas) {
    const a = rumbo(puntoEnAvance(linea, g.desdeM - 40), puntoEnAvance(linea, g.desdeM - 10));
    const b = rumbo(puntoEnAvance(linea, g.hastaM + 10), puntoEnAvance(linea, g.hastaM + 40));
    out.push({
      avanceM: g.desdeM,
      maniobra: "glorieta",
      anguloGrados: Math.round(((b - a + 540) % 360) - 180),
      calle: calleEnAvance(tramos, g.hastaM + 20)?.nombre ?? null,
    });
  }
  return out.sort((a, b) => a.avanceM - b.avanceM);
}

/** Cada paso por una glorieta (sus vías seguidas, juntas). */
export function tramosGlorieta(tramos: TramoCalle[]): { desdeM: number; hastaM: number; id: number }[] {
  const out: { desdeM: number; hastaM: number; id: number }[] = [];
  for (const t of tramos) {
    if (!t.calle?.glorieta) continue;
    const u = out[out.length - 1];
    if (u && t.desdeM - u.hastaM <= 30) u.hastaM = t.hastaM;
    else out.push({ desdeM: t.desdeM, hastaM: t.hastaM, id: t.calle.id });
  }
  return out;
}
