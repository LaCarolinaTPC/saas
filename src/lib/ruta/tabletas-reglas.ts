/**
 * Gestivo Ruta: en qué está cada equipo que baja las rutas. El estado se
 * calcula, no se guarda. Pura.
 */

export type Situacion = "activa" | "con_sistemas" | "desautorizada";
export interface RutaVersion {
  ruta: string;
  version: number;
}
export interface EquipoRuta {
  situacion: Situacion;
  /** Ya recogió su clave. */
  vinculado: boolean;
  /** Última actualización que terminó. */
  actualizadoAt: string | null;
  rutas: RutaVersion[];
  faltan: number;
}

export type EstadoEquipo = "esperando" | "al_dia" | "por_actualizar" | "con_sistemas" | "desautorizada";
export const ETIQUETA_EQUIPO: Record<EstadoEquipo, string> = {
  esperando: "Esperando al equipo", al_dia: "Al día", por_actualizar: "Por actualizar", con_sistemas: "Con Sistemas", desautorizada: "Desautorizado",
};

/** Rutas publicadas que el equipo no tiene en su última versión. */
export function rutasAtrasadas(tiene: RutaVersion[], publicadas: RutaVersion[]): string[] {
  const v = new Map(tiene.map((r) => [r.ruta, r.version]));
  return publicadas.filter((p) => v.get(p.ruta) !== p.version).map((p) => p.ruta);
}

/** El mapa de la ciudad cambió después de la última vez que se actualizó. */
export const mapaAtrasado = (actualizadoAt: string | null, mapaAt: string | null): boolean =>
  actualizadoAt != null && mapaAt != null && Date.parse(actualizadoAt) < Date.parse(mapaAt);

export function estadoDeEquipo(e: EquipoRuta, publicadas: RutaVersion[], mapaAt: string | null): EstadoEquipo {
  if (e.situacion !== "activa") return e.situacion;
  if (!e.vinculado) return "esperando";
  return e.actualizadoAt && !e.faltan && !rutasAtrasadas(e.rutas, publicadas).length && !mapaAtrasado(e.actualizadoAt, mapaAt) ? "al_dia" : "por_actualizar";
}

/** El primer número libre. */
export function siguienteNumero(usados: number[]): number {
  for (let n = 1; ; n++) if (!usados.includes(n)) return n;
}

export interface Informe {
  app: string;
  bateria: number | null;
  rutas: RutaVersion[];
  faltan: number;
}
/** Lo que cuenta el equipo al terminar de actualizar, o null si no es válido. */
export function leerInforme(x: unknown): Informe | null {
  const i = x as Partial<Informe> | null;
  const entero = (n: unknown, max: number): n is number => Number.isInteger(n) && (n as number) >= 0 && (n as number) <= max;
  if (typeof i?.app !== "string" || i.app.length > 20 || !entero(i.faltan, 100_000)) return null;
  if (i.bateria != null && !entero(i.bateria, 100)) return null;
  if (!Array.isArray(i.rutas) || i.rutas.length > 200) return null;
  if (!i.rutas.every((r) => typeof r?.ruta === "string" && r.ruta.length <= 120 && entero(r.version, 1e6))) return null;
  return { app: i.app, bateria: i.bateria ?? null, faltan: i.faltan, rutas: i.rutas.map(({ ruta, version }) => ({ ruta, version })) };
}
