/**
 * TRM del día (10-dic-2026). El ajuste `trm` (pesos por dólar) se escribía a
 * mano y se quedaba viejo, y la TRM cambia cada día. Para que el costo sea lo
 * más real posible, cada gasto de la IA (que se guarda en dólares) se pasa a
 * pesos con la TRM oficial del día en que ocurrió: la tabla `trm_diaria` guarda
 * cada TRM con la fecha desde la que rige (la del viernes rige el fin de
 * semana). La llena el cron del reporte diario (7:00) con la TRM de la
 * Superintendencia Financiera publicada en datos.gov.co (pública, sin clave); la
 * primera vez trae el histórico, así que lo de días anteriores también queda con
 * la TRM real de su día. El ajuste `trm` queda con la de hoy (para mostrarla y
 * de respaldo si la tabla no tiene ese día); con `trm_automatica` en «no» se
 * respeta la que se escriba a mano y se usa esa para todo.
 *
 * Todo lo de aquí es puro; la lectura y la actualización en la base están en ./trm-servidor.
 */

/** Quien firma el cambio en el historial de ajustes. */
export const AUTOR_TRM = "TRM oficial (Superfinanciera, datos.gov.co)";

export interface TrmDia {
  /** Fecha desde la que rige (AAAA-MM-DD). */
  desde: string;
  valor: number;
}

const DESFASE_BOGOTA_MS = 5 * 3600_000;
function diaBogota(iso: string): string | null {
  const t = new Date(iso).getTime();
  return Number.isFinite(t) ? new Date(t - DESFASE_BOGOTA_MS).toISOString().slice(0, 10) : null;
}

/** Las TRM de la respuesta de datos.gov.co, de la más vieja a la más nueva, sin las que no son razonables. Pura. */
export function interpretarTrms(json: unknown): TrmDia[] {
  if (!Array.isArray(json)) return [];
  const porFecha = new Map<string, number>();
  for (const fila of json as Record<string, unknown>[]) {
    const valor = Math.round(Number(String(fila?.valor ?? "").replace(",", ".")) * 100) / 100;
    // El mismo rango que acepta el ajuste a mano (RANGOS.trm en ajustes.ts).
    if (!Number.isFinite(valor) || valor < 500 || valor > 20_000) continue;
    if (fila.unidad != null && String(fila.unidad).toUpperCase() !== "COP") continue;
    const desde = /^\d{4}-\d{2}-\d{2}/.exec(String(fila.vigenciadesde ?? ""))?.[0];
    if (desde) porFecha.set(desde, valor);
  }
  return [...porFecha.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([desde, valor]) => ({ desde, valor }));
}

/**
 * La TRM que regía un día (AAAA-MM-DD): la última publicada desde esa fecha o antes. Antes de la
 * primera conocida, la primera; sin tabla, el respaldo. `tabla` de la más vieja a la más nueva. Pura.
 */
export function trmDelDia(tabla: TrmDia[], fecha: string, respaldo: number): number {
  if (!tabla.length) return respaldo;
  let lo = 0;
  let hi = tabla.length - 1;
  if (fecha < tabla[0].desde) return tabla[0].valor;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (tabla[mid].desde <= fecha) lo = mid;
    else hi = mid - 1;
  }
  return tabla[lo].valor;
}

/** Pesos por dólar del momento de un gasto (fecha en Bogotá). Pura. */
export function conversorTrm(tabla: TrmDia[], respaldo: number): (iso: string | null | undefined) => number {
  const ordenada = [...tabla].sort((a, b) => a.desde.localeCompare(b.desde));
  return (iso) => {
    const dia = iso ? diaBogota(iso) : null;
    return dia ? trmDelDia(ordenada, dia, respaldo) : respaldo;
  };
}

