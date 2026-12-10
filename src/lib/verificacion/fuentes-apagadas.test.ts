import { test } from "node:test";
import assert from "node:assert/strict";
import { leerFuentesApagadas } from "./fuentes-apagadas";
import { fuenteFrenada, respondioDesde } from "./fuentes-apagadas-freno";
import { evaluarAntecedentes, REGLAS_POR_DEFECTO } from "@/lib/seleccion/antecedentes";
import { evaluarCroma } from "@/lib/estado-servicios";

const ahora = Date.parse("2026-12-10T15:00:00Z");
const hace = (min: number) => new Date(ahora - min * 60_000).toISOString();
const caida = (min: number) => ({ estado: "error", error: "Croma no respondió (502): procuraduria_upstream temporarily unavailable", created_at: hace(min) });
const bien = (min: number) => ({ estado: "ok", error: null, created_at: hace(min) });

test("fuentes apagadas: se lee solo lo conocido y con fecha", () => {
  assert.deepEqual(leerFuentesApagadas(null), {});
  assert.deepEqual(leerFuentesApagadas([]), {});
  assert.deepEqual(leerFuentesApagadas({ procuraduria: { desde: hace(5), por: "gh@x" }, otra: { desde: hace(1) }, rnmc: { desde: "no" }, runt: "sí" }), {
    procuraduria: { desde: hace(5), por: "gh@x" },
  });
});

test("freno de la cola: se prueba con uno y, si falla, no se sigue por 30 minutos", () => {
  // Sin consultas o la última respondió: se consulta.
  assert.equal(fuenteFrenada([], ahora), false);
  assert.equal(fuenteFrenada([bien(1), caida(2)], ahora), false);
  // Un solo fallo (puede ser pasajero): todavía se prueba con otro.
  assert.equal(fuenteFrenada([caida(1), bien(3)], ahora), false);
  // Dos fallos seguidos, el último hace menos de 30 min: frenada.
  assert.equal(fuenteFrenada([caida(1), caida(4)], ahora), true);
  // Pasados los 30 min se deja probar una; si vuelve a fallar, frenada otra vez.
  assert.equal(fuenteFrenada([caida(31), caida(61)], ahora), false);
  assert.equal(fuenteFrenada([caida(0), caida(31), caida(61)], ahora), true);
  // Un error del dato (la fecha no coincide) no dice nada de la fuente.
  const fecha = { estado: "error", error: "La fecha de expedición no coincide (2010-01-01)", created_at: hace(1) };
  assert.equal(fuenteFrenada([fecha, caida(2), bien(3)], ahora), false);
  assert.equal(fuenteFrenada([fecha, caida(2), caida(3)], ahora), true);
});

test("una apagada se enciende sola cuando responde después de apagarla", () => {
  assert.equal(respondioDesde([caida(1), bien(90)], hace(60)), false);
  assert.equal(respondioDesde([bien(1), caida(20)], hace(60)), true);
  assert.equal(respondioDesde([{ estado: "hallazgo", error: null, created_at: hace(1) }], hace(60)), true);
});

test("antecedentes: una fuente apagada no se espera, aunque la regla diga «espera»", () => {
  const tres = [
    { fuente: "policia", estado: "ok", resultado: { has_records: false } },
    { fuente: "contraloria", estado: "ok", resultado: { is_fiscal_responsible: false } },
    { fuente: "rnmc", estado: "ok", resultado: { found: true, full_name: "ANA PEREZ", has_pending_measures: false } },
    { fuente: "procuraduria", estado: "error", resultado: null, error: "502" },
  ];
  const reglas = { ...REGLAS_POR_DEFECTO, procuraduriaSinRespuesta: "espera" as const };
  assert.equal(evaluarAntecedentes(tres, { reglas }).veredicto, "pendiente");
  const ev = evaluarAntecedentes(tres, { reglas, apagadas: ["procuraduria"] });
  assert.equal(ev.resultado, "limpio");
  assert.deepEqual(ev.faltan, ["procuraduria"]);
  assert.deepEqual(ev.apagadas, ["procuraduria"]);
  // Con «revisión», apagada tampoco va a una persona: pasa con la observación.
  const ev2 = evaluarAntecedentes(tres, { reglas: { ...reglas, procuraduriaSinRespuesta: "revision" }, apagadas: ["procuraduria"] });
  assert.equal(ev2.veredicto, "limpio");
  // Si responde con anotación mientras está apagada, la anotación cuenta.
  const conAnotacion = [...tres.slice(0, 3), { fuente: "procuraduria", estado: "ok", resultado: { found: true, has_records: true } }];
  assert.equal(evaluarAntecedentes(conAnotacion, { reglas, apagadas: ["procuraduria"] }).resultado, "hallazgo");
});

test("estado: la fuente apagada queda en pausa y no tumba a Croma", () => {
  const d = new Date(ahora);
  const filas = [
    ...[1, 2, 3, 4, 5, 6].map((m) => ({ fuente: "procuraduria", ok: false, at: hace(m), error: "502" })),
    ...[1, 2].map((m) => ({ fuente: "policia", ok: true, at: hace(m) })),
  ];
  assert.equal(evaluarCroma(filas, d).resumen.nivel, "fallando");
  const c = evaluarCroma(filas, d, new Set(["procuraduria"]));
  assert.equal(c.resumen.nivel, "ok");
  const p = c.partes.find((x) => x.id === "procuraduria");
  assert.equal(p?.nivel, "pausado");
  assert.equal(p?.apagada, true);
});
