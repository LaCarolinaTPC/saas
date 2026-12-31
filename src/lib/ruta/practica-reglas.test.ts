import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { indexarLinea } from "../operativo/rutas-gps-reglas";
import type { Coord } from "../operativo/rutas-kml-reglas";
import { longitudDe, puntoEnAvance, rumboEnAvance } from "./avance-reglas";
import { avanzar, estadoInicial, prepararGuia } from "./guia-reglas";
import { FORMATO_PAQUETE, MOTOR_INICIAL, type PaqueteRuta } from "./paquete";
import { corteRecorridos, leerPractica, practicaDeCalle, practicaDeEstudio } from "./practica-reglas";
import { codificarRecorrido, decodificarRecorrido, distanciaRecorrida, leerLineas, lineaDePunto, paradas, type PuntoRecorrido } from "./recorrido";

const [LON, LAT] = [-74.8, 10.95];
const M = 111_320;
const en = (x: number, y: number): Coord => [LON + x / (M * Math.cos((LAT * Math.PI) / 180)), LAT + y / M];
const T0 = Date.parse("2026-12-21T17:00:00Z");
const linea = [en(0, 0), en(0, 6000)];
const reloj = (orden: number, avanceM: number, minutos: number) => ({ id: `p${orden}`, abreviatura: `R${orden}`, nombre: `Reloj ${orden}`, orden, avanceM, radioM: 40, minutos, minutosPorHora: {}, fotos: [] });
const paquete: PaqueteRuta = {
  formato: FORMATO_PAQUETE, ruta: "X", version: 3, generado: "", kmlId: 1, kmlVersion: 1, linea, longitudM: longitudDe(indexarLinea(linea)), motor: MOTOR_INICIAL,
  salida: { texto: null, fotos: [] }, puntos: [reloj(1, 1800, 3), reloj(2, 3600, 4)], giros: [], limites: [], avisos: [],
  tiempo: { aviso: "tarde_y_adelanto", margenMin: 2 }, sol: { aviso: true }, baseVersion: null, medios: [],
};
const ID = "0b9d1c52-3c1f-4c7a-9a51-1f2e3d4c5b6a";
const base = { id: ID, quien: { procesoId: ID.replace("0b", "1c"), prestamoId: null }, version: 3, app: "0.1.0", paquete };

/** Anda la ruta a 36 km/h, una lectura por segundo. */
function andar(hastaM: number) {
  const g = prepararGuia(paquete, { modo: "calle", llueve: false, despachoT: T0, red: null });
  const l = indexarLinea(linea);
  let e = estadoInicial(g);
  const puntos: PuntoRecorrido[] = [];
  for (let m = 0, t = T0; m <= hastaM; m += 10, t += 1000) {
    const [lon, lat] = puntoEnAvance(l, m);
    e = avanzar(g, e, { t, punto: [lon, lat], precisionM: 5, kph: 36, rumbo: rumboEnAvance(l, m) }).estado;
    puntos.push({ t, lat, lon, precisionM: 5, kph: 36, estado: e.fase === "fuera" ? 1 : e.fase === "buscando" ? 2 : 0 });
  }
  return { estado: e, puntos };
}
const quieto = (n: number, desde: number): PuntoRecorrido[] => Array.from({ length: n }, (_, i) => ({ t: desde + i * 1000, lat: LAT + (i % 3) * 2e-5, lon: LON, precisionM: 8, kph: 0, estado: 0 }));

describe("recorrido", () => {
  it("vuelve igual después de comprimirlo", async () => {
    const p: PuntoRecorrido[] = [
      { t: T0, lat: 10.912345, lon: -74.791234, precisionM: 8, kph: null, estado: 2 },
      { t: T0 + 1000, lat: 10.912445, lon: -74.791334, precisionM: null, kph: 32, estado: 0 },
      { t: T0 + 9000, lat: 10.911, lon: -74.79, precisionM: 80, kph: 0, estado: 1 },
    ];
    assert.deepEqual(await decodificarRecorrido(await codificarRecorrido(p)), p);
    assert.deepEqual(await decodificarRecorrido(await codificarRecorrido([])), []);
  });
  it("una línea a medio escribir se pierde sola", () => {
    const p = quieto(3, T0);
    const texto = p.map(lineaDePunto).join("");
    assert.deepEqual(leerLineas(texto).map((x) => x.t), p.map((x) => x.t));
    assert.equal(leerLineas(texto.slice(0, -6)).length, 2);
    assert.equal(leerLineas("basura\n1,2,3\n" + texto).length, 3);
  });
  it("3,4 horas pesan menos de 200 KB", async () => {
    const p = Array.from({ length: 12_240 }, (_, i): PuntoRecorrido => ({ t: T0 + i * 1000, lat: LAT + i * 5e-5 + Math.random() * 1e-4, lon: LON + Math.random() * 1e-4, precisionM: 5 + (i % 6), kph: i % 50, estado: 0 }));
    assert.ok((await codificarRecorrido(p)).length < 200_000);
  });
  it("el temblor detenido no suma distancia y cuenta como parada", () => {
    const p = [...andar(1000).puntos, ...quieto(0, 0)];
    assert.ok(Math.abs(distanciaRecorrida(p) - 1000) < 20);
    assert.equal(distanciaRecorrida(quieto(600, T0)), 0);
    assert.equal(paradas(quieto(600, T0)).length, 1);
    assert.equal(paradas(quieto(60, T0)).length, 0);
    assert.equal(paradas(andar(3000).puntos).length, 0);
  });
});

