import assert from "node:assert/strict";
import { test } from "node:test";
import { errorFechas, fechaCreible } from "./fechas";

test("el año escrito con dos números no se guarda", () => {
  assert.match(errorFechas({ fecha_citacion: "0026-12-11" })!, /fecha de citación \(11\/12\/0026\).*cuatro números/);
  assert.match(errorFechas({ fecha_citacion: null, fecha_prueba_manejo: "0020-10-26" })!, /prueba de manejo/);
  assert.equal(errorFechas({ fecha_citacion: "2026-12-11", fecha_examenes: null, fecha_contrato: "" }), null);
});

test("una vieja mal escrita no impide guardar otra cosa, pero sí se puede corregir", () => {
  assert.equal(errorFechas({ fecha_citacion: "0026-12-11", fecha_examenes: "2026-12-16" }, { fecha_citacion: "0026-12-11" }), null);
  assert.equal(errorFechas({ fecha_citacion: "2026-12-11" }, { fecha_citacion: "0026-12-11" }), null);
  assert.ok(errorFechas({ fecha_citacion: "0026-12-12" }, { fecha_citacion: "0026-12-11" }));
});

test("fechas que no existen", () => {
  assert.equal(fechaCreible("2026-02-30"), false);
  assert.equal(fechaCreible("2026-13-01"), false);
  assert.equal(fechaCreible("2028-02-29"), true);
});
