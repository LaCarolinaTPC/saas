import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { indexarLinea } from "../operativo/rutas-gps-reglas";
import type { Coord } from "../operativo/rutas-kml-reglas";
import { longitudDe } from "./avance-reglas";
import { avanzar, estadoInicial, prepararGuia, type EstadoGuia } from "./guia-reglas";
import { FORMATO_PAQUETE, MOTOR_INICIAL, type PaqueteRuta } from "./paquete";
import type { AristaRed, RedCalles } from "./red-reglas";
import { indexarRed } from "./regreso-reglas";
import { salirse, simulacionInicial, simular, type Simulacion } from "./simulacion-reglas";
import { camaraDe } from "./vista-reglas";

const M = 111_320;
const en = (x: number, y: number): Coord => [-74.8 + x / (M * Math.cos((10.95 * Math.PI) / 180)), 10.95 + y / M];

/** Cuadrícula de 200 m, de doble sentido: 5 al oriente por 11 al norte. La ruta sube por la columna 2. */
const nodos: Coord[] = [];
for (let y = 0; y <= 10; y++) for (let x = 0; x <= 4; x++) nodos.push(en(x * 200, y * 200));
const n = (x: number, y: number) => y * 5 + x;
const aristas: AristaRed[] = [];
const calle = (desde: number, hasta: number, nombre: string) =>
  aristas.push({ desde, hasta, ida: true, vuelta: true, glorieta: false, clase: "secundaria", largoM: 200, nombre, forma: [] });
for (let y = 0; y <= 10; y++) for (let x = 0; x <= 4; x++) {
  if (x < 4) calle(n(x, y), n(x + 1, y), `Calle ${y}`);
  if (y < 10) calle(n(x, y), n(x, y + 1), `Carrera ${x}`);
}
const red: RedCalles = { nodos, aristas, prohibiciones: [] };
const linea = [en(400, 0), en(400, 2000)];
const paquete: PaqueteRuta = {
  formato: FORMATO_PAQUETE, ruta: "X", version: 1, generado: "", kmlId: 1, kmlVersion: 1, linea, longitudM: longitudDe(indexarLinea(linea)),
  motor: MOTOR_INICIAL, salida: { texto: null, fotos: [] }, puntos: [], giros: [], limites: [], avisos: [],
  tiempo: { aviso: "apagado", margenMin: 2 }, sol: { aviso: false }, baseVersion: null, medios: [],
};
const T0 = Date.parse("2026-12-21T17:00:00Z");
const idx = indexarRed(red);
const g = prepararGuia(paquete, { modo: "calle", llueve: false, despachoT: T0, red: idx });

function andar(s: Simulacion, e: EstadoGuia, segundos: number) {
  const voces: string[] = [];
  for (let i = 0; i < segundos && e.fase !== "terminada"; i++) {
    const r = simular(g, s, e);
    s = r.sim;
    const p = avanzar(g, e, r.lectura);
    e = p.estado;
    if (p.voz) voces.push(p.voz.texto);
  }
  return { s, e, voces };
}

describe("recorrido simulado", () => {
  it("anda toda la ruta sin desvíos falsos", () => {
    const { e } = andar(simulacionInicial(T0), estadoInicial(g), 600);
    assert.equal(e.fase, "terminada");
    assert.equal(e.salidas.length, 0);
  });
  it("se sale en un cruce, la guía lo devuelve y termina", () => {
    const a = andar(simulacionInicial(T0), estadoInicial(g), 40);
    const s = salirse(a.s, idx, g.linea);
    assert.ok(s, "hay por dónde salirse");
    const { e, voces } = andar(s, a.e, 900);
    assert.equal(e.salidas.length, 1);
    assert.ok(e.salidas[0].vuelveM != null, "volvió");
    assert.equal(e.fase, "terminada");
    assert.ok(voces.includes("Ya está en la ruta"));
  });
  it("con el GPS débil no declara que se salió", () => {
    const a = andar(simulacionInicial(T0), estadoInicial(g), 30);
    const b = andar({ ...a.s, debilHastaT: a.s.t + 25_000 }, a.e, 20);
    assert.ok(b.e.gpsDebil);
    assert.equal(andar(b.s, b.e, 600).e.salidas.length, 0);
  });
});

it("cámara: se acerca antes del giro y solo «norte arriba» no gira", () => {
  const lejos = camaraDe("inclinada", { kph: 40, rumbo: 90, faltaGiroM: 500 });
  const cerca = camaraDe("inclinada", { kph: 40, rumbo: 90, faltaGiroM: 20 });
  assert.ok(cerca.zoom > lejos.zoom && cerca.pitch < lejos.pitch);
  assert.equal(lejos.bearing, 90);
  assert.deepEqual([camaraDe("norte", { kph: 0, rumbo: 90, faltaGiroM: null }).bearing, camaraDe("girada", { kph: 0, rumbo: 90, faltaGiroM: null }).pitch], [0, 0]);
});
