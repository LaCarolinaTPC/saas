import assert from "node:assert/strict";
import { test } from "node:test";
import { nombreDelPerfil, nombreParaSaludar } from "./nombres-pila";

test("nombreDelPerfil: solo nombres de pila", () => {
  assert.equal(nombreDelPerfil("JUAN PÉREZ"), "Juan");
  assert.equal(nombreDelPerfil("🚚 andrés"), "Andrés");
  for (const p of ["Dios", "El Zarco", "Mis hijos", "No", "Mi familia", "Transportes López", "Jesús es mi pastor", "Gamboita", "J", "", null, "Gloria Díaz", "@Carolina"])
    assert.equal(nombreDelPerfil(p), "", String(p));
});

test("nombreParaSaludar: manda lo que dijo y después el proceso", () => {
  assert.equal(nombreParaSaludar({ dicho: "Boris Díaz", proceso: "LUIS DÍAZ", perfil: "Dios" }), "Boris");
  assert.equal(nombreParaSaludar({ dicho: null, proceso: "ELOYNIS DÍAZ", perfil: "Jordan" }), "Eloynis");
  assert.equal(nombreParaSaludar({ dicho: null, proceso: "POR CONFIRMAR", perfil: "Dios" }), "");
  assert.equal(nombreParaSaludar({ proceso: "POR CONFIRMAR", perfil: "Carlos R" }), "Carlos");
});
