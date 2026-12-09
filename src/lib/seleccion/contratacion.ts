/**
 * Condiciones para contratar a un aspirante (entrega 3, H2). PURO.
 *
 * Se exigen al pasar el proceso a «Contratado», dentro de
 * `cambiarEstadoProceso`: es el único punto por donde pasan la ficha, el
 * tablero y el formulario. Con el ajuste `contratar_exige_condiciones` en «no»
 * no se exige nada (como antes de la entrega 3). Quien tiene el permiso
 * «contratar con excepción» puede contratar aunque falte algo, con justificación.
 */
import { examenesAptos, type ExamenGuardado } from "./examenes";
import type { AvanceRutas } from "./rutas";
import { permiteSeguir, type VeredictoAntecedentes } from "./antecedentes";

/** Lo que se sabe de los antecedentes del proceso para decidir si se puede contratar. */
export interface AntecedentesContratar {
  /** Veredicto con las reglas vigentes (o el guardado); null si no se ha consultado. */
  veredicto: VeredictoAntecedentes | null;
  /** Decisión de una persona sobre un hallazgo: «aprobado» o «rechazado». */
  decision: string | null;
  /** Columna «Antecedentes» de siempre (`ok`, `con_antecedentes`…): vale para los procesos de antes de la entrega 3. */
  legado: string | null;
}

/**
 * ¿Los antecedentes dejan contratar? Igual que para citar (`permiteSeguir`):
 * limpio o tolerable; revisión o descarte, solo aprobados por una persona.
 * Un proceso sin consultas en Croma vale con «Sin antecedentes» puesto a mano.
 */
export function antecedentesPermitenContratar(a: AntecedentesContratar): { cumple: boolean; detalle: string } {
  if (a.decision === "rechazado") return { cumple: false, detalle: "Rechazados por una persona" };
  if (permiteSeguir(a.veredicto, a.decision)) {
    const detalle = a.decision === "aprobado" && a.veredicto !== "limpio" && a.veredicto !== "tolerable"
      ? "Hallazgos aprobados por una persona"
      : a.veredicto === "tolerable"
        ? "Hallazgos que las reglas toleran"
        : "Sin hallazgos";
    return { cumple: true, detalle };
  }
  if (a.veredicto === "revision" || a.veredicto === "descarta") return { cumple: false, detalle: "Tienen hallazgos que esperan la decisión de una persona" };
  if (!a.veredicto && a.legado === "ok") return { cumple: true, detalle: "Sin antecedentes (registrado a mano)" };
  if (!a.veredicto && a.legado === "con_antecedentes") return { cumple: false, detalle: "Con antecedentes (registrado a mano), sin revisar en Gestivo" };
  return { cumple: false, detalle: "Sin resolver: faltan fuentes por consultar o revisar a mano" };
}

export type EstadoCarpeta = "pendiente" | "recibido" | "validado";

export interface DatosContratar {
  examenes: readonly ExamenGuardado[];
  rutasAprendidas: number;
  rutasMinimas: number;
  /** Desde el 21-nov-2026: el avance con los nombres y las obligatorias (manda sobre los dos números). */
  rutas?: AvanceRutas;
  /** Trabajó antes en la empresa: ya conoce las rutas. */
  reingreso: boolean;
  /** El encargado dio por terminado el reconocimiento de ruta (24-nov-2026). */
  reconocimientoFinalizado?: boolean;
  /** Documentos que debe tener la carpeta (ajuste `carpeta_items`). */
  itemsCarpeta: readonly string[];
  carpeta: readonly { item: string; estado: EstadoCarpeta }[];
  /** Visto bueno de la directora. */
  aprobada: boolean;
  /** Con `contratar_psicotecnica` en «exigir»: el último concepto de la prueba psicotécnica. */
  exigePsicotecnica: boolean;
  psicotecnica: "apto" | "no_apto" | null;
  /** De dónde salió (entrega 4): «Apto (IPS …, 2026-11-20)». */
  psicotecnicaDetalle?: string;
  /** Con `contratar_entrevista` / `contratar_induccion` en «exigir» (5-dic-2026): si ya está registrada. Sin el dato no se exige. */
  entrevista?: { hecha: boolean };
  induccion?: { hecha: boolean };
  /**
   * Antecedentes resueltos (23-nov-2026): sin esto, un hallazgo en revisión o
   * que descarta, sin decidir, no frenaba la contratación. Sin el dato no se exige.
   */
  antecedentes?: AntecedentesContratar;
}

