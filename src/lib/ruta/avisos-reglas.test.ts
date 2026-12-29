import { test } from "node:test";
import assert from "node:assert/strict";
import { indexarLinea } from "../operativo/rutas-gps-reglas";
import type { Coord } from "../operativo/rutas-kml-reglas";
import { tramoDeLinea } from "./avance-reglas";
import { finDeTramo, formatoDeAudio, pasadasEnClic, textoDeVoz, validarAviso, type EntradaAviso } from "./avisos-reglas";

const LAT0 = 10.95;
const LON0 = -74.8;
const mLat = 1 / 110_574;
const mLon = 1 / (111_320 * Math.cos((LAT0 * Math.PI) / 180));
const en = (este: number, norte: number): Coord => [LON0 + este * mLon, LAT0 + norte * mLat];
/** La misma ruta de marcacion-reglas.test: 6 km, la calle del norte se recorre de ida (1.000–3.000) y de vuelta (3.000–5.000). */
const linea = indexarLinea([en(0, 0), en(0, 1000), en(1000, 1000), en(2000, 1000), en(1000, 1000), en(0, 1000), en(0, 0)]);
const cerca = (a: number, b: number) => assert.ok(Math.abs(a - b) <= Math.max(8, Math.abs(b) * 0.006), `${a} no está cerca de ${b}`);

const base: EntradaAviso = {
  tipo: "peligro", icono: "arroyo", texto: "  Cuidado,   arroyo ", vozModo: "igual", vozTexto: null, soloConLluvia: true,
  metrosAntes: 150, repetirCadaM: null, estado: "publicado", anclas: [{ avanceM: 1500, avanceFinM: null }],
};
const error = (e: Partial<EntradaAviso>, hayAudio = false) => {
  const r = validarAviso({ ...base, ...e }, 6000, hayAudio);
  return r.ok ? null : r.error;
};

test("un aviso sencillo pasa y el texto queda limpio", () => {
  const r = validarAviso(base, 6000, false);
  assert.ok(r.ok);
  assert.equal(r.aviso.texto, "Cuidado, arroyo");
  assert.equal(r.aviso.soloConLluvia, true);
});

test("el texto no puede pasar de 35 letras ni faltar", () => {
  assert.match(error({ texto: "x".repeat(36) })!, /35 letras/);
  assert.match(error({ texto: "   " })!, /Escriba el texto/);
});

test("voz: otro texto exige el texto y grabada exige el audio", () => {
  assert.match(error({ vozModo: "otro", vozTexto: " " })!, /debe decir la voz/);
  assert.equal(error({ vozModo: "otro", vozTexto: "Despacio, aquí se forma un arroyo" }), null);
  assert.match(error({ vozModo: "grabada" })!, /Grabe o suba/);
  assert.equal(error({ vozModo: "grabada" }, true), null);
  assert.equal(error({ vozModo: "ninguna" }), null);
});

test("lo que lee la voz", () => {
  assert.equal(textoDeVoz({ texto: "A", vozModo: "igual", vozTexto: "B" }), "A");
  assert.equal(textoDeVoz({ texto: "A", vozModo: "otro", vozTexto: "B" }), "B");
  assert.equal(textoDeVoz({ texto: "A", vozModo: "grabada", vozTexto: null }), null);
  assert.equal(textoDeVoz({ texto: "A", vozModo: "ninguna", vozTexto: null }), null);
});

test("el aviso debe quedar sobre el trazado", () => {
  assert.match(error({ anclas: [] })!, /Marque en el mapa/);
  assert.match(error({ anclas: [{ avanceM: 7000, avanceFinM: null }] })!, /por fuera del trazado/);
});

