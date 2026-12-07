import { test } from "node:test";
import assert from "node:assert/strict";
import { consultaVigente, rnmcSinConfirmar, separarConsultas } from "./consultas-vigentes";

const c = (id: string, fuente: string, estado: string, hora: string, resultado: unknown = {}) => ({ id, fuente, estado, resultado, created_at: `2026-12-07T${hora}:00Z` });
const SIN_NOMBRE = { found: true, full_name: null, has_pending_measures: false };

test("consultas: un error ya resuelto no se muestra como el estado de la fuente", () => {
  // El caso real del 7-dic: la Procuraduría falló dos veces y respondió a la tercera.
  const { vigentes, anteriores } = separarConsultas([
    c("3", "procuraduria", "ok", "16:45"),
    c("2", "procuraduria", "error", "16:02"),
    c("1", "procuraduria", "error", "15:15"),
    c("4", "rnmc", "ok", "15:15"),
    c("5", "runt", "ok", "14:00"),
  ]);
  assert.deepEqual(vigentes.map((x) => x.id), ["5", "3", "4"]);
  assert.deepEqual(anteriores.map((x) => x.id), ["2", "1"]);
});

test("consultas: vale la última respuesta aunque un reintento posterior falle o siga en curso", () => {
  assert.equal(consultaVigente([c("1", "rnmc", "ok", "10:00"), c("2", "rnmc", "error", "11:00")])?.id, "1");
  assert.equal(consultaVigente([c("1", "simit", "hallazgo", "10:00"), c("2", "simit", "pendiente", "11:00")])?.id, "1");
});

test("consultas: si nunca respondió, el último intento; las reiniciadas no valen", () => {
  assert.equal(consultaVigente([c("1", "rnmc", "error", "10:00"), c("2", "rnmc", "pendiente", "11:00")])?.id, "2");
  assert.equal(consultaVigente([c("1", "rnmc", "reiniciada", "10:00")]), null);
  const r = separarConsultas([c("1", "rnmc", "reiniciada", "10:00")]);
  assert.equal(r.vigentes.length, 0);
  assert.equal(r.anteriores.length, 1);
});

test("consultas: el RNMC limpio sin el nombre no es una falla si la identidad está confirmada", () => {
  const limpio = c("1", "rnmc", "ok", "10:00", SIN_NOMBRE);
  assert.equal(rnmcSinConfirmar(limpio, true), false);
  assert.equal(rnmcSinConfirmar(limpio, false), true);
  // Así se guarda cuando nada confirma la identidad: respondió, no es una caída.
  assert.equal(rnmcSinConfirmar(c("4", "rnmc", "error", "10:00", SIN_NOMBRE), false), true);
  // La fecha de expedición no coincide: es otra cosa.
  assert.equal(rnmcSinConfirmar(c("5", "rnmc", "error", "10:00", { found: false, full_name: null, has_pending_measures: null }), false), false);
  assert.equal(rnmcSinConfirmar(c("2", "rnmc", "ok", "10:00", { ...SIN_NOMBRE, full_name: "ANA RUIZ" }), false), false);
  assert.equal(rnmcSinConfirmar(c("3", "rnmc", "error", "10:00", null), false), false);
});
