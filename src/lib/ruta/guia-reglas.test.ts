import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { indexarLinea } from "../operativo/rutas-gps-reglas";
import type { Coord } from "../operativo/rutas-kml-reglas";
import { longitudDe, puntoEnAvance, rumboEnAvance } from "./avance-reglas";
import { recorrerCompleta } from "./estudio-reglas";
import { avanzar, estadoInicial, guardarEstado, leerEstado, prepararGuia, textoDeGiro, type EstadoGuia, type GuiaLista, type OpcionesGuia, type PasoGuia } from "./guia-reglas";
import type { Lectura } from "./lectura-reglas";
import { FORMATO_PAQUETE, MOTOR_INICIAL, type AvisoPaquete, type PaqueteRuta, type PuntoPaquete } from "./paquete";

const [LON, LAT] = [-74.8, 10.95];
const M = 111_320;
/** Metros al oriente y al norte de un sitio de Barranquilla. */
const en = (x: number, y: number): Coord => [LON + x / (M * Math.cos((LAT * Math.PI) / 180)), LAT + y / M];
/** 21 de diciembre a mediodía en Bogotá: sin sol bajo. */
const T0 = Date.parse("2026-12-21T17:00:00Z");

const punto = (orden: number, avanceM: number, minutos: number | null = null, extra: Partial<PuntoPaquete> = {}): PuntoPaquete => ({
  id: `p${orden}`, abreviatura: `R${orden}`, nombre: `Reloj ${orden}`, orden, avanceM, radioM: 40, minutos, minutosPorHora: {}, fotos: [], ...extra,
});
const aviso = (extra: Partial<AvisoPaquete>): AvisoPaquete => ({
  id: "a", tipo: "advertencia", icono: "otro", texto: "Cuidado aquí", voz: "Cuidado aquí", vozAudio: null, vozAudioSeg: null,
  avanceM: 1000, avanceFinM: null, metrosAntes: 150, repetirCadaM: null, critico: false, soloConLluvia: false, fotos: [], ...extra,
});
function ruta(linea: Coord[], extra: Partial<PaqueteRuta> = {}): PaqueteRuta {
  return {
    formato: FORMATO_PAQUETE, ruta: "X", version: 1, generado: "", kmlId: 1, kmlVersion: 1, linea, longitudM: longitudDe(indexarLinea(linea)),
    motor: MOTOR_INICIAL, salida: { texto: null, fotos: [] }, puntos: [], giros: [], limites: [], avisos: [],
    tiempo: { aviso: "tarde_y_adelanto", margenMin: 2 }, sol: { aviso: true }, baseVersion: null, medios: [], ...extra,
  };
}
const guia = (p: PaqueteRuta, o: Partial<OpcionesGuia> = {}) => prepararGuia(p, { modo: "calle", llueve: false, despachoT: T0, red: null, ...o });

interface Viaje {
  e: EstadoGuia;
  pasos: PasoGuia[];
  voces: string[];
}
/** Pasa lecturas una por segundo. */
function andar(g: GuiaLista, lecturas: Lectura[], e: EstadoGuia = estadoInicial(g)): Viaje {
  const pasos: PasoGuia[] = [];
  for (const l of lecturas) {
    const p = avanzar(g, e, l);
    e = p.estado;
    pasos.push(p);
  }
  return { e, pasos, voces: pasos.flatMap((p) => (p.voz ? [p.voz.texto] : [])) };
}
/** Lecturas sobre una línea, cada segundo, de `desde` a `hasta`. */
function sobre(linea: Coord[], desde: number, hasta: number, t: number, kph = 36, extra: Partial<Lectura> = {}): Lectura[] {
  const l = indexarLinea(linea);
  const out: Lectura[] = [];
  for (let m = desde, i = 0; m <= hasta; m += kph / 3.6, i++) {
    out.push({ t: t + i * 1000, punto: puntoEnAvance(l, m), precisionM: 5, kph, rumbo: rumboEnAvance(l, m), ...extra });
  }
  return out;
}
const ultima = (l: Lectura[]) => l[l.length - 1].t + 1000;

const RECTA = [en(0, 0), en(0, 6000)];

