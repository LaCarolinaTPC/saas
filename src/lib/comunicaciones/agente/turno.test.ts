import { test } from "node:test";
import assert from "node:assert/strict";
import { conEsteAlFinal, leTocaContestar, type MensajeTurno } from "./turno";

const at = (s: number) => new Date(Date.parse("2026-12-14T14:19:00.000Z") + s * 1000).toISOString();
const entra = (id: string, s: number): MensajeTurno => ({ id, direccion: "entrante", created_at: at(s), generado_por_ia: false, enviado_por: null });
const sale = (id: string, s: number, enviado_por = "Agente IA"): MensajeTurno => ({ id, direccion: "saliente", created_at: at(s), generado_por_ia: enviado_por === "Agente IA", enviado_por });

test("ráfaga: contesta solo el último que llegó", () => {
  const chat = [entra("a", 0), entra("b", 2)];
  assert.equal(leTocaContestar(chat, "a"), false);
  assert.equal(leTocaContestar(chat, "b"), true);
});

test("el caso real: el mensaje se cruzó con la respuesta de la IA al anterior", () => {
  // «No cuento con el dinero»: la respuesta se guardó 1,3 s antes que el mensaje.
  assert.equal(leTocaContestar([entra("a", 0), sale("r", 9), entra("b", 10.3)], "b"), true);
  // Entró mientras salía la respuesta: se guardó antes que ella, pero la IA no lo había leído.
  assert.equal(leTocaContestar([entra("a", 0), entra("b", 8.8), sale("r", 9)], "b"), true);
});

test("si ya contestó una persona o salió un aviso de Gestivo, la IA se calla", () => {
  assert.equal(leTocaContestar([entra("a", 0), sale("p", 3, "gh@x.co")], "a"), false);
  assert.equal(leTocaContestar([entra("a", 0), sale("s", 3, "Recordatorio")], "a"), false);
  // Un aviso que salió mientras la IA pensaba no le contestó; una persona, sí.
  assert.equal(leTocaContestar([entra("a", 0), sale("s", 3, "Recordatorio")], "a", { soloPersonas: true }), true);
  assert.equal(leTocaContestar([entra("a", 0), sale("p", 3, "gh@x.co")], "a", { soloPersonas: true }), false);
  // La persona escribió antes de que llegara este: no se lo contestó.
  assert.equal(leTocaContestar([sale("p", 3, "gh@x.co"), entra("a", 4)], "a"), true);
  assert.equal(leTocaContestar([entra("a", 0)], "otro"), false);
});

test("el mensaje que se contesta va al final del historial", () => {
  const ids = (h: { id: string }[]) => h.map((x) => x.id).join("");
  const h = [{ id: "a" }, { id: "b" }, { id: "r" }];
  assert.equal(ids(conEsteAlFinal(h, "b")), "arb");
  assert.equal(conEsteAlFinal(h, "r"), h);
  assert.equal(conEsteAlFinal(h, "x"), h);
});
