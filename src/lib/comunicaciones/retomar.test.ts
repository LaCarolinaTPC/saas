import { test } from "node:test";
import assert from "node:assert/strict";
import { debeRetomarSolo, decidirRetomar, horasRetomarSolo, primeroSinRespuesta, type ChatParaRetomar, type ChatSinAtender } from "./retomar";

const AHORA = new Date("2026-12-07T19:15:00Z");
const hace = (h: number) => new Date(AHORA.getTime() - h * 3_600_000).toISOString();
const chat = (c: Partial<ChatParaRetomar> = {}): ChatParaRetomar => ({
  ultimo: { direccion: "entrante", at: hace(1), fallido: false },
  ultimoEntranteAt: hace(1),
  cerrada: false,
  esLaboratorio: false,
  desistio: false,
  buscaTrabajo: true,
  proceso: null,
  hojaVidaRecibida: false,
  paso: 0,
  pausadaPorLaIa: false,
  ...c,
});
const nuestro = (h: number, fallido = false) => ({ direccion: "saliente" as const, at: hace(h), fallido });
const proceso = (estado: string) => ({ estado, nombre: estado });

test("caso Ecf: escribió el sábado, la reactivan el lunes → mensaje de reactivación que invita a preguntar", () => {
  const escrito = "2026-12-05T13:36:36Z";
  const a = decidirRetomar(chat({ ultimo: { direccion: "entrante", at: escrito, fallido: false }, ultimoEntranteAt: escrito }), AHORA);
  assert.deepEqual(a, { tipo: "plantilla", claves: ["reactivacion_2", "reactivacion_1"] });
});

test("ventana abierta: contesta lo pendiente, incluso si el proceso terminó o dijo que no seguía", () => {
  assert.equal(decidirRetomar(chat(), AHORA).tipo, "responder");
  assert.equal(decidirRetomar(chat({ desistio: true, proceso: proceso("cierre") }), AHORA).tipo, "responder");
});

test("ventana abierta y lo último es nuestro: retoma sin esperar a que escriba", () => {
  assert.equal(decidirRetomar(chat({ ultimo: nuestro(5), ultimoEntranteAt: hace(6) }), AHORA).tipo, "retomar");
  // La IA se acababa de despedir al pasar el chat a una persona.
  assert.equal(decidirRetomar(chat({ ultimo: nuestro(0.1), pausadaPorLaIa: true }), AHORA).tipo, "retomar");
  // Recién le escribió alguien del equipo: no se le escribe encima.
  assert.equal(decidirRetomar(chat({ ultimo: nuestro(0.1) }), AHORA).tipo, "nada");
  // Pero si ese mensaje no salió, sí.
  assert.equal(decidirRetomar(chat({ ultimo: nuestro(0.1, true) }), AHORA).tipo, "retomar");
});

test("ventana cerrada: la plantilla según lo que ya pasó", () => {
  const viejo = { ultimo: nuestro(50), ultimoEntranteAt: hace(51) };
  assert.deepEqual(decidirRetomar(chat(viejo), AHORA), { tipo: "plantilla", claves: ["reactivacion_1", "reactivacion_2"] });
  assert.deepEqual(decidirRetomar(chat({ ...viejo, paso: 1 }), AHORA), { tipo: "plantilla", claves: ["reactivacion_2", "reactivacion_1"] });
  // «Solo nos falta tu hoja de vida» nunca a quien ya la envió.
  assert.deepEqual(decidirRetomar(chat({ ...viejo, hojaVidaRecibida: true }), AHORA), { tipo: "plantilla", claves: ["reactivacion_2"] });
  assert.equal(decidirRetomar(chat({ ...viejo, proceso: proceso("pendiente") }), AHORA).tipo, "plantilla");
  // Ni a quien le falta algo más (15-dic-2026).
  assert.deepEqual(decidirRetomar(chat({ ...viejo, soloFaltaHoja: false }), AHORA), { tipo: "plantilla", claves: ["reactivacion_2"] });
});

test("ventana cerrada en «Antecedentes»: pide la hoja de vida solo si es lo único que falta", () => {
  const c = { ultimo: nuestro(50), ultimoEntranteAt: hace(51), proceso: proceso("antecedentes"), soloFaltaHoja: true, antecedentesPermiten: true };
  assert.deepEqual(decidirRetomar(chat({ ...c, paso: 4 }), AHORA), { tipo: "plantilla", claves: ["reactivacion_1", "reactivacion_2"] });
  assert.equal(decidirRetomar(chat({ ...c, antecedentesPermiten: false }), AHORA).tipo, "nada");
  assert.equal(decidirRetomar(chat({ ...c, hojaVidaRecibida: true }), AHORA).tipo, "nada");
  assert.equal(decidirRetomar(chat({ ...c, soloFaltaHoja: false }), AHORA).tipo, "nada");
  assert.equal(decidirRetomar(chat({ ...c, noCumple: "edad" }), AHORA).tipo, "nada");
});

test("ventana cerrada: pausar y reactivar no repite el mensaje el mismo día", () => {
  assert.equal(decidirRetomar(chat({ ultimo: nuestro(1), ultimoEntranteAt: hace(54) }), AHORA).tipo, "nada");
  assert.equal(decidirRetomar(chat({ ultimo: nuestro(1, true), ultimoEntranteAt: hace(54) }), AHORA).tipo, "plantilla");
});

