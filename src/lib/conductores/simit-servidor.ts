/**
 * SIMIT de los conductores (pedido de GH del 2-dic-2026): consulta en Croma por
 * cédula, guarda cada consulta en conductores_simit (el historial) y arma el
 * reporte en Excel. Las reglas puras (qué trae la respuesta) están en simit.ts.
 *
 * Aparte de Selección a propósito: no usa verificaciones_externas, así que no
 * entra en el gasto ni en el tope mensual de Croma de Selección (decisión de GH).
 * Sí respeta «Pausar Croma» y queda en las estadísticas de Proveedores
 * (servicios_llamadas, que registra llamarCroma).
 *
 * Sin la migración 20261202180511 la tabla no existe: las lecturas devuelven
 * vacío y la consulta avisa que falta la migración.
 */
import ExcelJS from "exceljs";
import { createAdminClient } from "@/lib/supabase/admin";
import { proveedorSimit, type ResultadoSimit } from "@/lib/verificacion/proveedores";
import { siCromaActivo } from "@/lib/verificacion/pausa";
import { cuentaComoConductor } from "./confirmacion";
import { esPersona } from "@/lib/biometrico/plantilla";
import { ETIQUETAS_SIMIT, columnasResumen, diasDesde, resumirSimit, type EstadoSimit, type EtiquetaSimit, type ResumenSimit } from "./simit";

/** Espera en línea del trabajo de Croma en una consulta desde la pantalla. Lo que no alcance lo termina el cron. */
const SEGUIR_MS = 45_000;
const FALTA_MIGRACION = "Falta aplicar la migración 20261202180511 (SIMIT de conductores).";
const sinTabla = (e: { message: string } | null) => !!e && /conductores_simit|does not exist|schema cache/i.test(e.message);

export interface ConsultaSimit {
  id: string;
  cedula: string;
  estado: EstadoSimit;
  total: number | null;
  total_comparendos: number | null;
  total_acuerdos: number | null;
  n_comparendos: number | null;
  n_acuerdos: number | null;
  n_cursos: number | null;
  error: string | null;
  consultado_por: string | null;
  created_at: string;
  resuelto_at: string | null;
}

const COLUMNAS = "id, cedula, estado, total, total_comparendos, total_acuerdos, n_comparendos, n_acuerdos, n_cursos, error, consultado_por, created_at, resuelto_at";

export type ResultadoConsultaConductor =
  | { ok: true; estado: EstadoSimit; total: number | null; nComparendos: number | null; nAcuerdos: number | null; error?: string | null }
  | { ok: false; error: string };

/** Lo que se guarda de un resultado de Croma (terminado o no). */
function filaDeResultado(r: ResultadoSimit) {
  if (r.estado === "pendiente") {
    return { estado: "pendiente" as const, trabajo_id: r.trabajoId ?? null, resultado: r.crudo ?? null, error: null, resuelto_at: null, ...columnasResumen(null) };
  }
  if (r.estado === "error") {
    return { estado: "error" as const, trabajo_id: null, resultado: r.crudo ?? null, error: (r.error ?? "Croma no respondió.").slice(0, 1000), resuelto_at: new Date().toISOString(), ...columnasResumen(null) };
  }
  const resumen = resumirSimit(r.crudo);
  const columnas = columnasResumen(resumen);
  // El total manda el de Croma (el mismo que usa Selección); las listas, el resumen.
  return { estado: r.estado, trabajo_id: null, resultado: r.crudo ?? null, error: null, resuelto_at: new Date().toISOString(), ...columnas, total: r.valor ?? columnas.total };
}

/**
 * Consulta el SIMIT de un conductor y guarda la consulta. Nunca lanza. Si Croma
 * deja el trabajo en curso, queda «pendiente» y lo termina el cron (cada 15 min).
 */
