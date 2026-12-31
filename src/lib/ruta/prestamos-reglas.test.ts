import assert from "node:assert/strict";
import { test } from "node:test";
import { avisoAlRecibir, horaDeAvisar, leerPrestamo, sinDevolver, ultimoCorte } from "./prestamos-reglas";

const t = (s: string) => Date.parse(`${s}-05:00`);
const iso = (s: string) => new Date(t(s)).toISOString();

test("el corte es a las 6 p. m. de Bogotá", () => {
  assert.equal(ultimoCorte(t("2026-12-31T18:00:00")), t("2026-12-31T18:00:00"));
  assert.equal(ultimoCorte(t("2026-12-31T17:59:59")), t("2026-12-30T18:00:00"));
  assert.equal(ultimoCorte(t("2027-01-01T02:00:00")), t("2026-12-31T18:00:00"));
  assert.equal(ultimoCorte(t("2026-12-31T23:59:00")), t("2026-12-31T18:00:00"));
});
test("sin devolver: entregado antes del último corte", () => {
  assert.equal(sinDevolver(iso("2026-12-31T08:00:00"), t("2026-12-31T17:00:00")), false);
  assert.equal(sinDevolver(iso("2026-12-31T08:00:00"), t("2026-12-31T18:01:00")), true);
  // Uno que sale de noche tiene hasta el día siguiente.
  assert.equal(sinDevolver(iso("2026-12-31T19:00:00"), t("2027-01-01T09:00:00")), false);
  assert.equal(sinDevolver(iso("2026-12-31T19:00:00"), t("2027-01-01T18:00:00")), true);
});
test("el correo solo sale de 6 p. m. a medianoche", () => {
  assert.equal(horaDeAvisar(t("2026-12-31T17:59:00")), false);
  assert.equal(horaDeAvisar(t("2026-12-31T18:00:00")), true);
  assert.equal(horaDeAvisar(t("2026-12-31T23:59:00")), true);
  assert.equal(horaDeAvisar(t("2027-01-01T00:00:00")), false);
});
test("qué decir al recibirlo", () => {
  const b = { procesoId: "p", entregadoAt: iso("2026-12-31T08:00:00"), vistoAt: iso("2026-12-31T11:00:00"), practicas: 1 };
  assert.equal(avisoAlRecibir(b), null);
  assert.match(avisoAlRecibir({ ...b, vistoAt: iso("2026-12-31T07:00:00") })!, /No se ha conectado/);
  assert.match(avisoAlRecibir({ ...b, vistoAt: null })!, /No se ha conectado/);
  assert.match(avisoAlRecibir({ ...b, practicas: 0 })!, /ninguna práctica/);
  assert.equal(avisoAlRecibir({ ...b, procesoId: null, practicas: 0 }), null);
});
test("el préstamo que lee la app", () => {
  assert.deepEqual(leerPrestamo({ id: "1", procesoId: null, nombre: "Ana", ruta: "A", otra: 1 }), { id: "1", procesoId: null, nombre: "Ana", ruta: "A" });
  for (const x of [null, undefined, "x", {}, { id: "1", nombre: "", ruta: "A" }]) assert.equal(leerPrestamo(x), null);
});
