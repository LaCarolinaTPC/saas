import { test } from "node:test";
import assert from "node:assert/strict";
import { idModelo, interpretarPreciosOpenRouter, tarifaPara, type TablaVoz } from "./precios-ia";
import { costoUsd, fijarPreciosVigentes, precioModelo } from "./consumos";
import { costoClaude } from "@/lib/comunicaciones/agente/proveedores";

// Extracto real de openrouter.ai/api/v1/models del 10-dic-2026.
const RESPUESTA = {
  data: [
    {
      id: "anthropic/claude-haiku-5.5",
      pricing: {
        prompt: "0.0000001",
        completion: "0.0000005",
        input_cache_read: "0.00000001",
        input_cache_write: "0.000000125",
        overrides: [{ min_prompt_tokens: 100000, prompt: "0.0000005", completion: "0.0000025", input_cache_read: "0.00000005", input_cache_write: "0.000000625" }],
      },
    },
    { id: "anthropic/claude-haiku-5.5:batch", pricing: { prompt: "0.00000005", completion: "0.00000025" } },
    { id: "anthropic/claude-sonnet-5.5", pricing: { prompt: "0.000002", completion: "0.00001", input_cache_read: "0.0000001", input_cache_write: "0.0000025" } },
    { id: "anthropic/claude-sonnet-5", pricing: { prompt: "0.000002", completion: "0.00001", input_cache_read: "0.0000002", input_cache_write: "0.0000025" } },
    { id: "openai/gpt-6", pricing: { prompt: "0.000003", completion: "0.00002" } },
  ],
};

test("precios IA: solo los modelos de Claude, sin variantes, por millón de tokens", () => {
  const t = interpretarPreciosOpenRouter(RESPUESTA);
  assert.deepEqual(Object.keys(t).sort(), ["claude-haiku-5-5", "claude-sonnet-5", "claude-sonnet-5-5"]);
  assert.deepEqual(t["claude-sonnet-5-5"], { entrada: 2, salida: 10, cacheLectura: 0.1, cacheEscritura: 2.5 });
  assert.deepEqual(t["claude-haiku-5-5"].largo, { entrada: 0.5, salida: 2.5, cacheLectura: 0.05, cacheEscritura: 0.625, desdeTokens: 100000 });
  assert.equal(tarifaPara(t["claude-haiku-5-5"], 99_999).entrada, 0.1);
  assert.equal(tarifaPara(t["claude-haiku-5-5"], 100_000).entrada, 0.5);
  assert.deepEqual(interpretarPreciosOpenRouter({ error: "x" }), {});
  assert.deepEqual(interpretarPreciosOpenRouter(null), {});
  assert.equal(idModelo("anthropic/claude-sonnet-5.5"), "claude-sonnet-5-5");
});

test("precios IA: el costo usa los precios al día, el modelo más parecido y vuelve al respaldo", () => {
  try {
    fijarPreciosVigentes(interpretarPreciosOpenRouter(RESPUESTA));
    // «claude-sonnet-5-5-20261101» es Sonnet 5.5, no Sonnet 5.
    assert.deepEqual(precioModelo("claude-sonnet-5-5-20261101"), [2, 10]);
    // Caché de Sonnet 5.5: lectura a US$ 0,10 (no 0,2 = 10 % de la entrada).
    const c = costoClaude("claude-sonnet-5-5", { input_tokens: 1_000, output_tokens: 1_000, cache_read_input_tokens: 1_000_000, cache_creation_input_tokens: 0 });
    assert.ok(Math.abs(c - (0.002 + 0.01 + 0.1)) < 1e-9);
    // Haiku con un prompt largo: tarifa de más de 100.000 tokens.
    assert.ok(Math.abs(costoUsd("anthropic/claude-haiku-5.5", 200_000, 1_000) - (0.1 + 0.0025)) < 1e-9);
    assert.ok(Math.abs(costoUsd("claude-haiku-5-5", 10_000, 1_000) - (0.001 + 0.0005)) < 1e-9);
  } finally {
    fijarPreciosVigentes(null);
  }
  assert.deepEqual(precioModelo("claude-opus-5-5"), [4, 20]);
  assert.deepEqual(precioModelo("modelo-raro"), [4, 20]);
});

test("precios de voz: gpt-4o-mini por token, Whisper por minuto; el costo con el precio del día", async () => {
  const { interpretarPreciosVoz } = await import("./precios-ia");
  const { costoVoz } = await import("./consumos");
  // Extracto real de openrouter.ai/api/v1/models?output_modalities=all del 10-dic-2026.
  const voz: TablaVoz = interpretarPreciosVoz({
    data: [
      { id: "openai/gpt-4o-mini-transcribe", pricing: { prompt: "0.00000125", completion: "0.000005" }, architecture: { modality: "audio->transcription" } },
      { id: "openai/whisper-large-v3-turbo", pricing: { prompt: "0.00000333", completion: "0" }, architecture: { modality: "audio->transcription" } },
      { id: "openai/whisper-1", pricing: { prompt: "0.0001", completion: "0" }, architecture: { modality: "audio->transcription" } },
      { id: "openai/gpt-6", pricing: { prompt: "0.000003", completion: "0.00002" }, architecture: { modality: "text->text" } },
      { id: "cohere/transcribe-2", pricing: { prompt: "0.000025", completion: "0" }, architecture: { modality: "audio->transcription" } },
    ],
  });
  assert.deepEqual({ ...voz }, {
    "gpt-4o-mini-transcribe": { tipo: "tokens", entrada: 1.25, salida: 5 },
    "whisper-large-v3-turbo": { tipo: "minuto", usd: 0.0002 },
    "whisper-1": { tipo: "minuto", usd: 0.006 },
  });
  try {
    fijarPreciosVigentes(null, { ...voz, "whisper-1": { tipo: "minuto", usd: 0.01 } });
    assert.equal(costoVoz("openai/gpt-4o-mini-transcribe", { tokensEntrada: 1_000, tokensSalida: 100, minutos: 1 }), 0.00175);
    assert.equal(costoVoz("whisper-1", { minutos: 2 }), 0.02);
    // gpt-4o-mini sin tokens: no se sabe por token (se usa el de último recurso afuera).
    assert.equal(costoVoz("gpt-4o-mini-transcribe", { minutos: 1 }), null);
  } finally {
    fijarPreciosVigentes(null);
  }
  // Sin lista: los de respaldo.
  assert.equal(costoVoz("whisper-1", { minutos: 1 }), 0.006);
  assert.equal(costoVoz("modelo-raro", { minutos: 1 }), null);
});
