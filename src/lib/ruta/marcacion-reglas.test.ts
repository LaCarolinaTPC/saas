import { test } from "node:test";
import assert from "node:assert/strict";
import { indexarLinea } from "../operativo/rutas-gps-reglas";
import type { Coord } from "../operativo/rutas-kml-reglas";
import { candidatos, longitudDe, proyectarEnVentana, puntoEnAvance, rumboEnAvance } from "./avance-reglas";
import { moverPunto, planillaDesdeGema, ubicarEnOrden, validarOrden, type FilaGema, type PuntoEnRuta } from "./marcacion-reglas";

// Metros a grados cerca de Barranquilla (lat 11°).
const LAT0 = 10.95;
const LON0 = -74.8;
const mLat = 1 / 110_574;
const mLon = 1 / (111_320 * Math.cos((LAT0 * Math.PI) / 180));
/** Punto a `este` y `norte` metros del origen. */
const en = (este: number, norte: number): Coord => [LON0 + este * mLon, LAT0 + norte * mLat];

/**
 * Ruta de prueba, como la A -- 16: sale de la terminal, sube 1 km al norte,
 * va 2 km al este por una calle, se devuelve por LA MISMA calle y baja de
 * nuevo a la terminal. Total 6 km. La calle se recorre dos veces:
 * ida = avance 1.000 a 3.000, vuelta = 3.000 a 5.000.
 */
const linea = indexarLinea([en(0, 0), en(0, 1000), en(1000, 1000), en(2000, 1000), en(1000, 1000), en(0, 1000), en(0, 0)]);
// La conversión de metros a grados de aquí es aproximada (hasta 0,6 % frente a la del trazado).
const cerca = (a: number, b: number, tol = 3) => {
  const margen = Math.max(tol, Math.abs(b) * 0.006);
  assert.ok(Math.abs(a - b) <= margen, `${a} no está a ${margen} de ${b}`);
};

test("la línea de prueba mide 6 km y un punto de la calle tiene dos pasadas", () => {
  cerca(longitudDe(linea), 6000, 10);
  const c = candidatos(linea, en(500, 1010), 60);
  assert.equal(c.length, 2);
  cerca(c[0].avanceM, 1500, 5);
  cerca(c[1].avanceM, 4500, 5);
  cerca(c[0].distanciaM, 10, 1);
});

test("puntoEnAvance y rumboEnAvance distinguen la ida de la vuelta", () => {
  const ida = puntoEnAvance(linea, 1500);
  const vuelta = puntoEnAvance(linea, 4500);
  cerca((ida[0] - LON0) / mLon, 500, 10);
  cerca((vuelta[0] - LON0) / mLon, 500, 10);
  cerca(rumboEnAvance(linea, 1500), 90, 1);
  cerca(rumboEnAvance(linea, 4500), 270, 1);
  assert.deepEqual(puntoEnAvance(linea, -50), linea.coords[0]);
  assert.deepEqual(puntoEnAvance(linea, 99_999), linea.coords[linea.coords.length - 1]);
});

test("proyectarEnVentana: en la misma calle sigue en la ida o en la vuelta según de dónde viene", () => {
  const punto = en(700, 1004);
  const ida = proyectarEnVentana(linea, punto, 1650)!;
  cerca(ida.avanceM, 1700, 5);
  const vuelta = proyectarEnVentana(linea, punto, 4250)!;
  cerca(vuelta.avanceM, 4300, 5);
  // Lejos de la ventana: devuelve lo más cercano DENTRO de ella, con su distancia.
  const lejos = proyectarEnVentana(linea, en(0, 0), 2000)!;
  assert.ok(lejos.avanceM >= 1900 && lejos.avanceM <= 2500);
  assert.ok(lejos.distanciaM > 1000);
});

