/**
 * Saldo de OpenRouter (10-dic-2026). Cuando OpenRouter contestaba «sin saldo» o «clave no válida»,
 * el aviso de la barra se quedaba hasta que ese uso (las notas de voz, por ejemplo) volviera a
 * funcionar, y si nadie mandaba un audio seguía ahí aunque ya se hubiera recargado o cambiado la
 * clave. GET /api/v1/credits (gratis, con la clave normal) dice cuánto se ha cargado y cuánto se ha
 * gastado: si la clave sirve y queda saldo, las fallas definitivas de antes dejan de contar.
 *
 * Puro; la consulta está en ./saldo-openrouter-servidor.
 */

export interface SaldoOpenRouter {
  /** La clave sirve y queda saldo. */
  ok: boolean;
  /** Dólares cargados y gastados en la cuenta (null si no se pudo leer). */
  creditos: number | null;
  usado: number | null;
  restante: number | null;
  /** Por qué no está bien (la clave, sin saldo, no respondió). */
  error: string | null;
  at: string;
}

/** La respuesta de /api/v1/credits. Pura. */
export function interpretarSaldoOpenRouter(status: number, json: unknown, at: string): SaldoOpenRouter {
  const vacio = { creditos: null, usado: null, restante: null, at };
  if (status === 401 || status === 403) return { ok: false, ...vacio, error: "OpenRouter rechazó la clave." };
  const d = (json as { data?: { total_credits?: unknown; total_usage?: unknown } } | null)?.data;
  const creditos = Number(d?.total_credits);
  const usado = Number(d?.total_usage);
  if (status !== 200 || !Number.isFinite(creditos) || !Number.isFinite(usado)) {
    return { ok: false, ...vacio, error: `OpenRouter no dio el saldo (HTTP ${status}).` };
  }
  const restante = Math.round((creditos - usado) * 10_000) / 10_000;
  return { ok: restante > 0, creditos, usado, restante, error: restante > 0 ? null : "OpenRouter no tiene saldo.", at };
}

/** «US$ 19,73 de US$ 20,00». Pura. */
export function textoSaldoOpenRouter(s: SaldoOpenRouter): string {
  if (s.restante == null || s.creditos == null) return s.error ?? "no se conoce";
  const usd = (v: number) => `US$ ${v.toLocaleString("es-CO", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  return `quedan ${usd(Math.max(0, s.restante))} de ${usd(s.creditos)} cargados`;
}
