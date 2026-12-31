/**
 * Gestivo Ruta: tarde o adelantado contra el minuto programado de cada reloj.
 * Solo dice cuánto; nunca pide correr. Pura.
 */
import type { PaqueteRuta, PuntoPaquete } from "./paquete";

const BOGOTA_MS = 5 * 3_600_000;
/** Hora del día en Bogotá (0 a 23) de un instante. */
export const horaBogota = (t: number): number => new Date(t - BOGOTA_MS).getUTCHours();

/** La hora de la cartulina («04:50») del día que quede más cerca de `t`: puede ser de ayer o de mañana. */
export function despachoCercano(hora: string, t: number): number {
  const dia = Math.floor((t - BOGOTA_MS) / 86_400_000) * 86_400_000 + BOGOTA_MS;
  const [h, m] = hora.split(":").map(Number);
  const hoy = dia + (h * 60 + m) * 60_000;
  return [hoy - 86_400_000, hoy, hoy + 86_400_000].reduce((a, b) => (Math.abs(b - t) < Math.abs(a - t) ? b : a));
}

/** Minuto programado de un reloj para esa hora de despacho. */
export function minutoDe(p: PuntoPaquete, horaDespacho: number | null): number | null {
  return (horaDespacho == null ? undefined : p.minutosPorHora[String(horaDespacho)]) ?? p.minutos;
}

/**
 * Minuto en que debería ir en ese avance: repartido por distancia entre el
 * reloj anterior y el que sigue. Null después del último o si falta el dato.
 */
export function minutoEsperado(puntos: PuntoPaquete[], avanceM: number, horaDespacho: number | null): number | null {
  let antes = { avanceM: 0, minuto: 0 };
  for (const p of puntos) {
    const minuto = minutoDe(p, horaDespacho);
    if (minuto == null) continue;
    if (avanceM <= p.avanceM) {
      const largo = p.avanceM - antes.avanceM;
      return antes.minuto + (largo > 0 ? ((avanceM - antes.avanceM) / largo) * (minuto - antes.minuto) : 0);
    }
    antes = { avanceM: p.avanceM, minuto };
  }
  return null;
}

export type EstadoTiempo = "a_tiempo" | "tarde" | "adelantado";

export const estadoDeTiempo = (difMin: number, margenMin: number): EstadoTiempo =>
  difMin > margenMin ? "tarde" : difMin < -margenMin ? "adelantado" : "a_tiempo";

const minutos = (n: number) => `${n} minuto${n === 1 ? "" : "s"}`;

/** Lo que dice la voz al salirse del margen; null si por la configuración no se dice. */
export function vozDeTiempo(difMin: number, reloj: string, c: PaqueteRuta["tiempo"]): string | null {
  const estado = estadoDeTiempo(difMin, c.margenMin);
  if (c.aviso === "apagado" || estado === "a_tiempo") return null;
  if (estado === "tarde") return `Va ${minutos(difMin)} tarde para ${reloj}`;
  return c.aviso === "solo_tarde" ? null : `Va ${minutos(-difMin)} adelantado para ${reloj}, puede ir con más calma`;
}
