/**
 * Qué hace la IA cuando una persona le devuelve el chat («Reactivar la IA») —
 * reglas PURAS (sin E/S; se prueban con `npm run test:comunicaciones`). Las
 * aplica `retomar-servidor.ts`.
 *
 * Pedido de GH del 7-dic-2026 (caso Ecf): al reactivarla no se espera a que el
 * contacto vuelva a escribir; actúa de una vez:
 *  - ventana de 24 h abierta → lee la conversación y escribe (contesta lo
 *    pendiente o, si lo último es nuestro, retoma ella el hilo);
 *  - ventana cerrada → Meta solo deja enviar una plantilla: sale el mensaje de
 *    reactivación, y cuando el contacto responda la IA sigue.
 * Cuando no conviene escribirle, se dice por qué y qué se puede hacer.
 */
import { ventanaAbierta } from "./seguimiento";

export type ClaveReactivacion = "reactivacion_1" | "reactivacion_2";

export interface ChatParaRetomar {
  /** Último mensaje del chat; null si no tiene ninguno. */
  ultimo: { direccion: "entrante" | "saliente"; at: string; fallido: boolean } | null;
  ultimoEntranteAt: string | null;
  cerrada: boolean;
  esLaboratorio: boolean;
  /** Dijo que no sigue (otro trabajo, ya no le interesa). */
  desistio: boolean;
  /** false si se vio que no busca trabajo (empleado, pasajero, otro tema). */
  buscaTrabajo: boolean;
  /** Estado del proceso enlazado y su nombre en pantalla; null si no hay proceso. */
  proceso: { estado: string; nombre: string } | null;
  hojaVidaRecibida: boolean;
  /** Paso de la reactivación automática (0 = ninguno). */
  paso: number;
  /** La propia IA había pasado el chat a una persona: lo último que dijo fue la despedida. */
  pausadaPorLaIa: boolean;
  /** El teléfono es de un conductor activo de la empresa (no es un aspirante). */
  conductorActivo?: boolean;
  /** Por sus datos no cumple un requisito de la preselección (p. ej. la edad): el requisito; null si no se sabe. */
  noCumple?: string | null;
  /** false si le falta algo más que la hoja de vida: el primer aviso («solo nos falta…») sería mentira (15-dic-2026). */
  soloFaltaHoja?: boolean;
  /** En «Antecedentes»: el resultado deja seguir (no hay nada por decidir). */
  antecedentesPermiten?: boolean;
}

export type AccionRetomar =
  | { tipo: "responder" }
  | { tipo: "retomar" }
  | { tipo: "plantilla"; claves: ClaveReactivacion[] }
  | { tipo: "nada"; aviso: string };

const HORA = 3_600_000;
/** Si acabamos de escribirle, se le deja responder antes de escribirle otra vez. */
export const HORAS_RECIEN_ESCRITO = 2;
/** Con la ventana cerrada, una plantilla por día como mucho. */
export const HORAS_ENTRE_PLANTILLAS = 24;

const nada = (aviso: string): AccionRetomar => ({ tipo: "nada", aviso });

export function decidirRetomar(c: ChatParaRetomar, ahora: Date): AccionRetomar {
  if (c.esLaboratorio) return nada("Este chat es de un laboratorio: la IA no le escribe.");
  if (!c.ultimo) return nada("La IA queda activa. El chat no tiene mensajes: use «Plantilla» para escribirle primero.");
  const abierta = ventanaAbierta(c.ultimoEntranteAt, ahora);
  const esperaRespuesta = c.ultimo.direccion === "entrante";
  // Escribió y todavía se le puede contestar: siempre se le contesta.
  if (esperaRespuesta && abierta) return { tipo: "responder" };

  // De aquí en adelante la IA escribiría por su cuenta: no a quien ya terminó o no quiere seguir.
  if (c.proceso && (c.proceso.estado === "cierre" || c.proceso.estado === "contratado")) {
    return nada(`La IA queda activa, pero no le escribe: su proceso está en «${c.proceso.nombre}». Si el contacto escribe, le responde.`);
  }
  if (c.conductorActivo) return nada("La IA queda activa, pero no le escribe: este teléfono es de un conductor activo de la empresa. Si escribe, le responde.");
  if (c.cerrada) return nada("La IA queda activa, pero no le escribe porque el chat está cerrado: reábralo y vuelva a intentarlo.");
  if (c.desistio) return nada("La IA queda activa, pero no le escribe: la persona dijo que no sigue en el proceso. Si vuelve a escribir, le responde.");
  if (!c.buscaTrabajo) return nada("La IA queda activa, pero no le escribe: por lo que dijo, esta persona no busca trabajo. Si vuelve a escribir, le responde.");

  const horas = (ahora.getTime() - Date.parse(c.ultimo.at)) / HORA;
  if (abierta) {
    // Lo último es nuestro. Si la IA se había despedido («le paso su mensaje a…»), retoma ya.
    if (!c.pausadaPorLaIa && !c.ultimo.fallido && horas < HORAS_RECIEN_ESCRITO) {
      return nada("La IA queda activa. No le escribe todavía porque se le acaba de escribir: le responde en cuanto conteste.");
    }
    return { tipo: "retomar" };
  }

  // Ventana cerrada: solo una plantilla aprobada.
  if (!esperaRespuesta && !c.ultimo.fallido && horas < HORAS_ENTRE_PLANTILLAS) {
    return nada("La IA queda activa. No le envía otro mensaje porque ya se le escribió en las últimas 24 horas: sigue en cuanto conteste.");
  }
  // En «Antecedentes», sin nada por decidir y esperando solo la hoja de vida: se le pide (15-dic-2026),
  // igual que en la reactivación automática. El mensaje dice justo eso.
  const pideHoja = c.proceso?.estado === "antecedentes" && c.antecedentesPermiten === true && c.soloFaltaHoja === true && !c.hojaVidaRecibida;
  if (c.proceso && c.proceso.estado !== "pendiente" && !pideHoja) {
    return nada(
      `La IA queda activa, pero no le escribe: la ventana de 24 h está cerrada y el mensaje de reactivación es para quien está en preselección (su proceso está en «${c.proceso.nombre}»). Use «Plantilla» para escribirle; cuando conteste, la IA sigue.`
    );
  }
  // 9-dic-2026: a quien la IA ya le dijo que no cumple, «todavía tenemos vacantes» lo confunde.
  if (c.noCumple) {
    return nada(
      `La IA queda activa, pero no le escribe: por sus datos no cumple el requisito de ${c.noCumple} y la ventana de 24 h está cerrada. Si quiere explicarle algo, use «Plantilla»; si escribe, la IA le responde.`
    );
  }
  if (pideHoja) return { tipo: "plantilla", claves: ["reactivacion_1", "reactivacion_2"] };
  // El primer aviso dice «solo nos falta tu hoja de vida»: no sirve para quien ya la envió ni para
  // quien preguntó algo y quedó sin respuesta. El segundo invita a contar la duda.
  if (c.hojaVidaRecibida) return { tipo: "plantilla", claves: ["reactivacion_2"] };
  if (c.soloFaltaHoja === false) return { tipo: "plantilla", claves: ["reactivacion_2"] };
  if (esperaRespuesta || c.paso >= 1) return { tipo: "plantilla", claves: ["reactivacion_2", "reactivacion_1"] };
  return { tipo: "plantilla", claves: ["reactivacion_1", "reactivacion_2"] };
}