test("proyectarEnVentana: con rumbo, en el retorno escoge el tramo que va en su sentido", () => {
  // En la punta (avance 3.000) la ventana alcanza la ida y la vuelta.
  const p = proyectarEnVentana(linea, en(1900, 1000), 2950, { rumbo: 270, velocidadKph: 30 })!;
  cerca(p.avanceM, 3100, 5);
  assert.equal(p.sentidoOk, true);
});

const filasGema = (): FilaGema[] => [
  // K8: 26 min; a las 17 h, 31.
  { abreviatura: "K8C-S", punto_control: "K8-C38B", hora: 5, minutos: 26, viajes: 40 },
  { abreviatura: "K8C-S", punto_control: "K8-C38B", hora: 17, minutos: 31, viajes: 12 },
  { abreviatura: "K8C-S", punto_control: "K8-C38B", hora: 17, minutos: 26, viajes: 3 },
  { abreviatura: "CALA-S", punto_control: "CALANCALA", hora: 5, minutos: 46, viajes: 40 },
  { abreviatura: "CALA-S", punto_control: "CALANCALA", hora: 17, minutos: 52, viajes: 15 },
  { abreviatura: "PRA-S", punto_control: "HOTEL DEL PRADO", hora: 5, minutos: 61, viajes: 40 },
  { abreviatura: "PRA-S", punto_control: "HOTEL DEL PRADO", hora: 17, minutos: 61, viajes: 15 },
  { abreviatura: "TER-S", punto_control: "TERMINAL LA CAROLINA", hora: 5, minutos: 126, viajes: 40 },
  { abreviatura: "TER-S", punto_control: "TERMINAL LA CAROLINA", hora: 17, minutos: 126, viajes: 15 },
  // Un viaje reprogramado a otra ruta: ruido.
  { abreviatura: "VLL-S", punto_control: "VILLA CAROLINA", hora: 5, minutos: 87, viajes: 2 },
];

test("planillaDesdeGema: orden por minuto, el más común por hora y sin el ruido", () => {
  const p = planillaDesdeGema(filasGema());
  assert.deepEqual(p.map((x) => x.abreviatura), ["K8C-S", "CALA-S", "PRA-S", "TER-S"]);
  assert.deepEqual(p.map((x) => x.orden), [1, 2, 3, 4]);
  assert.equal(p[0].minutos, 26);
  assert.deepEqual(p[0].minutosPorHora, { "5": 26, "17": 31 });
  assert.equal(p[3].nombre, "TERMINAL LA CAROLINA");
});

test("ubicarEnOrden: el primer reloj queda en la ida aunque la vuelta pase por el mismo sitio (caso K8-C38B)", () => {
  const planilla = planillaDesdeGema(filasGema());
  const u = ubicarEnOrden(linea, planilla, [
    // K8: a 12 m de la calle; la vuelta pasa igual de cerca.
    { nombre: "K8-C38B", lat: en(500, 1012)[1], lon: en(500, 1012)[0] },
    // Calancala: en la punta.
    { nombre: "Calancala", lat: en(1990, 1005)[1], lon: en(1990, 1005)[0] },
    // Hotel del Prado: sobre la misma calle, pero va DESPUÉS de Calancala: es la vuelta.
    { nombre: "HOTEL DEL PRADO", lat: en(1200, 995)[1], lon: en(1200, 995)[0] },
    // La terminal no tiene geocerca.
  ]);
  assert.deepEqual(u.map((x) => x.abreviatura), ["K8C-S", "CALA-S", "PRA-S", "TER-S"]);
  cerca(u[0].avanceM, 1500, 5);
  assert.ok(u[1].avanceM > 2900 && u[1].avanceM < 3100);
  cerca(u[2].avanceM, 3800, 5);
  assert.equal(u[0].origen, "geocerca");
  cerca(u[0].distanciaM!, 12, 1);
  // Terminal sin geocerca: al final del trazado.
  assert.equal(u[3].origen, "final");
  cerca(u[3].avanceM, 6000, 10);
  assert.equal(u[3].distanciaM, null);
  assert.equal(validarOrden(u.map((x) => ({ id: x.abreviatura, nombre: x.nombre, orden: x.orden, avanceM: x.avanceM }))), null);
});

