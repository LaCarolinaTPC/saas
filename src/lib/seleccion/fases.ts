/**
 * Las fases de la selección, en orden (pedido de GH del 4-dic-2026: «que respete
 * las fases, que no haga las citas hasta que no esté lo anterior listo»). PURO.
 *
 * Lo mismo para el asistente de WhatsApp y para quien inscribe a mano: datos y
 * autorización → RUNT → requisitos (edad, residencia, licencia, SIMIT) →
 * antecedentes → cita a la prueba de manejo → prueba → exámenes fase 1 → fase 2
 * → reconocimiento de ruta → contratación. Cada cita se crea solo con la fase
 * anterior lista; aquí se dice qué falta, en palabras, para mostrarlo.
 */
import type { ResultadoPreseleccionGuardado } from "@/lib/contratacion/constants";
import type { DatosPrefiltro } from "./extraccion";
import type { VeredictoAntecedentes } from "./antecedentes";

export type EstadoCroma = "activo" | "pausado" | "sin_configurar";

/**
 * Trabajó antes en la empresa y nadie ha aprobado el reingreso. Lo aprueba una
 * persona al citarlo (7-dic-2026): antes la ficha decía «una persona decide si
 * sigue (citarlo)» y la cita lo rechazaba, sin dónde aprobarlo.
 */
export const FALTA_REINGRESO = "Trabajó antes en la empresa: falta que Gestión Humana apruebe el reingreso (se aprueba en «Citar a la prueba de manejo»).";

/** Todo lo demás está listo: solo falta que una persona apruebe el reingreso. */
export function soloFaltaReingreso(faltan: readonly string[]): boolean {
  return faltan.length === 1 && faltan[0] === FALTA_REINGRESO;
}

/** Una persona lo devolvió a «Pendiente» (en pantalla, «Preselección»; 16-dic-2026): se queda ahí hasta que una persona lo mueva. */
export const FALTA_PENDIENTE_A_MANO = "Una persona lo dejó en «Preselección»: Gestivo no lo pasa solo a «Antecedentes». Para que siga, cambie el estado del proceso a «Antecedentes».";

/**
 * ¿El último cambio de etapa fue de una persona que lo devolvió a «Pendiente»? Reabrir un
 * proceso cerrado no cuenta: ese sigue solo. `sigue_solo`: el reinicio del chat de prueba.
 */
export function pendienteAMano(ultimo: { actor: string | null; estado_anterior: string | null; estado_nuevo: string | null; detalle?: unknown } | null): boolean {
  if (!ultimo || ultimo.actor !== "usuario" || ultimo.estado_nuevo !== "pendiente") return false;
  if ((ultimo.detalle as { sigue_solo?: unknown } | null | undefined)?.sigue_solo === true) return false;
  return !!ultimo.estado_anterior && !["cierre", "contratado"].includes(ultimo.estado_anterior);
}

/** Con esto empieza la línea de los datos que faltan: el resumen de la ficha (./en-que-va) la reconoce. */
export const FALTAN_DATOS = "Faltan datos: ";
export const FALTA_TRASLADO = "Vive fuera: falta que diga si se traslada por su cuenta.";

export interface DatosParaCitar {
  estado: string;
  /** Una persona lo devolvió a «Pendiente» (pendienteAMano). */
  pendienteAMano?: boolean;
  autorizacion: string | null;
  /** Trabajó antes en la empresa y todavía no le han aprobado el reingreso. */
  reingreso: boolean;
  preseleccion: ResultadoPreseleccionGuardado | null;
  /** El prefiltro (de la conversación o del proceso), con la licencia del RUNT si la verificó. */
  prefiltro: Partial<DatosPrefiltro>;
  croma: EstadoCroma;
  /** La evaluación de los antecedentes (solo con Croma activo). */
  antecedentes: { permite: boolean; veredicto: VeredictoAntecedentes; decision?: "aprobado" | "rechazado" | null } | null;
}

const NOMBRE_REQUISITO: Record<"edad" | "residencia" | "licencia" | "simit", string> = {
  edad: "Edad",
  residencia: "Residencia",
  licencia: "Licencia (RUNT)",
  simit: "SIMIT",
};

/** Etapas desde las que todavía se cita a la prueba de manejo por primera vez. */
export const ESTADOS_ANTES_DE_CITAR = ["pendiente", "antecedentes"] as const;

/**
 * Lo que falta para citarlo a la prueba de manejo, en el orden de las fases.
 * Vacío: se puede citar. Solo aplica antes de la primera cita (pendiente o
 * antecedentes); a quien ya está citado se le reprograma sin revisar esto.
 */