// ── La IA retoma sola (9-dic-2026) ─────────────────────────────────────────
// Casos de Arturo, Marcela, Luis y Alex: la IA pasó el chat a una persona, la
// persona volvió a escribir (muchos desde el anuncio, «¡Hola! Quiero más
// información») y nadie contestó durante días, porque un chat pausado quedaba
// en silencio para siempre. Ahora, si nadie le contesta en las horas del ajuste
// `chat_retomar_ia_horas`, la IA lo retoma como si alguien hubiera pulsado
// «Reactivar IA». Lo corre el cron de seguimiento (retomar-solo.ts).

//
// Solo actúa con la ventana de 24 h abierta: la IA lee la conversación y contesta con contexto.
// La plantilla de reactivación no sale sola: no sabe lo que se habló, y el 9-dic a dos personas
// que la IA ya había dicho que no cumplían les llegó «todavía tenemos vacantes».

/** 20 y no 24: a las 24 h WhatsApp cierra la ventana y la IA ya no podría contestar lo que preguntó. */
export const HORAS_RETOMAR_SOLO_POR_DEFECTO = 20;
/** Más que esto y la ventana ya estaría cerrada cuando le toque. */
export const HORAS_RETOMAR_SOLO_MAX = 23;

/** Las horas del ajuste: entre 0 (apagado) y 23; lo que no se entienda, el valor por defecto. */
export function horasRetomarSolo(valor: unknown): number {
  const n = Number(valor);
  return valor != null && valor !== "" && Number.isFinite(n) && n >= 0 ? Math.min(HORAS_RETOMAR_SOLO_MAX, n) : HORAS_RETOMAR_SOLO_POR_DEFECTO;
}

export interface ChatSinAtender {
  /** agente_motivo_pausa: solo se retoman los que pasó la propia IA («agente») o la persona pidió («solicitud»). */
  motivoPausa: string | null;
  pausadoAt: string | null;
  cerrada: boolean;
  /** El primer mensaje de la persona que sigue sin respuesta; null si lo último es nuestro. */
  esperandoDesde: string | null;
}

/**
 * ¿La IA retoma sola este chat? Solo si la persona escribió después de la
 * pausa y lleva las horas del ajuste sin que nadie le conteste. Lo que pausó
 * una persona a propósito («Pausar IA», motivo «manual») no se toca.
 */
export function debeRetomarSolo(c: ChatSinAtender, ahora: Date, horas: number): boolean {
  if (horas <= 0 || c.cerrada || !c.esperandoDesde) return false;
  if (c.motivoPausa !== "agente" && c.motivoPausa !== "solicitud") return false;
  const espera = Date.parse(c.esperandoDesde);
  if (c.pausadoAt && espera <= Date.parse(c.pausadoAt)) return false;
  return ahora.getTime() - espera >= horas * HORA;
}

/**
 * El primer mensaje de la persona después de nuestra última respuesta (los
 * mensajes del más viejo al más nuevo). Un envío nuestro que falló no cuenta
 * como respuesta.
 */
export function primeroSinRespuesta(mensajes: { direccion: "entrante" | "saliente"; at: string; fallido: boolean }[]): string | null {
  let desde: string | null = null;
  for (const m of mensajes) {
    if (m.direccion === "saliente" && !m.fallido) desde = null;
    else if (m.direccion === "entrante" && desde === null) desde = m.at;
  }
  return desde;
}
