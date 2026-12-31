import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { indexarLinea } from "../operativo/rutas-gps-reglas";
import type { Coord } from "../operativo/rutas-kml-reglas";
import { longitudDe, puntoEnAvance } from "./avance-reglas";
import type { PuntoRecorrido } from "./recorrido";
import { caminoDeSalida, sitiosDeSalida, type PracticaSalidas } from "./salidas-reglas";

// 3 km al norte y de vuelta por la misma calle.
const LAT = 10.95, LON = -74.8;
const linea = indexarLinea([[LON, LAT], [LON, LAT + 0.027], [LON + 0.0001, LAT + 0.027], [LON + 0.0001, LAT]] as Coord[]);
const largo = longitudDe(linea);
const salida = (avanceM: number, vuelve: number | null = 400, hora = "2026-12-30T10:00:00.000Z") => {
  const [lon, lat] = puntoEnAvance(linea, avanceM);
  return { avanceM, lat, lon, hora, vuelveM: vuelve == null ? null : avanceM + vuelve };
};
const practica = (id: string, persona: number, porcentaje: number, ...salidas: PracticaSalidas["salidas"]): PracticaSalidas => ({ id, persona, inicio: "2026-12-30T09:00:00Z", porcentaje, salidas, tieneRecorrido: id !== "sin" });

describe("dónde se salen", () => {
  it("junta las del mismo sitio y cuenta personas, no solo veces", () => {
    const { sitios } = sitiosDeSalida(linea, [
      practica("a", 1, 100, salida(1000), salida(2000)), practica("b", 1, 100, salida(1040)), practica("c", 2, 100, salida(1100, 600, "2026-12-31T10:00:00.000Z")), practica("d", 3, 10),
    ]);
    assert.deepEqual(sitios.map((s) => [s.veces, s.personas, s.pasaron]), [[3, 2, 2], [1, 1, 2]]);
    assert.ok(Math.abs(sitios[0].avanceM - 1040) < 5);
    assert.equal(sitios[0].vuelveM, 400);
    assert.equal(sitios[0].ultima, "2026-12-31T10:00:00.000Z");
    assert.deepEqual(sitios[0].recorridos.map((r) => r.practicaId), ["c", "a", "b"]);
  });
  it("la ida y la vuelta por la misma calle son sitios distintos", () => {
    const { sitios } = sitiosDeSalida(linea, [practica("a", 1, 100, salida(1000), salida(largo - 1000, null))]);
    assert.equal(sitios.length, 2);
    assert.deepEqual(sitios.map((s) => s.vuelveM), [400, null]);
  });
  it("salidas seguidas no se vuelven un solo sitio largo", () => {
    const { sitios } = sitiosDeSalida(linea, [practica("a", 1, 100, ...[1000, 1100, 1200, 1300].map((m) => salida(m)))]);
    assert.deepEqual(sitios.map((s) => s.veces), [2, 2]);
  });
  it("con un trazado nuevo, las de un pedazo que ya no existe se apartan", () => {
    const r = sitiosDeSalida(linea, [practica("a", 1, 50, { ...salida(1000), lon: LON + 0.01 }, salida(1500))]);
    assert.deepEqual([r.sitios.length, r.viejas], [1, 1]);
  });
  it("quien se salió cuenta entre los que llegaron, y sin recorrido no se pide el camino", () => {
    const [s] = sitiosDeSalida(linea, [practica("sin", 1, 0, salida(500))]).sitios;
    assert.deepEqual([s.pasaron, s.recorridos], [1, []]);
  });
});

describe("por dónde se fue", () => {
  const T0 = Date.parse("2026-12-30T10:00:00Z");
  const p = (s: number, estado: 0 | 1, precisionM = 5): PuntoRecorrido => ({ t: T0 + s * 1000, lat: LAT + s * 2e-4, lon: LON, precisionM, kph: 30, estado });
  const puntos = [...Array.from({ length: 30 }, (_, i) => p(i, 0)), ...Array.from({ length: 20 }, (_, i) => p(30 + i, 1)), ...Array.from({ length: 20 }, (_, i) => p(50 + i, 0))];
  it("desde un poco antes hasta que vuelve", () => {
    const c = caminoDeSalida(puntos, new Date(T0 + 30_400).toISOString())!;
    assert.deepEqual([c[0][1], c.at(-1)![1]].map((x) => Math.round((x - LAT) / 2e-4)), [15, 50]);
  });
  it("una hora que no es de una salida no da camino", () => {
    assert.equal(caminoDeSalida(puntos, new Date(T0 + 5000).toISOString()), null);
    assert.equal(caminoDeSalida([], new Date(T0).toISOString()), null);
  });
});