test("tramo: termina adelante, va en una sola pasada y puede repetirse", () => {
  assert.match(error({ anclas: [{ avanceM: 1500, avanceFinM: 1505 }] })!, /más adelante/);
  assert.match(error({ anclas: [{ avanceM: 1500, avanceFinM: 1900 }, { avanceM: 4500, avanceFinM: null }] })!, /una sola pasada/);
  const r = validarAviso({ ...base, anclas: [{ avanceM: 1500, avanceFinM: 1900 }], repetirCadaM: 200 }, 6000, false);
  assert.ok(r.ok);
  assert.equal(r.aviso.repetirCadaM, 200);
  assert.match(error({ anclas: [{ avanceM: 1500, avanceFinM: 1900 }], repetirCadaM: 20 })!, /Repetir cada/);
});

test("en un punto no se guarda «repetir cada» y las pasadas quedan en orden", () => {
  const r = validarAviso({ ...base, repetirCadaM: 300, anclas: [{ avanceM: 4500, avanceFinM: null }, { avanceM: 1500, avanceFinM: null }] }, 6000, false);
  assert.ok(r.ok);
  assert.equal(r.aviso.repetirCadaM, null);
  assert.deepEqual(r.aviso.anclas.map((a) => a.avanceM), [1500, 4500]);
});

test("un clic en la calle de ida y vuelta da las dos pasadas; lejos, ninguna", () => {
  const p = pasadasEnClic(linea, en(500, 1010));
  assert.equal(p.length, 2);
  cerca(p[0], 1500);
  cerca(p[1], 4500);
  assert.equal(pasadasEnClic(linea, en(500, 1300)).length, 0);
  // La calle de la terminal también se recorre dos veces (al salir y al volver).
  assert.equal(pasadasEnClic(linea, en(10, 500)).length, 2);
});

test("el fin de un tramo es la primera pasada adelante del inicio", () => {
  cerca(finDeTramo(linea, 1500, en(900, 1000))!.avanceFinM!, 1900);
  // Empezando en la vuelta (4.100), vale la pasada de vuelta (4.500), no la de ida (1.500).
  cerca(finDeTramo(linea, 4100, en(500, 1000))!.avanceFinM!, 4500);
  // Clic «atrás» del inicio: el tramo se voltea en la misma pasada, no salta a la otra.
  const alReves = finDeTramo(linea, 4800, en(500, 1000))!;
  cerca(alReves.avanceM, 4500);
  assert.equal(alReves.avanceFinM, 4800);
  // En la ida, un clic atrás (1.200) con inicio en 1.500 no se va a la vuelta (4.800).
  const ida = finDeTramo(linea, 1500, en(200, 1000))!;
  cerca(ida.avanceM, 1200);
  assert.equal(ida.avanceFinM, 1500);
});

test("el pedazo de trazado de un tramo empieza y termina donde es", () => {
  const t = tramoDeLinea(linea, 500, 1500);
  assert.equal(t.length, 3);
  cerca((t[0][1] - LAT0) / mLat, 500);
  cerca((t[2][0] - LON0) / mLon, 500);
  assert.equal(tramoDeLinea(linea, 1200, 1400).length, 2);
});

test("formato del audio por sus primeros bytes", () => {
  const bytes = (...n: number[]) => new Uint8Array([...n, ...new Array(16).fill(0)]);
  assert.equal(formatoDeAudio(bytes(0x1a, 0x45, 0xdf, 0xa3))?.ext, "webm");
  assert.equal(formatoDeAudio(bytes(0x4f, 0x67, 0x67, 0x53))?.ext, "ogg");
  assert.equal(formatoDeAudio(bytes(0, 0, 0, 0x20, 0x66, 0x74, 0x79, 0x70))?.ext, "m4a");
  assert.equal(formatoDeAudio(bytes(0x49, 0x44, 0x33))?.ext, "mp3");
  assert.equal(formatoDeAudio(bytes(0xff, 0xfb, 0x90))?.ext, "mp3");
  assert.equal(formatoDeAudio(bytes(0x52, 0x49, 0x46, 0x46)), null); // WAV: se convierte antes en el navegador
  assert.equal(formatoDeAudio(new Uint8Array(4)), null);
});