describe("avance y desvíos", () => {
  it("una lectura suelta mala no saca de la ruta ni la mueve", () => {
    const g = guia(ruta(RECTA));
    const ls = sobre(RECTA, 0, 1000, T0);
    ls[50] = { ...ls[50], punto: en(400, 500) };
    const v = andar(g, ls);
    assert.equal(v.e.fase, "en_ruta");
    assert.equal(v.e.salidas.length, 0);
    assert.ok(Math.abs(v.e.avanceM - 1000) < 15);
  });

  it("con 20 malas seguidas sigue avanzando y no declara fuera", () => {
    const g = guia(ruta(RECTA));
    const ls = sobre(RECTA, 0, 1000, T0).map((l, i) => (i >= 40 && i < 60 ? { ...l, precisionM: 80, punto: [l.punto[0] + 0.0006, l.punto[1]] as Coord } : l));
    const v = andar(g, ls);
    assert.equal(v.e.salidas.length, 0);
    assert.equal(v.pasos[45].estado.avanceM, v.pasos[39].estado.avanceM);
    assert.ok(v.pasos[58].estado.gpsDebil);
    assert.ok(v.pasos[58].estado.avanceM > v.pasos[39].estado.avanceM + 100);
  });

  it("ida y vuelta por la misma calle: no salta de una a la otra", () => {
    const linea = [en(0, 0), en(0, 3000), en(8, 3000), en(8, 0)];
    const g = guia(ruta(linea));
    const largo = longitudDe(indexarLinea(linea));
    const v = andar(g, sobre(linea, 0, largo, T0));
    v.pasos.slice(0, 595).forEach((p, i) => assert.ok(Math.abs(p.estado.avanceM - i * 10) < 25, `lectura ${i}: ${p.estado.avanceM}`));
    assert.equal(v.e.fase, "terminada");
  });

  it("sale y llega al mismo sitio: arranca al principio y no termina de una", () => {
    const linea = [en(0, 0), en(0, 1500), en(1500, 1500), en(1500, 0), en(0, 0)];
    const g = guia(ruta(linea));
    const v = andar(g, sobre(linea, 0, 300, T0));
    assert.equal(v.e.fase, "en_ruta");
    assert.ok(v.e.avanceM < 320);
  });

  it("se sale y vuelve más adelante: lo dice y marca el reloj que quedó atrás", () => {
    const g = guia(ruta(RECTA, { puntos: [punto(1, 1500), punto(2, 4000)] }));
    const desvio = [en(0, 1000), en(500, 1000), en(500, 2200), en(0, 2200), en(0, 2600)];
    const a = sobre(RECTA, 0, 1000, T0);
    const b = sobre(desvio, 10, longitudDe(indexarLinea(desvio)), ultima(a));
    const v = andar(g, [...a, ...b]);
    assert.equal(v.e.fase, "en_ruta");
    assert.equal(v.e.salidas.length, 1);
    assert.ok(Math.abs(v.e.salidas[0].vuelveM! - 2200) < 60);
    assert.deepEqual(v.e.pasados.map((p) => [p.orden, p.saltado]), [[1, true]]);
    assert.ok(v.voces.some((x) => x.startsWith("Se salió de la ruta")));
    assert.ok(v.voces.includes("Quedó atrás la marcación de Reloj 1"));
  });

  it("un salto de 2 km no lo da por adelante sin mirar", () => {
    const g = guia(ruta(RECTA));
    const a = sobre(RECTA, 0, 1000, T0);
    const v = andar(g, [...a, ...sobre(RECTA, 3000, 3200, ultima(a))]);
    assert.equal(v.e.fase, "en_ruta");
    assert.ok(Math.abs(v.e.avanceM - 3200) < 20);
  });

  it("sin rumbo ni velocidad del GPS también sabe que volvió, y cuándo va al revés", () => {
    const g = guia(ruta(RECTA));
    const solo = { rumbo: null, kph: null };
    const desvio = [en(0, 1000), en(500, 1000), en(500, 2200), en(0, 2200), en(0, 2600)];
    const a = sobre(RECTA, 0, 1000, T0, 36, solo);
    const v = andar(g, [...a, ...sobre(desvio, 10, longitudDe(indexarLinea(desvio)), ultima(a), 36, solo)]);
    assert.equal(v.e.fase, "en_ruta");
    assert.ok(Math.abs(v.e.salidas[0].vuelveM! - 2200) < 80);
    const alReves = [en(0, 1000), en(0, 400)];
    assert.equal(andar(g, [...a, ...sobre(alReves, 10, 600, ultima(a), 36, solo)]).e.fase, "fuera");
  });

  it("un trancón no lo adelanta, aunque el GPS tiemble junto a la calle de vuelta", () => {
    const linea = [en(0, 0), en(0, 1040), en(12, 1040), en(12, 0)];
    const g = guia(ruta(linea));
    const a = sobre(linea, 0, 1000, T0);
    const quieto = Array.from({ length: 600 }, (_, i): Lectura => ({ t: ultima(a) + i * 1000, punto: en(14 * Math.sin(i), 1000 + 14 * Math.cos(i)), precisionM: 10, kph: 0, rumbo: null }));
    const v = andar(g, [...a, ...quieto]);
    assert.ok(Math.abs(v.e.avanceM - 1000) < 20, String(v.e.avanceM));
    assert.equal(v.e.salidas.length, 0);
  });

  it("la app se cierra cuatro minutos y sigue donde va el bus, sin decir que se salió", () => {
    const g = guia(ruta(RECTA, { puntos: [punto(1, 500), punto(2, 5000)] }));
    const a = andar(g, sobre(RECTA, 0, 1000, T0));
    const v = andar(g, sobre(RECTA, 3400, 3800, a.e.t + 240_000), leerEstado(guardarEstado(a.e)));
    assert.ok(Math.abs(v.e.avanceM - 3800) < 15);
    assert.deepEqual([v.e.salidas.length, v.e.pasados.length], [0, 1]);
  });

  it("cruzar la ruta de lado no es haber vuelto", () => {
    const g = guia(ruta(RECTA));
    const a = sobre(RECTA, 0, 1000, T0);
    const cruce = [en(0, 1000), en(300, 1000), en(300, 1400), en(-300, 1400)];
    const v = andar(g, [...a, ...sobre(cruce, 10, longitudDe(indexarLinea(cruce)), ultima(a))]);
    assert.equal(v.e.fase, "fuera");
  });

  it("saltar en la vista previa no dice lo de atrás", () => {
    const g = guia(ruta(RECTA, { avisos: [aviso({ avanceM: 500 })], puntos: [punto(1, 800)] }), { modo: "estudio" });
    const v = andar(g, sobre(RECTA, 2000, 2300, T0), estadoInicial(g, 2000));
    assert.deepEqual(v.voces, []);
    assert.equal(v.e.pasados.length, 1);
  });
});

