/**
 * Gestivo Ruta: juntar lo que se vuelve a calcular (giros y límites) con lo
 * que una persona ya corrigió, apagó o agregó. Lo de la persona manda. Pura.
 */
import type { LineaIndexada } from "../operativo/rutas-gps-reglas";
import type { Coord } from "../operativo/rutas-kml-reglas";
import { candidatos, longitudDe, puntoEnAvance } from "./avance-reglas";
import type { LimiteTramo } from "./calles-reglas";
import type { GiroPropuesto, Maniobra } from "./giros-reglas";

export interface GiroGuia {
  id: string;
  avance_m: number;
  lat: number;
  lon: number;
  maniobra: Maniobra;
  calle: string | null;
  origen: "auto" | "manual";
  /** Una persona corrigió la maniobra o la calle. */
  corregido: boolean;
  apagado: boolean;
  /** Sale en la hoja de ruta y tiene hoja ampliada. */
  dificil: boolean;
  /** Trazado (operativo_rutas_kml.id) con el que se ubicó. */
  kml_id: number;
}

export interface LimiteGuia {
  desde_m: number;
  hasta_m: number;
  kph: number;
  fuente: "osm" | "ley" | "operativo";
  /** En los de Operativo: lo que se había propuesto, para poder volver. */
  propuesto?: { kph: number; fuente: "osm" | "ley" };
  /** En los de Operativo: los extremos, por si cambia el trazado. */
  puntos?: [Coord, Coord];
}

export const LIMITES_KPH = [10, 20, 30, 40, 50, 60, 70, 80, 90] as const;
const MISMO_GIRO_M = 40;
const TRASLADO_M = 60;

const redondo = (m: number) => Math.round(m * 10) / 10;

/** Dónde queda en este trazado un sitio que en el anterior iba en ese avance. */
export function trasladar(linea: LineaIndexada, punto: Coord, avancePrevioM: number): number | null {
  const c = candidatos(linea, punto, TRASLADO_M).sort((a, b) => Math.abs(a.avanceM - avancePrevioM) - Math.abs(b.avanceM - avancePrevioM))[0];
  return c?.avanceM ?? null;
}

/** `perdidos`: cosas hechas a mano que ya no caben en el trazado. */
export function unirGiros(
  previos: GiroGuia[],
  propuestos: GiroPropuesto[],
  linea: LineaIndexada,
  kmlId: number,
  nuevoId: () => string
): { giros: GiroGuia[]; perdidos: number } {
  const usados = new Set<string>();
  const ubicados = previos.map((g) => ({ g, m: g.kml_id === kmlId ? g.avance_m : trasladar(linea, [g.lon, g.lat], g.avance_m) }));
  const ubicar = (m: number) => {
    const [lon, lat] = puntoEnAvance(linea, m);
    return { avance_m: redondo(m), lat, lon, kml_id: kmlId };
  };
  const giros: GiroGuia[] = propuestos.map((p) => {
    const previo = ubicados
      .filter((x) => x.g.origen === "auto" && x.m != null && !usados.has(x.g.id) && Math.abs(x.m - p.avanceM) <= MISMO_GIRO_M)
      .sort((a, b) => Math.abs(a.m! - p.avanceM) - Math.abs(b.m! - p.avanceM))[0]?.g;
    if (previo) usados.add(previo.id);
    return {
      id: previo?.id ?? nuevoId(),
      ...ubicar(p.avanceM),
      maniobra: previo?.corregido ? previo.maniobra : p.maniobra,
      calle: previo?.corregido ? previo.calle : p.calle,
      origen: "auto",
      corregido: previo?.corregido ?? false,
      apagado: previo?.apagado ?? false,
      dificil: previo?.dificil ?? false,
    };
  });
  let perdidos = 0;
  for (const { g, m } of ubicados) {
    if (usados.has(g.id)) continue;
    if (g.origen === "manual" && m != null) giros.push({ ...g, ...ubicar(m) });
    else if (g.origen === "manual" || g.corregido || g.dificil) perdidos++;
  }
  return { giros: giros.sort((a, b) => a.avance_m - b.avance_m), perdidos };
}

export interface CambiosGiro {
  maniobra?: Maniobra;
  calle?: string | null;
  apagado?: boolean;
  dificil?: boolean;
}

/** Cambia un giro. Corregir la maniobra o la calle lo protege del próximo cálculo. */
export function aplicarGiro(giros: GiroGuia[], id: string, cambios: CambiosGiro): GiroGuia[] {
  return giros.map((g) => {
    if (g.id !== id) return g;
    const n = { ...g, ...cambios };
    return { ...n, corregido: g.corregido || n.maniobra !== g.maniobra || n.calle !== g.calle };
  });
}

/** Pone un tramo de Operativo encima de los demás. */
function encima(base: LimiteGuia[], nuevo: LimiteGuia): LimiteGuia[] {
  const out: LimiteGuia[] = [];
  for (const l of base) {
    if (l.desde_m < nuevo.desde_m) out.push({ ...l, hasta_m: Math.min(l.hasta_m, nuevo.desde_m) });
    if (l.hasta_m > nuevo.hasta_m) out.push({ ...l, desde_m: Math.max(l.desde_m, nuevo.hasta_m) });
  }
  out.push(nuevo);
  return out.filter((l) => l.hasta_m > l.desde_m).sort((a, b) => a.desde_m - b.desde_m);
}

export function unirLimites(previos: LimiteGuia[], propuestos: LimiteTramo[], linea: LineaIndexada): { limites: LimiteGuia[]; perdidos: number } {
  let limites: LimiteGuia[] = propuestos.map((l) => ({ ...l }));
  let perdidos = 0;
  const largo = Math.round(longitudDe(linea));
  for (const l of previos) {
    if (l.fuente !== "operativo") continue;
    const a = l.puntos ? trasladar(linea, l.puntos[0], l.desde_m) : l.desde_m;
    const b = l.puntos ? trasladar(linea, l.puntos[1], l.hasta_m) : l.hasta_m;
    // Si el tramo cambió mucho de largo, ya no es el mismo.
    const antes = l.hasta_m - l.desde_m;
    if (a == null || b == null || b <= a || Math.abs(b - a - antes) > Math.max(100, antes * 0.3)) {
      perdidos++;
      continue;
    }
    limites = encima(limites, { ...l, desde_m: Math.max(0, Math.round(a)), hasta_m: Math.min(largo, Math.round(b)) });
  }
  return { limites, perdidos };
}

/** Cambia el límite de un tramo; `kph` null vuelve a lo propuesto. Null si el tramo ya no existe. */
export function corregirLimite(limites: LimiteGuia[], desdeM: number, hastaM: number, kph: number | null, linea: LineaIndexada): LimiteGuia[] | null {
  const i = limites.findIndex((l) => l.desde_m === desdeM && l.hasta_m === hastaM);
  if (i < 0) return null;
  const l = limites[i];
  const propuesto = l.fuente === "operativo" ? l.propuesto : { kph: l.kph, fuente: l.fuente };
  const base = { desde_m: l.desde_m, hasta_m: l.hasta_m };
  if (kph == null && !propuesto) return null;
  const nuevo: LimiteGuia =
    kph == null
      ? { ...base, ...propuesto! }
      : { ...base, kph, fuente: "operativo", propuesto, puntos: [puntoEnAvance(linea, l.desde_m), puntoEnAvance(linea, l.hasta_m)] };
  return limites.map((x, j) => (j === i ? nuevo : x));
}