export interface Condicion {
  id: "antecedentes" | "examenes" | "rutas" | "carpeta" | "psicotecnica" | "entrevista" | "induccion" | "aprobacion";
  nombre: string;
  cumple: boolean;
  /** Lo que falta o el estado, en una frase. */
  detalle: string;
}

export function condicionesContratar(d: DatosContratar): { ok: boolean; condiciones: Condicion[]; faltan: string[] } {
  const fase = (f: 1 | 2) => d.examenes.find((e) => e.fase === f)?.resultado ?? "pendiente";
  const textoFase = (r: string) => (r === "apto" ? "apto" : r === "no_apto" ? "no apto" : "sin resultado");
  const pendientesCarpeta = d.itemsCarpeta.filter((i) => d.carpeta.find((c) => c.item === i)?.estado !== "validado");

  const antecedentes = d.antecedentes ? antecedentesPermitenContratar(d.antecedentes) : null;

  const condiciones: Condicion[] = [
    ...(antecedentes ? [{ id: "antecedentes" as const, nombre: "Antecedentes resueltos", ...antecedentes }] : []),
    {
      id: "examenes",
      nombre: "Exámenes médicos aptos",
      cumple: examenesAptos(d.examenes),
      detalle: `Fase 1: ${textoFase(fase(1))} · fase 2: ${textoFase(fase(2))}`,
    },
    {
      id: "rutas",
      nombre: "Reconocimiento de ruta terminado",
      cumple: d.reingreso || d.reconocimientoFinalizado === true || (d.rutas ? d.rutas.completas : d.rutasAprendidas >= d.rutasMinimas),
      detalle: d.reingreso
        ? "Reingreso: ya conoce las rutas"
        : d.reconocimientoFinalizado
          ? // 25-nov-2026: si lo terminó sin completar las rutas, quien revisa para contratar lo ve aquí.
            d.rutas && !d.rutas.completas
            ? `Lo dio por terminado el encargado sin completar las rutas (${d.rutas.detalle})`
            : "Lo dio por terminado el encargado del reconocimiento"
          : d.rutas
            ? d.rutas.detalle
            : `${Math.min(d.rutasAprendidas, d.rutasMinimas)} de ${d.rutasMinimas}`,
    },
    {
      id: "carpeta",
      nombre: "Carpeta completa y validada",
      cumple: pendientesCarpeta.length === 0,
      detalle: pendientesCarpeta.length ? `Falta validar: ${pendientesCarpeta.join(", ")}` : "Todos los documentos validados",
    },
    ...(d.exigePsicotecnica
      ? [{
          id: "psicotecnica" as const,
          nombre: "Prueba psicotécnica apta",
          cumple: d.psicotecnica === "apto",
          detalle: d.psicotecnicaDetalle ?? (d.psicotecnica === "apto" ? "Apto" : d.psicotecnica === "no_apto" ? "No apto" : "Sin resultado registrado"),
        }]
      : []),
    ...(d.entrevista
      ? [{ id: "entrevista" as const, nombre: "Entrevista registrada", cumple: d.entrevista.hecha, detalle: d.entrevista.hecha ? "Registrada" : "Sin registrar" }]
      : []),
    ...(d.induccion
      ? [{ id: "induccion" as const, nombre: "Inducción registrada", cumple: d.induccion.hecha, detalle: d.induccion.hecha ? "Registrada" : "Sin registrar" }]
      : []),
    { id: "aprobacion", nombre: "Visto bueno de la directora", cumple: d.aprobada, detalle: d.aprobada ? "Aprobada" : "Pendiente" },
  ];
  const faltan = condiciones.filter((c) => !c.cumple).map((c) => `${c.nombre.toLowerCase()} (${c.detalle})`);
  return { ok: faltan.length === 0, condiciones, faltan };
}

/**
 * Etapas desde las que un proceso puede quedar «Listo para contratar»: las dos
 * últimas. Antes no puede cumplir (le falta la fase 2 de exámenes), así que ni se revisa.
 */
export const ETAPAS_ANTES_DE_LISTO = ["en_examenes_fase2", "reconocimiento_ruta"] as const;
export const ESTADO_LISTO = "listo_contratar";

/**
 * ¿Está listo para contratar? (25-nov-2026): cumple todas las condiciones menos
 * el visto bueno de la directora, que es justo lo que Gestión Humana hace al
 * revisarlo en esa etapa. `faltan`: lo que le falta, sin contar el visto bueno.
 */
export function listoParaContratar(condiciones: readonly Condicion[]): { listo: boolean; faltan: string[] } {
  const sinVistoBueno = condiciones.filter((c) => c.id !== "aprobacion");
  const faltan = sinVistoBueno.filter((c) => !c.cumple).map((c) => `${c.nombre.toLowerCase()} (${c.detalle})`);
  // Sin ninguna condición que revisar no hay nada que lo sostenga.
  return { listo: sinVistoBueno.length > 0 && faltan.length === 0, faltan };
}

