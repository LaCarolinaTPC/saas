import { test } from "node:test";
import assert from "node:assert/strict";
import { APAGADO, MENSAJE_POR_DEFECTO, bogotaAInstante, instanteABogota, leerModo, textoRegreso } from "./reglas";

test("leerModo: vacío o dañado cuenta como apagado", () => {
  assert.deepEqual(leerModo(null), APAGADO);
  assert.deepEqual(leerModo("{no es json"), APAGADO);
  assert.equal(leerModo('{"activo":"si"}').activo, false);
});

test("leerModo: mensaje vacío usa el de siempre", () => {
  const m = leerModo('{"activo":true,"mensaje":"   ","hasta":"basura"}');
  assert.equal(m.activo, true);
  assert.equal(m.mensaje, MENSAJE_POR_DEFECTO);
  assert.equal(m.hasta, null);
});

test("hora de Bogotá ida y vuelta (UTC−5)", () => {
  assert.equal(bogotaAInstante("2026-12-19T15:30"), "2026-12-19T20:30:00.000Z");
  assert.equal(bogotaAInstante("2026-12-31T22:00"), "2027-01-01T03:00:00.000Z");
  assert.equal(bogotaAInstante(""), null);
  assert.equal(bogotaAInstante("mañana"), null);
  assert.equal(instanteABogota("2026-12-19T20:30:00.000Z"), "2026-12-19T15:30");
  assert.equal(instanteABogota(null), "");
});

test("textoRegreso: hoy, otro día y ya pasado", () => {
  // 10:00 a. m. de Bogotá del 19-dic.
  const ahora = new Date("2026-12-19T15:00:00Z");
  assert.match(textoRegreso("2026-12-19T20:30:00Z", ahora)!, /^Regreso estimado: hoy a las 3:30/);
  assert.match(textoRegreso("2026-12-20T14:00:00Z", ahora)!, /domingo, 20 de diciembre|domingo 20 de diciembre/);
  assert.equal(textoRegreso("2026-12-19T14:00:00Z", ahora), null);
  assert.equal(textoRegreso(null, ahora), null);
  // 11 p. m. de Bogotá ya es el día siguiente en UTC: sigue siendo "hoy".
  assert.match(textoRegreso("2026-12-20T04:00:00Z", ahora)!, /hoy a las 11:00/);
});