describe("práctica", () => {
  it("resume la calle: relojes, tramos y porcentaje", () => {
    const r = practicaDeCalle({ ...base, ...andar(5990), hora: "12:00", llueve: true })!;
    assert.equal(r.porcentaje, 100);
    assert.equal(r.termino, true);
    assert.equal(r.llovia, true);
    // Cuenta al entrar al radio del reloj: a los 2 min 56 s y a los 5 min 56 s.
    assert.deepEqual(r.puntos.map((p) => [p.nombre, p.programado, p.diferencia, p.saltado]), [["Reloj 1", 3, -1, false], ["Reloj 2", 4, 1, false]]);
    assert.deepEqual(r.tramos, [{ desde: "Salida", hasta: "Reloj 1", ganadoMin: -1 }, { desde: "Reloj 1", hasta: "Reloj 2", ganadoMin: 2 }]);
    assert.deepEqual(leerPractica(JSON.parse(JSON.stringify(r))), r);
  });
  it("si se terminó antes, no dice 100", () => {
    const r = practicaDeCalle({ ...base, ...andar(3000), hora: null, llueve: false })!;
    assert.equal(r.termino, false);
    assert.equal(r.porcentaje, 50);
  });
  it("abrir y arrepentirse no es una práctica", () => {
    assert.equal(practicaDeCalle({ ...base, ...andar(200), hora: null, llueve: false }), null);
    assert.equal(practicaDeEstudio({ ...base, vistoM: 100, inicioT: T0, finT: T0 + 1000 }), null);
    assert.equal(practicaDeEstudio({ ...base, vistoM: 3000, inicioT: T0, finT: T0 + 1000 })!.porcentaje, 50);
  });
  it("rechaza lo que no es una práctica y quita lo que sobra", () => {
    const r = practicaDeCalle({ ...base, ...andar(3000), hora: "12:00", llueve: false })!;
    for (const x of [null, "x", {}, { ...r, id: "1" }, { ...r, porcentaje: 101 }, { ...r, modo: "simulada" }, { ...r, fin: "ayer" }, { ...r, puntos: [null] }, { ...r, hora: "4:50" }, { ...r, fin: "2020-01-01T00:00:00Z" }]) assert.equal(leerPractica(x), null);
    assert.deepEqual(leerPractica({ ...r, otra: 1 }), r);
  });
  it("es de un aspirante o de un conductor, nunca de los dos ni de nadie", () => {
    const quien = { procesoId: null, prestamoId: ID.replace("0b", "2d") };
    const r = practicaDeCalle({ ...base, quien, ...andar(3000), hora: "12:00", llueve: false })!;
    assert.deepEqual([r.procesoId, r.prestamoId], [null, quien.prestamoId]);
    assert.deepEqual(leerPractica(JSON.parse(JSON.stringify(r))), r);
    assert.equal(leerPractica({ ...r, procesoId: ID }), null);
    assert.equal(leerPractica({ ...r, prestamoId: null }), null);
    assert.equal(leerPractica({ ...r, prestamoId: "1" }), null);
  });
});

describe("limpieza de recorridos", () => {
  const corte = (d: string) => corteRecorridos(Date.parse(d));
  it("son seis meses de calendario, también al cambiar de año", () => {
    assert.equal(corte("2026-12-15T11:30:00Z"), "2026-06-15T11:30:00.000Z");
    assert.equal(corte("2027-03-10T11:30:00Z"), "2026-09-10T11:30:00.000Z");
  });
  it("si ese día no existe, el último del mes", () => {
    assert.equal(corte("2026-08-31T11:30:00Z"), "2026-02-28T11:30:00.000Z");
    assert.equal(corte("2028-08-30T11:30:00Z"), "2028-02-29T11:30:00.000Z");
    assert.equal(corte("2026-12-31T11:30:00Z"), "2026-06-30T11:30:00.000Z");
  });
});
