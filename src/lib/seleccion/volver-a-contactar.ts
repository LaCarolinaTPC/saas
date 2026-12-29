/**
 * «Volver a contactar el…» (28-dic-2026). PURO. La fecha la pone Gestión Humana
 * en la ficha; ese día Gestivo le escribe (./volver-a-contactar-servidor).
 */
import { sumarDias } from "@/lib/tesoreria/calendario-pago";
import { diceQueNoSigue } from "./a-quien-escribir";
import { normalizarTexto } from "./preseleccion";

/** Después de escribirle, estos días no le salen los avisos de reactivación: apenas está decidiendo. */
export const DIAS_DESPUES_DE_VOLVER = 7;
/** Cuánto se espera su respuesta para reabrir el proceso solo. */
export const DIAS_PARA_CONTESTAR = 30;
/** Etapas desde las que se puede empezar otra vez solo; más adelante lo decide una persona. */
export const ETAPAS_QUE_REABREN = ["pendiente", "antecedentes"];

/** El error, o null si la fecha sirve: de mañana a un año. */
export function errorFechaVolver(fecha: string, hoy: string): string | null {
  const d = /^\d{4}-\d{2}-\d{2}$/.test(fecha) ? new Date(`${fecha}T00:00:00Z`) : null;
  // «2027-02-31» se corre a marzo: tampoco vale.
  if (!d || Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== fecha) return "La fecha no es válida.";
  if (fecha <= hoy) return "Elija una fecha a partir de mañana.";
  if (fecha > sumarDias(hoy, 366)) return "Elija una fecha dentro del próximo año.";
  return null;
}

/** Su respuesta al mensaje: null si no se entiende (lo atiende el asistente, sin reabrir). */
export function quiereVolver(texto: string | null | undefined): boolean | null {
  const t = normalizarTexto(texto ?? "");
  if (!t) return null;
  if (diceQueNoSigue(texto) || /^(no|nop|todavia no|aun no|ahora no|mas adelante)\b/.test(t)) return false;
  if (/\b(si|claro|dale|listo|ok|okay|quiero|continuar|continuo|seguir|sigo|disponible|interesad[oa]|me interesa|por supuesto|de una|ya puedo|ya tengo)\b/.test(t)) return true;
  return null;
}