describe("qué se dice", () => {
  it("de lejos, la distancia va en kilómetros", () => {
    const g = { maniobra: "derecha", calle: null } as const;
    assert.equal(textoDeGiro(g, 1480), "En 1,5 km, gire a la derecha");
    assert.equal(textoDeGiro(g, 1010), "En 1 km, gire a la derecha");
    assert.equal(textoDeGiro(g, 74), "En 70 metros, gire a la derecha");
  });

  it("el giro se anuncia a 200 y a 50 metros", () => {
    const linea = [en(0, 0), en(0, 1000), en(1000, 1000)];
    const g = guia(ruta(linea, { giros: [{ avanceM: 1000, maniobra: "derecha", calle: "Calle 30", dificil: false }] }));
    const v = andar(g, sobre(linea, 0, 1500, T0));
    assert.deepEqual(v.voces, ["En 200 metros, gire a la derecha por Calle 30", "Gire a la derecha por Calle 30"]);
  });

  it("dos avisos en el mismo sitio: primero el peligro y no se enciman", () => {
    const g = guia(ruta(RECTA, { avisos: [aviso({ voz: "Buses parados", texto: "Buses parados" }), aviso({ tipo: "peligro", voz: "Curva cerrada", texto: "Curva cerrada" })] }));
    const v = andar(g, sobre(RECTA, 0, 1500, T0));
    assert.deepEqual(v.voces, ["Curva cerrada", "Buses parados"]);
    const dichas = v.pasos.filter((p) => p.voz);
    assert.ok(dichas[1].estado.t - dichas[0].estado.t >= 1500);
    const en1000 = v.pasos.find((p) => p.estado.avanceM >= 1000)!;
    assert.deepEqual(en1000.pantalla.franja, { tipo: "peligro", texto: "Curva cerrada" });
    assert.deepEqual(en1000.pantalla.otros, ["Buses parados"]);
  });

  it("un tramo con repetición suena cada tanto; uno crítico suena otra vez encima", () => {
    const g = guia(ruta(RECTA, { avisos: [aviso({ avanceFinM: 2600, repetirCadaM: 500 })] }));
    assert.equal(andar(g, sobre(RECTA, 0, 3500, T0)).voces.length, 4);
    const c = guia(ruta(RECTA, { avisos: [aviso({ critico: true })] }));
    assert.equal(andar(c, sobre(RECTA, 0, 1500, T0)).voces.length, 2);
  });

  it("el arroyo solo existe si llueve, y entonces es peligro", () => {
    const p = ruta(RECTA, { avisos: [aviso({ soloConLluvia: true, tipo: "advertencia", voz: "Arroyo" })] });
    assert.deepEqual(andar(guia(p), sobre(RECTA, 0, 1500, T0)).voces, []);
    const v = andar(guia(p, { llueve: true }), sobre(RECTA, 0, 1500, T0));
    assert.deepEqual(v.voces, ["Arroyo"]);
    assert.equal(v.pasos.find((x) => x.voz)!.voz!.prioridad, "peligro");
  });

  it("exceso de velocidad: una vez por zona y con margen", () => {
    const p = ruta(RECTA, { limites: [{ desdeM: 0, hastaM: 2000, kph: 30 }, { desdeM: 2000, hastaM: 6000, kph: 50 }] });
    const v = andar(guia(p), sobre(RECTA, 0, 3000, T0, 40));
    assert.deepEqual(v.voces, ["El límite aquí es 30"]);
    assert.ok(v.pasos[10].pantalla.excede);
    assert.deepEqual(andar(guia(p), sobre(RECTA, 0, 1500, T0, 32)).voces, []);
  });

  it("la foto del reloj gana a la del aviso", () => {
    const g = guia(ruta(RECTA, { puntos: [punto(1, 1000, null, { fotos: ["reloj"] })], avisos: [aviso({ avanceM: 900, avanceFinM: 1300, metrosAntes: 300, fotos: ["aviso"] })] }));
    const v = andar(g, sobre(RECTA, 0, 1500, T0));
    const fotos = (m: number) => v.pasos.find((p) => p.estado.avanceM >= m)!.pantalla.fotos;
    assert.deepEqual([fotos(650), fotos(900), fotos(1200), fotos(1400)], [["aviso"], ["reloj"], ["aviso"], []]);
  });
});

