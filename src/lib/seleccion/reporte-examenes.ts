/**
 * Reporte de exámenes médicos por periodo (pedido de Gestión Humana, 1-dic-2026):
 * para revisar la prefactura de cada laboratorio (Biobac, Rescate…) ahora que
 * las órdenes las envía Gestivo y no una persona. Por aspirante: qué fase hizo
 * en el periodo, cómo le fue y hasta dónde llegó. En la fase 1 se separa el no
 * apto por columna del no apto por sustancias psicoactivas, porque el
 * laboratorio los cobra distinto. PURO.
 */
import { categoriasDeCausa, type FilaExamen, type ResultadoFase } from "./estadisticas-examenes";

/** Una fila del reporte: la del registro de exámenes más lo que sabe Gestivo. */
export interface FilaReporteExamen extends FilaExamen {
  /** Cuándo salió la orden de cada fase al laboratorio (solo lo enviado por Gestivo). */
  ordenFase1?: string | null;
  ordenFase2?: string | null;
  /** Lo que escribió el laboratorio o quien registró el resultado. */
  observacion?: string | null;
  /** Etapa actual del proceso en Gestivo (etiqueta). */
  estadoProceso?: string | null;
  /** Etapa actual (código), buscada por la cédula también para los del registro histórico. null: sin proceso en Gestivo. */
  estadoCodigo?: string | null;
  /** La ficha no tiene laboratorio: se puso el único que había activo. */
  laboratorioDeducido?: boolean;
}

/** Valor del filtro para quien no tiene proceso en Gestivo (solo está en el registro de Salud Ocupacional). */
export const SIN_PROCESO = "sin_proceso";
export const ETIQUETA_SIN_PROCESO = "Sin proceso en Gestivo";

/** Las filas de ese estado del candidato (vacío: todas). */
export function filtrarPorEstado<T extends Pick<FilaReporteExamen, "estadoCodigo">>(filas: readonly T[], estado: string | null | undefined): T[] {
  if (!estado) return [...filas];
  return filas.filter((f) => (estado === SIN_PROCESO ? !f.estadoCodigo : f.estadoCodigo === estado));
}

/** Cuántos aspirantes hay en cada estado del candidato, de mayor a menor. */
export function conteoPorEstado(filas: readonly Pick<FilaReporteExamen, "estadoCodigo" | "estadoProceso">[]): { estado: string; etiqueta: string; n: number }[] {
  const m = new Map<string, { estado: string; etiqueta: string; n: number }>();
  for (const f of filas) {
    const estado = f.estadoCodigo || SIN_PROCESO;
    const etiqueta = f.estadoCodigo ? (f.estadoProceso ?? f.estadoCodigo) : ETIQUETA_SIN_PROCESO;
    const x = m.get(estado) ?? { estado, etiqueta, n: 0 };
    x.n++;
    m.set(estado, x);
  }
  return [...m.values()].sort((a, b) => b.n - a.n || a.etiqueta.localeCompare(b.etiqueta));
}

export type EtapaFinal =
  | "completo_apto"
  | "f2_no_apto"
  | "f2_desistio"
  | "f2_pendiente"
  | "f1_columna_y_psicoactivas"
  | "f1_columna"
  | "f1_psicoactivas"
  | "f1_no_apto_otra"
  | "f1_desistio"
  | "f1_pendiente";

/** En el orden en que salen en el Excel. */
export const ETAPAS_FINALES: { codigo: EtapaFinal; etiqueta: string }[] = [
  { codigo: "completo_apto", etiqueta: "Completó fase 1 y 2 · apto" },
  { codigo: "f2_no_apto", etiqueta: "Fase 2 · no apto" },
  { codigo: "f2_desistio", etiqueta: "Fase 2 · desistió" },
  { codigo: "f2_pendiente", etiqueta: "Fase 2 · sin resultado o aplazado" },
  { codigo: "f1_columna_y_psicoactivas", etiqueta: "Fase 1 · no apto por columna y sustancias psicoactivas" },
  { codigo: "f1_columna", etiqueta: "Fase 1 · no apto por columna" },
  { codigo: "f1_psicoactivas", etiqueta: "Fase 1 · no apto por sustancias psicoactivas" },
  { codigo: "f1_no_apto_otra", etiqueta: "Fase 1 · no apto por otra causa" },
  { codigo: "f1_desistio", etiqueta: "Fase 1 · desistió" },
  { codigo: "f1_pendiente", etiqueta: "Fase 1 · sin resultado o aplazado" },
];
export const ETIQUETA_ETAPA = Object.fromEntries(ETAPAS_FINALES.map((e) => [e.codigo, e.etiqueta])) as Record<EtapaFinal, string>;

