import { test } from "node:test";
import assert from "node:assert/strict";
import { armarBusqueda } from "./busqueda";

/** ¿El nombre pasaría la búsqueda? (lo mismo que hace ilike con cada patrón) */
function coincide(nombre: string, q: string): boolean {
  const b = armarBusqueda(q);
  if (!b || b.tipo !== "nombre") return false;
  return b.patrones.every((p) => new RegExp(`^${p.replace(/%/g, ".*").replace(/_/g, ".")}$`, "i").test(nombre));
}

test("por palabras en cualquier orden (casos de GH del 2-dic-2026)", () => {
  assert.equal(coincide("ALDAIR ISMAEL DORADO MORAN", "ALDAIR DORADO MORAN"), true);
  assert.equal(coincide("BREINER ARTURO DE LA ROSA RODRIGUEZ", "BREINER DE LA ROSA RODRIGUEZ"), true);
  assert.equal(coincide("GUZMAN VENECIA CHARLES ALBERTO", "CHARLES GUZMAN"), true);
  assert.equal(coincide("CAUSADO LOPEZ WILSON JOSE", "wilson causado"), true);
  assert.equal(coincide("GUZMAN VENECIA CHARLES ALBERTO", "Charles Guzmán"), true, "la tilde no estorba");
  assert.equal(coincide("GUZMAN VENECIA CHARLES ALBERTO", "CHARLES PEREZ"), false, "todas las palabras deben estar");
});

test("solo números: por documento; muy corto o vacío: nada", () => {
  assert.deepEqual(armarBusqueda("1.042.459.893"), { tipo: "documento", patron: "%1042459893%" });
  assert.deepEqual(armarBusqueda("72222893"), { tipo: "documento", patron: "%72222893%" });
  assert.equal(armarBusqueda("ab"), null);
  assert.equal(armarBusqueda("   "), null);
  assert.equal(armarBusqueda("%,()"), null, "sin caracteres que rompan el filtro");
});
