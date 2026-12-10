import { test } from "node:test";
import assert from "node:assert/strict";
import { interpretarSaldoOpenRouter, textoSaldoOpenRouter } from "./saldo-openrouter";

const AT = "2026-12-10T16:00:00.000Z";

test("saldo OpenRouter: la respuesta real del 10-dic-2026 (clave nueva, US$ 20 cargados)", () => {
  const s = interpretarSaldoOpenRouter(200, { data: { total_credits: 20, total_usage: 0 } }, AT);
  assert.deepEqual(s, { ok: true, creditos: 20, usado: 0, restante: 20, error: null, at: AT });
  assert.equal(textoSaldoOpenRouter(s), "quedan US$ 20,00 de US$ 20,00 cargados");
});

test("saldo OpenRouter: gastado todo, clave rechazada o respuesta rara", () => {
  const agotado = interpretarSaldoOpenRouter(200, { data: { total_credits: 20, total_usage: 20.0004 } }, AT);
  assert.equal(agotado.ok, false);
  assert.equal(agotado.error, "OpenRouter no tiene saldo.");
  assert.equal(textoSaldoOpenRouter(agotado), "quedan US$ 0,00 de US$ 20,00 cargados");
  const clave = interpretarSaldoOpenRouter(401, { error: { message: "User not found.", code: 401 } }, AT);
  assert.equal(clave.ok, false);
  assert.equal(textoSaldoOpenRouter(clave), "OpenRouter rechazó la clave.");
  assert.equal(interpretarSaldoOpenRouter(200, { data: {} }, AT).ok, false);
  assert.equal(interpretarSaldoOpenRouter(500, null, AT).error, "OpenRouter no dio el saldo (HTTP 500).");
});
