/**
 * Fechas de la prueba de manejo y de los exámenes puestas a mano en la ficha (4-dic-2026). PURO.
 *
 * Caso de soporte: un aspirante se creó a mano en «Citado» con la fecha de la prueba y la de los
 * exámenes, pero el profesor y los exámenes se arman con las citas y la etapa, no con esas fechas:
 * no salía en ninguna parte. Las fechas de la ficha crean la cita que haría el flujo del asistente,
 * pero respetando las fases (pedido de GH del mismo día: «que no haga las citas hasta que no esté
 * lo anterior listo»):
 *  - fecha de la prueba, con todo lo anterior listo (datos, RUNT, requisitos, antecedentes):
 *    si no ha pasado → la cita de la prueba (el profesor la ve ese día); si ya pasó → «Prueba de
 *    manejo» para que el profesor la califique (una cita en el pasado la marcaría «No asistió»);
 *  - fecha de la prueba sin lo anterior listo → no se cita: queda la fecha y se dice qué falta;
 *  - fecha de exámenes → solo con el aspirante ya en «Exámenes fase 1» (aprobó la prueba) y sin
 *    cita ni resultado: la cita en el laboratorio. Antes de la prueba no se cita a exámenes.
 * No se le escribe al aspirante: quien puso las fechas ya habló con él.
 */

export type PasoFechaManual =
  | { tipo: "citar_prueba"; fecha: string; hora: string; hoy: boolean }
  | { tipo: "prueba_pasada"; fecha: string }
  | { tipo: "citar_examenes"; fecha: string; hora: string; enviarOrden: boolean }
  /** No se hizo lo que pedía la fecha: falta una fase anterior. */
  | { tipo: "espera"; fecha: string; cita: "prueba" | "examenes"; faltan: string[] };

/** Etapas desde las que la fecha de la prueba puesta a mano lo cita. */
export const ESTADOS_PARA_CITAR_PRUEBA = ["pendiente", "antecedentes", "citado"] as const;

const minutos = (h: string) => {
  const [hh, mm] = h.split(":").map(Number);
  return (hh || 0) * 60 + (mm || 0);
};

export function pasosFechasManuales(d: {
  estado: string;
  fechaPrueba: string | null;
  fechaExamenes: string | null;
  /** Hoy en Bogotá (AAAA-MM-DD) y la hora (HH:MM). */
  hoy: string;
  ahora: string;
  /** Hora de la prueba ese día (horaDelDia) o, si el profesor no atiende, la de siempre. */
  horaPrueba: string;
  toleranciaMinutos: number;
  horaLaboratorio: string;
  citaPruebaVigente: boolean;
  citaExamenVigente: boolean;
  examenFase1Registrado: boolean;
  /** Lo que falta para citarlo a la prueba (fases.ts); vacío si todo lo anterior está listo. */
  faltanParaCitar: string[];
}): PasoFechaManual[] {
  const pasos: PasoFechaManual[] = [];
  if (d.fechaPrueba && (ESTADOS_PARA_CITAR_PRUEBA as readonly string[]).includes(d.estado) && !d.citaPruebaVigente) {
    if (d.faltanParaCitar.length) {
      pasos.push({ tipo: "espera", fecha: d.fechaPrueba, cita: "prueba", faltan: d.faltanParaCitar });
    } else {
      // Hoy cuenta como futura mientras no pase la tolerancia de la hora (después, el cron lo daría por no asistido).
      const futura = d.fechaPrueba > d.hoy || (d.fechaPrueba === d.hoy && minutos(d.ahora) < minutos(d.horaPrueba) + d.toleranciaMinutos);
      pasos.push(futura ? { tipo: "citar_prueba", fecha: d.fechaPrueba, hora: d.horaPrueba, hoy: d.fechaPrueba === d.hoy } : { tipo: "prueba_pasada", fecha: d.fechaPrueba });
    }
  }
  if (d.fechaExamenes && !d.citaExamenVigente && !d.examenFase1Registrado) {
    if (d.estado === "en_examenes") {
      // La orden al laboratorio solo si el examen es más adelante: si ya fue, el laboratorio ya lo atendió.
      pasos.push({ tipo: "citar_examenes", fecha: d.fechaExamenes, hora: d.horaLaboratorio, enviarOrden: d.fechaExamenes > d.hoy });
    } else if (["pendiente", "antecedentes", "citado", "prueba_manejo", "en_escuela"].includes(d.estado)) {
      pasos.push({ tipo: "espera", fecha: d.fechaExamenes, cita: "examenes", faltan: ["Aprobar la prueba de manejo (la califica el profesor) o terminar la escuela."] });
    }
  }
  return pasos;
}

/** Lo que no se hizo con las fechas, en palabras, para avisarlo al guardar. Null si no hay nada que avisar. */
export function avisoFechasManuales(pasos: PasoFechaManual[]): string | null {
  const esperas = pasos.filter((p): p is Extract<PasoFechaManual, { tipo: "espera" }> => p.tipo === "espera");
  if (!esperas.length) return null;
  return esperas
    .map((e) =>
      e.cita === "prueba"
        ? `La fecha de la prueba quedó guardada, pero no se citó: falta terminar la fase anterior. ${e.faltan.join(" ")}`
        : `La fecha de exámenes quedó guardada, pero no se citó al laboratorio: ${e.faltan.join(" ")}`
    )
    .join("\n");
}
