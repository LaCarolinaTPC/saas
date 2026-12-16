import test from "node:test";
import assert from "node:assert/strict";
import { cabeRecordatorio, llegoAlTope, topeInsistencias } from "./insistencias";

const ahora = new Date("2026-12-16T15:00:00Z");
const hace = (h: number) => new Date(ahora.getTime() - h * 3_600_000).toISOString();

test("en siete días, una sola serie: los recordatorios y los dos avisos de la reactivación", () => {
  assert.equal(topeInsistencias(1), 3);
  assert.equal(topeInsistencias(3), 5);
  assert.equal(llegoAlTope([hace(30), hace(80), hace(160)], ahora, 1), true);
  assert.equal(llegoAlTope([hace(30), hace(80)], ahora, 1), false, "una serie normal alcanza a salir completa");
  assert.equal(llegoAlTope([hace(30), hace(80), hace(169)], ahora, 1), false, "el de hace más de siete días ya no cuenta");
});

test("contestó «hola» y se volvió a quedar callado: no se le recuerda dos veces el mismo día", () => {
  assert.equal(cabeRecordatorio([], 0, ahora, 1), true);
  assert.equal(cabeRecordatorio([hace(5)], 0, ahora, 1), false);
  assert.equal(cabeRecordatorio([hace(21)], 0, ahora, 1), true);
  assert.equal(cabeRecordatorio([hace(21), hace(50), hace(90)], 0, ahora, 1), false, "llegó al tope");
  // Con varios por silencio, entre uno y otro manda la espera de Tiempos y reglas.
  assert.equal(cabeRecordatorio([hace(4)], 1, ahora, 3), true);
});
