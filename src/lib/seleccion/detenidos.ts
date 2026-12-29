/**
 * Procesos detenidos que esperan a una persona (15-dic-2026). Reglas PURAS.
 *
 * En la revisión de producción había 35 procesos quietos en «Antecedentes»:
 * 12 esperaban desde hacía días (hasta 12) que Gestión Humana decidiera sobre
 * una anotación. El aviso salía una sola vez; si nadie lo atendía ese día, el
 * aspirante quedaba en el olvido. Cada mañana sale un solo correo con todos.
 */
import { fechaEnTexto } from "./agenda";
import { permiteSeguir, type VeredictoAntecedentes } from "./antecedentes";

/** Horas que se le dan a Gestión Humana antes de recordárselo. */
export const HORAS_PARA_RECORDAR = 24;

export interface ProcesoDetenido {
  id: string;
  nombre: string | null;
  cedula: string | null;
  estado: string;
  antecedentes: VeredictoAntecedentes | null;
  decision: string | null;
  /** Trabajó antes en la empresa y nadie ha aprobado el reingreso. */
  reingresoPorAprobar: boolean;
  hojaVida: boolean;
  /** Pasó a «Antecedentes» y después dejó de cumplir un requisito: el motivo; null si cumple. */
  noCumple: string | null;
  /** El RUNT no lo encuentra y ya mandó la foto de la licencia. */
  licenciaPorRevisar: boolean;
  /** El RUNT dice que no tiene la licencia y la persona insiste en que sí (28-dic-2026). */
  insisteLicencia?: boolean;
  /** Cuándo entró a la etapa. */
  desde: string;
  /** Cuándo quedó para revisión de antecedentes; null si no. */
  revisionDesde: string | null;
  /** Cuándo quedó «Listo para citar»; null si no. */
  listoDesde: string | null;
  /** La última fecha que se le propuso y cuándo; null si ninguna. */
  propuesta: { fecha: string; at: string } | null;
}

export interface PendienteDeGh {
  id: string;
  titulo: string;
  detalle: string;
  dias: number;
  cedula: string | null;
  orden: number;
}

const enDias = (n: number) => (n === 1 ? "1 día" : `${n} días`);

/** Qué espera de una persona ese proceso, o null si no toca recordarlo. */
export function pendienteDeGh(p: ProcesoDetenido, ahora: Date): PendienteDeGh | null {
  const item = (orden: number, desde: string, detalle: string): PendienteDeGh | null => {
    const horas = (ahora.getTime() - Date.parse(desde)) / 3_600_000;
    if (!(horas >= HORAS_PARA_RECORDAR)) return null;
    const dias = Math.max(1, Math.floor(horas / 24));
    const nombre = p.nombre?.trim() && p.nombre !== "POR CONFIRMAR" ? p.nombre.trim() : `Aspirante CC ${p.cedula ?? "sin cédula"}`;
    return { id: p.id, titulo: nombre, detalle: `${detalle} Espera hace ${enDias(dias)}.`, dias, cedula: p.cedula, orden };
  };
  if (p.insisteLicencia) {
    return item(2, p.desde, "El RUNT no le muestra la licencia y dice que sí la tiene: revísela y regístrela a mano (ficha › «Lo revisé a mano») o cierre el proceso.");
  }
  if (p.licenciaPorRevisar) {
    return item(2, p.desde, "El RUNT no lo encuentra y ya mandó la foto de la licencia: revísela y regístrela a mano (ficha › «Lo revisé a mano»).");
  }
  if (p.estado !== "antecedentes") return null;
  if ((p.antecedentes === "revision" || p.antecedentes === "descarta") && !permiteSeguir(p.antecedentes, p.decision)) {
    return item(1, p.revisionDesde ?? p.desde, "Tiene una anotación en los antecedentes: decida si sigue o no (ficha › Antecedentes).");
  }
  if (p.noCumple) return item(1, p.desde, `Ya no cumple: ${p.noCumple.replace(/\.$/, "")}. Decida si sigue o ciérrelo.`);
  if (p.reingresoPorAprobar) return item(3, p.listoDesde ?? p.desde, "Trabajó antes en la empresa: apruebe o niegue el reingreso (ficha › Citar).");
  if (!p.hojaVida) return item(6, p.desde, "Le falta la hoja de vida y no la ha enviado: llámelo, o ciérrelo si ya no sigue.");
  if (p.propuesta) return item(4, p.propuesta.at, `No ha confirmado la cita que se le propuso para el ${fechaEnTexto(p.propuesta.fecha)}: llámelo.`);
  if (p.listoDesde) return item(5, p.listoDesde, "Está listo para citar y no tiene cita: cítelo.");
  return null;
}

/** Los pendientes, primero lo que solo puede decidir una persona y, en cada grupo, los que más esperan. */
export function pendientesDeGh(procesos: ProcesoDetenido[], ahora: Date): PendienteDeGh[] {
  return procesos
    .map((p) => pendienteDeGh(p, ahora))
    .filter((x): x is PendienteDeGh => !!x)
    .sort((a, b) => a.orden - b.orden || b.dias - a.dias);
}
