/**
 * Gestivo Ruta: a quién se le entregó cada equipo. Pura.
 */

/** Lo que la app necesita: con quién y con qué ruta abrir. */
export interface PrestamoEquipo {
  id: string;
  /** Null: un conductor. Sus prácticas todavía no se guardan. */
  procesoId: string | null;
  nombre: string;
  ruta: string;
}

/** Hora de Bogotá en que se espera que estén todas de vuelta. */
export const HORA_DEVOLVER = 18;
const BOGOTA_MS = 5 * 3_600_000;
const DIA_MS = 86_400_000;

/** La última vez que fueron las 6 p. m. */
export function ultimoCorte(ahora: number): number {
  const dia = Math.floor((ahora - BOGOTA_MS) / DIA_MS) * DIA_MS + BOGOTA_MS;
  const corte = dia + HORA_DEVOLVER * 3_600_000;
  return corte <= ahora ? corte : corte - DIA_MS;
}
/** Se entregó antes del último corte y no ha vuelto. */
export const sinDevolver = (entregadoAt: string, ahora: number): boolean => Date.parse(entregadoAt) < ultimoCorte(ahora);
/** El correo sale entre las 6 p. m. y la medianoche. */
export const horaDeAvisar = (ahora: number): boolean => ultimoCorte(ahora) > ahora - (24 - HORA_DEVOLVER) * 3_600_000;

/** Lo que falta por subir al devolverlo; null si no hay nada que decir. */
export function avisoAlRecibir(p: { procesoId: string | null; entregadoAt: string; vistoAt: string | null; practicas: number }): string | null {
  if (!p.vistoAt || Date.parse(p.vistoAt) <= Date.parse(p.entregadoAt)) return "No se ha conectado desde que se entregó. Antes de guardarlo, abra la app con wifi para que suba lo que tenga.";
  if (p.procesoId && !p.practicas) return "No ha subido ninguna práctica desde que se entregó. Si practicó, abra la app con wifi antes de guardarlo.";
  return null;
}

/** El préstamo que manda Gestivo, o null. */
export function leerPrestamo(x: unknown): PrestamoEquipo | null {
  const p = x as PrestamoEquipo | null;
  if (p === null || typeof p !== "object" || ![p.id, p.nombre, p.ruta].every((t) => typeof t === "string" && t)) return null;
  return { id: p.id, procesoId: typeof p.procesoId === "string" ? p.procesoId : null, nombre: p.nombre, ruta: p.ruta };
}
