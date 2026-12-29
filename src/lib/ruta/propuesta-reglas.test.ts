import { test } from "node:test";
import assert from "node:assert/strict";
import { indexarLinea } from "../operativo/rutas-gps-reglas";
import type { Coord } from "../operativo/rutas-kml-reglas";
import { puntoEnAvance } from "./avance-reglas";
import type { GiroPropuesto } from "./giros-reglas";
import { corregirLimite, trasladar, unirGiros, unirLimites, type GiroGuia, type LimiteGuia } from "./propuesta-reglas";

const LAT0 = 10.95;
const LON0 = -74.8;
const en = (e: number, n: number): Coord => [LON0 + e / (111_320 * Math.cos((LAT0 * Math.PI) / 180)), LAT0 + n / 110_574];
/** 2 km al este y vuelve por la misma calle. */
const linea = indexarLinea([en(0, 0), en(2000, 0), en(0, 0)]);
/** El mismo trazado, saliendo 300 m antes. */
const corrida = indexarLinea([en(-300, 0), en(2000, 0), en(-300, 0)]);
let n = 0;
const id = () => `g${++n}`;
const prop = (avanceM: number, x: Partial<GiroPropuesto> = {}): GiroPropuesto => ({ avanceM, maniobra: "derecha", anguloGrados: 90, calle: "Calle 1", ...x });

test("volver a calcular respeta lo corregido, lo apagado y lo agregado a mano", () => {
  const { giros } = unirGiros([], [prop(500), prop(1000), prop(1500)], linea, 1, id);
  assert.equal(giros.length, 3);
  const [lon, lat] = puntoEnAvance(linea, 1200);
  const editados: GiroGuia[] = [
    { ...giros[0], corregido: true, calle: "Calle 30", maniobra: "leve_derecha" },
    { ...giros[1], apagado: true },
    { ...giros[2], dificil: true },
    { ...giros[0], id: "mano", origen: "manual", avance_m: 1200, lat, lon, calle: "Carrera 8" },
  ];
  const r = unirGiros(editados, [prop(510, { calle: "Otra" }), prop(1000), prop(1500)], linea, 1, id);
  assert.equal(r.perdidos, 0);
  assert.deepEqual(r.giros.map((g) => g.id), [giros[0].id, giros[1].id, "mano", giros[2].id]);
  assert.equal(r.giros[0].calle, "Calle 30");
  assert.equal(r.giros[0].maniobra, "leve_derecha");
  assert.equal(r.giros[1].apagado, true);
  assert.equal(r.giros[3].dificil, true);
});

test("con otro trazado los giros se buscan por su sitio y en su pasada", () => {
  const { giros } = unirGiros([], [prop(500), prop(3500)], linea, 1, id);
  giros[0].apagado = true;
  // Los dos están en el mismo sitio: uno en la ida y otro en la vuelta.
  const r = unirGiros(giros, [prop(800), prop(3800)], corrida, 2, id);
  assert.deepEqual(r.giros.map((g) => [g.id, g.apagado, g.kml_id]), [[giros[0].id, true, 2], [giros[1].id, false, 2]]);
});

test("un giro a mano que quedó por fuera del trazado nuevo se cuenta como perdido", () => {
  const [lon, lat] = en(500, 500);
  const g: GiroGuia = { id: "x", avance_m: 500, lat, lon, maniobra: "derecha", calle: null, origen: "manual", corregido: false, apagado: false, dificil: false, kml_id: 1 };
  assert.equal(trasladar(linea, [lon, lat], 500), null);
  assert.deepEqual(unirGiros([g], [], linea, 2, id), { giros: [], perdidos: 1 });
});

test("límites: el de Operativo queda encima al recalcular, y se puede volver al propuesto", () => {
  const base: LimiteGuia[] = [{ desde_m: 0, hasta_m: 1000, kph: 50, fuente: "ley" }, { desde_m: 1000, hasta_m: 4000, kph: 30, fuente: "osm" }];
  const c = corregirLimite(base, 1000, 4000, 40, linea)!;
  assert.equal(c[1].fuente, "operativo");
  assert.deepEqual(corregirLimite(c, 1000, 4000, null, linea), base);
  assert.equal(corregirLimite(base, 1, 2, 40, linea), null);

  const corto = corregirLimite([{ desde_m: 0, hasta_m: 500, kph: 50, fuente: "ley" }, { desde_m: 500, hasta_m: 900, kph: 50, fuente: "osm" }, { desde_m: 900, hasta_m: 4000, kph: 50, fuente: "ley" }], 500, 900, 20, linea)!;
  const r = unirLimites(corto, [{ desde_m: 0, hasta_m: 4000, kph: 50, fuente: "ley" }], linea);
  assert.deepEqual(r.limites.map((l) => [l.desde_m, l.hasta_m, l.kph]), [[0, 500, 50], [500, 900, 20], [900, 4000, 50]]);
  const m = unirLimites(corto, [{ desde_m: 0, hasta_m: 4600, kph: 50, fuente: "ley" }], corrida);
  assert.equal(m.perdidos, 0);
  const op = m.limites.find((l) => l.fuente === "operativo")!;
  assert.ok(Math.abs(op.desde_m - 800) <= 5 && Math.abs(op.hasta_m - 1200) <= 5, JSON.stringify(op));
});
