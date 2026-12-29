import assert from "node:assert/strict";
import { test } from "node:test";
import { insisteEnLicencia } from "./insiste-licencia";

test("insiste en que sí tiene la licencia", () => {
  for (const t of [
    "Claro que la tengo",
    "Pero si mi licencia está recién renovada",
    "Sí la tengo c2",
    "cuando uno renueva el pase eso no entra al RUNT enseguida",
    "Cómo que no si la saqué ayer",
    "Tengo licencia C2 vigente",
    "Yo tengo la licencia c 2",
    "En el runt no me aparece porque la acabo de renovar",
    "Revisen bien por favor",
    "Verifique otra vez",
    "la licencia está al día",
    "Hay un error en el RUNT",
  ])
    assert.equal(insisteEnLicencia(t), true, t);
});

test("no insiste: la va a sacar, no la tiene, es otra o habla de otra cosa", () => {
  for (const t of [
    "me tocará sacarla",
    "Venezuela",
    "Tengo licencia de Venezuela",
    "C1 tengo",
    "esta semana saco la c2",
    "Voy a renovar la licencia",
    "No la tengo",
    "no tengo licencia",
    "Ok",
    "Gracias",
    "Sí tengo experiencia",
    "Claro que sí",
    "Cuando la tenga les escribo",
    "",
    null,
  ])
    assert.equal(insisteEnLicencia(t), false, String(t));
});