/** Hasta dónde llegó el aspirante en los exámenes. */
export function etapaFinal(f: Pick<FilaExamen, "resultadoFase1" | "resultadoFase2" | "causa">): EtapaFinal {
  if (f.resultadoFase1 === "apto") {
    if (f.resultadoFase2 === "apto") return "completo_apto";
    if (f.resultadoFase2 === "no_apto") return "f2_no_apto";
    if (f.resultadoFase2 === "desistio") return "f2_desistio";
    return "f2_pendiente";
  }
  if (f.resultadoFase1 === "no_apto") {
    const c = categoriasDeCausa(f.causa);
    const columna = c.includes("Columna");
    const psico = c.includes("Sustancias psicoactivas");
    if (columna && psico) return "f1_columna_y_psicoactivas";
    if (columna) return "f1_columna";
    if (psico) return "f1_psicoactivas";
    return "f1_no_apto_otra";
  }
  if (f.resultadoFase1 === "desistio") return "f1_desistio";
  return "f1_pendiente";
}

/**
 * Quien tiene la fecha de los exámenes en la ficha pero nadie le registró el
 * resultado (16-dic-2026): antes no salía en el reporte. Se deduce de cómo
 * terminó el proceso; lo que no se puede saber queda «Sin resultado».
 */
export function resultadosDeducidos(p: { estado: string | null; causaCierre: string | null; fechaFase2: string | null }): { fase1: ResultadoFase; fase2: ResultadoFase | null } {
  const f2 = !!p.fechaFase2;
  if (p.estado === "contratado") return { fase1: "apto", fase2: f2 ? "apto" : "pendiente" };
  const noApto = p.estado === "cierre" && /^ex[aá]menes m[eé]dicos$/i.test((p.causaCierre ?? "").trim());
  // Con fecha de la fase 2, la fase 1 la pasó.
  if (f2) return { fase1: "apto", fase2: noApto ? "no_apto" : "pendiente" };
  return { fase1: noApto ? "no_apto" : "pendiente", fase2: null };
}

/**
 * Una fila por examen: quien tiene dos procesos con los mismos exámenes (se creó
 * dos veces) cuenta una. Queda la que tiene el resultado registrado; si no, la primera
 * de la lista (viene del proceso más reciente al más viejo).
 */
export function sinProcesosRepetidos<T extends Pick<FilaReporteExamen, "cedula" | "fechaFase1" | "fechaFase2" | "deducido">>(filas: readonly T[]): T[] {
  const salida: T[] = [];
  for (const f of filas) {
    const i = f.cedula ? salida.findIndex((x) => x.cedula === f.cedula && x.fechaFase1 === f.fechaFase1 && x.fechaFase2 === f.fechaFase2) : -1;
    if (i < 0) salida.push(f);
    else if (salida[i].deducido && !f.deducido) salida[i] = f;
  }
  return salida;
}

/**
 * El laboratorio de quien no lo tiene en la ficha: si ese día solo había uno
 * activo, es ese. null si había varios o no se sabe (los apagados ese mismo día o después).
 */
export function laboratorioUnico(labs: readonly { nombre: string; activo: boolean; creado: string; cambiado: string }[], fecha: string | null): string | null {
  if (!fecha) return null;
  const activos = labs.filter((l) => l.activo);
  if (activos.length !== 1 || activos[0].creado > fecha) return null;
  return labs.every((l) => l.activo || l.cambiado < fecha) ? activos[0].nombre : null;
}

export interface PeriodoReporte {
  desde: string;
  hasta: string;
}

const enRango = (f: string | null | undefined, p: PeriodoReporte) => !!f && f >= p.desde && f <= p.hasta;

/** Qué fase cayó en el periodo: «Fase 1», «Fase 2», «Fase 1 y 2», o null si ninguna. */
export function faseEnPeriodo(f: Pick<FilaExamen, "fechaFase1" | "fechaFase2" | "resultadoFase2">, p: PeriodoReporte): "Fase 1" | "Fase 2" | "Fase 1 y 2" | null {
  const uno = enRango(f.fechaFase1, p);
  // La fase 2 solo cuenta si llegó a ella (fase 1 apta).
  const dos = f.resultadoFase2 != null && enRango(f.fechaFase2, p);
  if (uno && dos) return "Fase 1 y 2";
  if (uno) return "Fase 1";
  if (dos) return "Fase 2";
  return null;
}

