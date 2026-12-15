import assert from "node:assert/strict";
import { test } from "node:test";
import { nombreDePila, nombreDelPerfil, nombreParaSaludar } from "./nombres-pila";

test("nombreDelPerfil: solo nombres de pila", () => {
  assert.equal(nombreDelPerfil("JUAN PÉREZ"), "Juan");
  assert.equal(nombreDelPerfil("🚚 andrés"), "Andrés");
  for (const p of ["Dios", "El Zarco", "Mis hijos", "No", "Mi familia", "Transportes López", "Jesús es mi pastor", "Gamboita", "J", "", null, "Gloria Díaz", "@Carolina"])
    assert.equal(nombreDelPerfil(p), "", String(p));
});

test("nombreDePila: con los apellidos primero (Policía, RNMC) no saluda por el apellido", () => {
  assert.equal(nombreDePila("BLANCO PÉREZ JONATAN JAVIER", "JONATAN JAVIER BLANCO PÉREZ"), "Jonatan");
  assert.equal(nombreDePila("MALDONADO RUIZ JORGE ANTONIO"), "Jorge");
  assert.equal(nombreDePila("LOPEZ DE LA HOZ JUAN DAVID"), "Juan");
  // En el orden normal, o si no es claro, la primera palabra.
  assert.equal(nombreDePila("JORGE MIGUEL MOLINA RUIZ"), "Jorge");
  assert.equal(nombreDePila("ELOYNIS MAURICIO DÍAZ ROJAS"), "Eloynis");
  assert.equal(nombreDePila("YAJAIRA DÍAZ"), "Yajaira");
  // El RUNT de otra persona no cuenta.
  assert.equal(nombreDePila("PEDRO RUIZ SOTO", "CARLOS MEJÍA LARA"), "Pedro");
  assert.equal(nombreDePila("POR CONFIRMAR", null), "");
  assert.equal(nombreParaSaludar({ proceso: "ROJAS DÍAZ LUIS CARLOS", perfil: "Dios" }), "Luis");
});

test("nombreParaSaludar: manda lo que dijo y después el proceso", () => {
  assert.equal(nombreParaSaludar({ dicho: "Boris Díaz", proceso: "LUIS DÍAZ", perfil: "Dios" }), "Boris");
  assert.equal(nombreParaSaludar({ dicho: null, proceso: "ELOYNIS DÍAZ", perfil: "Jordan" }), "Eloynis");
  assert.equal(nombreParaSaludar({ dicho: null, proceso: "POR CONFIRMAR", perfil: "Dios" }), "");
  assert.equal(nombreParaSaludar({ proceso: "POR CONFIRMAR", perfil: "Carlos R" }), "Carlos");
});
