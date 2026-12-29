import { test } from "node:test";
import assert from "node:assert/strict";
import { indexarLinea } from "../operativo/rutas-gps-reglas";
import type { Coord } from "../operativo/rutas-kml-reglas";
import { conRevision, densidadDePasos, diferenciasDePasos, seguirViaje } from "./pasos-reglas";
import { streetViewEnAvance } from "./street-view";

// Metros a grados cerca de Barranquilla (lat 11°).
const LAT0 = 10.95;
const LON0 = -74.8;
const mLat = 1 / 110_574;
const mLon = 1 / (111_320 * Math.cos((LAT0 * Math.PI) / 180));
const en = (este: number, norte: number): Coord => [LON0 + este * mLon, LAT0 + norte * mLat];

/** Va 1 km al norte, 2 km al este y vuelve por la misma calle: 6 km. */
const VERTICES: [number, number][] = [[0, 0], [0, 1000], [2000, 1000], [0, 1000], [0, 0]];
const linea = indexarLinea(VERTICES.map(([e, n]) => en(e, n)));

/** Lecturas cada `cadaM` metros sobre una línea quebrada, corridas `lado` metros al norte y al este. */
function lecturas(vertices: [number, number][], cadaM = 60, lado = 0): Coord[] {
  const out: Coord[] = [];
  for (let i = 0; i < vertices.length - 1; i++) {
    const [a, b] = [vertices[i], vertices[i + 1]];
    const largo = Math.hypot(b[0] - a[0], b[1] - a[1]);
    for (let m = 0; m < largo; m += cadaM) {
      out.push(en(a[0] + (m / largo) * (b[0] - a[0]) + lado, a[1] + (m / largo) * (b[1] - a[1]) + lado));
    }
  }
  const [e, n] = vertices[vertices.length - 1];
  out.push(en(e + lado, n + lado));
  return out;
}
const veces = <T,>(n: number, f: (i: number) => T): T[] => Array.from({ length: n }, (_, i) => f(i));
/** En la ida, entre los 500 y los 1.000 m al este, va por una paralela 100 m al norte. */
const DESVIO: [number, number][] = [[0, 0], [0, 1000], [500, 1000], [500, 1100], [1000, 1100], [1000, 1000], [2000, 1000], [0, 1000], [0, 0]];

test("un viaje por el trazado, con la ida y la vuelta por la misma calle, cubre toda la ruta", () => {
  const t = seguirViaje(linea, lecturas(VERTICES));
  assert.ok(t.every((x) => x.fueraM == null));
  assert.ok(t[t.length - 1].hastaM > 5900, `llegó a ${t[t.length - 1].hastaM}`);
});

test("trazado corrido 10 m: sin diferencias; corrido 80 m: diferencia", () => {
  assert.deepEqual(diferenciasDePasos(linea, veces(5, () => lecturas(VERTICES, 60, 10))), []);
  const paralela: [number, number][] = [[0, 0], [0, 1000], [300, 1000], [300, 1080], [1700, 1080], [1700, 1000], [2000, 1000], [0, 1000], [0, 0]];
  const d = diferenciasDePasos(linea, veces(5, () => lecturas(paralela)));
  assert.equal(d.length, 1);
  assert.ok(Math.abs(d[0].distancia_m - 80) <= 3, `${d[0].distancia_m} m`);
});

test("la mayoría va por una paralela en la ida: una sola diferencia, y no en la vuelta", () => {
  const d = diferenciasDePasos(linea, [...veces(8, (i) => lecturas(DESVIO, 40 + i * 5)), ...veces(2, () => lecturas(VERTICES))]);
  assert.equal(d.length, 1);
  assert.equal(d[0].viajes, 8);
  assert.equal(d[0].de, 10);
  assert.ok(Math.abs(d[0].desde_m - 1500) <= 100 && Math.abs(d[0].hasta_m - 2000) <= 100, JSON.stringify(d[0]));
  assert.ok(Math.abs(d[0].distancia_m - 100) <= 3);
});

test("un desvío de pocos viajes, una lectura mala o muy pocos viajes no son diferencia", () => {
  assert.deepEqual(diferenciasDePasos(linea, [...veces(2, () => lecturas(DESVIO)), ...veces(5, () => lecturas(VERTICES))]), []);
  const mala = lecturas(VERTICES);
  mala[25] = en(3000, 3000);
  assert.deepEqual(diferenciasDePasos(linea, [mala, ...veces(4, () => lecturas(VERTICES))]), []);
  assert.deepEqual(diferenciasDePasos(linea, veces(2, () => lecturas(DESVIO))), []);
});