export function faltasParaCitar(d: DatosParaCitar): string[] {
  if (d.estado === "cierre" || d.estado === "contratado") return ["El proceso está cerrado o contratado."];
  if (!(ESTADOS_ANTES_DE_CITAR as readonly string[]).includes(d.estado)) return [];
  const faltan: string[] = [];
  if (d.autorizacion !== "si") faltan.push("La autorización de tratamiento de datos (sin ella no se consulta nada).");
  if (d.reingreso) faltan.push(FALTA_REINGRESO);
  const pre = d.preseleccion;
  if (pre?.global === "no_cumple" && pre.incumplido) {
    faltan.push(`No cumple: ${NOMBRE_REQUISITO[pre.incumplido]} — ${pre[pre.incumplido].motivo}`);
  }
  if (pre?.residencia && pre.residencia.color !== "verde" && pre.residencia.color !== "rojo") {
    faltan.push(FALTA_TRASLADO);
  }
  const f = d.prefiltro;
  // Sin la experiencia (meses): se pregunta, pero no es excluyente ni frena la cita (15-dic-2026).
  const datos: [boolean, string][] = [
    [!!f.cedula, "la cédula"],
    [!!f.fecha_expedicion, "la fecha de expedición de la cédula"],
    [f.edad != null || !!f.fecha_nacimiento, "la edad o la fecha de nacimiento"],
    [f.ciudad != null || f.dispuesto_traslado != null, "la ciudad donde vive"],
    [!!f.licencia, "la licencia (del RUNT)"],
    [!!f.hoja_vida, "la hoja de vida"],
  ];
  const sinDato = datos.filter(([ok]) => !ok).map(([, t]) => t);
  if (sinDato.length) faltan.push(`${FALTAN_DATOS}${sinDato.join(", ")}.`);
  if (d.croma === "activo") {
    if (d.estado === "pendiente") {
      // Los cuatro en verde pasan solos a «Antecedentes» (reevaluarPreseleccion).
      const noVerdes = pre
        ? (["edad", "residencia", "licencia", "simit"] as const).filter((k) => pre[k]?.color !== "verde" && pre[k]?.color !== "rojo").map((k) => `${NOMBRE_REQUISITO[k]}: ${pre[k].motivo}`)
        : [];
      faltan.push(
        noVerdes.length
          ? `La preselección no está completa — ${noVerdes.join(" · ")}`
          : d.pendienteAMano
            ? FALTA_PENDIENTE_A_MANO
            : "La preselección todavía no pasa a «Antecedentes» (los 4 requisitos en verde)."
      );
    } else if (!d.antecedentes) {
      faltan.push("Los antecedentes (Policía, Procuraduría, Contraloría y RNMC) no se han consultado.");
    } else if (!d.antecedentes.permite) {
      faltan.push(textoAntecedentes(d.antecedentes));
    }
  }
  return faltan;
}

function textoAntecedentes(a: NonNullable<DatosParaCitar["antecedentes"]>): string {
  if (a.decision === "rechazado") return "Gestión Humana rechazó los antecedentes.";
  switch (a.veredicto) {
    case "pendiente":
      return "Los antecedentes todavía no terminan: falta la respuesta de alguna fuente (o revisarla a mano).";
    case "revision":
      return "Los antecedentes tienen algo para revisar: falta el visto bueno de Gestión Humana (ficha › Antecedentes).";
    case "descarta":
      return "Los antecedentes no permiten seguir según las reglas (solo con el visto bueno de Gestión Humana).";
    default:
      return "Los antecedentes no permiten seguir todavía.";
  }
}

/**
 * Las fases para el asistente de inscripción a mano, con la etapa del proceso:
 * cuál está hecha, cuál sigue. `paso` es el índice de la primera sin terminar.
 */
export const PASOS_INSCRIPCION = [
  { id: "datos", titulo: "Datos y autorización", detalle: "Cédula, primer apellido, celular y la autorización de datos. Con eso se consulta el RUNT." },
  { id: "requisitos", titulo: "Requisitos", detalle: "Edad, residencia, experiencia y hoja de vida. Se consulta el SIMIT." },
  { id: "antecedentes", titulo: "Antecedentes", detalle: "Con la fecha de expedición: Policía, Procuraduría, Contraloría y RNMC." },
  { id: "cita", titulo: "Cita a la prueba", detalle: "Solo con lo anterior listo: se le pregunta si puede venir o se cita." },
  // Desde aquí (GH, 4-dic-2026): lo que hacen el profesor, el laboratorio y su encargado, también a mano.
  { id: "prueba", titulo: "Prueba de manejo", detalle: "El resultado del profesor (o la escuela) y «Listo para exámenes»." },
  { id: "examenes1", titulo: "Exámenes fase 1", detalle: "Lo que respondió el laboratorio." },
  { id: "examenes2", titulo: "Exámenes fase 2", detalle: "Con la fase 1 apta." },
  { id: "reconocimiento", titulo: "Reconocimiento", detalle: "Las rutas que salió a conocer." },
  { id: "contratacion", titulo: "Contratación", detalle: "Las condiciones y la fecha de ingreso." },
] as const;

