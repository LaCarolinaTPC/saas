import test from "node:test";
import assert from "node:assert/strict";
import { cierraLlamada, esperaDemasiado, llamadaResuelta, type ContextoLlamada } from "./por-llamar";
import { errorFechaVolver, quiereVolver } from "./volver-a-contactar";

const c: ContextoLlamada = { motivo: "promesa", creadaAt: "2026-12-16T15:00:00+00:00", estadoProceso: "antecedentes", requiereHumano: true, humanoAt: null, entranteAt: null, citaResuelta: false };

test("por llamar: cuándo deja de hacer falta", () => {
  assert.equal(llamadaResuelta(c), null);
  assert.ok(llamadaResuelta({ ...c, estadoProceso: "contratado" }));
  assert.ok(llamadaResuelta({ ...c, estadoProceso: "cierre" }));
  assert.equal(llamadaResuelta({ ...c, motivo: "volver", estadoProceso: "cierre" }), null, "volver a contactar es de procesos cerrados");
  assert.ok(llamadaResuelta({ ...c, humanoAt: "2026-12-16T16:00:00Z" }));
  assert.equal(llamadaResuelta({ ...c, humanoAt: "2026-12-16T14:00:00Z" }), null, "le escribieron antes");
  assert.ok(llamadaResuelta({ ...c, requiereHumano: false }));
  assert.equal(llamadaResuelta({ ...c, motivo: "no_confirmo", requiereHumano: false }), null, "sigue sin confirmar");
  assert.ok(llamadaResuelta({ ...c, motivo: "no_confirmo", citaResuelta: true }));
  assert.ok(llamadaResuelta({ ...c, motivo: "volver", estadoProceso: "cierre", entranteAt: "2026-12-16T16:00:00Z" }));
});

test("por llamar: chats que llevan demasiado esperando", () => {
  const chat = { requiereHumano: true, cerrado: false, entranteAt: "2026-12-15T10:00:00Z", humanoAt: null, claveBorrador: null, ultimaLlamadaAt: null };
  const ahora = new Date("2026-12-16T15:00:00Z");
  assert.equal(esperaDemasiado(chat, ahora, 24), true);
  assert.equal(esperaDemasiado(chat, ahora, 48), false, "el plazo es el del ajuste");
  assert.equal(esperaDemasiado({ ...chat, humanoAt: "2026-12-15T12:00:00Z" }, ahora, 24), false);
  assert.equal(esperaDemasiado({ ...chat, ultimaLlamadaAt: "2026-12-15T12:00:00Z" }, ahora, 24), false, "ya lo llamaron");
  assert.equal(esperaDemasiado({ ...chat, claveBorrador: "reactivacion_2" }, ahora, 24), false);
  assert.equal(esperaDemasiado({ ...chat, entranteAt: "2026-11-20T10:00:00Z" }, ahora, 24), false, "muy viejo");
});

test("por llamar: «no contestó» lo deja en la lista", () => {
  assert.deepEqual([cierraLlamada("contesto"), cierraLlamada("numero_malo"), cierraLlamada("no_contesto")], [true, true, false]);
});

test("volver a contactar: la fecha", () => {
  assert.equal(errorFechaVolver("2027-01-15", "2026-12-28"), null);
  for (const mala of ["2026-12-28", "2026-12-01", "2028-06-01", "15/01/2027", "2027-02-31"]) assert.ok(errorFechaVolver(mala, "2026-12-28"), mala);
});

test("volver a contactar: su respuesta", () => {
  for (const si of ["Sí, quiero continuar", "si claro", "Me interesa", "Ya puedo"]) assert.equal(quiereVolver(si), true, si);
  for (const no of ["Ya no me interesa", "No, gracias", "Todavía no puedo", "Ya conseguí trabajo"]) assert.equal(quiereVolver(no), false, no);
  for (const duda of ["¿Quién es?", "Buenos días", ""]) assert.equal(quiereVolver(duda), null, duda);
});
