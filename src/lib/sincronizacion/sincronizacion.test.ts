import { test } from "node:test";
import assert from "node:assert/strict";
import type { CorridaGema } from "@/lib/gema/corridas";
import { sumarDias } from "@/lib/tesoreria/calendario-pago";
import { armarCorreo, decidirAviso, leerCorreos, leerEstadoAviso } from "./aviso";
import {
  corridaEsperada, diasTimbradas, leerPasos, momentoBiometrico, problemasDeBiometrico, problemasDeGema, problemasDeGps, problemasDeMgx,
  problemasDePasos, problemasDeRiesgo, problemasDeTimbradas, problemasDeTrm, type CorridaMgx, type EstadoTabla, type TablaMgx,
} from "./problemas";

const corrida = (iniciada_at: string, estado: CorridaGema["estado"] = "ok", origen: CorridaGema["origen"] = "cron", error: string | null = null): CorridaGema => ({
  id: 1, iniciada_at, terminada_at: null, origen, usuario_email: null, rango_desde: null, rango_hasta: null, estado, duracion_ms: null, resultados: null, error,
});
const tabla = (dataset: string, last_synced_date: string | null, status = "ok", error: string | null = null): EstadoTabla => ({ dataset, last_synced_date, last_run_at: null, status, error });
const claves = (ahora: string, corridas: CorridaGema[], tablas: EstadoTabla[]) => problemasDeGema({ ahora: new Date(ahora), corridas, tablas }).map((p) => p.clave);

test("la corrida esperada es la de hoy solo desde las 3:30 de Bogotá", () => {
  assert.equal(corridaEsperada(new Date("2026-12-15T08:40:00Z")).toISOString(), "2026-12-15T08:00:00.000Z");
  assert.equal(corridaEsperada(new Date("2026-12-15T08:20:00Z")).toISOString(), "2026-12-14T08:00:00.000Z");
  assert.equal(corridaEsperada(new Date("2026-12-15T03:00:00Z")).toISOString(), "2026-12-14T08:00:00.000Z");
});

test("todo al día: ningún problema, tampoco con la corrida parcial del día en curso", () => {
  assert.deepEqual(claves("2026-12-15T08:40:00Z", [corrida("2026-12-15T08:00:28Z")], [tabla("puntos_virtuales", "2026-12-15"), tabla("cierres", "2026-12-12")]), []);
  assert.deepEqual(
    claves("2026-12-15T20:40:00Z", [corrida("2026-12-15T15:00:00Z", "parcial", "manual"), corrida("2026-12-15T08:00:28Z")], [tabla("puntos_virtuales", "2026-12-15", "parcial", "x")]),
    []
  );
});

test("el caso real del 14-dic: corrida «ok» con el 12 y el 13 sin traer", () => {
  const p = problemasDeGema({
    ahora: new Date("2026-12-14T08:40:00Z"),
    corridas: [corrida("2026-12-14T08:00:28Z")],
    tablas: [tabla("puntos_virtuales", "2026-12-12")],
  });
  assert.deepEqual(p.map((x) => x.clave), ["gema:puntos_virtuales"]);
  assert.match(p[0].titulo, /del 12 de diciembre al 13 de diciembre \(2 días\)/);
});

test("la automática no corrió, salvo que alguien sincronizara a mano a esa hora", () => {
  const t = [tabla("puntos_virtuales", "2026-12-15")];
  assert.deepEqual(claves("2026-12-15T08:40:00Z", [corrida("2026-12-14T08:00:28Z")], t), ["gema:sin_corrida"]);
  assert.deepEqual(claves("2026-12-15T08:40:00Z", [corrida("2026-12-15T07:58:00Z", "ok", "manual")], t), []);
  // Sincronizar a mano más tarde trae los datos, pero la automática sigue sin correr.
  assert.deepEqual(claves("2026-12-15T14:40:00Z", [corrida("2026-12-15T13:00:00Z", "ok", "manual")], t), ["gema:sin_corrida"]);
});

test("corrida cortada, también si quedó «corriendo»; se resuelve con una buena después", () => {
  const t = [tabla("puntos_virtuales", "2026-12-15")];
  const cron = corrida("2026-12-15T08:00:28Z");
  assert.deepEqual(claves("2026-12-15T16:40:00Z", [corrida("2026-12-15T15:47:00Z", "abandonada", "manual"), cron], t), ["gema:corrida"]);
  assert.deepEqual(claves("2026-12-15T16:40:00Z", [corrida("2026-12-15T16:00:00Z", "corriendo", "manual"), cron], t), ["gema:corrida"]);
  // Una que está corriendo ahora no es un problema.
  assert.deepEqual(claves("2026-12-15T16:40:00Z", [corrida("2026-12-15T16:38:00Z", "corriendo", "manual"), cron], t), []);
  assert.deepEqual(claves("2026-12-15T16:40:00Z", [corrida("2026-12-15T16:00:00Z", "ok", "manual"), corrida("2026-12-15T15:47:00Z", "abandonada", "manual"), cron], t), []);
});

