import assert from "node:assert/strict";
import { test } from "node:test";
import { cedulaCorregida, cedulaPosible, corregirDatos, esOtraCedula, fechasEscritas, notaEdad, notasDeLoEscrito, yaConfirmamosLaEdad } from "./datos-escritos";

const HOY = "2026-12-15";
const RANGO = { min: 20, max: 57 };

test("fechasEscritas: formatos de Colombia", () => {
  const f = (t: string) => fechasEscritas(t, HOY).map((x) => x.fecha);
  assert.deepEqual(f("15/03/1985"), ["1985-03-15"]);
  assert.deepEqual(f("nací el 15 de marzo del 85"), ["1985-03-15"]);
  assert.deepEqual(f("15-3-85 y 09.10 2027"), ["1985-03-15", "2027-10-09"]);
  assert.deepEqual(f("3 Ene 2004"), ["2004-01-03"]);
  assert.deepEqual(f("26/03/20001"), [null]);
  assert.deepEqual(f("31/02/1990"), [null]);
  assert.deepEqual(f("tengo 12 años de experiencia desde 2010"), []);
  assert.deepEqual(f("1.045.678.123"), []);
  assert.deepEqual(f("calle 30 # 10-20"), []);
});

test("notasDeLoEscrito: la edad la calcula el sistema", () => {
  assert.match(notasDeLoEscrito("02/05/1961", HOY, RANGO)[0], /65 años \(no cumple: pasa de 57\)/);
  assert.match(notasDeLoEscrito("2 de mayo de 1983", HOY, RANGO)[0], /43 años \(cumple/);
  assert.match(notasDeLoEscrito("26/03/20001", HOY, RANGO)[0], /no puede ser una fecha/);
  assert.match(notasDeLoEscrito("10/08/2015", HOY, RANGO)[0], /expedición/);
  // Un vencimiento futuro no es nada raro.
  assert.deepEqual(notasDeLoEscrito("vence el 10/08/2029", HOY, RANGO), []);
});

test("notasDeLoEscrito: números que no son una cédula", () => {
  assert.match(notasDeLoEscrito("3001234567", HOY, RANGO)[0], /celular/);
  assert.match(notasDeLoEscrito("104567812", HOY, RANGO)[0], /9 cifras/);
  assert.deepEqual(notasDeLoEscrito("1.045.678.123 Pérez", HOY, RANGO), []);
  assert.deepEqual(notasDeLoEscrito("72.345.678", HOY, RANGO), []);
  assert.deepEqual(notasDeLoEscrito("8534567 gomez 12/04/2003", HOY, RANGO).filter((n) => /cédula tiene/.test(n)), []);
});

test("cedulaPosible", () => {
  for (const c of ["1045678123", "72345678", "8534567"]) assert.equal(cedulaPosible(c), true, c);
  for (const c of ["3017000000", "104567812", "10456781234", "2045678123"]) assert.equal(cedulaPosible(c), false, c);
});

test("notaEdad", () => {
  assert.match(notaEdad(58, RANGO)!, /58 años \(no cumple: pasa de 57\)/);
  assert.match(notaEdad(57, RANGO)!, /cumple: el cargo/);
  assert.equal(notaEdad(null, RANGO), null);
});

const base = { cedula: null, fecha_expedicion: null, fecha_nacimiento: null, edad: null } as Parameters<typeof corregirDatos>[0];

test("corregirDatos: el celular no es la cédula", () => {
  assert.equal(corregirDatos({ ...base, cedula: "3017000000" }, HOY).cedula, null);
  assert.equal(corregirDatos({ ...base, cedula: "1045678123" }, HOY, "573017000000").cedula, "1045678123");
});

test("corregirDatos: fechas al revés o mal puestas", () => {
  const alReves = corregirDatos({ ...base, fecha_nacimiento: "2003-04-12", fecha_expedicion: "1985-03-15" }, HOY);
  assert.equal(alReves.fecha_nacimiento, "1985-03-15");
  assert.equal(alReves.fecha_expedicion, "2003-04-12");
  // Dijo 43 años y la «fecha de nacimiento» es de 2011: era la de expedición.
  const expedicion = corregirDatos({ ...base, fecha_nacimiento: "2011-08-10", edad: 43 }, HOY);
  assert.equal(expedicion.fecha_nacimiento, null);
  assert.equal(expedicion.fecha_expedicion, "2011-08-10");
  // La misma fecha en los dos campos.
  assert.equal(corregirDatos({ ...base, fecha_nacimiento: "1985-03-15", fecha_expedicion: "1985-03-15" }, HOY).fecha_expedicion, null);
  // La misma fecha en las dos: manda la edad que dijo.
  const repetida = { ...base, fecha_nacimiento: "1989-07-31", fecha_expedicion: "1989-07-31" };
  const deExpedicion = corregirDatos({ ...repetida, edad: 56 }, HOY);
  assert.equal(deExpedicion.fecha_nacimiento, null);
  assert.equal(deExpedicion.fecha_expedicion, "1989-07-31");
  const deNacimiento = corregirDatos({ ...repetida, edad: 37 }, HOY);
  assert.equal(deNacimiento.fecha_nacimiento, "1989-07-31");
  assert.equal(deNacimiento.fecha_expedicion, null);
  // Datos buenos: no se tocan.
  const bien = { ...base, cedula: "72345678", fecha_nacimiento: "1985-03-15", fecha_expedicion: "2003-04-12", edad: 41 };
  assert.deepEqual(corregirDatos(bien, HOY), bien);
  assert.equal(corregirDatos({ ...base, fecha_expedicion: "2027-01-01" }, HOY).fecha_expedicion, null);
});

test("notasDeLoEscrito: la fecha de expedición no se confunde con la edad", () => {
  assert.deepEqual(notasDeLoEscrito("1045678123 Pérez, expedida 19/08/2008", HOY, RANGO), []);
  assert.deepEqual(notasDeLoEscrito("1045678123 19/08/2018", HOY, RANGO), []);
  assert.deepEqual(fechasEscritas("07-27-1988", HOY).map((f) => f.fecha), ["1988-07-27"]);
});

test("cédula corregida en el chat (28-dic-2026)", () => {
  assert.equal(cedulaCorregida("19769737", "19769739"), "19769737");
  assert.equal(cedulaCorregida("me equivoqué, es 1.045.678.901", "72000111"), "1045678901");
  assert.equal(cedulaCorregida("mi cédula es 72.000.112", "72000111"), "72000112");
  assert.equal(cedulaCorregida("72000111", "72000111"), null, "la misma");
  assert.equal(cedulaCorregida("no es 72000112, es 72000111", "72000111"), null, "repite la registrada");
  assert.equal(cedulaCorregida("3001234567", "72000111"), null, "un celular");
  assert.equal(cedulaCorregida("05/03/1985", "72000111"), null, "una fecha");
  assert.equal(cedulaCorregida("gano 2.500.000", "72000111"), null, "un salario");
  assert.equal(cedulaCorregida("72000112", null), null, "sin cédula registrada");
  assert.equal(esOtraCedula("72.000.111", "72000111"), false);
  assert.equal(esOtraCedula("72000111", "72000112"), true);
  assert.equal(esOtraCedula("72000111", "3001234567"), false);
});

test("¿ya le pedimos confirmar la edad?", () => {
  assert.equal(yaConfirmamosLaEdad(["Para confirmar: ¿naciste el 5 de marzo de 1965?"]), true);
  assert.equal(yaConfirmamosLaEdad(["Gracias, Juan. Para confirmar: ¿tienes 61 años?"]), true);
  assert.equal(yaConfirmamosLaEdad(["¿Cuál es tu fecha de nacimiento?", "¿Cuántos años tienes?"]), false);
  assert.equal(yaConfirmamosLaEdad([]), false);
});
