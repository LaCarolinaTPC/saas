/**
 * Reporte de exámenes médicos por periodo en Excel (1-dic-2026), para revisar
 * la prefactura de cada laboratorio. Junta lo registrado en Gestivo (citas,
 * órdenes enviadas y resultados de cada fase) con el registro histórico de
 * Salud Ocupacional cargado del Excel. La cuenta está en reporte-examenes.ts (PURO).
 */
import ExcelJS from "exceljs";
import { createAdminClient } from "@/lib/supabase/admin";
import { estadoInfo } from "@/lib/contratacion/constants";
import { fechaBogota } from "@/lib/tesoreria/recobros";
import { fechaDelExamen } from "./examenes";
import { diaUltimaCarga, leerHistorico } from "./estadisticas-examenes-servidor";
import { diferenciasConExcel, ETIQUETA_DIFERENCIA, INICIO_COMPARACION } from "./diferencias-examenes";
import { categoriasDeCausa, mismaPersona, unirFuentes, type ResultadoFase } from "./estadisticas-examenes";
import {
  ETAPAS_FINALES,
  ETIQUETA_ETAPA,
  ETIQUETA_SIN_PROCESO,
  SIN_PROCESO,
  filasDelPeriodo,
  filtrarPorEstado,
  laboratorioUnico,
  resultadoEnTexto,
  resultadosDeducidos,
  sinProcesosRepetidos,
  resumenPorLaboratorio,
  type FilaReporteExamen,
  type PeriodoReporte,
} from "./reporte-examenes";