export async function consultarSimitConductor(cedulaEntrada: string, actorEmail: string | null): Promise<ResultadoConsultaConductor> {
  try {
    const cedula = String(cedulaEntrada ?? "").replace(/\D/g, "");
    if (cedula.length < 5) return { ok: false, error: "La cédula no es válida." };
    if (!esPersona(cedula)) return { ok: false, error: "Esa cédula es una ficha comodín de GEMA, no un conductor." };
    const db = createAdminClient();
    const { data: conductor } = await db.from("conductores").select("id, cedula").eq("cedula", cedula).maybeSingle();
    if (!conductor) return { ok: false, error: "No hay un conductor con esa cédula." };

    const { data: enCurso, error: eCurso } = await db.from("conductores_simit").select("id").eq("cedula", cedula).eq("estado", "pendiente").limit(1);
    if (sinTabla(eCurso)) return { ok: false, error: FALTA_MIGRACION };
    if (enCurso?.length) return { ok: true, estado: "pendiente", total: null, nComparendos: null, nAcuerdos: null };

    const proveedor = await siCromaActivo(proveedorSimit({ seguirMs: SEGUIR_MS }));
    if (!proveedor) return { ok: false, error: "Croma no está configurado o está en pausa (Selección › Tiempos y reglas)." };

    const r = await proveedor.consultarSimit(cedula);
    const fila = filaDeResultado(r);
    const { error } = await db.from("conductores_simit").insert({
      conductor_id: conductor.id,
      cedula,
      consultado_por: actorEmail,
      ...fila,
    });
    if (error) return { ok: false, error: sinTabla(error) ? FALTA_MIGRACION : `No se guardó la consulta (${error.message}).` };
    return { ok: true, estado: fila.estado, total: fila.total, nComparendos: fila.n_comparendos, nAcuerdos: fila.n_acuerdos, error: fila.error };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

/**
 * Termina las consultas que Croma dejó en curso. Lo llama el cron de
 * seguimiento cada 15 minutos. Las que pasan de 24 horas quedan como error.
 */
export async function resolverSimitConductoresPendientes(limite = 20): Promise<{ revisadas: number; terminadas: number }> {
  const db = createAdminClient();
  const { data: filas, error } = await db
    .from("conductores_simit")
    .select("id, trabajo_id, created_at")
    .eq("estado", "pendiente")
    .order("created_at")
    .limit(limite);
  if (error || !filas?.length) return { revisadas: 0, terminadas: 0 };
  const proveedor = await siCromaActivo(proveedorSimit());
  if (!proveedor) return { revisadas: 0, terminadas: 0 };

  let terminadas = 0;
  for (const f of filas) {
    const vencida = Date.now() - Date.parse(f.created_at as string) > 24 * 3_600_000;
    if (!f.trabajo_id || vencida) {
      await db
        .from("conductores_simit")
        .update({ estado: "error", error: "Croma no terminó la consulta en 24 horas.", resuelto_at: new Date().toISOString() })
        .eq("id", f.id)
        .eq("estado", "pendiente");
      terminadas++;
      continue;
    }
    const r = await proveedor.consultarTrabajoSimit(f.trabajo_id as string);
    if (r.estado === "pendiente") continue;
    const { estado, resultado, error: err, resuelto_at, total, total_comparendos, total_acuerdos, n_comparendos, n_acuerdos, n_cursos } = filaDeResultado(r);
    await db
      .from("conductores_simit")
      .update({ estado, resultado, error: err, resuelto_at, total, total_comparendos, total_acuerdos, n_comparendos, n_acuerdos, n_cursos })
      .eq("id", f.id)
      .eq("estado", "pendiente");
    terminadas++;
  }
  return { revisadas: filas.length, terminadas };
}

/** Historial de consultas de un conductor (la más reciente primero), con el resumen de cada una. */
export async function historialSimit(cedula: string): Promise<{ disponible: boolean; consultas: (ConsultaSimit & { resumen: ResumenSimit | null })[] }> {
  const { data, error } = await createAdminClient()
    .from("conductores_simit")
    .select(`${COLUMNAS}, resultado`)
    .eq("cedula", cedula)
    .order("created_at", { ascending: false })
    .limit(30);
  if (error) return { disponible: !sinTabla(error), consultas: [] };
  return {
    disponible: true,
    consultas: (data ?? []).map((c) => {
      const { resultado, ...resto } = c as unknown as ConsultaSimit & { resultado: unknown };
      return { ...resto, resumen: resto.estado === "ok" || resto.estado === "hallazgo" ? resumirSimit(resultado) : null };
    }),
  };
}

/** Cuántas consultas se hicieron desde Conductores en el mes en curso (hora de Bogotá). */
export async function consultasDelMes(ahora: Date = new Date()): Promise<number> {
  const mes = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Bogota", year: "numeric", month: "2-digit" }).format(ahora);
  const { count } = await createAdminClient()
    .from("conductores_simit")
    .select("id", { count: "exact", head: true })
    .gte("created_at", `${mes}-01T05:00:00Z`);
  return count ?? 0;
}

// ── El reporte: conductores activos con su última consulta ─────────────────

export interface FilaReporteSimit {
  conductorId: string;
  cedula: string;
  nombre: string;
  codigo: string | null;
  estadoConductor: string | null;
  /** Lo que muestra la tabla: la última consulta terminada, o «Consultando» si solo hay una pendiente. */
  etiqueta: EtiquetaSimit;
  consultadoAt: string | null;
  consultadoPor: string | null;
  dias: number | null;
  total: number | null;
  totalComparendos: number | null;
  totalAcuerdos: number | null;
  nComparendos: number | null;
  nAcuerdos: number | null;
  nCursos: number | null;
  error: string | null;
  /** Hay una consulta en curso (aunque se muestre una anterior terminada). */
  pendiente: boolean;
}

/** Filtros del reporte (los mismos en pantalla y en el Excel). */
export interface FiltroReporteSimit {
  q?: string | null;
  etiqueta?: EtiquetaSimit | null;
  /** Solo los que no se consultan hace más de N días (o nunca). */
  masDeDias?: number | null;
  /** Solo estas cédulas (las filas que se ven en la tabla, con sus filtros de columna). */
  cedulas?: string[] | null;
}

const hoyBogota = () => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Bogota" }).format(new Date());

/** Conductores activos (sin las fichas fantasma de Contratación ni las comodín de GEMA 99999999 / 999999991), en lotes de 1000. */
async function conductoresActivos() {
  const db = createAdminClient();
  const filas: { id: string; cedula: string; nombre: string; codigo: string | null; estado: string | null; created_at: string | null; solo_informativo?: boolean | null }[] = [];
  for (let desde = 0; ; desde += 1000) {
    const { data, error } = await db
      .from("conductores")
      .select("id, cedula, nombre, codigo, estado, created_at, solo_informativo")
      .eq("estado", "ACTIVO")
      .order("nombre")
      .range(desde, desde + 999);
    if (error) throw new Error(`conductores: ${error.message}`);
    filas.push(...((data ?? []) as typeof filas));
    if (!data || data.length < 1000) break;
  }
  const hoy = hoyBogota();
  return filas.filter((c) => esPersona(c.cedula) && cuentaComoConductor({ codigo: c.codigo, created_at: c.created_at, solo_informativo: c.solo_informativo }, hoy));
}

/** Todas las consultas de esas cédulas (la más reciente primero). Con resultado solo si se pide (Excel). */
async function consultasDe(cedulas: string[], conResultado: boolean): Promise<{ disponible: boolean; filas: (ConsultaSimit & { resultado?: unknown })[] }> {
  const db = createAdminClient();
  const filas: (ConsultaSimit & { resultado?: unknown })[] = [];
  for (let i = 0; i < cedulas.length; i += 200) {
    const { data, error } = await db
      .from("conductores_simit")
      .select(conResultado ? `${COLUMNAS}, resultado` : COLUMNAS)
      .in("cedula", cedulas.slice(i, i + 200))
      .order("created_at", { ascending: false });
    if (error) return { disponible: !sinTabla(error), filas: [] };
    filas.push(...((data ?? []) as unknown as typeof filas));
  }
  return { disponible: true, filas };
}

/** ¿La fila pasa los filtros del reporte? (puro sobre la fila ya armada) */
export function pasaFiltro(f: FilaReporteSimit, filtro: FiltroReporteSimit): boolean {
  const q = (filtro.q ?? "").trim().toLowerCase();
  if (q && !`${f.nombre} ${f.cedula} ${f.codigo ?? ""}`.toLowerCase().includes(q)) return false;
  if (filtro.etiqueta && f.etiqueta !== filtro.etiqueta) return false;
  if (filtro.masDeDias != null && f.dias != null && f.dias <= filtro.masDeDias) return false;
  if (filtro.cedulas && !filtro.cedulas.includes(f.cedula)) return false;
  return true;
}

/**
 * Las filas del reporte: cada conductor activo con su última consulta terminada
 * (ok, hallazgo o error); si solo tiene una en curso, «Consultando». Con
 * `conResultado`, también el resumen completo de esa consulta (para el Excel).
 */
export async function filasReporteSimit(filtro: FiltroReporteSimit = {}, conResultado = false): Promise<{
  disponible: boolean;
  filas: (FilaReporteSimit & { resumen?: ResumenSimit | null })[];
}> {
  const conductores = await conductoresActivos();
  const { disponible, filas: consultas } = await consultasDe(conductores.map((c) => c.cedula), conResultado);
  const porCedula = new Map<string, typeof consultas>();
  for (const c of consultas) {
    const l = porCedula.get(c.cedula) ?? [];
    l.push(c);
    porCedula.set(c.cedula, l);
  }
  const ahora = new Date();
  const filas = conductores.map((c) => {
    const suyas = porCedula.get(c.cedula) ?? [];
    const terminada = suyas.find((x) => x.estado !== "pendiente") ?? null;
    const pendiente = suyas.some((x) => x.estado === "pendiente");
    const vista = terminada ?? suyas[0] ?? null;
    const etiqueta: EtiquetaSimit = !vista ? "sin_consultar" : terminada ? terminada.estado : "pendiente";
    return {
      conductorId: c.id,
      cedula: c.cedula,
      nombre: c.nombre,
      codigo: c.codigo,
      estadoConductor: c.estado,
      etiqueta,
      consultadoAt: vista?.created_at ?? null,
      consultadoPor: vista?.consultado_por ?? null,
      dias: diasDesde(vista?.created_at, ahora),
      total: terminada?.total ?? null,
      totalComparendos: terminada?.total_comparendos ?? null,
      totalAcuerdos: terminada?.total_acuerdos ?? null,
      nComparendos: terminada?.n_comparendos ?? null,
      nAcuerdos: terminada?.n_acuerdos ?? null,
      nCursos: terminada?.n_cursos ?? null,
      error: terminada?.estado === "error" ? terminada.error : null,
      pendiente,
      ...(conResultado ? { resumen: terminada && terminada.estado !== "error" ? resumirSimit(terminada.resultado) : null } : {}),
    };
  });
  return { disponible, filas: filas.filter((f) => pasaFiltro(f, filtro)) };
}

// ── Excel ───────────────────────────────────────────────────────────────────

const INDIGO = "FF4F46E5";
const MONEDA = '"$"#,##0';
/** Fecha real de Excel (se filtra y ordena como fecha). */
const fechaExcel = (f: string | null | undefined): Date | null => (f && /^\d{4}-\d{2}-\d{2}$/.test(f) ? new Date(`${f}T00:00:00Z`) : null);
/** Excel no tiene zona: se escribe la hora de Bogotá. */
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

function titulo(hoja: ExcelJS.Worksheet, texto: string, subtitulo: string) {
  hoja.addRow([texto]).font = { bold: true, size: 14 };
  hoja.addRow([subtitulo]).font = { italic: true, color: { argb: "FF64748B" } };
  hoja.addRow([]);
}

/** Congela el encabezado, pone filtros y anchos. */
function terminarHoja(hoja: ExcelJS.Worksheet, fila: number, anchos: number[]) {
  hoja.views = [{ state: "frozen", ySplit: fila }];
  hoja.autoFilter = { from: { row: fila, column: 1 }, to: { row: fila, column: anchos.length } };
  anchos.forEach((w, i) => (hoja.getColumn(i + 1).width = w));
}

function describirFiltro(f: FiltroReporteSimit): string {
  const partes: string[] = [];
  if (f.etiqueta) partes.push(`resultado «${ETIQUETAS_SIMIT[f.etiqueta]}»`);
  if (f.q?.trim()) partes.push(`búsqueda «${f.q.trim()}»`);
  if (f.masDeDias != null) partes.push(`sin consultar hace más de ${f.masDeDias} días`);
  if (f.cedulas) partes.push(`los ${f.cedulas.length} conductores filtrados en pantalla`);
  return partes.length ? `Filtro: ${partes.join(", ")}.` : "Todos los conductores activos.";
}

/** El reporte del SIMIT de los conductores activos, en 4 hojas. */
export async function construirExcelSimit(filtro: FiltroReporteSimit = {}): Promise<Buffer> {
  const { filas } = await filasReporteSimit(filtro, true);
  const libro = new ExcelJS.Workbook();
  libro.creator = "Gestivo · La Carolina De Transporte";
  const corte = new Intl.DateTimeFormat("es-CO", { timeZone: "America/Bogota", dateStyle: "long", timeStyle: "short" }).format(new Date());
  const sub = `Corte: ${corte} · ${describirFiltro(filtro)} Cada conductor con su última consulta terminada.`;

  // Hoja 1: un conductor por fila.
  const r = libro.addWorksheet("Resumen");
  titulo(r, "SIMIT de los conductores activos", sub);
  const t1 = ["Cédula", "Nombre", "Código", "Estado del conductor", "Última consulta", "Resultado", "Total adeudado", "Valor en comparendos", "Valor en acuerdos de pago", "N.º comparendos", "N.º acuerdos", "N.º cursos", "Consultó", "Error"];
  const c1 = cabecera(r, t1);
  for (const f of filas) {
    r.addRow([f.cedula, f.nombre, f.codigo, f.estadoConductor, fechaHoraExcel(f.consultadoAt), ETIQUETAS_SIMIT[f.etiqueta], f.total, f.totalComparendos, f.totalAcuerdos, f.nComparendos, f.nAcuerdos, f.nCursos, f.consultadoPor, f.error]);
  }
  const tot = r.addRow([
    "Totales", `${filas.length} conductores`, null, null, null,
    `${filas.filter((f) => f.etiqueta === "hallazgo").length} con deudas`,
    filas.reduce((a, f) => a + (f.total ?? 0), 0),
    filas.reduce((a, f) => a + (f.totalComparendos ?? 0), 0),
    filas.reduce((a, f) => a + (f.totalAcuerdos ?? 0), 0),
    filas.reduce((a, f) => a + (f.nComparendos ?? 0), 0),
    filas.reduce((a, f) => a + (f.nAcuerdos ?? 0), 0),
    filas.reduce((a, f) => a + (f.nCursos ?? 0), 0),
  ]);
  tot.font = { bold: true };
  terminarHoja(r, c1, [14, 36, 10, 14, 18, 16, 16, 16, 16, 12, 12, 10, 26, 40]);
  r.getColumn(1).numFmt = "@";
  r.getColumn(5).numFmt = "dd/mm/yyyy hh:mm";
  for (const c of [7, 8, 9]) r.getColumn(c).numFmt = MONEDA;

  // Hoja 2: un comparendo por fila.
  const h2 = libro.addWorksheet("Comparendos");
  titulo(h2, "Comparendos", sub);
  const t2 = ["Cédula", "Nombre", "N.º comparendo", "Fecha", "Placa", "Autoridad de tránsito", "Departamento", "Código", "Infracción", "Valor", "Valor a pagar", "Estado", "Electrónico", "Notificación", "Resolución", "Fecha de resolución"];
  const c2 = cabecera(h2, t2);
  for (const f of filas) {
    for (const m of f.resumen?.comparendos ?? []) {
      h2.addRow([f.cedula, f.nombre, m.numero, fechaExcel(m.fecha) ?? m.fecha, m.placa, m.autoridad, m.departamento, m.codigo, m.infraccion, m.valor, m.valorAPagar, m.estado, m.electronico == null ? null : m.electronico ? "Sí" : "No", fechaExcel(m.fechaNotificacion) ?? m.fechaNotificacion, m.resolucion, fechaExcel(m.fechaResolucion) ?? m.fechaResolucion]);
    }
  }
  terminarHoja(h2, c2, [14, 32, 24, 12, 10, 18, 14, 9, 60, 14, 14, 14, 11, 13, 14, 14]);
  for (const c of [1, 3]) h2.getColumn(c).numFmt = "@";
  for (const c of [4, 14, 16]) h2.getColumn(c).numFmt = "dd/mm/yyyy";
  for (const c of [10, 11]) h2.getColumn(c).numFmt = MONEDA;

  // Hoja 3: un acuerdo de pago por fila.
  const h3 = libro.addWorksheet("Acuerdos de pago");
  titulo(h3, "Acuerdos de pago", sub);
  const t3 = ["Cédula", "Nombre", "Resolución", "Secretaría", "Fecha", "Valor del acuerdo", "Abonado", "Pendiente", "Cuotas abonadas", "Cuotas del plan", "Estado"];
  const c3 = cabecera(h3, t3);
  for (const f of filas) {
    for (const a of f.resumen?.acuerdos ?? []) {
      h3.addRow([f.cedula, f.nombre, a.resolucion, a.secretaria, fechaExcel(a.fecha) ?? a.fecha, a.valorAcuerdo, a.abonado, a.pendiente, a.cuotasAbonadas, a.cuotasTotal, a.estado]);
    }
  }
  terminarHoja(h3, c3, [14, 32, 14, 18, 12, 16, 14, 14, 12, 12, 18]);
  h3.getColumn(1).numFmt = "@";
  h3.getColumn(5).numFmt = "dd/mm/yyyy";
  for (const c of [6, 7, 8]) h3.getColumn(c).numFmt = MONEDA;

  // Hoja 4: un curso por fila.
  const h4 = libro.addWorksheet("Cursos");
  titulo(h4, "Cursos de tránsito", sub);
  const t4 = ["Cédula", "Nombre", "Fecha", "Certificado", "Centro de instrucción", "Ciudad", "N.º de la multa", "Estado"];
  const c4 = cabecera(h4, t4);
  for (const f of filas) {
    for (const c of f.resumen?.cursos ?? []) {
      h4.addRow([f.cedula, f.nombre, fechaExcel(c.fecha) ?? c.fecha, c.certificado, c.centro, c.ciudad, c.multa, c.estado]);
    }
  }
  terminarHoja(h4, c4, [14, 32, 12, 18, 26, 16, 24, 12]);
  for (const c of [1, 7]) h4.getColumn(c).numFmt = "@";
  h4.getColumn(3).numFmt = "dd/mm/yyyy";

  return Buffer.from(await libro.xlsx.writeBuffer());
}

/** Lee los filtros del reporte desde la URL (la misma forma en la página y en la ruta del Excel). */
export function filtroDeParametros(sp: { get(k: string): string | null }): FiltroReporteSimit {
  const e = sp.get("estado");
  const etiqueta = e && e in ETIQUETAS_SIMIT ? (e as EtiquetaSimit) : null;
  const dias = Number(sp.get("dias"));
  return {
    q: (sp.get("q") ?? "").trim().slice(0, 80) || null,
    etiqueta,
    masDeDias: sp.get("dias") != null && sp.get("dias") !== "" && Number.isFinite(dias) && dias >= 0 ? Math.floor(dias) : null,
  };
}
