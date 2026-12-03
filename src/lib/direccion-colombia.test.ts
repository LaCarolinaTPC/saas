import { test } from "node:test";
import assert from "node:assert/strict";
import { codigoDian, direccionVacia, normalizarCiudad, normalizarDireccion, textoDireccion, validarDireccion, type DireccionCo } from "./direccion-colombia";

const dir = (p: Partial<DireccionCo>): DireccionCo => ({ ...direccionVacia(), ...p });
const tramo = (numero: string, letra = "", bis = false, cuadrante = "") => ({ numero, letra, bis, cuadrante });

test("el ejemplo de la DIAN: Calle 74 B # 26 C - 7", () => {
  const d = dir({ via: "CL", principal: tramo("74", "B"), cruce: tramo("26", "C"), placa: "7" });
  assert.equal(textoDireccion(d), "Calle 74 B # 26 C - 7");
  assert.equal(codigoDian(d), "CL 74 B 26 C 7");
});

test("BIS, cuadrante, placa con letra y cruce sin placa", () => {
  const d = normalizarDireccion({ via: "KR", principal: tramo("8", "", true, "SUR"), cruce: tramo("30"), placa: "15a" });
  assert.equal(textoDireccion(d), "Carrera 8 Bis Sur # 30 - 15 A");
  assert.equal(codigoDian(d), "KR 8 BIS SUR 30 15 A");
  const esquina = dir({ via: "CL", principal: tramo("30"), cruce: tramo("8") });
  assert.equal(textoDireccion(esquina), "Calle 30 # 8");
  assert.equal(codigoDian(esquina), "CL 30 8");
  assert.equal(textoDireccion(dir({ via: "AV", principal: tramo("38") })), "Avenida 38");
});

test("normaliza lo escrito: solo dígitos, letras válidas, vía y cuadrante de la lista", () => {
  const d = normalizarDireccion({ via: "XX", principal: { numero: "07a4", letra: "b", bis: true, cuadrante: "NORESTE" }, ciudad: "  soledad " });
  assert.equal(d.via, "");
  assert.deepEqual(d.principal, { numero: "74", letra: "B", bis: true, cuadrante: "" });
  assert.equal(d.ciudad, "Soledad");
  assert.equal(normalizarCiudad("  santa   marta "), "santa marta");
});

test("validar: vacía es válida (opcional); con datos pide vía, número, cruce para la placa y ciudad", () => {
  assert.deepEqual(validarDireccion(direccionVacia()), { ok: true, valor: null });
  assert.deepEqual(validarDireccion(null), { ok: true, valor: null });
  assert.equal(validarDireccion(dir({ via: "CL" })).ok, false);
  assert.equal(validarDireccion(dir({ principal: tramo("30") })).ok, false);
  assert.equal(validarDireccion(dir({ via: "CL", principal: tramo("30"), placa: "7" })).ok, false);
  assert.equal(validarDireccion(dir({ via: "CL", principal: tramo("30"), ciudad: "" })).ok, false);
  const ok = validarDireccion(dir({ via: "CL", principal: tramo("30"), cruce: tramo("8"), referencia: " frente al  Éxito ", ciudad: "Barranquilla" }));
  assert.ok(ok.ok && ok.valor);
  assert.equal(ok.ok && ok.valor?.texto, "Calle 30 # 8 · frente al Éxito");
  assert.equal(ok.ok && ok.valor?.dian, "CL 30 8");
  // Solo la referencia (p. ej. una vía sin nomenclatura): vale, sin codificación DIAN.
  const ref = validarDireccion(dir({ referencia: "Vía Cordialidad, peaje Galapa", ciudad: "Galapa" }));
  assert.equal(ref.ok && ref.valor?.texto, "Vía Cordialidad, peaje Galapa");
  assert.equal(ref.ok && ref.valor?.dian, "");
});
