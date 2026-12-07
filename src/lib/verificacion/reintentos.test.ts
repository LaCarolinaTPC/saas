import { test } from "node:test";
import assert from "node:assert/strict";
import { porQueNoConsultarRnmc, quedaTiempo, tocaReintentar } from "./reintentos";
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