/** Días hacia atrás que se leen para encontrar la fase 1 de quien hizo la fase 2 en el periodo. */
const MARGEN_DIAS = 90;
const restarDias = (f: string, n: number) => {
  const d = new Date(`${f}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - n);
  return d.toISOString().slice(0, 10);
};

interface CitaExamen {
  proceso_id: string;
  tipo: "examen_f1" | "examen_f2";
  fecha: string;
  estado: string;
  orden_laboratorio_at?: string | null;
  created_at: string;
}
interface ExamenFila {
  proceso_id: string;
  fase: number;
  fecha: string | null;
  resultado: string;
  causa?: string | null;
  observacion: string | null;
  confirmado_at: string | null;
}
interface ProcesoFila {
  id: string;
  cedula: string | null;
  nombre: string | null;
  laboratorio_id: string | null;
  origen: string | null;
  estado: string | null;
  fecha_examenes: string | null;
  fecha_examenes_fase2: string | null;
  causa_no_contrato: string | null;
  created_at: string;
}
const COLUMNAS_PROCESO = "id, cedula, nombre, laboratorio_id, origen, estado, fecha_examenes, fecha_examenes_fase2, causa_no_contrato, created_at";
/** Con la fecha puesta pero antes de los exámenes: todavía no los ha hecho. */
const ANTES_DE_EXAMENES = ["pendiente", "antecedentes", "citado", "prueba_manejo", "en_escuela"];

/**
 * Lo de Gestivo, con la orden enviada. La fecha de cada fase es la de la ficha (16-dic-2026): la del
 * resultado es el día en que alguien lo marcó, y contaba en diciembre exámenes de noviembre. Entra también
 * quien tiene la fecha en la ficha aunque nadie haya registrado el resultado.
 */
async function leerGestivoDetalle(desde: string, hasta: string): Promise<FilaReporteExamen[]> {
  const db = createAdminClient();
  const conOrden = await db
    .from("seleccion_citas")
    .select("proceso_id, tipo, fecha, estado, orden_laboratorio_at, created_at")
    .in("tipo", ["examen_f1", "examen_f2"])
    .gte("fecha", desde)
    .lte("fecha", hasta)
    .limit(10000);
  // Sin la columna de la orden (migración sin aplicar) se lee sin ella.
  const citasR = conOrden.error
    ? await db.from("seleccion_citas").select("proceso_id, tipo, fecha, estado, created_at").in("tipo", ["examen_f1", "examen_f2"]).gte("fecha", desde).lte("fecha", hasta).limit(10000)
    : conOrden;
  const citas = ((citasR.data ?? []) as CitaExamen[]).filter((c) => c.estado !== "cancelada");
  let exR = await db.from("seleccion_examenes").select("proceso_id, fase, fecha, resultado, causa, observacion, confirmado_at").or(`fecha.gte.${desde},fecha.is.null`).limit(20000);
  if (exR.error) exR = (await db.from("seleccion_examenes").select("proceso_id, fase, fecha, resultado, observacion, confirmado_at").or(`fecha.gte.${desde},fecha.is.null`).limit(20000)) as typeof exR;
  const examenes = (exR.data ?? []) as ExamenFila[];

  // La cita de cada fase: la que quedó (no reprogramada); si todas se reprogramaron, la más reciente.
  const citaDe = new Map<string, CitaExamen>();
  for (const c of [...citas].sort((a, b) => a.created_at.localeCompare(b.created_at))) {
    const k = `${c.proceso_id}|${c.tipo}`;
    const actual = citaDe.get(k);
    if (!actual || c.estado !== "reprogramada" || actual.estado === "reprogramada") citaDe.set(k, c);
  }
  const examenDe = new Map(examenes.map((e) => [`${e.proceso_id}|${e.fase}`, e]));
  const porFicha = await db
    .from("procesos_contratacion")
    .select(COLUMNAS_PROCESO)
    .or(`and(fecha_examenes.gte.${desde},fecha_examenes.lte.${hasta}),and(fecha_examenes_fase2.gte.${desde},fecha_examenes_fase2.lte.${hasta})`)
    .limit(5000);
  if (porFicha.error) throw new Error(`No se pudieron leer los procesos con exámenes (${porFicha.error.message}).`);
  const procesos = new Map(((porFicha.data ?? []) as ProcesoFila[]).map((p) => [p.id, p]));
  const ids = new Set<string>([...procesos.keys(), ...citas.map((c) => c.proceso_id), ...examenes.filter((e) => e.fecha && e.fecha >= desde && e.fecha <= hasta).map((e) => e.proceso_id)]);
  if (!ids.size) return [];

  const faltan = [...ids].filter((id) => !procesos.has(id));
  for (let i = 0; i < faltan.length; i += 200) {
    const { data } = await db.from("procesos_contratacion").select(COLUMNAS_PROCESO).in("id", faltan.slice(i, i + 200));
    for (const p of (data ?? []) as ProcesoFila[]) procesos.set(p.id, p);
  }
  // Los cerrados sin resultado: si el cierre fue antes del día del examen, no lo hizo.
  const cerrados = [...procesos.values()].filter((p) => p.estado === "cierre" && !examenDe.has(`${p.id}|1`) && !examenDe.has(`${p.id}|2`)).map((p) => p.id);
  const cierreDe = new Map<string, string>();
  for (let i = 0; i < cerrados.length; i += 80) {
    const { data } = await db.from("procesos_contratacion_eventos").select("proceso_id, created_at").eq("tipo", "estado").eq("estado_nuevo", "cierre").in("proceso_id", cerrados.slice(i, i + 80)).order("created_at");
    for (const e of data ?? []) cierreDe.set(e.proceso_id as string, fechaBogota(e.created_at as string));
  }
  const { data: filasLab } = await db.from("seleccion_laboratorios").select("id, nombre, activo, created_at, updated_at");
  const labs = (filasLab ?? []).map((l) => ({ id: l.id as string, nombre: l.nombre as string, activo: l.activo === true, creado: fechaBogota(l.created_at as string), cambiado: fechaBogota((l.updated_at ?? l.created_at) as string) }));
  const res = (r: string | undefined): ResultadoFase => (r === "apto" || r === "no_apto" || r === "aplazado" || r === "desistio" ? r : "pendiente");
  const dia = (f: string | null | undefined) => f?.slice(0, 10) || null;
  const hoy = fechaBogota(new Date().toISOString());

  const filas: FilaReporteExamen[] = [];
  // Del proceso más reciente al más viejo (sinProcesosRepetidos se queda con el primero).
  for (const p of [...procesos.values()].sort((x, y) => y.created_at.localeCompare(x.created_at))) {
    const id = p.id;
    if (p.origen === "chat_prueba") continue;
    const c1 = citaDe.get(`${id}|examen_f1`);
    const c2 = citaDe.get(`${id}|examen_f2`);
    const e1 = examenDe.get(`${id}|1`);
    const e2 = examenDe.get(`${id}|2`);
    const fechaDe = (ficha: string | null, c: CitaExamen | undefined, e: ExamenFila | undefined) =>
      fechaDelExamen({ programada: dia(ficha) ?? c?.fecha, registrado: e && (e.confirmado_at ? fechaBogota(e.confirmado_at) : e.fecha), guardada: e?.fecha });
    const registrado = !!e1 || !!e2;
    let fecha1 = fechaDe(p.fecha_examenes, c1, e1);
    let fecha2 = fechaDe(p.fecha_examenes_fase2, c2, e2);
    if (!registrado) {
      if (ANTES_DE_EXAMENES.includes(p.estado ?? "") && !c1 && !c2) continue;
      const cierre = cierreDe.get(id);
      if (cierre && fecha1 && cierre < fecha1) fecha1 = null;
      if (cierre && fecha2 && cierre < fecha2) fecha2 = null;
      if (!fecha1 && !fecha2) continue;
    }
    // Ya terminó y nadie registró el resultado: se deduce. Los que siguen en exámenes solo están pendientes.
    const deducir = !registrado && (p.estado === "contratado" || p.estado === "cierre" || (!!fecha2 && fecha2 <= hoy));
    const ded = deducir ? resultadosDeducidos({ estado: p.estado, causaCierre: p.causa_no_contrato, fechaFase2: fecha2 }) : null;
    const r1 = ded ? ded.fase1 : res(e1?.resultado);
    // La fase 2 cuenta si pasó la fase 1 (o si ya tiene cita o resultado de la fase 2).
    const r2 = ded ? ded.fase2 : r1 === "apto" || c2 || e2 ? res(e2?.resultado) : null;
    const malo = r1 !== "apto" ? e1 : r2 && r2 !== "apto" ? e2 : null;
    filas.push({
      cedula: String(p.cedula ?? "").replace(/\D/g, ""),
      nombre: p.nombre,
      laboratorio: (labs.find((l) => l.id === p.laboratorio_id)?.nombre ?? laboratorioUnico(labs, fecha1 ?? fecha2))?.toUpperCase() ?? null,
      fechaFase1: fecha1,
      resultadoFase1: r1,
      fechaFase2: r2 ? fecha2 : null,
      resultadoFase2: r2,
      causa: malo ? (malo.causa ?? null) : null,
      observacion: [e1?.observacion, e2?.observacion].filter((x): x is string => !!x?.trim()).join(" · ") || null,
      ordenFase1: c1?.orden_laboratorio_at ?? null,
      ordenFase2: c2?.orden_laboratorio_at ?? null,
      estadoProceso: p.estado ? (estadoInfo(p.estado)?.label ?? p.estado) : null,
      estadoCodigo: p.estado ?? null,
      fuente: "gestivo",
      deducido: !!ded,
      laboratorioDeducido: !labs.some((l) => l.id === p.laboratorio_id),
    });
  }
  return sinProcesosRepetidos(filas);
}

/**
 * El estado del candidato para los del registro histórico (1-dic-2026): el de
 * su proceso más reciente en Gestivo con esa cédula (sin los del chat de prueba).
 */
async function completarEstados<T extends FilaReporteExamen>(filas: T[]): Promise<T[]> {
  const faltan = [...new Set(filas.filter((f) => !f.estadoCodigo && f.cedula).map((f) => f.cedula))];
  if (!faltan.length) return filas;
  const db = createAdminClient();
  const porCedula = new Map<string, { estado: string; creado: string }>();
  for (let i = 0; i < faltan.length; i += 200) {
    const { data } = await db.from("procesos_contratacion").select("cedula, estado, created_at, origen").in("cedula", faltan.slice(i, i + 200));
    for (const p of data ?? []) {
      if (p.origen === "chat_prueba" || !p.estado) continue;
      const ced = String(p.cedula ?? "").replace(/\D/g, "");
      const actual = porCedula.get(ced);
      if (!actual || String(p.created_at) > actual.creado) porCedula.set(ced, { estado: p.estado as string, creado: String(p.created_at) });
    }
  }
  return filas.map((f) => {
    if (f.estadoCodigo) return f;
    const e = porCedula.get(f.cedula);
    return e ? { ...f, estadoCodigo: e.estado, estadoProceso: estadoInfo(e.estado)?.label ?? e.estado } : f;
  });
}

export const NOTA_DEDUCIDO = "Sin registrar en la ficha: el resultado sale de la fecha y del estado del proceso";

export interface FiltrosReporte {
  laboratorio?: string | null;
  /** Código del estado del candidato, o SIN_PROCESO. */
  estado?: string | null;
}

/** Las filas del reporte del periodo (Gestivo + registro histórico, sin repetir), con el estado del candidato. */
export async function filasReporteExamenes(p: PeriodoReporte, filtros: FiltrosReporte = {}) {
  const desde = restarDias(p.desde, MARGEN_DIAS);
  const [hist, gestivo, cargadoEl] = await Promise.all([leerHistorico(desde, p.hasta), leerGestivoDetalle(desde, p.hasta), diaUltimaCarga().catch(() => null)]);
  const delPeriodo = await completarEstados(filasDelPeriodo(unirFuentes<FilaReporteExamen>(hist.filas, gestivo), p, filtros.laboratorio));
  // Las diferencias son de todo el periodo, sin los filtros de laboratorio y estado. A quien solo está en el
  // Excel se le busca si tiene algún proceso, para saber si hay que crearlo o solo ponerle las fechas.
  const excel = await completarEstados(hist.filas.filter((h) => filasDelPeriodo([h], p).length > 0 || gestivo.some((g) => mismaPersona(h, g))));
  const diferencias = cargadoEl ? diferenciasConExcel({ excel, gestivo, periodo: p, cargadoEl }) : [];
  return { filas: filtrarPorEstado(delPeriodo, filtros.estado), historicoDisponible: hist.disponible, diferencias, cargadoEl };
}

// ── Excel ───────────────────────────────────────────────────────────────────

const INDIGO = "FF4F46E5";
const fechaCorta = (f: string | null | undefined) => (f ? f.split("-").reverse().join("/") : "");
/** Fecha real de Excel (se filtra y ordena como fecha). Excel no tiene zona: se escribe la hora de Bogotá. */
const fechaExcel = (f: string | null | undefined): Date | null => (f ? new Date(`${f}T00:00:00Z`) : null);
const fechaHoraExcel = (iso: string | null | undefined): Date | null => (iso ? new Date(Date.parse(iso) - 5 * 3_600_000) : null);

function cabecera(hoja: ExcelJS.Worksheet, titulos: string[]) {
  const r = hoja.addRow(titulos);
  r.eachCell((c) => {
    c.font = { bold: true, color: { argb: "FFFFFFFF" } };
    c.fill = { type: "pattern", pattern: "solid", fgColor: { argb: INDIGO } };
    c.alignment = { vertical: "middle", wrapText: true };
  });
  r.height = 30;
  return r.number;
}

export async function construirExcelExamenes(p: PeriodoReporte, filtros: FiltrosReporte = {}): Promise<Buffer> {
  const { filas, historicoDisponible, diferencias, cargadoEl } = await filasReporteExamenes(p, filtros);
  const laboratorio = filtros.laboratorio ?? null;
  const estado = filtros.estado ? (filtros.estado === SIN_PROCESO ? ETIQUETA_SIN_PROCESO : (estadoInfo(filtros.estado)?.label ?? filtros.estado)) : null;
  const libro = new ExcelJS.Workbook();
  libro.creator = "Gestivo · La Carolina De Transporte";
  libro.created = new Date();
  const periodo = `Del ${fechaCorta(p.desde)} al ${fechaCorta(p.hasta)}${laboratorio ? ` · ${laboratorio.toUpperCase()}` : ""}${estado ? ` · estado del candidato: ${estado}` : ""}`;

  // ── Resumen por laboratorio ────────────────────────────────────────────────
  const r = libro.addWorksheet("Resumen por laboratorio");
  r.addRow(["Exámenes médicos de ingreso por laboratorio"]).font = { bold: true, size: 14 };
  r.addRow([periodo]);
  r.addRow([
    "Fase 1 y fase 2: cuántos hicieron cada fase en el periodo (lo que cobra el laboratorio). Las demás columnas: de los que hicieron la fase 1 en el periodo, hasta dónde llegaron.",
  ]).font = { italic: true, color: { argb: "FF64748B" } };
  if (!historicoDisponible) r.addRow(["El registro histórico del Excel no está disponible en esta base: solo sale lo registrado en Gestivo."]).font = { italic: true, color: { argb: "FFB45309" } };
  r.addRow([]);
  const filaCab = cabecera(r, ["Laboratorio", "Fase 1 en el periodo", "Fase 2 en el periodo", ...ETAPAS_FINALES.map((e) => e.etiqueta)]);
  const resumen = resumenPorLaboratorio(filas);
  for (const x of resumen) r.addRow([x.laboratorio, x.fase1, x.fase2, ...ETAPAS_FINALES.map((e) => x.etapas[e.codigo])]);
  if (resumen.length > 1) {
    const t = r.addRow([
      "Total",
      resumen.reduce((s, x) => s + x.fase1, 0),
      resumen.reduce((s, x) => s + x.fase2, 0),
      ...ETAPAS_FINALES.map((e) => resumen.reduce((s, x) => s + x.etapas[e.codigo], 0)),
    ]);
    t.font = { bold: true };
  }
  r.getColumn(1).width = 22;
  for (let c = 2; c <= 3 + ETAPAS_FINALES.length; c++) r.getColumn(c).width = 16;
  r.getRow(filaCab).height = 60;

  // ── Detalle por aspirante ──────────────────────────────────────────────────
  const d = libro.addWorksheet("Aspirantes");
  const titulos = [
    "Cédula",
    "Nombre",
    "Laboratorio",
    "En el periodo",
    "Fecha fase 1",
    "Orden fase 1 enviada",
    "Resultado fase 1",
    "Fecha fase 2",
    "Orden fase 2 enviada",
    "Resultado fase 2",
    "Hasta dónde llegó",
    "Causa",
    "Causa (como se registró)",
    "Observación",
    "Estado del candidato",
    "Fuente",
  ];
  const cab = cabecera(d, titulos);
  for (const f of filas) {
    d.addRow([
      f.cedula,
      f.nombre ?? "",
      f.laboratorio ?? "",
      f.enPeriodo,
      fechaExcel(f.fechaFase1),
      fechaHoraExcel(f.ordenFase1),
      resultadoEnTexto(f.resultadoFase1),
      fechaExcel(f.fechaFase2),
      fechaHoraExcel(f.ordenFase2),
      f.resultadoFase1 === "apto" || f.resultadoFase2 ? resultadoEnTexto(f.resultadoFase2) : "No llegó",
      ETIQUETA_ETAPA[f.etapa],
      f.causa ? categoriasDeCausa(f.causa).join(" + ") : "",
      f.causa ?? "",
      [f.deducido ? NOTA_DEDUCIDO : null, f.observacion].filter(Boolean).join(" · "),
      f.estadoCodigo ? (f.estadoProceso ?? "") : ETIQUETA_SIN_PROCESO,
      f.fuente === "gestivo" ? "Gestivo" : "Registro de Salud Ocupacional (Excel)",
    ]);
  }
  d.views = [{ state: "frozen", ySplit: cab }];
  d.autoFilter = { from: { row: cab, column: 1 }, to: { row: cab, column: titulos.length } };
  const anchos = [13, 32, 14, 12, 12, 17, 14, 12, 17, 14, 34, 24, 30, 40, 22, 22];
  anchos.forEach((w, i) => (d.getColumn(i + 1).width = w));
  d.getColumn(14).alignment = { wrapText: true, vertical: "top" };
  for (const c of [5, 8]) d.getColumn(c).numFmt = "dd/mm/yyyy";
  for (const c of [6, 9]) d.getColumn(c).numFmt = "dd/mm/yyyy hh:mm";
  // La cabecera conserva su formato de texto.
  d.getRow(cab).eachCell((c) => (c.numFmt = "@"));

  // ── Diferencias con el Excel de Salud Ocupacional ──────────────────────────
  if (cargadoEl && p.hasta >= INICIO_COMPARACION) {
    const x = libro.addWorksheet("Diferencias con el Excel");
    x.addRow([`Gestivo frente al Excel cargado el ${fechaCorta(cargadoEl)}. ${periodo.split(" · ")[0]}.`]).font = { bold: true, size: 13 };
    if (!diferencias.length) x.addRow(["Sin diferencias en el periodo."]);
    else {
      const c = cabecera(x, ["Cédula", "Nombre", "Diferencia", "Dato", "En el Excel", "En Gestivo", "Qué hacer"]);
      for (const f of diferencias) f.datos.forEach((dato) => x.addRow([f.cedula, f.nombre ?? "", ETIQUETA_DIFERENCIA[f.tipo], dato.campo, dato.excel, dato.gestivo, f.queHacer.join(" ")]));
      x.views = [{ state: "frozen", ySplit: c }];
      x.autoFilter = { from: { row: c, column: 1 }, to: { row: c, column: 7 } };
    }
    [13, 34, 18, 18, 34, 34, 60].forEach((w, i) => (x.getColumn(i + 1).width = w));
  }

  return Buffer.from(await libro.xlsx.writeBuffer());
}
