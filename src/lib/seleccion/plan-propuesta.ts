/**
 * Qué hace Gestivo solo con una cita propuesta que no se ha confirmado
 * (16-dic-2026). PURO: lo usan el cron (./agenda-ejecutar), que lo cumple, y
 * «En qué va» (./en-que-va), que se lo cuenta a Gestión Humana.
 *
 *  - el mensaje no salió: lo vuelve a intentar (si quedó como borrador, primero
 *    le da un día a la persona que lo iba a revisar);
 *  - no confirma: se lo recuerda una vez por fecha;
 *  - pasó la fecha, o pidió otra y la conversación se quedó quieta: le propone la siguiente.
 *
 * Antes (15-dic-2026) solo había un segundo mensaje: quien escribía cualquier
 * cosa después de la propuesta, o dejaba pasar la fecha, se quedaba quieto para
 * siempre. Cada paso espera casi un día sin que la persona escriba.
 */
import type { DatosPrefiltro } from "./extraccion";
import { diceQueNoSigue, quedoEnEscribir } from "./a-quien-escribir";

/** Cuánto se espera sin que la persona escriba. Menos de 24: alcanza a salir a la misma hora del otro día. */
export const HORAS_QUIETO = 20;
/** Después de cualquier mensaje nuestro, para no juntar dos. */
const HORAS_ENTRE_MENSAJES = 6;
/** Veces que se intenta un mensaje que no sale. */
export const MAX_INTENTOS = 3;
/** La pregunta y un recordatorio. */
const MAX_POR_FECHA = 2;
/** Seguidos sin que conteste nada: la pregunta, su recordatorio y una fecha más. Después la llama una persona. */
export const MAX_SIN_CONTESTAR = 3;
/** En total, aunque conteste (DIAS_PROPUESTAS). */
const MAX_EN_TOTAL = 5;
/** Hasta cuándo se miran las propuestas anteriores. */
export const DIAS_PROPUESTAS = 30;

export type QueHaceGestivo = "reintentar" | "recordar" | "nueva_fecha";
/** Por qué Gestivo no le escribe. */
export type MotivoPersona = "sin_chat" | "pausado" | "no_sigue" | "quedo_en_escribir" | "no_sale" | "limite";

export interface PlanPropuesta {
  /** Lo que Gestivo hace o va a hacer; null: le toca a una persona (`motivo`). */
  que: QueHaceGestivo | null;
  /** Ya es hora (dentro del horario de los mensajes). */
  ya: boolean;
  motivo: MotivoPersona | null;
}

/** Cada vez que se le propuso una cita, del evento del proceso. */
export interface EnvioPropuesta {
  at: string;
  envio: string | null;
  fecha: string | null;
}

/** El chat de la persona; null si no tiene. */
export interface ChatPropuesta {
  pausado: boolean;
  cerrado: boolean;
  prefiltro: Partial<DatosPrefiltro> | null;
  ultimoEntranteAt: string | null;
  ultimoMensajeAt: string | null;
}

const NO_SALIO = new Set(["fallido", "sin_plantilla", "falta_dato", "borrador"]);
const alguien = (motivo: MotivoPersona): PlanPropuesta => ({ que: null, ya: false, motivo });

export function planPropuesta(p: {
  prop: { fecha: string; hora: string; at: string; envio: string | null; otraFecha: boolean; acepto: boolean };
  envios: readonly EnvioPropuesta[];
  chat: ChatPropuesta | null;
  /** Lo último que se habló. Sin leerlo, el plan sirve para saber si vale la pena leerlo. */
  textos?: { entrante: string | null; nuestro: string | null } | null;
  /** Hoy y la hora en Bogotá. */
  hoy: string;
  hora: string;
  ahora: Date;
}): PlanPropuesta {
  const { prop, chat, ahora } = p;
  if (!chat || chat.cerrado) return alguien("sin_chat");
  if (chat.prefiltro?.desiste || diceQueNoSigue(p.textos?.entrante)) return alguien("no_sigue");
  if (chat.pausado) return alguien("pausado");
  if (quedoEnEscribir(p.textos?.nuestro)) return alguien("quedo_en_escribir");

  const horas = (at: string | null) => (at ? (ahora.getTime() - Date.parse(at)) / 3_600_000 : Infinity);
  const paso = prop.fecha < p.hoy || (prop.fecha === p.hoy && prop.hora.slice(0, 5) <= p.hora);

  // Sin envío: aceptó la fecha y la citación no alcanzó a salir.
  const noSalio = (envio: string | null) => !envio || NO_SALIO.has(envio);
  if (noSalio(prop.envio)) {
    // Los intentos seguidos, del más reciente hacia atrás, que no salieron.
    const orden = [...p.envios].sort((a, b) => b.at.localeCompare(a.at));
    const salio = orden.findIndex((e) => !noSalio(e.envio));
    if ((salio < 0 ? orden.length : salio) >= MAX_INTENTOS) return alguien("no_sale");
    // Un borrador lo iba a revisar una persona: se le da el día.
    const espera = prop.envio === "borrador" ? HORAS_QUIETO : 1;
    return { que: paso ? "nueva_fecha" : "reintentar", ya: horas(prop.at) >= espera && horas(chat.ultimoMensajeAt) >= (prop.envio === "borrador" ? HORAS_ENTRE_MENSAJES : 0), motivo: null };
  }
  // «prueba», «sin_conversacion»…: no salió por WhatsApp, no hay qué insistir.
  if (prop.envio !== "enviado") return alguien("sin_chat");

  const enviadas = p.envios.filter((e) => e.envio === "enviado");
  const sinContestar = enviadas.filter((e) => !chat.ultimoEntranteAt || e.at > chat.ultimoEntranteAt);
  if (sinContestar.length >= MAX_SIN_CONTESTAR || enviadas.length >= MAX_EN_TOTAL) return alguien("limite");
  const quieto = Math.min(horas(prop.at), horas(chat.ultimoEntranteAt)) >= HORAS_QUIETO && horas(chat.ultimoMensajeAt) >= HORAS_ENTRE_MENSAJES;

  if (prop.otraFecha) return { que: "nueva_fecha", ya: quieto, motivo: null };
  // Pasó la cita: la siguiente se le propone desde el otro día, por si vino y falta registrarlo.
  if (paso) return { que: "nueva_fecha", ya: quieto && prop.fecha < p.hoy, motivo: null };
  // Hoy y no ha dicho que sí: ya no alcanza, la siguiente. Si dijo que sí, se le recuerda la de hoy.
  if (prop.fecha === p.hoy && !prop.acepto) return { que: "nueva_fecha", ya: quieto, motivo: null };
  if (sinContestar.filter((e) => e.fecha === prop.fecha).length >= MAX_POR_FECHA) return { que: "nueva_fecha", ya: false, motivo: null };
  return { que: "recordar", ya: quieto, motivo: null };
}
