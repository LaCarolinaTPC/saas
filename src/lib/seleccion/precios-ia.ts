/**
 * Precios de los modelos de Claude al día (10-dic-2026): de la lista pública de modelos de
 * OpenRouter (GET openrouter.ai/api/v1/models, sin clave ni costo). Anthropic no publica sus
 * precios por API; los de OpenRouter para anthropic/* son los mismos por token (comparados el
 * 10-dic-2026), con la caché y el recargo de los prompts largos de cada modelo.
 *
 * Puro; la lectura y el guardado están en ./precios-ia-servidor.
 */

/** Dólares por millón de tokens. */
export interface TarifaModelo {
  entrada: number;
  salida: number;
  cacheLectura: number;
  cacheEscritura: number;
}

export interface PrecioModelo extends TarifaModelo {
  /** Desde cuántos tokens de entrada cambia la tarifa (Haiku 5.5: 100.000). */
  largo?: TarifaModelo & { desdeTokens: number };
}

export type TablaPrecios = Record<string, PrecioModelo>;

/** «anthropic/claude-sonnet-5.5» → «claude-sonnet-5-5». Pura. */
export function idModelo(modelo: string | null | undefined): string {
  return String(modelo ?? "")
    .toLowerCase()
    .replace(/^[a-z0-9-]+\//, "")
    .replace(/(\d)\.(\d)/g, "$1-$2");
}

const porMillon = (v: unknown): number | null => {
  const n = Number(v);
  return v != null && v !== "" && Number.isFinite(n) && n >= 0 ? Math.round(n * 1_000_000 * 1_000_000) / 1_000_000 : null;
};

function tarifa(p: Record<string, unknown>): TarifaModelo | null {
  const entrada = porMillon(p.prompt);
  const salida = porMillon(p.completion);
  if (entrada == null || salida == null) return null;
  return {
    entrada,
    salida,
    cacheLectura: porMillon(p.input_cache_read) ?? Math.round(entrada * 0.1 * 1_000_000) / 1_000_000,
    cacheEscritura: porMillon(p.input_cache_write) ?? Math.round(entrada * 1.25 * 1_000_000) / 1_000_000,
  };
}

/**
 * Los modelos de Claude de la respuesta de OpenRouter, sin las variantes («:batch», «:thinking»…).
 * Vacía si la respuesta no sirve. Pura.
 */
export function interpretarPreciosOpenRouter(json: unknown): TablaPrecios {
  const lista = (json as { data?: unknown } | null)?.data;
  if (!Array.isArray(lista)) return {};
  const tabla: TablaPrecios = {};
  for (const m of lista as { id?: unknown; pricing?: unknown }[]) {
    const id = String(m?.id ?? "");
    if (!/^anthropic\/claude-[a-z0-9.-]+$/.test(id)) continue;
    const p = (m.pricing ?? {}) as Record<string, unknown>;
    const base = tarifa(p);
    if (!base) continue;
    const precio: PrecioModelo = { ...base };
    const recargo = Array.isArray(p.overrides) ? (p.overrides as Record<string, unknown>[]).find((o) => Number(o?.min_prompt_tokens) > 0) : undefined;
    const largo = recargo ? tarifa({ ...p, ...recargo }) : null;
    if (recargo && largo) precio.largo = { ...largo, desdeTokens: Number(recargo.min_prompt_tokens) };
    tabla[idModelo(id)] = precio;
  }
  return tabla;
}

/** La tarifa que aplica a una llamada con tantos tokens de entrada (contando la caché). Pura. */
export function tarifaPara(p: PrecioModelo, tokensEntrada: number): TarifaModelo {
  return p.largo && tokensEntrada >= p.largo.desdeTokens ? p.largo : p;
}

// ── Voz (10-dic-2026) ────────────────────────────────────────────────────────

/**
 * Precio de un modelo de transcripción. OpenRouter cobra los que dan tokens de salida (gpt-4o-mini-
 * transcribe) por token, y los que no (Whisper) por segundo de audio: su «prompt» es el precio
 * del segundo (whisper-1: US$ 0,0001/s = US$ 0,006/min, el mismo de OpenAI).
 */
export type PrecioVoz = { tipo: "tokens"; entrada: number; salida: number } | { tipo: "minuto"; usd: number };

export type TablaVoz = Record<string, PrecioVoz>;

/** Los modelos de transcripción de OpenAI en la lista completa de OpenRouter (`?output_modalities=all`). Pura. */
export function interpretarPreciosVoz(json: unknown): TablaVoz {
  const lista = (json as { data?: unknown } | null)?.data;
  if (!Array.isArray(lista)) return {};
  const tabla: TablaVoz = {};
  for (const m of lista as { id?: unknown; pricing?: Record<string, unknown>; architecture?: { modality?: unknown } }[]) {
    const id = String(m?.id ?? "");
    if (!/^openai\/[a-z0-9.-]+$/.test(id) || m.architecture?.modality !== "audio->transcription") continue;
    const entrada = Number(m.pricing?.prompt);
    const salida = Number(m.pricing?.completion);
    if (!Number.isFinite(entrada) || entrada < 0) continue;
    const redondo = (v: number) => Math.round(v * 1_000_000) / 1_000_000;
    tabla[idModelo(id)] =
      Number.isFinite(salida) && salida > 0 ? { tipo: "tokens", entrada: redondo(entrada * 1_000_000), salida: redondo(salida * 1_000_000) } : { tipo: "minuto", usd: redondo(entrada * 60) };
  }
  return tabla;
}
