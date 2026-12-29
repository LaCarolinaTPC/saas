import test from "node:test";
import assert from "node:assert/strict";
import { ajustesAgenda, leerRespuestaCita } from "./agenda";
import { ofertaSigueEnPie, pasoOtraFecha } from "./otra-fecha";

const ajustes = ajustesAgenda([]);
const chat = { pausado: false, cerrado: false, prefiltro: null, ultimoEntranteAt: "2026-12-14T15:00:00Z" };
const base = {
  cita: { tipo: "prueba_manejo" as const, estado: "no_asistio" as const, fecha: "2026-12-15", oferta_paso: 0, oferta_at: null },
  pidioEl: null,
  sinCambios: false,
  chat,
  textos: { entrante: "Listo, gracias", nuestro: "Te esperábamos hoy", nuestros: ["Te esperábamos hoy"] },
  hoy: "2026-12-16",
  hora: "09:10",
  ahora: new Date("2026-12-16T14:10:00Z"),
  ajustes,
};
type P = Parameters<typeof pasoOtraFecha>[0];
const con = (x: Partial<P>) => pasoOtraFecha({ ...base, ...x } as P);

test("otra fecha: desde el día siguiente a las 9 y solo a los recientes", () => {
  assert.equal(con({}), "ofrecer");
  assert.equal(con({ hora: "08:50" }), null, "todavía no son las 9");
  assert.equal(con({ hoy: "2026-12-15" }), null, "el mismo día, no");
  assert.equal(con({ hoy: "2026-12-20" }), "ofrecer", "quinto día");
  assert.equal(con({ hoy: "2026-12-21" }), null, "ya es viejo");
  assert.equal(con({ ajustes: { ...ajustes, otraFechaActiva: false } }), null, "apagado en Tiempos y reglas");
  assert.equal(con({ cita: { ...base.cita, oferta_paso: undefined } }), null, "sin la migración");
  assert.equal(con({ cita: { ...base.cita, estado: "programada" } }), null);
  assert.equal(con({ cita: { ...base.cita, tipo: "reconocimiento" } }), null);
});

test("otra fecha: a quien pidió cambio, desde el día siguiente a que lo pidió", () => {
  const cita = { ...base.cita, estado: "pide_otra_fecha" as const, fecha: "2026-12-18" };
  assert.equal(con({ cita, pidioEl: "2026-12-15" }), "ofrecer");
  assert.equal(con({ cita, pidioEl: "2026-12-16" }), null);
  assert.equal(con({ cita, pidioEl: null }), null);
});

test("otra fecha: dos intentos con 48 horas y después a llamar", () => {
  const una = { ...base.cita, oferta_paso: 1, oferta_at: "2026-12-16T14:10:00Z" };
  assert.equal(con({ cita: una, hoy: "2026-12-17", ahora: new Date("2026-12-17T14:10:00Z") }), null, "24 horas");
  assert.equal(con({ cita: una, hoy: "2026-12-18", ahora: new Date("2026-12-18T14:10:00Z") }), "ofrecer");
  const dos = { ...base.cita, oferta_paso: 2, oferta_at: "2026-12-18T14:10:00Z" };
  assert.equal(con({ cita: dos, hoy: "2026-12-20", ahora: new Date("2026-12-20T14:10:00Z") }), "llamar");
  assert.equal(con({ cita: { ...dos, oferta_paso: 99 }, hoy: "2026-12-25", ahora: new Date("2026-12-25T14:10:00Z") }), null, "ya está en Por llamar");
  assert.equal(con({ ajustes: { ...ajustes, otraFechaIntentos: 0 } }), "llamar", "sin intentos: directo a llamar");
});

test("otra fecha: a quien no se le insiste y a quien llama una persona", () => {
  const dijo = (entrante: string) => ({ ...base.textos, entrante });
  assert.equal(con({ textos: dijo("Ya conseguí trabajo, gracias") }), null);
  assert.equal(con({ chat: { ...chat, prefiltro: { desiste: true } } }), null);
  assert.equal(con({ chat: { ...chat, ultimoEntranteAt: "2026-12-16T12:00:00Z" } }), null, "acaba de escribir");
  assert.equal(con({ chat: { ...chat, pausado: true } }), "llamar");
  assert.equal(con({ chat: null }), "llamar");
  assert.equal(con({ sinCambios: true }), "llamar");
});

test("otra fecha: el «sí» al mensaje vale para la fecha ofrecida", () => {
  const anterior = "Hola, Ana. Todavía puedes presentar tu prueba de manejo en La Carolina 🚌\n📍 *Lugar:* Calle 1\n¿Puedes venir el *jueves 17 de diciembre a las 1:00 p. m.*? Respóndenos por aquí, por favor.";
  const leer = (t: string) => leerRespuestaCita(t, { fecha: "2026-12-17", anterior, estado: "propuesta", hoy: "2026-12-16" });
  assert.equal(leer("Sí, puedo").respuesta, "confirma");
  assert.equal(leer("Si").respuesta, "confirma");
  assert.equal(leer("Necesito otra fecha").respuesta, "pide_otra_fecha");
  assert.equal(leer("No").respuesta, "pide_otra_fecha");
  assert.equal(leer("Sí, pero el lunes").respuesta, null);
  assert.equal(leerRespuestaCita("Sí", { fecha: "2026-12-17", anterior: "¿Te llegó la orden?", estado: "propuesta", hoy: "2026-12-16" }).respuesta, null, "contesta a otra cosa");
});

test("otra fecha: la oferta deja de servir", () => {
  const p = { fecha: "2026-12-17", horaDelDia: "13:00", hoy: "2026-12-16", hora: "20:00", limiteMismoDia: "12:00" };
  assert.equal(ofertaSigueEnPie(p), true);
  assert.equal(ofertaSigueEnPie({ ...p, hoy: "2026-12-17", hora: "10:00" }), true);
  assert.equal(ofertaSigueEnPie({ ...p, hoy: "2026-12-17", hora: "12:30" }), false);
  assert.equal(ofertaSigueEnPie({ ...p, hoy: "2026-12-18", hora: "08:00" }), false);
  assert.equal(ofertaSigueEnPie({ ...p, horaDelDia: null }), false, "el profesor no puede");
});