test("una tabla con error se avisa una sola vez, no también como corrida", () => {
  const c = [corrida("2026-12-15T08:00:28Z", "error", "cron", "abonos: falló")];
  assert.deepEqual(claves("2026-12-15T08:40:00Z", c, [tabla("abonos", null, "error", "falló"), tabla("puntos_virtuales", "2026-12-15")]), ["gema:tabla:abonos"]);
  // Puntos virtuales con error y días sin traer: un solo problema, con los días.
  assert.deepEqual(claves("2026-12-15T08:40:00Z", c, [tabla("puntos_virtuales", "2026-12-14", "error", "fetch failed")]), ["gema:puntos_virtuales"]);
  // Las que se refrescan al abrir su pantalla no avisan.
  assert.deepEqual(claves("2026-12-15T08:40:00Z", [corrida("2026-12-15T08:00:28Z")], [tabla("gps_ultimas_posiciones", null, "error", "x")]), []);
});

test("cuándo se escribe: algo nuevo, una vez al día y al resolverse", () => {
  const ahora = new Date("2026-12-15T08:40:00Z");
  const hace = (horas: number) => ({ claves: ["a"], desdeAt: "2026-12-14T08:40:00Z", avisoAt: new Date(ahora.getTime() - horas * 3_600_000).toISOString() });
  assert.equal(decidirAviso(null, [], ahora), null);
  assert.equal(decidirAviso(null, [{ clave: "a" }], ahora), "falla");
  assert.equal(decidirAviso(hace(1), [{ clave: "a" }], ahora), null);
  assert.equal(decidirAviso(hace(1), [{ clave: "a" }, { clave: "b" }], ahora), "falla");
  assert.equal(decidirAviso(hace(24), [{ clave: "a" }], ahora), "recordatorio");
  assert.equal(decidirAviso(hace(1), [], ahora), "resuelto");
  assert.equal(decidirAviso(leerEstadoAviso(""), [], ahora), null);
  assert.equal(leerEstadoAviso("{roto"), null);
});

test("correos: varios separadores, sin repetidos y señala los malos", () => {
  assert.deepEqual(leerCorreos("A@x.com, b@x.com;a@x.com\n c@y.co"), { correos: ["a@x.com", "b@x.com", "c@y.co"], malos: [] });
  assert.deepEqual(leerCorreos("a@x.com, sinarroba"), { correos: ["a@x.com"], malos: ["sinarroba"] });
  assert.deepEqual(leerCorreos("  "), { correos: [], malos: [] });
});

test("el correo dice qué pasó y qué hacer, y escapa el detalle", () => {
  const p = { sistema: "gema" as const, clave: "a", titulo: "Falló abonos", detalle: "Detalle técnico: <b>x</b>", queHacer: "Pulse Sincronizar." };
  const c = armarCorreo("falla", [p], { url: "https://g/x", desarrollo: false });
  assert.equal(c.asunto, "Gestivo · Sincronización: Falló abonos");
  assert.match(c.texto, /Qué hacer: Pulse Sincronizar\./);
  assert.ok(c.html.includes("&lt;b&gt;x") && !c.html.includes("<b>x</b>"));
  assert.match(armarCorreo("recordatorio", [p, p], { url: "u", desarrollo: true, desdeAt: "2026-12-14T08:40:00Z" }).asunto, /^\[Desarrollo\] \[Sigue pendiente\] .*2 problemas/);
});

test("las tablas del GPS no salen como problema de GEMA ni como corrida fallida", () => {
  assert.deepEqual(claves("2026-12-15T16:40:00Z", [corrida("2026-12-15T16:00:00Z", "error", "manual"), corrida("2026-12-15T08:00:28Z")], [tabla("gps_eventos", null, "error", "x")]), []);
});

