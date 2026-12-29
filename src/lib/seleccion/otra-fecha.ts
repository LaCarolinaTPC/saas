/**
 * Ofrecerle otra fecha a quien no asistió a la prueba de manejo, o pidió otra y
 * no la acordó (28-dic-2026). PURO: lo cumple el cron (./otra-fecha-servidor).
 *
 * De 22 que faltaron en diciembre no volvió ninguno: el aviso del mismo día
 * pregunta si quiere reprogramar y, sin respuesta, no pasaba nada más. Ahora,
 * desde el día siguiente, se le propone una fecha concreta; si no contesta, otra
 * vez a las 48 horas, y después lo llama una persona («Por llamar»). El proceso
 * no se cierra solo.
 */
import { sumarDias } from "@/lib/tesoreria/calendario-pago";
import type { DatosPrefiltro } from "./extraccion";
import { diceQueNoSigue, quedoEnEscribir, yaLeDijimosQueNo } from "./a-quien-escribir";
import { hhmm, type AjustesAgenda, type Cita } from "./agenda";

/** La primera oferta sale dentro de estos días: a los de hace semanas no les llega de sorpresa. */
export const DIAS_PRIMERA_OFERTA = 5;
/** Marca en `oferta_paso`: ya quedó para que lo llame una persona. */
export const OFERTA_POR_LLAMAR = 99;
/** Si escribió hace menos, el asistente está conversando con la persona. */
const HORAS_QUIETO = 20;

export interface ChatOferta {
  pausado: boolean;
  cerrado: boolean;
  prefiltro: Partial<DatosPrefiltro> | null;
  ultimoEntranteAt: string | null;
}

export type PasoOferta = "ofrecer" | "llamar" | null;

export function pasoOtraFecha(p: {
  cita: Pick<Cita, "tipo" | "estado" | "fecha" | "oferta_paso" | "oferta_at">;
  /** Cuándo pidió otra fecha (AAAA-MM-DD en Bogotá); solo con la cita en «pide otra fecha». */
  pidioEl: string | null;
  /** Ya cambió la cita las veces permitidas. */
  sinCambios: boolean;
  chat: ChatOferta | null;
  textos: { entrante: string | null; nuestro: string | null; nuestros: string[] } | null;
  hoy: string;
  hora: string;
  ahora: Date;
  ajustes: Pick<AjustesAgenda, "otraFechaActiva" | "otraFechaHora" | "otraFechaIntentos" | "otraFechaHoras">;
}): PasoOferta {
  const { cita, chat, ajustes: a } = p;
  // Sin la migración no vienen las columnas: no se ofrece nada.
  if (!a.otraFechaActiva || cita.tipo !== "prueba_manejo" || cita.oferta_paso === undefined) return null;
  const paso = cita.oferta_paso ?? 0;
  if (paso >= OFERTA_POR_LLAMAR) return null;
  const desde = cita.estado === "no_asistio" ? cita.fecha : cita.estado === "pide_otra_fecha" ? p.pidioEl : null;
  if (!desde) return null;
  if (paso === 0) {
    if (p.hoy <= desde || p.hoy > sumarDias(desde, DIAS_PRIMERA_OFERTA)) return null;
  } else {
    const horas = cita.oferta_at ? (p.ahora.getTime() - Date.parse(cita.oferta_at)) / 3_600_000 : Infinity;
    if (horas < a.otraFechaHoras) return null;
  }
  if (p.hora < a.otraFechaHora) return null;
  // Dijo que no sigue, ya se le dijo que no, o quedó en escribir cuando pueda: no se le insiste.
  if (chat?.prefiltro?.desiste || diceQueNoSigue(p.textos?.entrante) || yaLeDijimosQueNo(p.textos?.nuestros ?? []) || quedoEnEscribir(p.textos?.nuestro)) return null;
  if (chat?.ultimoEntranteAt && p.ahora.getTime() - Date.parse(chat.ultimoEntranteAt) < HORAS_QUIETO * 3_600_000) return null;
  // Sin chat, con el chat en manos de una persona o sin más cambios permitidos: le toca a Gestión Humana.
  if (!chat || chat.cerrado || chat.pausado || p.sinCambios || paso >= a.otraFechaIntentos) return "llamar";
  return "ofrecer";
}

/**
 * ¿La fecha ofrecida todavía sirve? De mañana en adelante, sí; hoy, solo antes de
 * la hora límite del mismo día y de la hora de la prueba. `horaDelDia`: la hora
 * de la prueba ese día, o null si ya no hay (el profesor no puede).
 */
export function ofertaSigueEnPie(p: { fecha: string; horaDelDia: string | null; hoy: string; hora: string; limiteMismoDia: string }): boolean {
  if (!p.horaDelDia || p.fecha < p.hoy) return false;
  return p.fecha > p.hoy || (p.hora < p.limiteMismoDia && p.hora < hhmm(p.horaDelDia));
}
