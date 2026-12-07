import { test } from "node:test";
import assert from "node:assert/strict";
import { decidirRetomar, type ChatParaRetomar } from "./retomar";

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
