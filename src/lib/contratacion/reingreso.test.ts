import { test } from "node:test";
import assert from "node:assert/strict";
import { esReingreso } from "./reingreso";

test("contratar a alguien retirado solo lo reactiva si es un reingreso de verdad (3-dic-2026)", () => {
  // Regularizado tarde: entró el 18-nov y se retiró el 24-nov; se contrata con fecha 18-nov.
  assert.equal(esReingreso("2026-11-24", "2026-11-18"), false);
  // Retirado el mismo día de la fecha de contrato: el mismo periodo.
  assert.equal(esReingreso("2026-11-18", "2026-11-18"), false);
  // Retirado antes y vuelve: reingreso.
  assert.equal(esReingreso("2025-06-30", "2026-12-03"), true);
  // Con hora (timestamp) también.
  assert.equal(esReingreso("2026-11-24T00:00:00+00:00", "2026-12-01"), true);
  // Sin fecha de retiro: como antes, se reactiva.
  assert.equal(esReingreso(null, "2026-12-03"), true);
  assert.equal(esReingreso("", "2026-12-03"), true);
});
