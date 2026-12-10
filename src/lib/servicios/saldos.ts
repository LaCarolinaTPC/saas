/**
 * Saldo de los proveedores prepago de la IA (10-dic-2026): Claude (la API, se recarga en su
 * consola) y OpenRouter (las notas de voz, prepago). Croma va aparte (créditos del plan mensual,
 * verificacion/creditos-croma.ts). Cada uno con su porcentaje para avisar, configurable en
 * Selección › Tiempos y reglas › «Proveedores: saldo y avisos».
 *
 * - OpenRouter dice cuánto se ha cargado y gastado en total (api/v1/credits). El porcentaje se mide
 *   contra la última recarga: cuando el total cargado sube, lo que queda en ese momento es la base.
 * - Claude no tiene cómo consultar el saldo con la clave de la API: se escribe el saldo que muestra
 *   su consola y Gestivo le descuenta lo que la IA registra desde ese momento (seleccion_consumos).
 *
 * Puro; la lectura está en ./saldos-servidor.
 */

export type IdSaldo = "claude" | "openrouter";

export const AVISO_SALDO_PCT_POR_DEFECTO = 15;

export interface SaldoPrepago {
  id: IdSaldo;
  nombre: string;
  /** Dólares que quedan (puede ser negativo si se gastó más de lo escrito). */
  restanteUsd: number;
  /** Contra qué se mide el porcentaje: la última recarga (OpenRouter) o el saldo escrito (Claude). */
  baseUsd: number;
  pct: number | null;
  avisoPct: number;
  bajo: boolean;
  /** Desde cuándo se cuenta lo gastado (Claude: cuando se escribió el saldo). */
  desde: string | null;
  at: string;
  /** Dónde se recarga. */
  recarga: string;
}

const RECARGA: Record<IdSaldo, string> = {
  claude: "platform.claude.com › Billing",
  openrouter: "openrouter.ai › Credits",
};
const NOMBRE: Record<IdSaldo, string> = { claude: "Claude", openrouter: "OpenRouter" };

/** El porcentaje de aviso, entre 0 y 100; si no viene o no es un número, el de por defecto. Pura. */
export function pctAviso(v: unknown): number {
  const n = Number(v);
  return v != null && v !== "" && Number.isFinite(n) ? Math.min(100, Math.max(0, n)) : AVISO_SALDO_PCT_POR_DEFECTO;
}

/** El saldo evaluado. Sin base no hay porcentaje: se avisa solo si no queda nada. Pura. */
export function evaluarSaldo(d: { id: IdSaldo; restanteUsd: number; baseUsd: number; avisoPct?: unknown; desde?: string | null; at: string }): SaldoPrepago {
  const avisoPct = pctAviso(d.avisoPct);
  const restanteUsd = Math.round(d.restanteUsd * 10_000) / 10_000;
  const pct = d.baseUsd > 0 ? Math.round((Math.max(0, restanteUsd) / d.baseUsd) * 1000) / 10 : null;
  const bajo = restanteUsd <= 0 || (pct != null && pct < avisoPct);
  return { id: d.id, nombre: NOMBRE[d.id], restanteUsd, baseUsd: d.baseUsd, pct, avisoPct, bajo, desde: d.desde ?? null, at: d.at, recarga: RECARGA[d.id] };
}

/**
 * La base de OpenRouter: lo que quedaba justo después de la última recarga. La primera vez, el
 * total cargado (como si hubiera una sola recarga). Si el total cargado subió, hubo una recarga y la
 * base pasa a ser lo que queda ahora. Pura.
 */
export function baseOpenRouter(previa: { creditos: number; base: number } | null, actual: { creditos: number; restante: number }): { creditos: number; base: number } {
  if (!previa || !(previa.base > 0)) return { creditos: actual.creditos, base: actual.creditos > 0 ? actual.creditos : actual.restante };
  if (actual.creditos > previa.creditos + 0.0001) return { creditos: actual.creditos, base: Math.max(actual.restante, 0.01) };
  return previa;
}

const usd = (v: number) => `US$ ${v.toLocaleString("es-CO", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/** «quedan US$ 12,40 de US$ 20,00 (62 %)». Pura. */
export function textoSaldo(s: Pick<SaldoPrepago, "restanteUsd" | "baseUsd" | "pct">): string {
  return `quedan ${usd(Math.max(0, s.restanteUsd))}${s.baseUsd > 0 ? ` de ${usd(s.baseUsd)}` : ""}${s.pct != null ? ` (${String(s.pct).replace(".", ",")} %)` : ""}`;
}
