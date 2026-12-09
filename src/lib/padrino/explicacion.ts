/**
 * Explicación de los requisitos del Plan Padrino para quien los revisa
 * (7-dic-2026: preguntaban por qué unos puntos «siempre quedan en espera» si
 * nadie los incumple). Qué significa cada color y, en lo que no está en
 * verde, por qué quedó así, qué hacer y si frena la aprobación.
 * Parte pura, usable en cliente. Las reglas están en reglas.ts.
 */
import { DATO_SIN_PROCESO, type Requisito, type Semaforo } from "./reglas";

/** Qué significa cada color, para la leyenda. */
export const SIGNIFICADO: Record<Semaforo, string> = {
  cumple: "Gestivo lo comprobó con sus datos. No hay que hacer nada.",
  revisar: "No es un incumplimiento: a Gestivo le falta un dato y una persona debe confirmarlo.",
  no_cumple: "Los datos muestran que el requisito no se cumple.",
};

export interface Explicacion {
  porque: string;
  hacer: string;
}

const REVALIDE = "Después pulse «Revalidar con datos de hoy».";
const OBSERVACION = "escriba la respuesta en la observación al aprobar";

const POR_CONFIRMAR: Record<string, Explicacion> = {
  P2: { porque: "Gestivo no encontró el cargo ni el área del padrino, así que no sabe si participa en la selección.", hacer: `Confirme su cargo con Gestión Humana y ${OBSERVACION}.` },
  P3: { porque: "Gestivo no encontró sanciones, pero esta regla solo mira ausentismo y accidentes. Por eso sale naranja para todos los padrinos que no tienen sanciones.", hacer: `Pregunte a Gestión Humana si tiene otra sanción o proceso y ${OBSERVACION}.` },
  P4: { porque: "El padrino está activo, pero no tiene fecha de ingreso registrada y no se puede contar su antigüedad.", hacer: `Confirme la fecha de ingreso con Gestión Humana y ${OBSERVACION}.` },
  P5: { porque: "El padrino tiene notificaciones por ausentismo, pero Gestivo no sabe si ese proceso ya se cerró.", hacer: `Pregunte a Gestión Humana si el proceso sigue abierto y ${OBSERVACION}.` },
  P6: { porque: "Gestivo solo conoce los accidentes graves, y el padrino no tiene ninguno. No tiene de dónde saber si hubo alcohol, sustancias o fraude en el recaudo. Por eso sale naranja para todos los padrinos, no por algo que haya hecho este.", hacer: `Pregunte a Gestión Humana si tuvo alguna de esas faltas y ${OBSERVACION}.` },
  R1: { porque: "El referido ya trabajó en la empresa y hay que mirar cómo terminó esa vinculación.", hacer: `Confirme con Gestión Humana que no quedó ningún proceso pendiente y ${OBSERVACION}.` },
  R2: { porque: "Su hoja de vida entró bastante antes que este proceso. Puede ser la misma postulación o una anterior.", hacer: `Confirme con Selección si es la misma postulación y ${OBSERVACION}.` },
  R4: { porque: "Hay señales de otra vinculación y Gestivo no puede comprobar cuánto duró.", hacer: `Confirme con Gestión Humana que no se retiró antes de cumplir un mes y ${OBSERVACION}.` },
  R5: { porque: "No tiene accidentes con La Carolina, pero el SIMIT está sin verificar o con saldo, y Gestivo no ve accidentes con otras empresas.", hacer: `Revise el SIMIT del candidato y ${OBSERVACION}.` },
  R6: { porque: "El proceso de selección no tiene escrita la categoría de la licencia.", hacer: `Regístrela en la ficha del candidato. ${REVALIDE}` },
  R7: { porque: "Los antecedentes todavía están pendientes en el proceso de selección.", hacer: `Complete la verificación en la ficha del candidato. ${REVALIDE}` },
  R8: { porque: "Falta la fecha de una o de las dos fases de exámenes en el proceso de selección.", hacer: `Registre las fechas en la ficha del candidato cuando se hagan. ${REVALIDE}` },
  R9: { porque: "Este punto sale de la etapa del proceso de selección: se pone verde cuando pasa a exámenes o a una etapa posterior. Mientras el proceso siga en una etapa anterior, queda naranja aunque la persona ya haya hecho la inducción.", hacer: `Si ya la hizo, actualice la etapa en la ficha del candidato. ${REVALIDE}` },
  R10: { porque: "No hay un certificado de experiencia validado. Es normal si no lo tiene: el certificado solo sirve para pasar al esquema A.", hacer: "Si tiene certificado, adjúntelo y valídelo más abajo. Si no, siga con el esquema B." },
  R12: { porque: "La persona ya trabajó aquí, pero Gestivo no tiene una causa de retiro que pueda clasificar, y el pago de un reintegro depende de esa causa.", hacer: "Confirme la causa con Gestión Humana. Si da derecho al pago, escríbala en la observación y apruebe; si no, márquelo «No elegible»." },
  R13: { porque: "No se sabe qué día registró el padrino a este referido.", hacer: `Confirme la fecha con quien lo registró y ${OBSERVACION}.` },
};

