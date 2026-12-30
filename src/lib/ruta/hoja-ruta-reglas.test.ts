import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { indexarLinea } from "../operativo/rutas-gps-reglas";
import type { Coord } from "../operativo/rutas-kml-reglas";
import { longitudDe } from "./avance-reglas";
import { fichaDe, textosDeFicha } from "./dificultad-reglas";
import type { Maniobra } from "./giros-reglas";
import { HOJAS_POR_DEFECTO, filasDeHoja, hojasPorDefecto, tramosDeSol } from "./hoja-ruta-reglas";
import { MOTOR_INICIAL, huellaDe, type AvisoPaquete, type PaqueteRuta } from "./paquete";

const M = 111_320;
const en = (x: number, y: number): Coord => [-74.8 + x / (M * Math.cos((10.95 * Math.PI) / 180)), 10.95 + y / M];
/** 5 km hacia donde se pone el sol en diciembre, y de vuelta. */
const LINEA = [en(0, 0), en(-4500, -2150), en(0, 0)];
const LARGO = longitudDe(indexarLinea(LINEA));
const TARDE = Date.parse("2026-12-21T17:00:00-05:00");
const MEDIODIA = Date.parse("2026-12-21T11:00:00-05:00");

const giro = (avanceM: number, maniobra: Maniobra, dificil = false) => ({ avanceM, maniobra, calle: "Calle 1", dificil });
const aviso = (extra: Partial<AvisoPaquete>): AvisoPaquete => ({
  id: "a", tipo: "advertencia", icono: "otro", texto: "Ojo", voz: null, vozAudio: null, vozAudioSeg: null, avanceM: 1000, avanceFinM: null,
  metrosAntes: 150, repetirCadaM: null, critico: false, soloConLluvia: false, fotos: [], ...extra,
});
const ruta = (extra: Partial<PaqueteRuta> = {}): PaqueteRuta => ({
  formato: 1, ruta: "X", version: 1, generado: "", kmlId: 1, kmlVersion: 1, linea: LINEA, longitudM: LARGO, motor: MOTOR_INICIAL,
  salida: { texto: "Patio", fotos: [] }, limites: [], avisos: [], giros: [],
  puntos: [
    { id: "1", abreviatura: "A", nombre: "Troja", orden: 1, avanceM: LARGO / 2, radioM: 40, minutos: 15, minutosPorHora: { "17": 10 }, fotos: [] },
    { id: "2", abreviatura: "B", nombre: "Terminal", orden: 2, avanceM: LARGO, radioM: 40, minutos: 30, minutosPorHora: {}, fotos: [] },
  ],
  tiempo: { aviso: "tarde_y_adelanto", margenMin: 2 }, sol: { aviso: true }, baseVersion: 1, medios: [], ...extra,
});

describe("dificultad", () => {
  it("la misma ruta con más giros a la izquierda sube de nivel", () => {
    const con = (n: number) => fichaDe(ruta({ giros: Array.from({ length: n }, (_, i) => giro(i * 50, "izquierda")) }));
    assert.deepEqual([con(5).nivel, con(70).nivel, con(110).nivel], ["facil", "moderado", "dificil"]);
  });

  it("cuenta cada cosa una vez; las zonas escolares montadas no se suman doble", () => {
    const f = fichaDe(ruta({
      giros: [giro(100, "izquierda"), giro(200, "leve_izquierda"), giro(300, "derecha"), giro(400, "glorieta")],
      avisos: [
        aviso({ icono: "colegio", avanceM: 1000, avanceFinM: 1500 }), aviso({ icono: "colegio", avanceM: 1300 }), aviso({ icono: "colegio", avanceM: 1400, avanceFinM: 1800 }),
        aviso({ tipo: "peligro", critico: true }), aviso({ icono: "arroyo", tipo: "peligro", soloConLluvia: true }),
      ],
    }));
    assert.deepEqual([f.giros, f.girosIzquierda, f.glorietas, f.kmZonaEscolar, f.peligros, f.criticos, f.arroyos, f.minutos], [4, 2, 1, 0.8, 1, 1, 1, 30]);
    assert.ok(textosDeFicha(f).includes("1 arroyo"));
  });

  it("publicar con la ficha no hace ver la guía como cambiada", () => {
    const p = ruta();
    assert.equal(huellaDe({ ...p, dificultad: fichaDe(p) }), huellaDe(p));
  });
});

describe("hoja de ruta", () => {
  it("sol de frente en la ida y no en la vuelta, solo a la hora en que da", () => {
    const s = tramosDeSol(ruta(), TARDE);
    assert.equal(s.length, 1);
    assert.ok(s[0].desdeM === 0 && Math.abs(s[0].hastaM - LARGO / 2) < 60);
    assert.deepEqual(tramosDeSol(ruta(), MEDIODIA), []);
  });

  it("en orden, numerada, con los minutos de esa hora y sin repetir la llegada", () => {
    const p = ruta({
      giros: [giro(3000, "derecha"), giro(2000, "izquierda"), giro(4000, "derecha", true)],
      avisos: [aviso({ avanceM: 500 }), aviso({ avanceM: 600, tipo: "peligro", icono: "curva", texto: "Baje la velocidad" }), aviso({ avanceM: 700, soloConLluvia: true, icono: "arroyo", texto: "Arroyo hondo", avanceFinM: 900 }), aviso({ avanceM: 800, fotos: ["f"] })],
    });
    const f = filasDeHoja(p, TARDE);
    assert.deepEqual(f.map((x) => x.tipo), ["salida", "sol", "peligro", "arroyo", "aviso", "giro", "giro", "reloj", "reloj"]);
    assert.deepEqual(f.map((x) => x.n), [1, 2, 3, 4, 5, 6, 7, 8, 9]);
    assert.equal(f[7].minuto, 10);
    assert.equal(filasDeHoja(p, MEDIODIA).find((x) => x.tipo === "reloj")!.minuto, 15);
    assert.equal(f[2].texto, "Curva: Baje la velocidad");
    assert.equal(f[3].texto, "Arroyo hondo, hasta el km 0,9 (con lluvia)");
    assert.ok(f[6].texto.endsWith("(difícil)"));
  });

  it("sin relojes ni minutos sigue sirviendo", () => {
    const f = filasDeHoja(ruta({ puntos: [] }), TARDE);
    assert.deepEqual(f.map((x) => [x.tipo, x.minuto]), [["salida", 0], ["llegada", null]]);
  });

  it("marca hasta doce hojas, primero la salida, los relojes y los peligros", () => {
    const f = filasDeHoja(ruta({ giros: Array.from({ length: 20 }, (_, i) => giro(100 + i * 100, "glorieta")), avisos: [aviso({ tipo: "peligro", avanceM: 6000 })] }), MEDIODIA);
    const h = hojasPorDefecto(f);
    assert.equal(h.size, HOJAS_POR_DEFECTO);
    for (const x of f) if (["salida", "reloj", "peligro"].includes(x.tipo)) assert.ok(h.has(x.n));
  });
});
