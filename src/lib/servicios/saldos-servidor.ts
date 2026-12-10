/**
 * Lee el saldo de Claude y de OpenRouter (ver ./saldos). Nunca lanza. Solo servidor.
 */
import { baseOpenRouter, evaluarSaldo, type SaldoPrepago } from "./saldos";
import type { SaldoOpenRouter } from "@/lib/ia/saldo-openrouter";

/** Donde se guarda la última recarga vista de OpenRouter (app_settings). */
const CLAVE_RECARGA_OPENROUTER = "openrouter_ultima_recarga";

/**
 * Claude: el saldo escrito en Tiempos y reglas menos lo que la IA registró con Claude desde que se
 * escribió (la fecha del ajuste). null si no se ha escrito (o está en 0).
 */
export async function leerSaldoClaude(): Promise<SaldoPrepago | null> {
  try {
    const { createAdminClient } = await import("@/lib/supabase/admin");
    const { leerAjustes } = await import("@/lib/seleccion/servidor");
    const ajustes = await leerAjustes();
    const fila = ajustes.find((a) => a.clave === "claude_saldo_usd");
    const saldo = Number(fila?.valor);
    if (!fila || !(saldo > 0)) return null;
    const desde = fila.updated_at;
    const { data, error } = await createAdminClient().from("seleccion_consumos").select("costo_usd").eq("proveedor", "anthropic").gte("created_at", desde).limit(100_000);
    if (error) return null;
    const gastado = (data ?? []).reduce((s, f) => s + (Number(f.costo_usd) || 0), 0);
    return evaluarSaldo({
      id: "claude",
      restanteUsd: saldo - gastado,
      baseUsd: saldo,
      avisoPct: ajustes.find((a) => a.clave === "claude_aviso_pct")?.valor,
      desde,
      at: new Date().toISOString(),
    });
  } catch {
    return null;
  }
}

/**
 * OpenRouter: lo que queda (api/v1/credits) contra la última recarga. null sin clave o si no
 * respondió. Recibe el saldo si ya se leyó (el estado de servicios lo lee para la revisión).
 */
export async function leerSaldoOpenRouterPrepago(leido?: SaldoOpenRouter | null): Promise<SaldoPrepago | null> {
  try {
    const s = leido !== undefined ? leido : await (await import("@/lib/ia/saldo-openrouter-servidor")).leerSaldoOpenRouter();
    if (!s || s.creditos == null || s.restante == null) return null;
    const { getSettingValue, setSettingValue } = await import("@/lib/settings");
    const { leerAjustes, valorAjuste } = await import("@/lib/seleccion/servidor");
    const [crudo, ajustes] = await Promise.all([getSettingValue(CLAVE_RECARGA_OPENROUTER), leerAjustes().catch(() => [])]);
    let previa: { creditos: number; base: number } | null = null;
    try {
      const p = crudo ? (JSON.parse(crudo) as { creditos?: unknown; base?: unknown }) : null;
      if (p && Number.isFinite(Number(p.creditos)) && Number(p.base) > 0) previa = { creditos: Number(p.creditos), base: Number(p.base) };
    } catch {
      previa = null;
    }
    const base = baseOpenRouter(previa, { creditos: s.creditos, restante: s.restante });
    if (!previa || base.creditos !== previa.creditos || base.base !== previa.base) {
      await setSettingValue(CLAVE_RECARGA_OPENROUTER, JSON.stringify({ ...base, at: s.at })).catch(() => undefined);
    }
    return evaluarSaldo({ id: "openrouter", restanteUsd: s.restante, baseUsd: base.base, avisoPct: valorAjuste<unknown>(ajustes, "openrouter_aviso_pct", null), at: s.at });
  } catch {
    return null;
  }
}

/** Los dos, los que se puedan leer. */
export async function leerSaldosPrepago(openRouter?: Promise<SaldoOpenRouter | null>): Promise<SaldoPrepago[]> {
  const r = await Promise.all([leerSaldoClaude(), openRouter ? openRouter.then((s) => leerSaldoOpenRouterPrepago(s)) : leerSaldoOpenRouterPrepago()]);
  return r.filter((x): x is SaldoPrepago => x !== null);
}