test("ubicarEnOrden: un punto intermedio sin geocerca se reparte por minutos entre sus vecinos", () => {
  const planilla = planillaDesdeGema(filasGema());
  const u = ubicarEnOrden(linea, planilla, [
    { nombre: "K8-C38B", lat: en(500, 1000)[1], lon: en(500, 1000)[0] },
    { nombre: "HOTEL DEL PRADO", lat: en(1200, 1000)[1], lon: en(1200, 1000)[0] },
  ]);
  // K8 a 1.500 (min 26); Prado en la ida 2.200 (min 61); Calancala (min 46) va en medio.
  cerca(u[0].avanceM, 1500, 10);
  cerca(u[2].avanceM, 2200, 10);
  assert.equal(u[1].origen, "interpolado");
  cerca(u[1].avanceM, 1500 + ((46 - 26) / (61 - 26)) * 700, 10);
});

test("ubicarEnOrden: una terminal con geocerca queda al final, no en la salida", () => {
  const planilla = planillaDesdeGema(filasGema());
  const u = ubicarEnOrden(linea, planilla, [
    { nombre: "K8-C38B", lat: en(500, 1000)[1], lon: en(500, 1000)[0] },
    { nombre: "TERMINAL LA CAROLINA", lat: en(5, 20)[1], lon: en(5, 20)[0] },
  ]);
  const ter = u.find((x) => x.abreviatura === "TER-S")!;
  assert.equal(ter.origen, "geocerca");
  assert.ok(ter.avanceM > 5900);
});

const enRuta = (): PuntoEnRuta[] => [
  { id: "k8", nombre: "K8-C38B", orden: 1, avanceM: 1500 },
  { id: "cala", nombre: "CALANCALA", orden: 2, avanceM: 3000 },
  { id: "pra", nombre: "HOTEL DEL PRADO", orden: 3, avanceM: 3800 },
  { id: "ter", nombre: "TERMINAL", orden: 4, avanceM: 6000 },
];

test("moverPunto: toma la pasada que respeta el orden", () => {
  // El Prado se suelta en este 900 de la calle: la ida (1.900) no sirve, la vuelta (4.100) sí.
  const r = moverPunto(linea, enRuta(), "pra", en(900, 1008));
  assert.ok(r.ok);
  if (r.ok) {
    cerca(r.avanceM, 4100, 5);
    cerca(r.distanciaM, 8, 1);
  }
  // K8 en el mismo sitio: solo sirve la ida.
  const k = moverPunto(linea, enRuta(), "k8", en(900, 1008));
  assert.ok(k.ok && Math.abs(k.avanceM - 1900) < 5);
});

test("moverPunto: no deja guardar fuera del orden ni lejos del trazado", () => {
  // K8 después de la terminal de bajada: la única pasada cercana es el tramo final o el inicial.
  const fuera = moverPunto(linea, enRuta(), "cala", en(0, 500));
  assert.ok(!fuera.ok);
  if (!fuera.ok) assert.match(fuera.error, /orden de la planilla/);
  const lejos = moverPunto(linea, enRuta(), "k8", en(900, 1400));
  assert.ok(!lejos.ok);
  if (!lejos.ok) assert.match(lejos.error, /sobre el trazado \(quedó a 40\d m\)/);
  assert.ok(!moverPunto(linea, enRuta(), "no-existe", en(0, 0)).ok);
});

test("validarOrden señala el punto que quedó atrás", () => {
  const mal = enRuta();
  mal[0].avanceM = 4500; // K8 en la vuelta
  assert.match(validarOrden(mal)!, /CALANCALA.*queda antes de «K8-C38B»/);
});