describe("tiempo entre relojes", () => {
  const p = (extra: Partial<PaqueteRuta> = {}) => ruta(RECTA, { puntos: [punto(1, 2000, 4), punto(2, 5000, 10)], ...extra });

  it("dice cuánto va tarde una vez por tramo, y nunca pide correr", () => {
    const v = andar(guia(p(), { despachoT: T0 - 4 * 60_000 }), sobre(RECTA, 0, 4900, T0));
    assert.equal(v.voces.filter((x) => x.includes("tarde para")).length, 2);
    assert.ok(v.voces.some((x) => x.startsWith("Reloj 1, minuto 7: 3 tarde")), v.voces.join(" / "));
    assert.ok(!v.voces.some((x) => /aceler|corr|recuper/i.test(x)));
  });

  it("no dice el atraso si va en el límite; sí lo muestra", () => {
    const v = andar(guia(p({ limites: [{ desdeM: 0, hastaM: 6000, kph: 36 }] }), { despachoT: T0 - 6 * 60_000 }), sobre(RECTA, 0, 1500, T0));
    assert.deepEqual(v.voces, []);
    assert.equal(v.pasos[100].pantalla.tiempo?.estado, "tarde");
  });

  it("adelantado: pide calma, salvo que solo se avise el atraso", () => {
    const ls = sobre(RECTA, 0, 1500, T0, 54);
    const lento = { puntos: [punto(1, 2000, 20)] };
    assert.ok(andar(guia(p(lento)), ls).voces[0].endsWith("puede ir con más calma"));
    assert.deepEqual(andar(guia(p({ ...lento, tiempo: { aviso: "solo_tarde", margenMin: 2 } })), ls).voces, []);
  });

  it("sin hora de cartulina cuenta desde que arranca", () => {
    const quieto = sobre(RECTA, 0, 0, T0).concat(Array.from({ length: 300 }, (_, i) => ({ t: T0 + (i + 1) * 1000, punto: en(0, 0), precisionM: 5, kph: 0, rumbo: null })));
    const v = andar(guia(p(), { despachoT: null }), [...quieto, ...sobre(RECTA, 10, 500, ultima(quieto))]);
    assert.ok(v.e.despachoT! >= T0 + 290_000);
  });

  it("en estudio no hay tiempo, exceso ni sol", () => {
    const g = guia(p({ limites: [{ desdeM: 0, hastaM: 6000, kph: 20 }] }), { modo: "estudio" });
    const v = andar(g, sobre(RECTA, 0, 1500, Date.parse("2026-06-21T11:00:00Z")));
    assert.deepEqual(v.voces, []);
    assert.equal(v.pasos[50].pantalla.tiempo, null);
  });
});