export type PasoInscripcion = (typeof PASOS_INSCRIPCION)[number]["id"];

/**
 * Después de citar: en qué paso queda según la etapa (`paso`) y hasta cuál se puede llegar
 * (`maximo`). El reconocimiento de ruta va a la par de la fase 2 (lo cita su encargado desde que
 * pasa a la fase 2), y la contratación se ve desde el reconocimiento (las condiciones; contratar
 * con algo pendiente pide la excepción). PURO.
 */
export function pasoTrasCitar(d: {
  estado: string;
  tieneCita: boolean;
  fase1: string | null;
  fase2: string | null;
}): { paso: PasoInscripcion; maximo: PasoInscripcion } {
  const igual = (paso: PasoInscripcion) => ({ paso, maximo: paso });
  switch (d.estado) {
    case "citado":
      return igual(d.tieneCita ? "prueba" : "cita");
    case "prueba_manejo":
    case "en_escuela":
      return igual("prueba");
    case "en_examenes":
      return igual("examenes1");
    case "en_examenes_fase2":
      return d.fase2 === "apto" ? { paso: "reconocimiento", maximo: "contratacion" } : { paso: "examenes2", maximo: "reconocimiento" };
    case "reconocimiento_ruta":
      return { paso: "reconocimiento", maximo: "contratacion" };
    default:
      // Listo para contratar, contratado o cerrado.
      return igual("contratacion");
  }
}


/** Lo que mira `queFaltaEnElPaso` de la vista del asistente (así se puede probar sin servidor). */
export interface EstadoParaSeguir {
  paso: PasoInscripcion;
  estado: string;
  autorizacion: string | null;
  celular: string | null;
  runtHecho: boolean;
  edad: number | null;
  fechaNacimiento: string | null;
  ciudad: string | null;
  traslado: boolean | null;
  experienciaMeses: number | null;
  hojaVida: boolean;
  faltanParaCitar: string[];
  pendienteExamenes: "prueba" | "escuela" | null;
}

/**
 * Qué falta en el paso en el que va el aspirante para poder seguir (4-dic-2026, GH: «que comunique
 * por qué no se puede hacer algo y cómo solucionarlo»). Se muestra junto a «Siguiente» y al tocar un
 * paso que todavía no se puede abrir.
 */
export function queFaltaEnElPaso(v: EstadoParaSeguir): string[] {
  switch (v.paso) {
    case "datos":
      return [
        ...(v.autorizacion !== "si" ? ["la autorización de datos"] : []),
        ...(!v.celular ? ["el celular"] : []),
        ...(!v.runtHecho ? ["el resultado del RUNT (consúltelo o escriba lo que revisó)"] : []),
      ];
    case "requisitos":
      return [
        ...(v.edad == null && !v.fechaNacimiento ? ["la edad o la fecha de nacimiento"] : []),
        ...(v.ciudad == null && v.traslado == null ? ["dónde vive (o si se traslada)"] : []),
        ...(v.experienciaMeses == null ? ["la experiencia"] : []),
        ...(!v.hojaVida ? ["la hoja de vida"] : []),
        ...(v.estado === "pendiente" ? ["el SIMIT y la preselección en verde (guarde los requisitos)"] : []),
      ];
    case "antecedentes":
      return v.faltanParaCitar.length ? v.faltanParaCitar : ["los antecedentes de las cuatro fuentes"];
    case "cita":
      return ["citarlo a la prueba de manejo («Citar a la prueba de manejo»)"];
    case "prueba":
      return v.pendienteExamenes
        ? ["tocar «Listo para exámenes»"]
        : v.estado === "en_escuela"
          ? ["registrar la clase de escuela y marcarlo listo"]
          : ["el resultado de la prueba de manejo"];
    case "examenes1":
      return ["el apto de la fase 1 (lo que responda el laboratorio o, si lo sabe, escríbalo a mano)"];
    case "examenes2":
      return ["el apto de la fase 2"];
    case "reconocimiento":
      return ["las rutas del reconocimiento"];
    default:
      return [];
  }
}
