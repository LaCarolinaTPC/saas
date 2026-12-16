/**
 * Diferencias entre el Excel de Salud Ocupacional y Gestivo (16-dic-2026): quién
 * está en un lado y no en el otro y qué no coincide (cédula, fechas, resultados,
 * laboratorio), con lo que hay que hacer en cada caso. Lo revisaba a mano Gestión
 * Humana antes de la prefactura. PURO.
 */
import { mismaPersona, type ResultadoFase } from "./estadisticas-examenes";
import { faseEnPeriodo, laboratorioCorto, resultadoEnTexto, type FilaReporteExamen, type PeriodoReporte } from "./reporte-examenes";

/** Antes de ese día los exámenes no se llevaban en Gestivo: casi todo «faltaría» y no hay nada que corregir. */
export const INICIO_COMPARACION = "2026-11-30";

export type TipoDiferencia = "falta_en_gestivo" | "falta_en_excel" | "no_coincide";

export const ETIQUETA_DIFERENCIA: Record<TipoDiferencia, string> = {
  falta_en_gestivo: "Solo en el Excel",
  falta_en_excel: "Solo en Gestivo",
  no_coincide: "No coincide",
};

export interface DatoDiferente {
  campo: string;
  excel: string;
  gestivo: string;
}

export interface DiferenciaExamen {
  tipo: TipoDiferencia;
  /** La de Gestivo si está allá; si no, la del Excel. */
  cedula: string;
  nombre: string | null;
  datos: DatoDiferente[];
  queHacer: string[];
}

const fecha = (f: string | null | undefined) => (f ? f.split("-").reverse().join("/") : "sin fecha");
const vacio = (r: ResultadoFase | null | undefined) => !r || r === "pendiente";

/** Los datos que no coinciden de una persona que está en los dos. */
function comparar(x: FilaReporteExamen, g: FilaReporteExamen): { datos: DatoDiferente[]; queHacer: string[] } {
  const datos: DatoDiferente[] = [];
  const hacer = new Set<string>();
  if (x.cedula !== g.cedula) {
    datos.push({ campo: "Cédula", excel: x.cedula, gestivo: g.cedula });
    hacer.add("Revise la cédula con el documento y corrija donde esté mal.");
  }
  for (const fase of [1, 2] as const) {
    const [fx, fg] = fase === 1 ? [x.fechaFase1, g.fechaFase1] : [x.fechaFase2, g.fechaFase2];
    const [rx, rg] = fase === 1 ? [x.resultadoFase1, g.resultadoFase1] : [x.resultadoFase2, g.resultadoFase2];
    if (fx && fx !== fg) {
      datos.push({ campo: `Fecha fase ${fase}`, excel: fecha(fx), gestivo: fecha(fg) });
      hacer.add("Si el Excel es el correcto, corrija la fecha en la ficha.");
    }
    // El Excel sin resultado solo está más viejo que Gestivo: no es una diferencia.
    if (vacio(rx)) continue;
    if (g.deducido || vacio(rg)) {
      datos.push({ campo: `Resultado fase ${fase}`, excel: resultadoEnTexto(rx), gestivo: "sin registrar" });
      hacer.add("Registre el resultado en la ficha › Citas y profesor.");
    } else if (rx !== rg) {
      datos.push({ campo: `Resultado fase ${fase}`, excel: resultadoEnTexto(rx), gestivo: resultadoEnTexto(rg) });
      hacer.add("Confirme con el laboratorio cuál resultado es el correcto.");
    }
  }
  const [lx, lg] = [laboratorioCorto(x.laboratorio), g.laboratorioDeducido ? null : laboratorioCorto(g.laboratorio)];
  if (lx && lg && lx !== lg) {
    datos.push({ campo: "Laboratorio", excel: lx, gestivo: lg });
    hacer.add("Revise en qué laboratorio fue y corríjalo en la ficha o en el Excel.");
  }
  return { datos, queHacer: [...hacer] };
}

const detalle = (f: FilaReporteExamen): string =>
  [`Fase 1: ${fecha(f.fechaFase1)} · ${resultadoEnTexto(f.resultadoFase1)}`, f.resultadoFase2 ? `Fase 2: ${fecha(f.fechaFase2)} · ${resultadoEnTexto(f.resultadoFase2)}` : null].filter(Boolean).join(" / ");

/**
 * Las diferencias de quienes tienen una fase en el periodo en cualquiera de los
 * dos. `cargadoEl`: día en que se cargó el Excel; lo de Gestivo de ese día en
 * adelante no se reclama como faltante en el Excel (todavía no podía estar).
 */
export function diferenciasConExcel(d: { excel: readonly FilaReporteExamen[]; gestivo: readonly FilaReporteExamen[]; periodo: PeriodoReporte; cargadoEl: string | null }): DiferenciaExamen[] {
  const enPeriodo = (f: FilaReporteExamen) => faseEnPeriodo(f, d.periodo) != null && [f.fechaFase1, f.fechaFase2].some((x) => !!x && x >= INICIO_COMPARACION);
  const resto = [...d.gestivo];
  const out: DiferenciaExamen[] = [];
  for (const x of d.excel) {
    const i = resto.findIndex((g) => mismaPersona(x, g));
    const g = i < 0 ? null : resto.splice(i, 1)[0];
    if (!enPeriodo(x) && !(g && enPeriodo(g))) continue;
    if (!g) {
      out.push({
        tipo: "falta_en_gestivo",
        cedula: x.cedula,
        nombre: x.nombre,
        datos: [{ campo: "Exámenes", excel: detalle(x), gestivo: x.estadoCodigo ? `tiene proceso (${x.estadoProceso ?? x.estadoCodigo}) sin la fecha de estos exámenes` : "no existe" }],
        queHacer: [x.estadoCodigo ? "Escriba en la ficha las fechas de los exámenes." : "Créelo en Candidatos › Inscribir a mano, o revise la cédula en el Excel."],
      });
      continue;
    }
    const c = comparar(x, g);
    if (c.datos.length) out.push({ tipo: "no_coincide", cedula: g.cedula, nombre: g.nombre ?? x.nombre, ...c });
  }
  for (const g of resto) {
    const dia = g.fechaFase1 ?? g.fechaFase2;
    if (!enPeriodo(g) || !d.cargadoEl || !dia || dia >= d.cargadoEl) continue;
    out.push({
      tipo: "falta_en_excel",
      cedula: g.cedula,
      nombre: g.nombre,
      datos: [{ campo: "Exámenes", excel: "no está", gestivo: detalle(g) }],
      queHacer: ["Agréguelo al Excel o, si no hizo el examen, quite la fecha de la ficha."],
    });
  }
  const orden: TipoDiferencia[] = ["no_coincide", "falta_en_gestivo", "falta_en_excel"];
  return out.sort((a, b) => orden.indexOf(a.tipo) - orden.indexOf(b.tipo) || (a.nombre ?? "").localeCompare(b.nombre ?? ""));
}
