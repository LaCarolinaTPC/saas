/**
 * SIMIT de los conductores (pedido de GH del 2-dic-2026): lo que devuelve Croma,
 * ya en palabras para la ficha del conductor y el reporte. PURO (sin E/S): se
 * prueba con simit.test.ts. La consulta y el guardado están en simit-servidor.ts.
 *
 * Forma de la respuesta de Croma (/co/simit/account-status/v1, campo data):
 * { found, clear, is_plate, summary: { total, total_fines, total_agreements, … },
 *   fines: [...], payment_agreements: [...], driving_courses: [...], holders: [...] }
 */

export type EstadoSimit = "ok" | "hallazgo" | "pendiente" | "error";

export interface ComparendoSimit {
  numero: string | null;
  fecha: string | null;
  placa: string | null;
  autoridad: string | null;
  departamento: string | null;
  /** Códigos de las infracciones («D12», …), separados por coma. */
  codigo: string | null;
  infraccion: string | null;
  valor: number | null;
  valorAPagar: number | null;
  estado: string | null;
  electronico: boolean | null;
  fechaNotificacion: string | null;
  fechaResolucion: string | null;
  resolucion: string | null;
}

export interface AcuerdoSimit {
  resolucion: string | null;
  secretaria: string | null;
  fecha: string | null;
  valorAcuerdo: number | null;
  abonado: number | null;
  pendiente: number | null;
  cuotasAbonadas: number | null;
  cuotasTotal: number | null;
  estado: string | null;
}

export interface CursoSimit {
  fecha: string | null;
  certificado: string | null;
  centro: string | null;
  ciudad: string | null;
  multa: string | null;
  estado: string | null;
}

export interface ResumenSimit {
  /** false si el SIMIT no tiene cuenta para esa cédula (no tiene nada). */
  encontrado: boolean;
  total: number;
  totalComparendos: number;
  totalAcuerdos: number;
  comparendos: ComparendoSimit[];
  acuerdos: AcuerdoSimit[];
  cursos: CursoSimit[];
}

type Obj = Record<string, unknown>;

const obj = (v: unknown): Obj | null => (v && typeof v === "object" && !Array.isArray(v) ? (v as Obj) : null);
const lista = (v: unknown): Obj[] => (Array.isArray(v) ? v.map(obj).filter((x): x is Obj => !!x) : []);
const txt = (v: unknown): string | null => {
  if (v == null) return null;
  const t = String(v).replace(/\s+/g, " ").trim();
  return t ? t : null;
};
const num = (v: unknown): number | null => {
  if (v == null || v === "") return null;
  const n = typeof v === "number" ? v : Number(String(v).replace(/[^\d.-]/g, ""));
  return Number.isFinite(n) ? Math.round(n) : null;
};
const suma = (xs: (number | null)[]) => xs.reduce<number>((a, b) => a + (b ?? 0), 0);

/** «31/01/2022 00:00:00» o «2026-11-24T11:59:00Z» → «2026-11-24»; lo que no se entienda, tal cual. */
export function fechaSimit(v: unknown): string | null {
  const t = txt(v);
  if (!t) return null;
  const iso = /^(\d{4})-(\d{2})-(\d{2})/.exec(t);
  if (iso) return `${iso[1]}-${iso[2]}-${iso[3]}`;
  const dmy = /^(\d{1,2})\/(\d{1,2})\/(\d{4})/.exec(t);
  if (dmy) return `${dmy[3]}-${dmy[2].padStart(2, "0")}-${dmy[1].padStart(2, "0")}`;
  return t;
}

/** La respuesta de Croma, o el sobre del trabajo ({ job, data }), → los datos del SIMIT. */
function datosDe(crudo: unknown): Obj | null {
  const o = obj(crudo);
  if (!o) return null;
  if (obj(o.job) && obj(o.data)) return obj(o.data);
  return o;
}

