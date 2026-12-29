/**
 * «Por llamar» (28-dic-2026). PURO: por qué hay que llamar a alguien y cuándo
 * deja de hacer falta. Lo de la base está en ./por-llamar-servidor.
 *
 * Había 54 mensajes del asistente con «una persona te va a llamar» sin que
 * quedara anotado para quién. Cada llamada queda en la lista hasta que alguien
 * registre que llamó o hasta que se resuelva sola.
 */
export type MotivoLlamada = "no_confirmo" | "propuesta" | "otra_fecha" | "promesa" | "espera" | "volver" | "llegada";

export const MOTIVO_LLAMADA: Record<MotivoLlamada, string> = {
  no_confirmo: "No confirmó la cita de hoy",
  propuesta: "No contesta la fecha propuesta",
  otra_fecha: "Faltó o pidió otra fecha",
  promesa: "Le dijimos que lo llamaríamos",
  espera: "Espera a una persona",
  volver: "Volver a contactar",
  llegada: "Vive lejos y no ha dicho cuándo llega",
};

export type ResultadoLlamada = "contesto" | "no_contesto" | "numero_malo";
export const RESULTADO_LLAMADA: Record<ResultadoLlamada, string> = {
  contesto: "Contestó",
  no_contesto: "No contestó",
  numero_malo: "El número no sirve",
};

/** «No contestó» deja a la persona en la lista, con el intento anotado; lo demás la saca. */
export const cierraLlamada = (r: ResultadoLlamada): boolean => r !== "no_contesto";

/** Lo que se necesita saber para ver si una llamada pendiente ya no hace falta. */
export interface ContextoLlamada {
  motivo: MotivoLlamada;
  creadaAt: string;
  estadoProceso: string | null;
  /** El chat sigue marcado para una persona; null si no tiene chat. */
  requiereHumano: boolean | null;
  /** Último mensaje que le escribió una persona del equipo. */
  humanoAt: string | null;
  /** Último mensaje del aspirante. */
  entranteAt: string | null;
  /** Solo en los motivos de la cita: ya no está como cuando quedó en la lista (la confirmó, se movió, llegó o faltó). */
  citaResuelta: boolean;
}

/** Por qué ya no hace falta llamarlo, o null si sigue pendiente. */
export function llamadaResuelta(c: ContextoLlamada): string | null {
  if (c.estadoProceso === "contratado") return "Ya está contratado.";
  // «Volver a contactar» se usa sobre todo con procesos cerrados.
  if (c.estadoProceso === "cierre" && c.motivo !== "volver") return "El proceso se cerró.";
  if (c.humanoAt && Date.parse(c.humanoAt) > Date.parse(c.creadaAt)) return "Una persona le escribió por el chat.";
  if (c.citaResuelta) return "La cita ya cambió.";
  if (c.motivo === "propuesta" || c.motivo === "volver" || c.motivo === "llegada") return c.entranteAt && Date.parse(c.entranteAt) > Date.parse(c.creadaAt) ? "Volvió a escribir." : null;
  if (c.motivo === "no_confirmo" || c.motivo === "otra_fecha") return null;
  return c.requiereHumano === false ? "Lo atendieron en Comunicaciones." : null;
}

/**
 * ¿El chat lleva demasiado esperando a una persona? Está marcado para una, la
 * persona escribió hace más de `horas` y nadie del equipo le ha contestado. No
 * cuentan los de hace más de dos semanas ni los que solo tienen un aviso de
 * reactivación por revisar (es silencio, no una espera).
 */
export function esperaDemasiado(
  c: { requiereHumano: boolean; cerrado: boolean; entranteAt: string | null; humanoAt: string | null; claveBorrador: string | null; /** La última llamada ya registrada. */ ultimaLlamadaAt: string | null },
  ahora: Date,
  horas: number
): boolean {
  if (!c.requiereHumano || c.cerrado || !c.entranteAt || c.claveBorrador?.startsWith("reactivacion_")) return false;
  const espera = (ahora.getTime() - Date.parse(c.entranteAt)) / 3_600_000;
  if (espera < horas || espera > 14 * 24) return false;
  const despues = (at: string | null) => !!at && Date.parse(at) >= Date.parse(c.entranteAt!);
  return !despues(c.humanoAt) && !despues(c.ultimaLlamadaAt);
}
