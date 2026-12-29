import { test } from "node:test";
import assert from "node:assert/strict";
import { armarRed, codificarRed, leerRed, viaSirve, type ElementoRed } from "./red-reglas";

// Cruz: 1–2–3 de occidente a oriente y 4–2–5 de norte a sur; 6–7 suelta.
const N: Record<number, [number, number]> = {
  1: [-74.81, 10.95], 2: [-74.8, 10.95], 3: [-74.79, 10.95], 4: [-74.8, 10.96], 5: [-74.8, 10.94], 6: [-74.7, 10.9], 7: [-74.7, 10.91], 8: [-74.805, 10.9501],
};
const via = (id: number, nodes: number[], tags: Record<string, string>): ElementoRed => ({
  type: "way", id, nodes, geometry: nodes.map((n) => ({ lon: N[n][0], lat: N[n][1] })), tags: { highway: "residential", ...tags },
});
const giro = (from: number, viaNodo: number, to: number, restriction: string, extra: Record<string, string> = {}): ElementoRed => ({
  type: "relation", id: 900, tags: { type: "restriction", restriction, ...extra },
  members: [{ type: "way", ref: from, role: "from" }, { type: "node", ref: viaNodo, role: "via" }, { type: "way", ref: to, role: "to" }],
});
const BASE = [
  via(10, [1, 8, 2], { name: "Calle 30 Ñ", highway: "primary", oneway: "yes" }), via(11, [2, 3], { name: "Calle 30 Ñ" }),
  via(12, [4, 2, 5], { oneway: "-1" }), via(13, [6, 7], {}),
];

test("parte las vías en los cruces, respeta el sentido y quita lo suelto", () => {
  const { red } = armarRed(BASE);
  assert.equal(red.aristas.length, 4);
  assert.equal(red.nodos.length, 5);
  assert.deepEqual([red.aristas[0].ida, red.aristas[0].vuelta, red.aristas[0].clase, red.aristas[0].forma.length], [true, false, "principal", 1]);
  assert.deepEqual([red.aristas[2].ida, red.aristas[2].vuelta], [false, true]);
  assert.ok(Math.abs(red.aristas[1].largoM - 1092) < 10);
});

test("ubica las prohibiciones de giro y cuenta las que no se pueden ubicar", () => {
  const r = armarRed([...BASE, giro(10, 2, 11, "no_left_turn"), giro(10, 2, 12, "no_right_turn"), giro(10, 2, 11, "no_u_turn", { except: "psv" })]);
  // La 12 pasa de largo por el cruce: no dice hacia cuál de sus dos lados.
  assert.deepEqual([r.red.prohibiciones, r.prohibicionesSinUbicar], [[{ de: 0, nodo: 1, a: 1, solo: false }], 1]);
});

test("no manda al bus por Transmetro, parqueaderos ni vías privadas, salvo que una ruta pase por ahí", () => {
  assert.deepEqual(
    [{ highway: "busway" }, { highway: "trunk", access: "no", bus: "yes" }, { highway: "service", service: "parking_aisle" }, { highway: "residential", access: "private" }, { highway: "footway" }, { highway: "trunk_link" }, { highway: "service" }].map((t) => viaSirve(t as unknown as Record<string, string>)),
    [false, false, false, false, false, true, true]
  );
  const privada = via(14, [3, 4], { access: "private" });
  assert.equal(armarRed([...BASE, privada]).red.aristas.length, 4);
  assert.equal(armarRed([...BASE, privada], new Set([14])).red.aristas.length, 5);
});

test("el archivo se lee igual que se escribió", () => {
  const { red } = armarRed([...BASE, giro(10, 2, 11, "only_straight_on")]);
  const bytes = codificarRed(red);
  // Metido en un búfer más grande, como llega de una descarga.
  const corrido = new Uint8Array(bytes.length + 3);
  corrido.set(bytes, 3);
  const leida = leerRed(corrido.subarray(3));
  assert.deepEqual(leida, { ...red, aristas: red.aristas.map((a) => ({ ...a, largoM: Math.round(a.largoM * 10) / 10 })) });
  assert.throws(() => leerRed(bytes.subarray(0, 60)));
  assert.throws(() => leerRed(new Uint8Array(40)), /no es una red/);
});
