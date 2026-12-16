import test from "node:test";
import assert from "node:assert/strict";
import { planPropuesta } from "./plan-propuesta";
import { quedoEnEscribir } from "./a-quien-escribir";
import { noCitarAntesDe } from "./agenda";

const ahora = new Date("2026-12-16T10:00:00-05:00");
const hace = (h: number) => new Date(ahora.getTime() - h * 3_600_000).toISOString();
const PROP = { fecha: "2026-12-18", hora: "13:00", at: hace(24), envio: "enviado" as string | null, otraFecha: false, acepto: false };
const CHAT = { pausado: false, cerrado: false, prefiltro: null, ultimoEntranteAt: hace(30) as string | null, ultimoMensajeAt: hace(24) as string | null };
type P = Parameters<typeof planPropuesta>[0];
const plan = (prop: Partial<typeof PROP> = {}, chat: Partial<typeof CHAT> | null = {}, mas: Partial<P> = {}) => {
  const p = { ...PROP, ...prop };
  return planPropuesta({ prop: p, envios: [{ at: p.at, envio: p.envio, fecha: p.fecha }], chat: chat && { ...CHAT, ...chat }, hoy: "2026-12-16", hora: "10:00", ahora, ...mas });
};
const de = (r: ReturnType<typeof plan>) => (r.motivo ? r.motivo : `${r.que}${r.ya ? "" : " después"}`);
const env = (h: number, envio = "enviado", fecha = "2026-12-18") => ({ at: hace(h), envio, fecha });

test("no confirma: se le recuerda una vez por fecha, y después se espera al día", () => {
  assert.equal(de(plan()), "recordar");
  assert.equal(de(plan({ at: hace(5) }, { ultimoMensajeAt: hace(5) })), "recordar después");
  assert.equal(de(plan({}, {}, { envios: [env(24), env(48)] })), "recordar", "una de las dos fue antes de que escribiera");
  assert.equal(de(plan({}, { ultimoEntranteAt: hace(60) }, { envios: [env(24), env(48)] })), "nueva_fecha después");
});

test("escribió después de la propuesta y la conversación se apagó: se le recuerda (antes se quedaba quieto)", () => {
  assert.equal(de(plan({}, { ultimoEntranteAt: hace(23), ultimoMensajeAt: hace(23) })), "recordar");
  assert.equal(de(plan({}, { ultimoEntranteAt: hace(3), ultimoMensajeAt: hace(3) })), "recordar después", "todavía conversa");
  assert.equal(de(plan({}, { ultimoEntranteAt: hace(23), ultimoMensajeAt: hace(2) })), "recordar después", "acaba de salirle otro mensaje");
});

test("pasó la fecha: se le propone otra desde el día siguiente", () => {
  assert.equal(de(plan({ fecha: "2026-12-15" })), "nueva_fecha");
  assert.equal(de(plan({ fecha: "2026-12-15", at: hace(400) }, { ultimoEntranteAt: null, ultimoMensajeAt: hace(400) })), "nueva_fecha");
  // La cita era hoy a las 8: puede que haya venido y falte registrarlo.
  assert.equal(de(plan({ fecha: "2026-12-16", hora: "08:00", acepto: true })), "nueva_fecha después");
  // Es hoy más tarde: a quien dijo que sí se le recuerda; a quien no, la siguiente.
  assert.equal(de(plan({ fecha: "2026-12-16", acepto: true })), "recordar");
  assert.equal(de(plan({ fecha: "2026-12-16" })), "nueva_fecha");
  // Pidió otra fecha y no siguió.
  assert.equal(de(plan({ otraFecha: true })), "nueva_fecha");
});

test("el mensaje no salió: se reintenta; el borrador se le deja un día a una persona", () => {
  assert.equal(de(plan({ envio: "fallido", at: hace(2) }, { ultimoMensajeAt: hace(2) })), "reintentar");
  assert.equal(de(plan({ envio: "fallido", at: hace(0.5) })), "reintentar después");
  assert.equal(de(plan({ envio: "borrador", at: hace(5) })), "reintentar después");
  assert.equal(de(plan({ envio: "borrador" })), "reintentar");
  assert.equal(de(plan({ envio: "borrador", fecha: "2026-12-03", at: hace(336) })), "nueva_fecha");
  assert.equal(de(plan({ envio: null, acepto: true })), "reintentar", "aceptó y la citación no alcanzó a salir");
  assert.equal(de(plan({ envio: "fallido" }, {}, { envios: [env(2, "fallido"), env(4, "fallido"), env(6, "fallido")] })), "no_sale");
  assert.equal(de(plan({ envio: "fallido" }, {}, { envios: [env(2, "fallido"), env(4, "fallido"), env(30), env(40, "fallido")] })), "reintentar", "cuentan los seguidos");
});

test("a quién no se le escribe", () => {
  assert.equal(de(plan({}, null)), "sin_chat");
  assert.equal(de(plan({}, { cerrado: true })), "sin_chat");
  assert.equal(de(plan({}, { pausado: true })), "pausado");
  assert.equal(de(plan({}, {}, { textos: { entrante: "Ya no me interesa, gracias", nuestro: null } })), "no_sigue");
  assert.equal(de(plan({ otraFecha: true }, {}, { textos: { entrante: "Gracias", nuestro: "Cuando regreses a Barranquilla, escríbenos por aquí. 😊" } })), "quedo_en_escribir");
  const tres = [env(24), env(48, "enviado", "2026-12-14"), env(90, "enviado", "2026-12-14")];
  assert.equal(de(plan({}, { ultimoEntranteAt: hace(200) }, { envios: tres })), "limite");
  assert.equal(de(plan({}, { ultimoEntranteAt: hace(60) }, { envios: tres })), "recordar", "contestó en el medio");
  assert.equal(de(plan({}, { ultimoEntranteAt: hace(23) }, { envios: Array.from({ length: 5 }, (_, i) => env(24 + i * 24)) })), "limite");
});

test("quedó en escribir cuando pueda: solo si se le pidió que avisara", () => {
  for (const t of [
    "¡A ti, Keiner! Cuídate mucho y buen viaje. Cuando regreses a Barranquilla, escríbenos por aquí. 😊",
    "Cuando estés en Barranquilla o Soledad, escríbenos por este mismo chat y retomamos tu proceso.",
    "Si más adelante cambia tu situación, puedes escribirnos por aquí y seguimos con tu proceso.",
  ])
    assert.equal(quedoEnEscribir(t), true, t);
  for (const t of [
    "Cuando la tengas, envíamela por aquí como foto o PDF.",
    "Si tienes alguna duda, escríbenos por aquí.",
    "¿Puedes venir el viernes? Cuando llegues, pregunta por Angie. Si tienes dudas, escríbenos.",
    null,
  ])
    assert.equal(quedoEnEscribir(t), false, String(t));
});

test("cuándo llega quien vive lejos: «el viernes», «en unos 10 días»", () => {
  const n = (llegada: string) => noCitarAntesDe({ viveFuera: true, ciudad: "Yopal", llegada }, "2026-12-16"); // miércoles
  assert.equal(n("el día viernes"), "2026-12-18");
  assert.equal(n("el miércoles"), "2026-12-23");
  assert.equal(n("en unos 10 días"), "2026-12-26");
  assert.equal(n("en una semana, más o menos"), "2026-12-23");
});
