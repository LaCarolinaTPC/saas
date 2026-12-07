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
  if (c.proceso && c.proceso.estado !== "pendiente") {
    return nada(
      `La IA queda activa, pero no le escribe: la ventana de 24 h está cerrada y el mensaje de reactivación es para quien está en preselección (su proceso está en «${c.proceso.nombre}»). Use «Plantilla» para escribirle; cuando conteste, la IA sigue.`
    );
  }
  // El primer aviso dice «solo nos falta tu hoja de vida»: no sirve para quien ya la envió ni para
  // quien preguntó algo y quedó sin respuesta. El segundo invita a contar la duda.
  if (c.hojaVidaRecibida) return { tipo: "plantilla", claves: ["reactivacion_2"] };
  if (esperaRespuesta || c.paso >= 1) return { tipo: "plantilla", claves: ["reactivacion_2", "reactivacion_1"] };
  return { tipo: "plantilla", claves: ["reactivacion_1", "reactivacion_2"] };
}