test("lo que sigue a GEMA: sin registro no juzga, falló uno, o no alcanzó", () => {
  const ahora = new Date("2026-12-15T08:40:00Z");
  const buena = { ...corrida("2026-12-15T08:00:28Z"), terminada_at: "2026-12-15T08:04:00Z", resultados: [{ dataset: "abonos", rows: 1 }] } as CorridaGema;
  const de = (pasos: string | null, c = [buena]) => problemasDePasos({ ahora, corridas: c, pasos: leerPasos(pasos) }).map((p) => p.clave);
  assert.deepEqual(de(null), []);
  assert.deepEqual(de("{roto"), []);
  assert.deepEqual(de(JSON.stringify({ at: "2026-12-15T08:04:30Z", errores: {} })), []);
  assert.deepEqual(de(JSON.stringify({ at: "2026-12-15T08:04:30Z", errores: { padrino: "x" } })), ["pasos:padrino"]);
  assert.deepEqual(de(JSON.stringify({ at: "2026-12-14T08:04:30Z", errores: {} })), ["pasos:cortados"]);
  // Si GEMA falló entera, los pasos no debían correr: ya lo dice GEMA.
  assert.deepEqual(de(JSON.stringify({ at: "2026-12-14T08:04:30Z", errores: {} }), [corrida("2026-12-15T08:00:28Z", "error")]), []);
});

test("MGX: al día, no corrió, tabla con error, a medias y arreglada a mano", () => {
  const ahora = new Date("2026-12-15T10:40:00Z");
  const c = (iniciada_at: string, estado: CorridaMgx["estado"] = "ok", origen: CorridaMgx["origen"] = "cron", error: string | null = null): CorridaMgx => ({ iniciada_at, actualizada_at: iniciada_at, origen, estado, error });
  const t = (nombre: string, ultima_corrida_at: string, estado: TablaMgx["estado"] = "ok", activa = true): TablaMgx => ({ empresa: "emp0", tabla: nombre, activa, estado, ultima_corrida_at, error: estado === "error" ? "falló" : null });
  const de = (corridas: CorridaMgx[], tablas: TablaMgx[]) => problemasDeMgx({ ahora, corridas, tablas }).map((p) => p.clave);
  const hoy = "2026-12-15T10:01:00Z", ayer = "2026-12-14T10:01:00Z", cron = c("2026-12-15T10:00:20Z");
  assert.deepEqual(de([cron], [t("a", hoy), t("vieja", "2026-11-01T10:00:00Z", "error", false)]), []);
  assert.deepEqual(de([c("2026-12-14T10:00:20Z")], [t("a", ayer)]), ["mgx:sin_corrida"]);
  assert.deepEqual(de([{ ...cron, estado: "error" }], [t("a", hoy), t("b", hoy, "error")]), ["mgx:tablas"]);
  // Se cayó la conexión: la corrida quedó en error y las demás tablas siguen en ayer.
  assert.deepEqual(de([{ ...cron, estado: "error", error: "ECONNRESET" }], [t("a", hoy), t("b", ayer)]), ["mgx:atrasadas"]);
  // Una persona la terminó después.
  assert.deepEqual(de([c("2026-12-15T10:35:00Z", "ok", "manual"), { ...cron, estado: "error" }], [t("a", hoy), t("b", "2026-12-15T10:36:00Z")]), []);
  // Una a mano en curso: la tabla a medias no es un problema.
  assert.deepEqual(de([c("2026-12-15T10:38:00Z", "corriendo", "manual"), cron], [t("a", hoy, "corriendo")]), []);
  assert.deepEqual(de([c("2026-12-15T10:10:00Z", "corriendo", "manual"), cron], [t("a", hoy, "pendiente")]), ["mgx:atrasadas"]);
});

test("GPS: al día, no corrió, con error y corriendo sin avanzar", () => {
  const ahora = new Date("2026-12-15T11:40:00Z");
  const g = (dataset: string, last_run_at: string, last_synced_date: string, status = "ok"): EstadoTabla => ({ dataset, last_run_at, last_synced_date, status, error: null });
  const de = (...tablas: EstadoTabla[]) => problemasDeGps({ ahora, tablas }).map((p) => p.clave);
  const hoy = "2026-12-15T11:00:40Z";
  assert.deepEqual(de(g("gps_kilometraje", hoy, "2026-12-14"), g("gps_eventos", hoy, "2026-12-15"), g("gps_eventos_historico", "2026-11-01T00:00:00Z", "2026-01-01")), []);
  assert.deepEqual(de(g("gps_kilometraje", "2026-12-14T11:00:40Z", "2026-12-13"), g("gps_eventos", hoy, "2026-12-15")), ["gps:sin_corrida"]);
  assert.deepEqual(de(g("gps_eventos", hoy, "2026-12-15", "error")), ["gps:gps_eventos"]);
  assert.deepEqual(de(g("gps_bloqueos", hoy, "2026-12-11")), ["gps:gps_bloqueos"]);
});

