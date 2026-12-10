/**
 * Valor de una consulta a Croma por día (10-dic-2026), como la TRM: el plan que se paga al mes
 * entre las consultas que trae. Se guarda cada día que cambia (si se cambia de plan o de precio),
 * y cada consulta se cobra con el valor de su día; un cambio no reescribe los meses anteriores.
 *
 * Puro; la lectura y el guardado están en verificacion/creditos-croma-servidor.
 */

export interface ValorCromaDia {
  /** Desde qué día (Bogotá, AAAA-MM-DD) vale. */
  desde: string;
  /** Dólares por consulta. */
  usd: number;
}

const DESFASE_BOGOTA_MS = 5 * 3_600_000;
const diaBogota = (iso: string) => {
  const t = Date.parse(iso);
  return Number.isNaN(t) ? null : new Date(t - DESFASE_BOGOTA_MS).toISOString().slice(0, 10);
};

/** Ordenado y sin valores inválidos. Pura. */
export function normalizarValoresCroma(lista: unknown): ValorCromaDia[] {
  if (!Array.isArray(lista)) return [];
  return (lista as Partial<ValorCromaDia>[])
    .filter((v) => typeof v?.desde === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v.desde) && Number(v.usd) > 0)
    .map((v) => ({ desde: v.desde as string, usd: Number(v.usd) }))
    .sort((a, b) => a.desde.localeCompare(b.desde));
}

/**
 * El valor de una consulta hecha en ese momento: el último que empezó ese día o antes. Una
 * consulta anterior al primer valor guardado se cobra con el primero (es el más cercano que se
 * conoce). null si no hay ninguno. Pura.
 */
export function valorCromaDelDia(lista: ValorCromaDia[], iso: string): number | null {
  if (!lista.length) return null;
  const dia = diaBogota(iso);
  let v = lista[0].usd;
  if (dia) for (const x of lista) if (x.desde <= dia) v = x.usd;
  return v;
}

/**
 * Agrega el valor de hoy si cambió; si ya había uno de hoy, lo reemplaza. Devuelve la misma lista
 * si no cambió nada (para no guardar de más). Pura.
 */
export function anotarValorCroma(lista: ValorCromaDia[], hoy: string, usd: number): ValorCromaDia[] {
  if (!(usd > 0)) return lista;
  const redondo = Math.round(usd * 1_000_000) / 1_000_000;
  const vigente = lista.filter((x) => x.desde <= hoy).at(-1);
  if (vigente && Math.abs(vigente.usd - redondo) < 1e-9) return lista;
  return [...lista.filter((x) => x.desde !== hoy), { desde: hoy, usd: redondo }].sort((a, b) => a.desde.localeCompare(b.desde));
}
