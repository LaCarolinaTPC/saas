import { test } from "node:test";
import assert from "node:assert/strict";
import { DIAS_CIERRE_POR_DEFECTO, diasDeCierre, limiteDeInactividad } from "./cierre-inactividad";

test("días del ajuste: lo que no se entienda vale 30; 0 apaga el cierre", () => {
  assert.equal(DIAS_CIERRE_POR_DEFECTO, 30);
  assert.equal(diasDeCierre(undefined), 30);
  assert.equal(diasDeCierre(null), 30);
  assert.equal(diasDeCierre("x"), 30);
  assert.equal(diasDeCierre(-5), 30);
  assert.equal(diasDeCierre(0), 0);
  assert.equal(diasDeCierre("45"), 45);
  assert.equal(diasDeCierre(7.9), 7);
  assert.equal(diasDeCierre(9999), 365);
});

test("límite de inactividad: hace N días; con 0 no se cierra nada", () => {
  const ahora = new Date("2026-11-30T15:00:00Z");
  assert.equal(limiteDeInactividad(ahora, 30), "2026-10-31T15:00:00.000Z");
  assert.equal(limiteDeInactividad(ahora, 1), "2026-11-29T15:00:00.000Z");
  assert.equal(limiteDeInactividad(ahora, 0), null);
});
