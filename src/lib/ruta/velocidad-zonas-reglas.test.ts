import { test } from "node:test";
import assert from "node:assert/strict";
import { indexarLinea } from "../operativo/rutas-gps-reglas";
import type { Coord } from "../operativo/rutas-kml-reglas";
import { puntoEnAvance } from "./avance-reglas";
import { avisosDeVelocidad, zonasVelocidad, type ExcesoSitio } from "./velocidad-zonas-reglas";

const LINEA: Coord[] = [[-74.8, 10.95], [-74.78, 10.95], [-74.76, 10.95]];
const linea = indexarLinea(LINEA);
/** `n` registros por día en ese avance, durante `dias` días. */
const en = (m: number, n: number, dias: number): ExcesoSitio[] => {
  const [lon, lat] = puntoEnAvance(linea, m);
  return Array.from({ length: dias }, (_, i): ExcesoSitio => [lon, lat, `2026-12-${String(i + 1).padStart(2, "0")}`, n]);
};

test("junta los trozos vecinos y deja por fuera lo suelto", () => {
  const z = zonasVelocidad(linea, [...en(550, 5, 20), ...en(650, 5, 20), ...en(950, 5, 20), ...en(2050, 5, 20), ...en(3050, 1, 20)]);
  assert.deepEqual(z, [{ desdeM: 500, hastaM: 1000 }, { desdeM: 2000, hastaM: 2100 }]);
});

test("muchos registros en pocos días no hacen una zona", () => {
  assert.deepEqual(zonasVelocidad(linea, en(550, 200, 3)), []);
});

test("cuenta en la ida y en la vuelta si van por la misma calle", () => {
  const doble = indexarLinea([...LINEA, ...[...LINEA].reverse().slice(1)]);
  assert.equal(zonasVelocidad(doble, en(550, 5, 20)).length, 2);
});

test("una zona que se corre un poco conserva su llave y una nueva no repite la de otra", () => {
  const a = avisosDeVelocidad("R", [{ desdeM: 600, hastaM: 900 }, { desdeM: 3000, hastaM: 3200 }], [{ ref: "R|500", avanceM: 500 }, { ref: "R|3000", avanceM: 9000 }]);
  assert.deepEqual(a.map((x) => x.ref), ["R|500", "R|3000-2"]);
  assert.deepEqual([a[0].avancesM, a[0].finM], [[600], 900]);
});

test("dos zonas no se quedan con la misma llave", () => {
  const a = avisosDeVelocidad("R", [{ desdeM: 300, hastaM: 400 }, { desdeM: 700, hastaM: 800 }], [{ ref: "R|600", avanceM: 600 }]);
  assert.deepEqual(a.map((x) => x.ref), ["R|300", "R|600"]);
});
