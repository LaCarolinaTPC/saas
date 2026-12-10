/**
 * Consulta el saldo de OpenRouter con la clave guardada (ver ./saldo-openrouter). Cinco minutos en
 * memoria; al guardar una clave nueva se olvida. Nunca lanza. Solo servidor.
 */
import { interpretarSaldoOpenRouter, type SaldoOpenRouter } from "./saldo-openrouter";

const URL_CREDITOS = "https://openrouter.ai/api/v1/credits";
const DURACION_MS = 5 * 60_000;

let cache: { hasta: number; datos: Promise<SaldoOpenRouter | null> } | null = null;

/** null si no hay clave de OpenRouter. */
export function leerSaldoOpenRouter(): Promise<SaldoOpenRouter | null> {
  if (cache && cache.hasta > Date.now()) return cache.datos;
  const datos = consultar();
  cache = { hasta: Date.now() + DURACION_MS, datos };
  return datos;
}

export function olvidarSaldoOpenRouter(): void {
  cache = null;
}

async function consultar(): Promise<SaldoOpenRouter | null> {
  const at = new Date().toISOString();
  try {
    const { getClaveIA } = await import("./claves");
    const clave = (await getClaveIA("openrouter"))?.trim();
    if (!clave) return null;
    const res = await fetch(URL_CREDITOS, { headers: { Authorization: `Bearer ${clave}` }, cache: "no-store", signal: AbortSignal.timeout(5000) });
    return interpretarSaldoOpenRouter(res.status, await res.json().catch(() => null), at);
  } catch (e) {
    return { ok: false, creditos: null, usado: null, restante: null, error: `OpenRouter no respondió (${e instanceof Error ? e.message : "sin detalle"}).`, at };
  }
}
