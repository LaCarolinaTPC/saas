import { test } from "node:test";
import assert from "node:assert/strict";
import { mensajeFaltan } from "./contratacion";

const faltan = ["exámenes médicos aptos (fase 2: sin resultado)", "visto bueno de la directora (Pendiente)"];

test("contratar sin cumplir: el mensaje dice si quien lo intenta tiene el permiso (2-dic-2026)", () => {
  const sin = mensajeFaltan(faltan, false);
  assert.match(sin, /^Para contratar falta: exámenes médicos aptos/);
  assert.match(sin, /No tienes el permiso «contratar con excepción»/);
  assert.match(sin, /deja el estado como estaba/);
  const con = mensajeFaltan(faltan, true);
  assert.match(con, /Tienes el permiso «contratar con excepción»/);
  assert.match(con, /Contratar con excepción/);
  // Sin saberlo (llamadas del sistema): el mensaje general de siempre.
  assert.match(mensajeFaltan(faltan), /Quien tiene el permiso «contratar con excepción» puede hacerlo/);
});