/**
 * Qué hacer con la etapa según las condiciones: «sube» a listo, «baja» a la
 * etapa de la que venía, o nada. Con las condiciones apagadas nadie se mueve solo.
 */
export function movimientoListo(estado: string | null | undefined, exigir: boolean, listo: boolean): "sube" | "baja" | null {
  if (!exigir || !estado) return null;
  if (estado === ESTADO_LISTO) return listo ? null : "baja";
  return listo && (ETAPAS_ANTES_DE_LISTO as readonly string[]).includes(estado) ? "sube" : null;
}

/**
 * Mensaje para quien intenta contratar sin cumplir. Con `puedeExcepcion` dice si
 * quien lo intenta tiene el permiso y qué hacer (2-dic-2026: GH no entendía por qué
 * no podía guardar; creían que eran los antecedentes).
 */
export const mensajeFaltan = (faltan: readonly string[], puedeExcepcion?: boolean): string => {
  const base = `Para contratar falta: ${faltan.join("; ")}.`;
  if (puedeExcepcion === true) {
    // 3-dic-2026: desde el formulario, al guardar «Contratado» sale la ventana con lo que falta.
    return `${base} Tienes el permiso «contratar con excepción»: abre el proceso con el lápiz, elige «Contratado» y guarda; te mostrará qué falta para registrarlo a mano o «Contratar con excepción», con la justificación.`;
  }
  if (puedeExcepcion === false) {
    return `${base} No tienes el permiso «contratar con excepción», así que todavía no puedes pasarlo a «Contratado». Para guardar los demás cambios, deja el estado como estaba; si hay que contratarlo sin cumplir todo, pídeselo a quien tenga ese permiso.`;
  }
  return `${base} Quien tiene el permiso «contratar con excepción» puede hacerlo con una justificación.`;
};

/** Días hacia adelante y hacia atrás que se aceptan en la fecha de contratación. */
export const FECHA_CONTRATO_DIAS_ADELANTE = 60;
export const FECHA_CONTRATO_DIAS_ATRAS = 365;

/**
 * La fecha de contratación que se escribe al contratar (pedido de GH del
 * 1-dic-2026: puede no ser hoy). AAAA-MM-DD, una fecha real, hasta 60 días
 * adelante y hasta un año atrás. Devuelve el error, o null si sirve.
 * `correccion`: al corregir la de un proceso ya contratado no hay tope hacia
 * atrás (puede ser un contrato viejo), pero sí desde el año 2000.
 */
export function validarFechaContrato(fecha: string, hoy: string, correccion = false): string | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(fecha);
  const d = m ? new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]))) : null;
  if (!m || !d || d.toISOString().slice(0, 10) !== fecha) return "La fecha de contratación no es válida.";
  const dias = Math.round((d.getTime() - Date.parse(`${hoy}T00:00:00Z`)) / 86_400_000);
  if (dias > FECHA_CONTRATO_DIAS_ADELANTE) return `La fecha de contratación no puede ser más de ${FECHA_CONTRATO_DIAS_ADELANTE} días después de hoy.`;
  if (correccion) return fecha < "2000-01-01" ? "La fecha de contratación no es válida." : null;
  if (-dias > FECHA_CONTRATO_DIAS_ATRAS) return "La fecha de contratación no puede ser de hace más de un año.";
  return null;
}

/**
 * Cambio de la fecha de contratación de un proceso que ya está contratado
 * (pedido de GH del 1-dic-2026): exige la causa, que queda en el historial.
 * Devuelve el error, null si no hay cambio, o el cambio para registrarlo.
 */
export function revisarCambioFechaContrato(
  p: { estado: string | null; antes: string | null; despues: string | null; motivo: string | null | undefined },
  hoy: string
): { error: string } | { antes: string | null; despues: string; motivo: string } | null {
  if (p.estado !== "contratado") return null;
  const antes = p.antes || null;
  const despues = p.despues || null;
  if (antes === despues) return null;
  if (!despues) return { error: "Un proceso contratado debe tener fecha de contratación: no se puede dejar vacía." };
  const mal = validarFechaContrato(despues, hoy, true);
  if (mal) return { error: mal };
  const motivo = String(p.motivo ?? "").trim();
  if (motivo.length < 10) return { error: "El proceso ya está contratado: escriba la causa del cambio de la fecha de contratación (queda en el historial)." };
  return { antes, despues, motivo: motivo.slice(0, 500) };
}
