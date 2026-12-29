import { test } from "node:test";
import assert from "node:assert/strict";
import { indexarLinea } from "../operativo/rutas-gps-reglas";
import type { Coord } from "../operativo/rutas-kml-reglas";
import { asignarCalles, calleDeOsm, limitesDeTramos, type CalleOsm } from "./calles-reglas";
import { proponerGiros } from "./giros-reglas";
import { proponerAvisos, zonasEscolares, type SitioOsm } from "./peligros-reglas";

const LAT0 = 10.95;
const LON0 = -74.8;
const mLat = 1 / 110_574;
const mLon = 1 / (111_320 * Math.cos((LAT0 * Math.PI) / 180));
const en = (este: number, norte: number): Coord => [LON0 + este * mLon, LAT0 + norte * mLat];
const XY = (v: [number, number][]) => v.map(([e, n]) => en(e, n));

let sig = 1;
/** El nodo sale de la coordenada: dos calles con el mismo punto se cruzan. */
const calle = (nombre: string | null, puntos: [number, number][], extra: Partial<CalleOsm> = {}): CalleOsm => ({
  id: sig++, nodos: puntos.map(([e, n]) => (e + 5000) * 100_000 + n + 5000), linea: XY(puntos), nombre, clase: "secondary",
  sentido: 0, maxKph: null, carriles: null, anchoM: null, puente: false, glorieta: false, ...extra,
});

// Calle 30 de oeste a este; Carrera 8 de sur a norte; se cruzan en (1000, 0).
const c30 = calle("Calle 30", [[0, 0], [1000, 0], [2000, 0]], { maxKph: 60 });
const k8 = calle("Carrera 8", [[1000, -500], [1000, 0], [1000, 1000]], { clase: "residential" });
const ruta = indexarLinea(XY([[0, 3], [1000, 3], [1000, 1000]]));

test("asigna la calle de cada parte y propone un solo giro, con la calle a la que entra", () => {
  const tramos = asignarCalles(ruta, [c30, k8]);
  assert.deepEqual(tramos.map((t) => t.calle?.nombre), ["Calle 30", "Carrera 8"]);
  const g = proponerGiros(ruta, tramos, [c30, k8]);
  assert.equal(g.length, 1);
  assert.equal(g[0].maniobra, "izquierda");
  assert.equal(g[0].calle, "Carrera 8");
  assert.ok(Math.abs(g[0].avanceM - 1000) <= 15);
});

test("una curva sin cruce no es giro", () => {
  const curva = calle("Vía 40", [[0, 0], [1000, 0], [1000, 1000]]);
  assert.deepEqual(proponerGiros(ruta, asignarCalles(ruta, [curva]), [curva]), []);
});

test("en calzadas paralelas respeta el sentido, y al pasar un cruce no salta de calle", () => {
  const oriente = calle("Calle 30", [[0, 12], [1000, 12], [2000, 12]], { sentido: 1 });
  const occidente = calle("Calle 30", [[2000, 0], [1000, 0], [0, 0]], { sentido: 1 });
  const recta = indexarLinea(XY([[0, 2], [2000, 2]]));
  const t = asignarCalles(recta, [oriente, occidente, k8]);
  assert.equal(t.length, 1);
  assert.equal(t[0].calle, oriente);
});

test("límite: el menor entre OSM y la ley; 30 en residencial y en zona escolar", () => {
  const tramos = asignarCalles(ruta, [c30, k8]);
  const l = limitesDeTramos(tramos, [{ desdeM: 300, hastaM: 500 }]);
  assert.deepEqual(l.map((x) => x.kph), [50, 30, 50, 30]);
  assert.equal(l[0].desde_m, 0);
  assert.ok(l.every((x, i) => i === 0 || x.desde_m === l[i - 1].hasta_m));
  const lenta = asignarCalles(ruta, [{ ...c30, maxKph: 40 }, k8]);
  assert.deepEqual(limitesDeTramos(lenta, [])[0].kph, 40);
  assert.equal(limitesDeTramos(lenta, [])[0].fuente, "osm");
});

test("colegios a 70 m: dos vecinos dan un aviso; el lejano no", () => {
  const sitios: SitioOsm[] = [
    { ref: "way/1", clase: "colegio", punto: en(300, 50) },
    { ref: "way/2", clase: "colegio", punto: en(360, -50) },
    { ref: "way/3", clase: "colegio", punto: en(700, 120) },
    { ref: "node/4", clase: "camara", punto: en(600, 10) },
    { ref: "node/5", clase: "camara", punto: en(650, 40) },
  ];
  const a = proponerAvisos(ruta, asignarCalles(ruta, [c30, k8]), sitios);
  assert.deepEqual(a.map((x) => x.fuente), ["osm_colegio", "osm_camara"]);
  assert.ok(a.every((x) => x.texto.length <= 35));
  assert.equal(zonasEscolares(ruta, sitios).length, 1);
});

test("giro cerrado: crítico con un puente a 100 m, no a 300 m", () => {
  // Entra al cruce hacia el este y se devuelve hacia el noroeste (unos 135°).
  const linea = indexarLinea(XY([[0, 0], [1000, 0], [500, 500]]));
  const con = (d: number) => {
    const antes = calle("Calle 30", [[0, 0], [1000 - d - 40, 0]]);
    const puente = calle("Calle 30", [[1000 - d - 40, 0], [1000 - d, 0]], { puente: true });
    const despues = calle("Calle 30", [[1000 - d, 0], [1000, 0]]);
    const calles = [antes, puente, despues];
    return proponerAvisos(linea, asignarCalles(linea, calles), []).find((a) => a.fuente === "geo_giro_cerrado");
  };
  assert.equal(con(100)?.critico, true);
  assert.equal(con(100)?.tipo, "peligro");
  assert.equal(con(300)?.critico, false);
});

test("calle de un carril sale apagada; con ancho anotado menor a 6 m, encendida", () => {
  const de = (x: Partial<CalleOsm>) => proponerAvisos(ruta, asignarCalles(ruta, [{ ...c30, ...x }, k8]), []).find((a) => a.fuente === "osm_angosta");
  assert.equal(de({ carriles: 1 })?.apagado, true);
  assert.equal(de({ anchoM: 5 })?.apagado, false);
  assert.equal(de({ carriles: 2 }), undefined);
});

test("calleDeOsm: sentido, glorieta y límite", () => {
  const e = (tags: Record<string, string>) =>
    calleDeOsm({ type: "way", id: 1, nodes: [1, 2], geometry: [{ lat: 1, lon: 2 }, { lat: 1, lon: 3 }], tags: { highway: "primary", ...tags } })!;
  assert.equal(e({ oneway: "-1" }).sentido, -1);
  assert.equal(e({ junction: "roundabout" }).sentido, 1);
  assert.equal(e({ oneway: "yes", "oneway:bus": "no" }).sentido, 0);
  assert.equal(e({ maxspeed: "60" }).maxKph, 60);
  assert.equal(e({ maxspeed: "signals" }).maxKph, null);
  assert.equal(calleDeOsm({ type: "node", id: 1 }), null);
});
