/**
 * Reactivación de aspirantes fríos (requerimiento J1). Reglas puras: a quien
 * dejó de responder sin enviar la hoja de vida se le escribe un primer aviso,
 * luego un segundo, después se pasa a llamada y al final se cierra el proceso
 * como «Incomunicado». Si responde en cualquier momento, la secuencia vuelve a
 * empezar. Los avisos salen solo en horario permitido (NF8) y, fuera de la
 * ventana de 24 h, solo con plantilla aprobada (NF2).
 */
import { enHorario } from "@/lib/comunicaciones/seguimiento";

export interface TiemposReactivacion {
  aviso1Horas: number;
  aviso2Horas: number;
  llamarHoras: number;
  incomunicadoDias: number;
  horaDesde: string;
  horaHasta: string;
}

export const TIEMPOS_REACTIVACION_POR_DEFECTO: TiemposReactivacion = {
  // 16-dic-2026: más espaciados (eran 24 y 72 h).
  aviso1Horas: 48,
  aviso2Horas: 96,
  llamarHoras: 24,
  incomunicadoDias: 7,
  horaDesde: "07:00",
  horaHasta: "20:00",
};

export interface ConversacionReactivacion {
  ultimoMensajeAt: string;
  ultimoEntranteAt: string | null;
  /** El último mensaje del chat es nuestro. */
  ultimoEsNuestro: boolean;
  cerrada: boolean;
  /** 0 nada · 1 primer aviso · 2 segundo aviso · 3 para llamar · 4 cerrado por incomunicado. */
  paso: number;
  /** Cuándo se dio el último paso de la reactivación. */
  ultimoPasoAt: string | null;
  hojaVidaRecibida: boolean;
  /** Estado del proceso enlazado; null si todavía no hay proceso. */
  procesoEstado: string | null;
  /** false si la extracción vio que no busca trabajo (empleado, pasajero, otro tema). */
  buscaTrabajo: boolean;
  /** La conversación pasó por el asistente de selección (hay prefiltro o proceso). */
  esAspirante: boolean;
  /** La tiene una persona (agente_pausado): la reactivación no le escribe. */
  conPersona: boolean;
  /** Dijo que no sigue (otro trabajo, ya no le interesa): no se le reactiva (2-dic-2026). */
  desistio?: boolean;
  /** Por sus datos no cumple un requisito: «solo nos falta tu hoja de vida» sería mentira (15-dic-2026). */
  noCumple?: boolean;
  /** En «Antecedentes»: no tiene nada por decidir (ni anotaciones por revisar ni un rechazo), solo falta lo suyo. */
  antecedentesPermiten?: boolean;
}

export type AccionReactivacion = "reiniciar" | "aviso1" | "aviso2" | "llamar" | "incomunicado" | null;

const HORA = 3_600_000;
/**
 * Entre «Llamar» y cerrar por «Incomunicado» pasan al menos dos días (15-dic-2026): a quien se le
 * volvió a escribir después de semanas, el plazo desde su último mensaje ya estaba vencido.
 */
const HORAS_PARA_LLAMAR = 48;
const ms = (iso: string | null) => (iso ? Date.parse(iso) : NaN);

/** ¿El aspirante escribió después del último paso? Entonces la secuencia vuelve a cero. */
export function respondioDespues(c: Pick<ConversacionReactivacion, "ultimoEntranteAt" | "ultimoPasoAt" | "paso">): boolean {
  if (c.paso === 0) return false;
  const ent = ms(c.ultimoEntranteAt);
  const paso = ms(c.ultimoPasoAt);
  return Number.isFinite(ent) && Number.isFinite(paso) && ent > paso;
}

/**
 * Primera fecha que todavía puede empezar la reactivación: un chat sin movimiento
 * desde antes ya pasó el plazo de «Incomunicado» y no se le escribe (30-nov-2026).
 */