/** Lo que devolvió el SIMIT, en palabras. null si la respuesta no es del SIMIT (o está vacía). */
export function resumirSimit(crudo: unknown): ResumenSimit | null {
  const d = datosDe(crudo);
  if (!d || (d.found === undefined && d.summary === undefined && d.fines === undefined)) return null;
  if (d.found === false) return { encontrado: false, total: 0, totalComparendos: 0, totalAcuerdos: 0, comparendos: [], acuerdos: [], cursos: [] };

  const comparendos: ComparendoSimit[] = lista(d.fines).map((f) => {
    const infracciones = lista(f.infractions);
    return {
      numero: txt(f.ticket_number),
      fecha: fechaSimit(f.infraction_date ?? f.infraction_at),
      placa: txt(f.plate),
      autoridad: txt(f.traffic_authority),
      departamento: txt(f.department),
      codigo: txt(infracciones.map((i) => txt(i.code)).filter(Boolean).join(", ")),
      infraccion: txt(infracciones.map((i) => txt(i.description)).filter(Boolean).join(" · ")),
      valor: num(f.amount),
      valorAPagar: num(f.amount_payable),
      estado: txt(f.status),
      electronico: typeof f.is_electronic === "boolean" ? f.is_electronic : null,
      fechaNotificacion: fechaSimit(f.notification_date),
      fechaResolucion: fechaSimit(f.resolution_date),
      resolucion: txt(f.resolution_number),
    };
  });

  const acuerdos: AcuerdoSimit[] = lista(d.payment_agreements).map((a) => ({
    resolucion: txt(a.resolucion),
    secretaria: txt(a.secretaria),
    fecha: fechaSimit(a.fechaResolucion),
    valorAcuerdo: num(a.valorAcuerdo),
    abonado: num(a.totalAbonado),
    pendiente: num(a.pendiente ?? a.totalPagar),
    cuotasAbonadas: num(a.cantCuotasAbonadas),
    cuotasTotal: num(a.cantTotalCuotasPlanPago),
    estado: txt(a.estado),
  }));

  const cursos: CursoSimit[] = lista(d.driving_courses).map((c) => ({
    fecha: fechaSimit(c.fechaCurso ?? c.fechaReporte),
    certificado: txt(c.certificado ?? c.numeroCurso),
    centro: txt(c.centroInstruccion),
    ciudad: txt(c.ciudadRealizacion),
    multa: txt(c.numeroMulta),
    estado: txt(c.estado),
  }));

  const s = obj(d.summary);
  const totalComparendos = num(s?.total_fines) ?? suma(comparendos.map((c) => c.valorAPagar ?? c.valor));
  const totalAcuerdos = num(s?.total_agreements) ?? suma(acuerdos.map((a) => a.pendiente));
  const total = num(s?.total) ?? totalComparendos + totalAcuerdos;
  return { encontrado: true, total, totalComparendos, totalAcuerdos, comparendos, acuerdos, cursos };
}

/** Las columnas de resumen que se guardan con cada consulta (conductores_simit). */
export function columnasResumen(r: ResumenSimit | null) {
  return {
    total: r?.total ?? null,
    total_comparendos: r?.totalComparendos ?? null,
    total_acuerdos: r?.totalAcuerdos ?? null,
    n_comparendos: r ? r.comparendos.length : null,
    n_acuerdos: r ? r.acuerdos.length : null,
    n_cursos: r ? r.cursos.length : null,
  };
}

/** Cómo se ve una consulta en la ficha y el reporte («Sin consultar» si no hay ninguna). */
export type EtiquetaSimit = "sin_consultar" | "ok" | "hallazgo" | "pendiente" | "error";

export const ETIQUETAS_SIMIT: Record<EtiquetaSimit, string> = {
  sin_consultar: "Sin consultar",
  ok: "Sin deudas",
  // Comparendos o acuerdos de pago con saldo.
  hallazgo: "Con deudas",
  pendiente: "Consultando",
  error: "Error",
};

/** ¿Hace cuántos días fue la consulta? (para el filtro «consultado hace más de N días»). */
export function diasDesde(iso: string | null | undefined, ahora: Date = new Date()): number | null {
  if (!iso) return null;
  const t = Date.parse(iso);
  return Number.isFinite(t) ? Math.floor((ahora.getTime() - t) / 86_400_000) : null;
}