/** «2026-12-01» de verdad. */
export function fechaValidaReporte(v: string | null | undefined): string | null {
  const t = String(v ?? "").trim();
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(t);
  if (!m) return null;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  return d.toISOString().slice(0, 10) === t ? t : null;
}

/**
 * El periodo pedido (`desde`/`hasta` AAAA-MM-DD). Sin fechas válidas, el mes en
 * curso hasta hoy. Si vienen al revés se ordenan. Máximo un año.
 */
export function resolverPeriodoReporte(desde: string | null | undefined, hasta: string | null | undefined, hoy: string): PeriodoReporte {
  let d = fechaValidaReporte(desde) ?? `${hoy.slice(0, 7)}-01`;
  let h = fechaValidaReporte(hasta) ?? hoy;
  if (d > h) [d, h] = [h, d];
  const tope = new Date(`${h}T00:00:00Z`);
  tope.setUTCFullYear(tope.getUTCFullYear() - 1);
  const minimo = tope.toISOString().slice(0, 10);
  if (d < minimo) d = minimo;
  return { desde: d, hasta: h };
}

/**
 * El laboratorio por su primera palabra, como en las estadísticas: «BIOBAC SST - IPS»
 * (Gestivo) y «BIOBAC» (el Excel de Salud Ocupacional) son el mismo.
 */
export const laboratorioCorto = (l: string | null | undefined): string | null => l?.trim().split(/[\s-]+/)[0]?.toUpperCase() || null;

/** Las filas del periodo (y del laboratorio, si se pide), ordenadas por laboratorio y fecha. */
export function filasDelPeriodo<T extends FilaReporteExamen>(filas: readonly T[], p: PeriodoReporte, laboratorio?: string | null): (T & { enPeriodo: string; etapa: EtapaFinal })[] {
  const lab = laboratorioCorto(laboratorio) ?? "";
  return filas
    .map((f) => ({ ...f, laboratorio: laboratorioCorto(f.laboratorio), enPeriodo: faseEnPeriodo(f, p) ?? "", etapa: etapaFinal(f) }))
    .filter((f) => f.enPeriodo && (!lab || (f.laboratorio ?? "").toUpperCase() === lab))
    .sort(
      (a, b) =>
        (a.laboratorio ?? "~").localeCompare(b.laboratorio ?? "~") ||
        (a.fechaFase1 ?? a.fechaFase2 ?? "").localeCompare(b.fechaFase1 ?? b.fechaFase2 ?? "") ||
        (a.nombre ?? "").localeCompare(b.nombre ?? "")
    );
}

export interface ResumenLaboratorio {
  laboratorio: string;
  /** Fases hechas en el periodo (lo que factura el laboratorio). */
  fase1: number;
  fase2: number;
  /** De los que hicieron la fase 1 en el periodo, hasta dónde llegaron. */
  etapas: Record<EtapaFinal, number>;
}

/** Por laboratorio: cuántas fases 1 y 2 en el periodo y cómo terminaron los de la fase 1. */
export function resumenPorLaboratorio(filas: readonly { laboratorio: string | null; enPeriodo: string; etapa: EtapaFinal }[]): ResumenLaboratorio[] {
  const vacio = () => Object.fromEntries(ETAPAS_FINALES.map((e) => [e.codigo, 0])) as Record<EtapaFinal, number>;
  const m = new Map<string, ResumenLaboratorio>();
  for (const f of filas) {
    const lab = f.laboratorio?.trim() || "Sin laboratorio";
    const r = m.get(lab) ?? { laboratorio: lab, fase1: 0, fase2: 0, etapas: vacio() };
    const uno = f.enPeriodo === "Fase 1" || f.enPeriodo === "Fase 1 y 2";
    const dos = f.enPeriodo === "Fase 2" || f.enPeriodo === "Fase 1 y 2";
    if (uno) {
      r.fase1++;
      r.etapas[f.etapa]++;
    }
    if (dos) r.fase2++;
    m.set(lab, r);
  }
  return [...m.values()].sort((a, b) => a.laboratorio.localeCompare(b.laboratorio));
}

const ETIQUETA_RESULTADO_REPORTE: Record<ResultadoFase, string> = {
  apto: "Apto",
  no_apto: "No apto",
  desistio: "Desistió",
  aplazado: "Aplazado",
  pendiente: "Sin resultado",
};
export const resultadoEnTexto = (r: ResultadoFase | null | undefined): string => (r ? ETIQUETA_RESULTADO_REPORTE[r] : "No llegó");