const NO_CUMPLE: Record<string, Explicacion> = {
  P1: { porque: "El padrino debe tener contrato vigente y cumplir las condiciones de la política para serlo.", hacer: `Verifique la cédula del padrino y su estado en la empresa. Si hay un error, corríjalo. ${REVALIDE}` },
  P2: { porque: "Su cargo o su área no puede apadrinar según la política, porque podría influir en el ingreso.", hacer: "Si la gerencia lo autoriza, debe quedar en la lista de empleados autorizados." },
  P3: { porque: "Tiene descargos, una terminación o un correctivo dentro del periodo que mira la política.", hacer: "Confirme el caso con Gestión Humana antes de decidir." },
  P4: { porque: "No tiene contrato vigente o todavía no completa la antigüedad mínima.", hacer: `Si le falta tiempo, espere a que la cumpla. ${REVALIDE}` },
  P6: { porque: "Tiene un accidente grave con responsabilidad dentro del periodo que mira la política.", hacer: "Confirme el caso con Accidentabilidad antes de decidir." },
  R1: { porque: "Tiene notificaciones de ausentismo de cuando trabajó en la empresa.", hacer: "Confirme el caso con Gestión Humana antes de decidir." },
  R2: { porque: "Ya estaba en la base de selección, así que el padrino no fue quien lo trajo por primera vez.", hacer: "Revise el proceso anterior en Candidatos antes de decidir." },
  R3: { porque: "Tiene más de un proceso de selección abierto al mismo tiempo.", hacer: `Cierre en Candidatos el que no corresponda. ${REVALIDE}` },
  R4: { porque: "En una contratación anterior se retiró antes de cumplir un mes.", hacer: "Confirme el caso con Gestión Humana antes de decidir." },
  R5: { porque: "Tiene accidentes registrados con la empresa.", hacer: "Revise los accidentes en Accidentabilidad antes de decidir." },
  R6: { porque: "La categoría de licencia registrada no es la que pide la política.", hacer: `Si está mal escrita, corríjala en la ficha del candidato. ${REVALIDE}` },
  R7: { porque: "El proceso de selección quedó marcado con antecedentes.", hacer: "Revise la verificación en la ficha del candidato antes de decidir." },
  R8: { porque: "Ya se contrató y falta la fecha de una o de las dos fases de exámenes.", hacer: "Si se hicieron, registre las fechas en la ficha del candidato." },
  R10: { porque: "El certificado que adjuntó no se aceptó, así que no pasa al esquema A.", hacer: "Siga con el esquema B o adjunte otro certificado más abajo." },
  R11: { porque: "Solo se paga una bonificación por persona, y por esta cédula ya se pagó.", hacer: "Verifique el pago anterior. Si no corresponde a esta persona, avise a Gestión Humana." },
  R12: { porque: "Es un reintegro que, según la política, no da derecho a bonificación, por el tiempo que estuvo por fuera o por la causa del retiro.", hacer: "Verifique con Gestión Humana la fecha y la causa del retiro anterior." },
  R13: { porque: "El padrino debe registrarlo antes de la contratación, y quedó registrado después.", hacer: "Verifique las dos fechas antes de decidir." },
};

/** Por qué el requisito no está en verde y qué hacer; null si cumple. */
export function explicarRequisito(q: Requisito): Explicacion | null {
  if (q.estado === "cumple") return null;
  if (q.dato === DATO_SIN_PROCESO) {
    return { porque: "El padrino lo registró antes de que empezara la selección. Este punto sale del proceso, que todavía no existe.", hacer: "No hay que hacer nada ahora: se verifica cuando Selección cree el proceso." };
  }
  return (
    (q.estado === "revisar" ? POR_CONFIRMAR : NO_CUMPLE)[q.codigo] ??
    (q.estado === "revisar"
      ? { porque: SIGNIFICADO.revisar, hacer: `Confírmelo con Gestión Humana y ${OBSERVACION}.` }
      : { porque: SIGNIFICADO.no_cumple, hacer: "Confirme el caso con Gestión Humana antes de decidir." })
  );
}

/**
 * Si el requisito frena la aprobación, mientras se decide la elegibilidad.
 * Debe decir lo mismo que hacen `resumenDecision` y `validarDecision`.
 */
export function efectoRequisito(q: Requisito): { frena: boolean; texto: string } | null {
  if (q.estado === "cumple") return null;
  const alContratar = q.momento === "contratacion";
  if (q.estado === "revisar") {
    return { frena: false, texto: alContratar ? "No frena la aprobación: se vuelve a verificar solo al contratar." : "No frena la aprobación: solo pide escribir una observación." };
  }
  if (q.bloquea === false) return { frena: false, texto: alContratar ? "No frena la aprobación." : "No frena la aprobación: solo pide escribir una observación." };
  return alContratar
    ? { frena: false, texto: "No frena la aprobación ahora, pero si sigue así al contratar no se crean los pagos, salvo excepción documentada." }
    : { frena: true, texto: "Frena la aprobación: solo se aprueba como excepción documentada." };
}
