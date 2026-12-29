import { test } from "node:test";
import assert from "node:assert/strict";
import { diceQueNoSigue, leDijimosQueNoSigue, motivoParaNoEscribir, requisitoIncumplido, soloFaltaHojaDeVida, yaLeDijimosQueNo } from "./a-quien-escribir";
import { REGLAS_POR_DEFECTO } from "./preseleccion";

const AHORA = new Date("2026-12-15T15:00:00Z");
const base = { preseleccion: null, reglas: REGLAS_POR_DEFECTO, ahora: AHORA };

test("negativas claras del aspirante, como las escribieron", () => {
  for (const t of ["Ya no me interesa", "No gracias", "no, muchas gracias", "Que no gracias", "Mmm no gracias", "gracias pero no me interesa", "aaaa no muchas gracias por la información ya consegui trabajo", "No  me  interesa ya estoy trabajando gracias", "Ya no estoy interesado gracias.", "ya me salió otro trabajo"]) {
    assert.equal(diceQueNoSigue(t), true, t);
  }
});

test("lo que no es una negativa", () => {
  for (const t of ["Si me interesa", "Sí estoy interesado, no tengo C2 todavía", "gracias", "No", "no tengo hoja de vida", "Ya tengo la licencia C2", "Ya trabajo en taxi", "", null]) {
    assert.equal(diceQueNoSigue(t), false, String(t));
  }
});

test("lo que le dijimos: un rechazo sí, una pregunta de traslado no", () => {
  assert.equal(leDijimosQueNoSigue("Con licencia C1 no cumples el requisito para esta vacante. Si la recategorizas, escríbenos."), true);
  assert.equal(leDijimosQueNoSigue("Por ahora no fuiste preseleccionado para el cargo."), true);
  assert.equal(leDijimosQueNoSigue("Por ahora no cumples el requisito de residencia.\n\n¿Podrías trasladarte por tu cuenta?"), false);
  assert.equal(leDijimosQueNoSigue("¿Me compartes tu número de cédula?"), false);
});

test("no cumple según el chat o según el proceso", () => {
  assert.equal(requisitoIncumplido(null, { licencia: "C1" }, REGLAS_POR_DEFECTO, AHORA), "licencia");
  assert.equal(requisitoIncumplido(null, { edad: 64 }, REGLAS_POR_DEFECTO, AHORA), "edad");
  assert.equal(requisitoIncumplido({ global: "no_cumple", incumplido: "simit" }, null, null, AHORA), "multas (SIMIT)");
  // El semáforo del proceso manda: el RUNT pudo corregir lo que dijo.
  assert.equal(requisitoIncumplido({ global: "incompleto" }, { licencia: "C1" }, REGLAS_POR_DEFECTO, AHORA), null);
  assert.equal(requisitoIncumplido(null, { licencia: "C2", edad: 30 }, REGLAS_POR_DEFECTO, AHORA), null);
});

test("motivo para no escribir", () => {
  assert.equal(motivoParaNoEscribir({ ...base, prefiltro: { edad: 30 } }), null);
  assert.match(motivoParaNoEscribir({ ...base, prefiltro: { desiste: true } })!, /no sigue/);
  assert.match(motivoParaNoEscribir({ ...base, prefiltro: { edad: 60 } })!, /edad/);
  assert.match(motivoParaNoEscribir({ ...base, prefiltro: {}, ultimoEntrante: "No gracias" })!, /último mensaje/);
});

test("«solo nos falta tu hoja de vida» solo si es cierto", () => {
  const casi = { cedula: "72000111", fecha_expedicion: "2005-03-01", fecha_nacimiento: "1986-01-01", ciudad: "Soledad", experiencia_meses: 24, autorizacion: "si" as const };
  assert.equal(soloFaltaHojaDeVida(casi), true);
  assert.equal(soloFaltaHojaDeVida({ ...casi, cedula: null }), false);
  assert.equal(soloFaltaHojaDeVida({ ...casi, hoja_vida: true }), false);
  assert.equal(soloFaltaHojaDeVida(null), false);
});

test("ya le dijimos que no, aunque después se hayan despedido (28-dic-2026)", () => {
  const no = "Gracias por contarme. Con licencia C1 no es posible aplicar a la vacante por ahora.";
  assert.equal(yaLeDijimosQueNo(["¡Con gusto! Que tengas un excelente día. 😊", no]), true);
  assert.equal(yaLeDijimosQueNo(["¡A ti! ¿Te puedo ayudar en algo más?", "Por ahora no quedas preseleccionado para el cargo."]), true);
  // Después se corrigió: el proceso siguió.
  assert.equal(yaLeDijimosQueNo(["¿Me compartes tu número de cédula?", no]), false);
  assert.equal(yaLeDijimosQueNo(["Tienes razón, sí cumples el rango de edad.", no]), false);
  assert.equal(yaLeDijimosQueNo(["Revisa que el número de cédula esté bien escrito.", no]), false);
  assert.equal(yaLeDijimosQueNo(["¡Hola! Te saluda Angie.", null]), false);
  assert.equal(yaLeDijimosQueNo([]), false);
});

test("pedir un dato con una condición no es un rechazo", () => {
  assert.equal(leDijimosQueNoSigue("Sin esa autorización no podemos continuar con tu proceso."), false);
  assert.equal(leDijimosQueNoSigue("Para confirmar: ¿naciste el 5 de marzo de 1965?"), false);
  assert.equal(leDijimosQueNoSigue("Sin la licencia C2 no cumples el requisito."), true);
});
