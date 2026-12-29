import { test } from "node:test";
import assert from "node:assert/strict";
import { esperasFuente, minutosQuePide, pasoFuente, porQueNoConsultarRnmc, quedaTiempo, tocaReintentar } from "./reintentos";
import { errorDeCroma } from "./proveedores";

const ahora = Date.parse("2026-12-07T20:00:00Z");
const hace = (min: number, fuente = "rnmc") => ({ fuente, created_at: new Date(ahora - min * 60_000).toISOString() });

const FECHA = "2015-04-13";
const fila = (estado: string, error: string | null = null, resultado: unknown = null) => ({ estado, error, resultado });

test("RNMC: si ya respondió o se revisó a mano no se vuelve a consultar, aunque un reintento posterior fallara", () => {
  assert.equal(porQueNoConsultarRnmc([fila("ok")], FECHA), "respondio");
  assert.equal(porQueNoConsultarRnmc([fila("error", "timeout"), fila("ok")], FECHA), "respondio");
  assert.equal(porQueNoConsultarRnmc([fila("pendiente")], FECHA), "en_curso");
});

test("RNMC: se consulta la primera vez y cuando falló Croma", () => {
  assert.equal(porQueNoConsultarRnmc([], FECHA), null);
  assert.equal(porQueNoConsultarRnmc([fila("error", "The operation was aborted due to timeout")], FECHA), null);
  assert.equal(porQueNoConsultarRnmc([fila("error", "Reemplazada por la revisión manual.")], FECHA), null);
  assert.equal(porQueNoConsultarRnmc([], null), "sin_fecha");
});

test("RNMC: fecha rechazada o sin el nombre, solo con otra fecha", () => {
  const rechazo = [fila("error", `La fecha de expedición ${FECHA} no coincide con la cédula según el RNMC.`)];
  assert.equal(porQueNoConsultarRnmc(rechazo, FECHA), "fecha_rechazada");
  assert.equal(porQueNoConsultarRnmc(rechazo, "2016-01-01"), null);
  const sinNombre = [fila("error", "El RNMC respondió sin el nombre de la persona y…", { fecha_expedicion_consultada: FECHA })];
  assert.equal(porQueNoConsultarRnmc(sinNombre, FECHA), "sin_nombre");
  assert.equal(porQueNoConsultarRnmc(sinNombre, "2016-01-01"), null);
});

test("sin créditos en Croma cuenta como falla de Croma (freno y portal de la Policía)", () => {
  assert.equal(errorDeCroma("Your plan has no credits left for this period. Upgrade at https://platform.usecroma.com/billing?ref=plan_limit or wait until 2026-12-13T20:24:44.313Z."), true);
  assert.equal(errorDeCroma("Croma rechazó la clave (CROMA_API_KEY)."), true);
  assert.equal(errorDeCroma("fetch failed"), true);
  assert.equal(errorDeCroma(`La fecha de expedición ${FECHA} no coincide con la cédula según el RNMC.`), false);
  assert.equal(errorDeCroma(null), false);
});

test("el cron deja de lanzar consultas cuando se acaba su tiempo", () => {
  assert.equal(quedaTiempo(undefined, 5), true);
  assert.equal(quedaTiempo(10, 5), true);
  assert.equal(quedaTiempo(10, 10), false);
});

test("sin fallas se consulta; con una reciente se espera media hora", () => {
  assert.equal(tocaReintentar([], 8, ahora), true);
  assert.equal(tocaReintentar([hace(10)], 8, ahora), false);
  assert.equal(tocaReintentar([hace(31)], 8, ahora), true);
});

test("las cuatro fuentes caídas cuentan como un intento, no como cuatro", () => {
  const dos = [31, 62].flatMap((m) => ["policia", "procuraduria", "contraloria", "rnmc"].map((f) => hace(m, f)));
  assert.equal(dos.length, 8);
  assert.equal(tocaReintentar(dos, 8, ahora), true);
});

test("después del máximo se sigue intentando, cada tres horas", () => {
  const ocho = (ultima: number) => Array.from({ length: 8 }, (_, i) => hace(ultima + i * 31));
  assert.equal(tocaReintentar(ocho(31), 8, ahora), false);
  assert.equal(tocaReintentar(ocho(181), 8, ahora), true);
});

test("Procuraduría y Contraloría: 15 minutos, 1 hora, 4 horas y después a una persona", () => {
  const f = (...min: number[]) => min.map((m) => ({ ...hace(m, "procuraduria"), error: "fetch failed" }));
  assert.deepEqual(pasoFuente([], undefined, ahora), { consultar: true, agotada: false });
  assert.equal(pasoFuente(f(5), undefined, ahora).consultar, false, "escribió a los 5 minutos");
  assert.equal(pasoFuente(f(14), undefined, ahora).consultar, true, "la pasada del cron");
  assert.equal(pasoFuente(f(30, 45), undefined, ahora).consultar, false);
  assert.equal(pasoFuente(f(60, 75), undefined, ahora).consultar, true);
  assert.equal(pasoFuente(f(120, 180, 195), undefined, ahora).consultar, false);
  assert.deepEqual(pasoFuente(f(240, 300, 315), undefined, ahora), { consultar: true, agotada: false });
  assert.deepEqual(pasoFuente(f(60, 300, 360, 375), undefined, ahora), { consultar: false, agotada: true });
  assert.deepEqual(pasoFuente(f(720, 960, 1020, 1035), undefined, ahora), { consultar: true, agotada: true });
});

test("se respeta lo que pide Croma y lo que configure Gestión Humana", () => {
  assert.equal(minutosQuePide("Procuraduría is down. Try again in about 45 minute(s); retrying sooner will fail the same way."), 45);
  assert.equal(minutosQuePide("busy. Try again in 1 seconds."), 1);
  assert.equal(minutosQuePide("fetch failed"), null);
  const una = [{ ...hace(20, "procuraduria"), error: "Try again in about 45 minute(s)" }];
  assert.equal(pasoFuente(una, undefined, ahora).consultar, false);
  const e = esperasFuente([{ clave: "fuente_reintento1_minutos", valor: 5 }, { clave: "fuente_reintento3_minutos", valor: "xx" }]);
  assert.deepEqual(e, { minutos: [5, 60, 240], horasDespues: 12 });
  assert.equal(pasoFuente([hace(10, "contraloria")], e, ahora).consultar, true);
});
