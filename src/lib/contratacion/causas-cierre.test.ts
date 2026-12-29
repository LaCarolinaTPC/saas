import assert from "node:assert/strict";
import { test } from "node:test";
import { AYUDA_CAUSA, CAUSAS_NO_CONTRATO, causasDeCierre, esDesistimiento } from "./constants";

test("las causas propias se suman a las del catálogo, sin repetir", () => {
  const r = causasDeCierre(["Salario", " salario ", "desistimiento", "", null]);
  assert.deepEqual(r, [...CAUSAS_NO_CONTRATO, "Salario"]);
  assert.deepEqual(causasDeCierre(undefined), [...CAUSAS_NO_CONTRATO]);
});

test("desistió: también si le queda lejos o no puede por ahora", () => {
  for (const c of ["Desistimiento", "desistió", "Le queda lejos", "No puede por ahora"]) assert.equal(esDesistimiento(c), true, c);
  for (const c of ["Incomunicado", "Exámenes médicos", "", null]) assert.equal(esDesistimiento(c), false, String(c));
});

test("cada ayuda es de una causa del catálogo", () => {
  for (const c of Object.keys(AYUDA_CAUSA)) assert.ok((CAUSAS_NO_CONTRATO as readonly string[]).includes(c), c);
});