export function desdeReactivable(ahora: Date, t: Pick<TiemposReactivacion, "incomunicadoDias">): Date {
  return new Date(ahora.getTime() - t.incomunicadoDias * 24 * HORA);
}

function demasiadoViejo(iso: string, ahora: Date, t: Pick<TiemposReactivacion, "incomunicadoDias">): boolean {
  return ms(iso) < desdeReactivable(ahora, t).getTime();
}

/** Siguiente acción de la reactivación para esta conversación, o null si no toca nada. */
export function accionReactivacion(c: ConversacionReactivacion, ahora: Date, t: TiemposReactivacion): AccionReactivacion {
  if (respondioDespues(c)) return "reiniciar";
  if (c.cerrada || !c.esAspirante || !c.buscaTrabajo || c.desistio || c.noCumple || c.hojaVidaRecibida) return null;
  // Una persona lleva el chat (30-nov-2026): ella decide si le escribe.
  if (c.conPersona) return null;
  // Solo en preselección y, desde el 15-dic-2026, en «Antecedentes» cuando falta la hoja de vida y no hay
  // nada por decidir (se quedaban quietos semanas sin que nadie se la pidiera). Más adelante lo lleva Gestión Humana.
  const enAntecedentes = c.procesoEstado === "antecedentes" && c.antecedentesPermiten === true;
  if (c.procesoEstado && c.procesoEstado !== "pendiente" && !enAntecedentes) return null;

  const transcurrido = (iso: string | null) => ahora.getTime() - ms(iso);
  const enHora = enHorario(ahora, t.horaDesde, t.horaHasta);

  switch (c.paso) {
    case 0:
      // Sin respuesta a lo último que le dijimos (aviso1Horas).
      if (!c.ultimoEsNuestro || !enHora) return null;
      // Un chat quieto más tiempo que el plazo de «Incomunicado» ya no se reactiva (30-nov-2026):
      // al publicar la reactivación, los chats viejos de producción no reciben avisos ni se cierran.
      if (demasiadoViejo(c.ultimoMensajeAt, ahora, t)) return null;
      return transcurrido(c.ultimoMensajeAt) >= t.aviso1Horas * HORA ? "aviso1" : null;
    case 1:
      if (!enHora) return null;
      return transcurrido(c.ultimoPasoAt) >= t.aviso2Horas * HORA ? "aviso2" : null;
    case 2:
      return transcurrido(c.ultimoPasoAt) >= t.llamarHoras * HORA ? "llamar" : null;
    case 3: {
      // Días sin respuesta contados desde su último mensaje (o desde el primer aviso si nunca escribió después).
      const desde = c.ultimoEntranteAt ?? c.ultimoMensajeAt;
      return transcurrido(desde) >= t.incomunicadoDias * 24 * HORA && transcurrido(c.ultimoPasoAt) >= HORAS_PARA_LLAMAR * HORA ? "incomunicado" : null;
    }
    default:
      return null;
  }
}

/** Tiempos desde las filas de seleccion_ajustes y el horario de wa_seguimiento. */
export function tiemposDesdeAjustes(
  filas: { clave: string; valor: unknown }[],
  horario: { horaDesde: string; horaHasta: string }
): TiemposReactivacion {
  const m = new Map(filas.map((f) => [f.clave, Number(f.valor)]));
  const d = TIEMPOS_REACTIVACION_POR_DEFECTO;
  const num = (k: string, def: number) => {
    const v = m.get(k);
    return v !== undefined && Number.isFinite(v) && v > 0 ? v : def;
  };
  return {
    aviso1Horas: num("reactivacion_aviso1_horas", d.aviso1Horas),
    aviso2Horas: num("reactivacion_aviso2_horas", d.aviso2Horas),
    llamarHoras: num("reactivacion_llamar_horas", d.llamarHoras),
    incomunicadoDias: num("incomunicado_dias", d.incomunicadoDias),
    horaDesde: horario.horaDesde,
    horaHasta: horario.horaHasta,
  };
}