test("riesgo y timbradas: no corrió, falló y quedó a medias", () => {
  const ahora = new Date("2026-12-15T10:00:00Z");
  const r = (ejecutada_at: string, estado = "ok") => ({ ejecutada_at, estado, error: null });
  const riesgo = (...corridas: ReturnType<typeof r>[]) => problemasDeRiesgo({ ahora, corridas }).map((p) => p.clave);
  assert.deepEqual(riesgo(r("2026-12-15T09:00:10Z")), []);
  assert.deepEqual(riesgo(r("2026-12-14T09:00:10Z")), ["riesgo:sin_corrida"]);
  assert.deepEqual(riesgo(r("2026-12-15T09:00:10Z", "error"), r("2026-12-14T09:00:10Z")), ["riesgo:error"]);
  assert.deepEqual(riesgo(r("2026-12-15T09:50:00Z"), r("2026-12-15T09:00:10Z", "error")), []);

  const dias = diasTimbradas(ahora);
  assert.equal(dias.length, 10);
  assert.deepEqual([dias[0], dias[9]], ["2026-12-05", "2026-12-14"]);
  const foto = (f: string, calculado_at = "2026-12-15T09:30:20Z") => ({ fecha_viaje: f, calculado_at });
  const timbradas = (fotos: ReturnType<typeof foto>[]) => problemasDeTimbradas({ ahora, fotos }).map((p) => p.clave);
  assert.deepEqual(timbradas(dias.map((f) => foto(f))), []);
  assert.deepEqual(timbradas(dias.slice(0, 9).map((f) => foto(f, "2026-12-14T09:30:20Z"))), ["timbradas:sin_corrida"]);
  assert.deepEqual(timbradas(dias.slice(0, 9).map((f) => foto(f))), ["timbradas:dias"]);
});

test("biométrico: no avisa de noche, domingo ni festivo; sí en horario laboral", () => {
  const m = (iso: string) => momentoBiometrico(new Date(iso)).toISOString();
  assert.equal(m("2026-12-15T15:00:00Z"), "2026-12-15T15:00:00.000Z"); // martes 10 a. m.
  assert.equal(m("2026-12-15T13:00:00Z"), "2026-12-15T01:00:00.000Z"); // martes 8 a. m. → lunes 8 p. m.
  assert.equal(m("2026-12-14T03:00:00Z"), "2026-12-13T01:00:00.000Z"); // domingo 10 p. m. → sábado 8 p. m.
  assert.equal(m("2026-11-17T13:00:00Z"), "2026-11-15T01:00:00.000Z"); // martes tras lunes festivo → sábado

  const de = (ahora: string, recibido_at: string, huella = recibido_at, error: string | null = null) =>
    problemasDeBiometrico({ ahora: new Date(ahora), envio: { recibido_at, error, agente: "LCPC07 (equipo)" }, ultimaHuellaAt: huella }).map((p) => p.clave);
  // Casos reales: PC apagado del 15-nov 11 p. m. al 17-nov 7:48 a. m. (festivo) y la noche del 13-nov.
  assert.deepEqual(de("2026-11-17T12:40:00Z", "2026-11-16T04:00:00Z"), []);
  assert.deepEqual(de("2026-11-14T13:00:00Z", "2026-11-14T01:42:00Z"), []);
  assert.deepEqual(de("2026-12-15T16:00:00Z", "2026-12-15T01:00:00Z"), ["biometrico:sin_envios"]);
  // Sigue abierto por la noche y el domingo, hasta que vuelva a enviar.
  assert.deepEqual(de("2026-12-20T16:00:00Z", "2026-12-19T15:00:00Z"), ["biometrico:sin_envios"]);
  assert.deepEqual(de("2026-12-15T16:00:00Z", "2026-12-15T15:58:00Z", "2026-12-14T10:00:00Z"), ["biometrico:sin_huellas"]);
  assert.deepEqual(de("2026-12-15T16:00:00Z", "2026-12-15T15:58:00Z", undefined, "x"), ["biometrico:error"]);
  assert.deepEqual(problemasDeBiometrico({ ahora: new Date(), envio: null, ultimaHuellaAt: null }), []);
});

test("TRM: aguanta un puente y calla si está apagada", () => {
  const ahora = new Date("2026-12-15T14:00:00Z");
  const de = (ultima: string | null, automatica = true) => problemasDeTrm({ ahora, automatica, ultima }).length;
  assert.equal(de(sumarDias("2026-12-15", -5)), 0);
  assert.equal(de("2026-12-08"), 1);
  assert.equal(de("2026-12-08", false), 0);
  assert.equal(de(null), 0);
});
