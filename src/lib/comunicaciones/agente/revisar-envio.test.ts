import assert from "node:assert/strict";
import { test } from "node:test";
import { limpiarTextoInterno, prometePersona } from "./revisar-envio";

test("limpiarTextoInterno: huecos del nombre", () => {
  assert.equal(limpiarTextoInterno("Gracias por decírmelo, {{nombre}}. Para este cargo…"), "Gracias por decírmelo. Para este cargo…");
  assert.equal(limpiarTextoInterno("Gracias por contarme, [Nombre]. Sigue.", "Juan"), "Gracias por contarme, Juan. Sigue.");
  assert.equal(limpiarTextoInterno("Gracias por contarme, [sin nombre conocido, no uso nombre]. Entiendo."), "Gracias por contarme. Entiendo.");
  assert.equal(limpiarTextoInterno("Gracias por contarme, [[nombre]]. ¿Te refieres…?"), "Gracias por contarme. ¿Te refieres…?");
  assert.equal(limpiarTextoInterno("Gracias por contarme, [sin nombre: no sé su nombre de pila]."), "Gracias por contarme.");
});

test("limpiarTextoInterno: anotaciones y pensamientos", () => {
  assert.equal(
    limpiarTextoInterno("[Envió un audio] no llegó transcripción, así que no puedo escucharlo. Pídele amablemente que lo escriba.\n\nGracias. No pude escuchar tu audio."),
    "Gracias. No pude escuchar tu audio."
  );
  assert.equal(limpiarTextoInterno("¡Gracias!\n\n\nHmm, I should be careful: the reply above contains a stray word; let me rewrite."), "¡Gracias!");
  assert.equal(limpiarTextoInterno("Hmm, en realidad ya lo respondiste. Lo que sigue…"), "En realidad ya lo respondiste. Lo que sigue…");
  assert.equal(limpiarTextoInterno("Resumen: vive en Cali.\n\nGracias por escribir."), "Gracias por escribir.");
  assert.equal(limpiarTextoInterno("[Lo que dice el audio: «hola»]"), "");
  assert.equal(limpiarTextoInterno("Listo. [TRANSFERIR]"), "Listo.");
});

test("limpiarTextoInterno: no toca un mensaje normal", () => {
  const t = "¡Hola, Juan! 👋\n\nTu cita es a las *6:30 a. m.* (trae tus lentes).\n• Hoja de vida\n• Zapatos cerrados\n\n¿Nos confirmas que vienes?";
  assert.equal(limpiarTextoInterno(t), t);
});

test("prometePersona: promesas de que alguien lo atiende", () => {
  for (const t of [
    "Un reclutador del equipo te escribirá por este mismo WhatsApp para revisar tu hoja de vida.",
    "Como ese día no te sirve, una persona de Gestión Humana te escribirá para acordar la cita.",
    "Voy a pasar tu caso al equipo de Gestión Humana para que revisen la consulta de tu licencia.",
    "Ya dejé tu caso con el equipo para que te confirmen la fecha y lo de los pasajes.",
    "Gestión Humana revisará tu caso y te escribiremos por aquí con la respuesta.",
    "Ya pasé tu caso al equipo para que una persona te llame al 3000000000.",
    "Una persona de Gestión Humana revisará tu proceso y se contactará contigo.",
    "Gestión Humana revisará lo que enviaste y te responderá por este medio.",
  ])
    assert.equal(prometePersona(t), true, t);
});

test("prometePersona: lo normal del proceso no cuenta", () => {
  for (const t of [
    "Ya quedaste registrado: nuestro equipo revisa tus datos y muy pronto te escribimos con los siguientes pasos para tu prueba de manejo.",
    "Gestión Humana revisa tus datos y te contacta para citarte a la prueba de manejo.",
    "Un representante de Gestión Humana te la explica completa durante el proceso de selección.",
    "Si prefieres, una persona de Gestión Humana te puede llamar.",
    "¿Quieres que una persona de Gestión Humana te contacte para revisarlo?",
    "Gestión Humana la revisará junto con tu hoja de vida.",
    "¡Gracias! Espera un momento mientras consultamos tus datos.",
    "¿En qué ciudad vives?",
  ])
    assert.equal(prometePersona(t), false, t);
});