describe("sol de frente", () => {
  const AMANECE = Date.parse("2026-12-21T11:50:00Z");
  /** 1 km al norte y luego hacia el oriente-suroriente, donde sale el sol en diciembre. */
  const linea = [en(0, 0), en(0, 1000), en(2800, -100), en(0, -50)];
  const p = ruta(linea, { giros: [{ avanceM: 1000, maniobra: "derecha", calle: null, dificil: false }] });

  it("avisa antes de girar hacia el sol, una vez, y no en la vuelta", () => {
    const v = andar(guia(p, { despachoT: AMANECE }), sobre(linea, 0, 5000, AMANECE, 54));
    const sol = v.voces.filter((x) => /sol/i.test(x));
    assert.deepEqual(sol, ["Al girar, sol de frente"]);
  });

  it("con lluvia o apagado no dice nada", () => {
    const ls = sobre(linea, 0, 3000, AMANECE, 54);
    assert.ok(!andar(guia(p, { llueve: true }), ls).voces.some((x) => /sol/i.test(x)));
    assert.ok(!andar(guia({ ...p, sol: { aviso: false } }), ls).voces.some((x) => /sol/i.test(x)));
  });
});

describe("terminar y recorrer completa", () => {
  it("al salir del patio por donde también se llega, espera a la salida", () => {
    const linea = [en(0, 0), en(0, 3000), en(3000, 3000), en(3000, 0), en(0, 0)];
    const g = guia(ruta(linea, { puntos: [punto(1, 1000), punto(2, 12_000)] }));
    // Viene por la última calle y arranca la ruta.
    const patio = sobre([en(150, 0), en(0, 0)], 0, 140, T0);
    const v = andar(g, [...patio, ...sobre(linea, 0, 1500, ultima(patio))]);
    assert.deepEqual(v.e.pasados.map((p) => [p.orden, p.saltado]), [[1, false]]);
    // Al llegar para antes del punto del terminal: el reloj cuenta.
    const fin = andar(g, sobre(linea, 11_000, 11_970, T0), estadoInicial(g, 11_000)).e;
    assert.equal(fin.fase, "terminada");
    assert.deepEqual(fin.pasados.map((p) => p.orden), [1, 2]);
  });

  it("termina si se queda quieto casi al final, no en un semáforo de la mitad", () => {
    const g = guia(ruta(RECTA));
    const parar = (m: number) => {
      const a = sobre(RECTA, Math.max(0, m - 500), m, T0);
      const q = Array.from({ length: 200 }, (_, i): Lectura => ({ t: ultima(a) + i * 1000, punto: en(0, m), precisionM: 5, kph: 0, rumbo: null }));
      return andar(g, [...a, ...q], estadoInicial(g, Math.max(0, m - 500))).e.fase;
    };
    assert.equal(parar(3000), "en_ruta");
    assert.equal(parar(5880), "terminada");
  });

  it("la vista previa pasa por todo y avisa si la voz no alcanza", () => {
    const g = guia(ruta(RECTA, { puntos: [punto(1, 2000)], avisos: [aviso({})] }), { modo: "estudio" });
    assert.deepEqual(recorrerCompleta(g), { termino: true, sinDecir: [], avanceM: recorrerCompleta(g).avanceM });
    const largo = "esto es muy largo ".repeat(30);
    const lleno = guia(ruta(RECTA, { avisos: [aviso({ voz: largo, tipo: "peligro" }), aviso({ voz: "No alcanza", avanceM: 1050 })] }), { modo: "estudio" });
    assert.ok(recorrerCompleta(lleno).sinDecir[0].endsWith("No alcanza"));
  });
});

it("en estudio sin hora de cartulina muestra el minuto general, no el de una hora inventada", () => {
  const g = guia(ruta(RECTA, { puntos: [punto(1, 3000, 26, { minutosPorHora: { "19": 24 } })] }), { modo: "estudio", despachoT: null });
  const v = andar(g, sobre(RECTA, 0, 1000, 1000));
  assert.equal(v.pasos.at(-1)!.pantalla.proximo?.minuto, 26);
});