test("los buses se saltan una vuelta larga: sale como diferencia y el viaje sigue", () => {
  // El trazado da una vuelta de 4,2 km al norte que los buses cortan en 200 m.
  const conVuelta = indexarLinea(([[0, 0], [1000, 0], [1000, 2000], [1200, 2000], [1200, 0], [3000, 0]] as [number, number][]).map(([e, n]) => en(e, n)));
  const d = diferenciasDePasos(conVuelta, veces(4, () => lecturas([[0, 0], [3000, 0]], 30)));
  assert.equal(d.length, 1, JSON.stringify(d));
  assert.ok(d[0].desde_m <= 1150 && d[0].hasta_m >= 5000, JSON.stringify(d[0]));
  assert.ok(d[0].hasta_m < 5600, JSON.stringify(d[0]));
});

test("antes de tomar la ruta y después de dejarla no se juzga; un hueco largo tampoco", () => {
  const conPatio = lecturas([[-800, 0], [0, 0], [0, 1000], [2000, 1000], [0, 1000], [0, 0], [-800, 0]]);
  assert.deepEqual(diferenciasDePasos(linea, veces(4, () => conPatio)), []);
  const t = seguirViaje(linea, [...lecturas([[0, 0], [0, 900]]), ...lecturas([[1300, 1000], [2000, 1000]])]);
  assert.ok(!t.some((x) => x.desdeM < 1500 && x.hastaM > 1500 && x.fueraM == null), JSON.stringify(t));
});

test("ruta que sale y llega a la misma terminal: da vueltas en el patio y no confunde la salida con la llegada", () => {
  // La llegada entra por una calle 30 m al lado de la salida; el bus arranca parado junto a la llegada.
  const terminal = indexarLinea(([[0, 0], [0, 1000], [5000, 1000], [5000, 3000], [60, 3000], [60, 0]] as [number, number][]).map(([e, n]) => en(e, n)));
  const patio: Coord[] = [en(60, 5), en(62, 8), en(75, 40), en(60, 60), en(58, 20), en(50, -45), en(0, -45)];
  const viaje = [...patio, ...lecturas([[0, 0], [0, 1000], [5000, 1000], [5000, 3000], [60, 3000], [60, 0]], 80)];
  const t = seguirViaje(terminal, viaje);
  const dentro = t.filter((x) => x.fueraM == null).reduce((s, x) => s + x.hastaM - x.desdeM, 0);
  assert.ok(dentro > 14_500, `por el trazado ${dentro} de unos 14.940 m`);
});

test("la capa cuenta cada viaje una vez por celda y separa lo que va por fuera", () => {
  const c = densidadDePasos(linea, [lecturas(DESVIO), lecturas(DESVIO), lecturas(VERTICES)]);
  const fuera = c.filter((x) => x[3] === 1);
  assert.ok(fuera.length > 5 && fuera.every((x) => x[2] === 2), JSON.stringify(fuera.slice(0, 3)));
  assert.ok(Math.max(...c.map((x) => x[2])) === 3);
  assert.ok(c.some((x) => x[3] === 0));
});

test("al traer viajes de nuevo se conserva lo revisado solo si es el mismo tramo", () => {
  const d = { desde_m: 1000, hasta_m: 2000, distancia_m: 100, viajes: 9, de: 10 };
  const previas = [{ ...d, desde_m: 1050, hasta_m: 2050, revisada: true, revisada_por: "a@b.co" }];
  const r = conRevision([d, { ...d, desde_m: 1900, hasta_m: 3000 }], previas);
  assert.deepEqual(r.map((x) => [x.revisada, x.revisada_por]), [[true, "a@b.co"], [false, null]]);
});

test("Street View mira hacia donde va la ruta: distinto en la ida y en la vuelta", () => {
  const ida = new URL(streetViewEnAvance(linea, 1500));
  const vuelta = new URL(streetViewEnAvance(linea, 4500));
  assert.equal(ida.searchParams.get("heading"), "90");
  assert.equal(vuelta.searchParams.get("heading"), "270");
  assert.equal(ida.searchParams.get("map_action"), "pano");
  const [a, b] = [ida, vuelta].map((u) => u.searchParams.get("viewpoint")!.split(",").map(Number));
  assert.ok(Math.abs(a[0] - b[0]) < 1e-4 && Math.abs(a[1] - b[1]) < 2e-4);
});
