import { test } from "node:test";
import assert from "node:assert/strict";
import { MAX_INTENTOS, anotar, disponibles, leerLista } from "./recuperar-lista";

const A = "00000000-0000-4000-8000-000000000001";
const B = "00000000-0000-4000-8000-000000000002";
const AHORA = new Date("2026-12-15T15:00:00Z");

test("la lista se escribe a mano como un arreglo; lo repetido y lo que no es un chat no entra", () => {
  assert.deepEqual(leerLista([A, A, "x", 3, B]), { pendientes: [A, B], hechos: [], intentos: {}, desde: {} });
  assert.deepEqual(leerLista(null).pendientes, []);
});

test("a quien pidió tiempo no se le escribe antes de su día, y eso no se pierde al guardar", () => {
  const l = leerLista([A, { id: B, desde: "2026-12-17" }, { id: "x" }]);
  assert.deepEqual(l.pendientes, [A, B]);
  assert.deepEqual(disponibles(l, "2026-12-16"), [A]);
  assert.deepEqual(disponibles(leerLista(anotar(l, A, { resultado: "ok" }, AHORA)), "2026-12-16"), []);
  assert.deepEqual(disponibles(l, "2026-12-17"), [A, B]);
});

test("lo hecho sale de la lista con su resultado", () => {
  const l = anotar(leerLista([A, B]), A, { resultado: "ok" }, AHORA);
  assert.deepEqual(l.pendientes, [B]);
  assert.deepEqual(l.hechos, [{ id: A, at: AHORA.toISOString(), resultado: "ok" }]);
  assert.deepEqual(leerLista(l), l);
});

test("si el RUNT no responde espera su turno y, al cabo de los intentos, queda para una persona", () => {
  let l = anotar(leerLista([A, B]), A, { reintentar: "El RUNT no respondió." }, AHORA);
  assert.deepEqual(l.pendientes, [B, A]);
  for (let i = 1; i < MAX_INTENTOS; i++) l = anotar(l, A, { reintentar: "El RUNT no respondió." }, AHORA);
  assert.deepEqual(l.pendientes, [B]);
  assert.match(l.hechos[0].resultado, /Revisarlo a mano/);
  assert.deepEqual(l.intentos, {});
});
