/**
 * Cuántas veces se le insiste a una persona que no contesta (16-dic-2026). PURO.
 *
 * La cuenta de los recordatorios y la de la reactivación vuelven a cero cada vez
 * que la persona escribe, así que quien contestaba «hola» y se quedaba callado
 * recibía toda la serie otra vez: hubo quien recibió ocho veces el mismo aviso
 * en quince días. Aquí se cuenta por persona, conteste o no.
 *
 * Solo cuentan los mensajes que piden seguir la conversación: los recordatorios
 * y la reactivación. Las citas, los exámenes y los documentos van aparte.
 */

/** Firma de los recordatorios en wa_mensajes.enviado_por. */
export const FIRMA_SEGUIMIENTO = "Seguimiento automático";
/** Inicio del nombre de las plantillas de la reactivación. */
export const PLANTILLA_REACTIVACION = "sel_reactivacion";

/** Días que se miran hacia atrás. */
export const DIAS_INSISTENCIA = 7;
/** Si contestó y se volvió a quedar callado, no se le recuerda otra vez el mismo día. */
const HORAS_OTRO_SILENCIO = 20;
/** Los dos avisos de la reactivación. */
const AVISOS_REACTIVACION = 2;

const HORA = 3_600_000;

/** Lo más que recibe una persona en DIAS_INSISTENCIA: una serie completa (sus recordatorios y los dos avisos). */
export function topeInsistencias(maxRecordatorios: number): number {
  return Math.max(1, maxRecordatorios) + AVISOS_REACTIVACION;
}

/** ¿Llegó al tope? `fechas`: cuándo salió cada insistencia, en cualquier orden. */
export function llegoAlTope(fechas: readonly string[], ahora: Date, maxRecordatorios: number): boolean {
  const desde = ahora.getTime() - DIAS_INSISTENCIA * 24 * HORA;
  return fechas.filter((f) => Date.parse(f) > desde).length >= topeInsistencias(maxRecordatorios);
}

/** ¿Se le puede mandar otro recordatorio? `enEsteSilencio`: los que ya lleva desde que escribió por última vez. */
export function cabeRecordatorio(fechas: readonly string[], enEsteSilencio: number, ahora: Date, maxRecordatorios: number): boolean {
  if (llegoAlTope(fechas, ahora, maxRecordatorios)) return false;
  // Dentro del mismo silencio manda la espera configurada (Tiempos y reglas).
  return enEsteSilencio > 0 || !fechas.some((f) => ahora.getTime() - Date.parse(f) < HORAS_OTRO_SILENCIO * HORA);
}