test("no le escribe a quien no corresponde, y dice por qué", () => {
  const viejo = { ultimo: nuestro(50), ultimoEntranteAt: hace(51) };
  const casos: [Partial<ChatParaRetomar>, RegExp][] = [
    [{ esLaboratorio: true }, /laboratorio/],
    [{ ultimo: null, ultimoEntranteAt: null }, /no tiene mensajes/],
    [{ ...viejo, cerrada: true }, /cerrado/],
    [{ ...viejo, desistio: true }, /no sigue/],
    [{ ...viejo, buscaTrabajo: false }, /no busca trabajo/],
    [{ ...viejo, proceso: proceso("contratado") }, /contratado/],
    [{ ...viejo, proceso: proceso("cierre") }, /cierre/],
    [{ ...viejo, proceso: proceso("citado") }, /citado.*Plantilla/],
  ];
  for (const [c, texto] of casos) {
    const a = decidirRetomar(chat(c), AHORA);
    assert.equal(a.tipo, "nada");
    assert.match(a.tipo === "nada" ? a.aviso : "", texto);
  }
});

// ── La IA retoma sola (9-dic-2026) ──
const sinAtender = (c: Partial<ChatSinAtender> = {}): ChatSinAtender => ({
  motivoPausa: "agente",
  pausadoAt: hace(24 * 20),
  cerrada: false,
  esperandoDesde: hace(21),
  ...c,
});

test("retoma sola: la IA pasó el chat, volvió a escribir y nadie le contestó en las horas del ajuste", () => {
  assert.equal(debeRetomarSolo(sinAtender(), AHORA, 20), true);
  assert.equal(debeRetomarSolo(sinAtender({ motivoPausa: "solicitud" }), AHORA, 20), true);
  // Todavía no se cumplen las horas.
  assert.equal(debeRetomarSolo(sinAtender({ esperandoDesde: hace(19) }), AHORA, 20), false);
});

test("retoma sola: no toca lo pausado a propósito, lo cerrado, lo ya respondido ni con el ajuste en 0", () => {
  assert.equal(debeRetomarSolo(sinAtender({ motivoPausa: "manual" }), AHORA, 20), false);
  assert.equal(debeRetomarSolo(sinAtender({ motivoPausa: null }), AHORA, 20), false);
  assert.equal(debeRetomarSolo(sinAtender({ cerrada: true }), AHORA, 20), false);
  assert.equal(debeRetomarSolo(sinAtender({ esperandoDesde: null }), AHORA, 20), false);
  assert.equal(debeRetomarSolo(sinAtender(), AHORA, 0), false);
  // Lo que escribió antes de la pausa ya lo vio la IA (fue lo que la hizo pasar el chat).
  assert.equal(debeRetomarSolo(sinAtender({ pausadoAt: hace(10), esperandoDesde: hace(30) }), AHORA, 20), false);
});

test("primeroSinRespuesta: el primer mensaje de la persona después de nuestra última respuesta", () => {
  const ent = (h: number) => ({ direccion: "entrante" as const, at: hace(h), fallido: false });
  assert.equal(primeroSinRespuesta([ent(50), nuestro(49), ent(30), ent(29)]), hace(30));
  assert.equal(primeroSinRespuesta([ent(50), nuestro(49)]), null);
  // Un envío nuestro que falló no es respuesta.
  assert.equal(primeroSinRespuesta([ent(50), nuestro(49, true), ent(30)]), hace(50));
  assert.equal(primeroSinRespuesta([]), null);
});

test("horasRetomarSolo: 20 por defecto, 0 apaga, tope de 23 (después la ventana ya cerró)", () => {
  assert.equal(horasRetomarSolo(undefined), 20);
  assert.equal(horasRetomarSolo("x"), 20);
  assert.equal(horasRetomarSolo(0), 0);
  assert.equal(horasRetomarSolo("6"), 6);
  assert.equal(horasRetomarSolo(500), 23);
});

test("no le escribe por su cuenta a un conductor activo, pero sí le contesta si escribió con la ventana abierta", () => {
  const escrito = hace(53);
  assert.equal(decidirRetomar(chat({ conductorActivo: true, ultimo: { direccion: "entrante", at: escrito, fallido: false }, ultimoEntranteAt: escrito }), AHORA).tipo, "nada");
  assert.equal(decidirRetomar(chat({ conductorActivo: true }), AHORA).tipo, "responder");
});

test("a quien no cumple un requisito no se le manda la plantilla, pero sí se le contesta con la ventana abierta", () => {
  const escrito = hace(53);
  const a = decidirRetomar(chat({ noCumple: "edad", ultimo: { direccion: "entrante", at: escrito, fallido: false }, ultimoEntranteAt: escrito }), AHORA);
  assert.equal(a.tipo, "nada");
  assert.match(a.tipo === "nada" ? a.aviso : "", /edad/);
  assert.equal(decidirRetomar(chat({ noCumple: "edad" }), AHORA).tipo, "responder");
});
