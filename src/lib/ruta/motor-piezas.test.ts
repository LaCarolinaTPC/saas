import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { indexarLinea } from "../operativo/rutas-gps-reglas";
import type { Coord } from "../operativo/rutas-kml-reglas";
import { tramosSinCobertura } from "./cobertura-reglas";
import { usoDeLectura, type Lectura } from "./lectura-reglas";
import { armarPaquete, type EntradaPaquete, type PuntoPaquete } from "./paquete";
import type { AristaRed, RedCalles } from "./red-reglas";
import { buscarRegreso, indexarRed, maniobraDe } from "./regreso-reglas";
import { posicionSol, solDeFrenteHasta } from "./sol-reglas";
import { despachoCercano, minutoEsperado, vozDeTiempo } from "./tiempo-reglas";

const [LON, LAT] = [-74.8, 10.95];
const M = 111_320;
const en = (x: number, y: number): Coord => [LON + x / (M * Math.cos((LAT * Math.PI) / 180)), LAT + y / M];

describe("posición del sol en Barranquilla", () => {
  // Contra las horas del diseño; el rumbo, con 3° de margen.
  for (const [cuando, acimut, bajo] of [
    ["2026-12-21T06:50", 115, true], ["2026-12-21T17:00", 244, true], ["2026-03-20T06:30", 91, true],
    ["2026-06-21T17:45", 293, true], ["2026-12-21T12:00", 180, false], ["2026-12-21T05:30", 113, false],
  ] as const) {
    it(cuando, () => {
      const s = posicionSol(Date.parse(`${cuando}:00-05:00`), [LON, LAT]);
      assert.equal(s.altura > 0 && s.altura < 15, bajo, `altura ${s.altura}`);
      if (bajo) assert.ok(Math.abs(s.acimut - acimut) < 4, `acimut ${s.acimut}`);
    });
  }

  it("de frente en la ida y no en la vuelta; un tramo corto no cuenta", () => {
    const t = Date.parse("2026-12-21T17:00:00-05:00");
    const l = indexarLinea([en(0, 0), en(-2000, -950), en(0, 0)]);
    assert.ok(solDeFrenteHasta(l, 0, t)! > 2000);
    assert.equal(solDeFrenteHasta(l, 2400, t), null);
    assert.equal(solDeFrenteHasta(l, 2100, t), null);
  });
});

describe("tiempo entre relojes", () => {
  const p = (orden: number, avanceM: number, minutos: number | null, porHora = {}): PuntoPaquete => ({ id: "", abreviatura: "", nombre: "", orden, avanceM, radioM: 40, minutos, minutosPorHora: porHora, fotos: [] });
  it("reparte por distancia, usa la hora de despacho y salta el que no tiene minuto", () => {
    const ps = [p(1, 1000, 10, { "5": 8 }), p(2, 2000, null), p(3, 3000, 30)];
    assert.equal(minutoEsperado(ps, 500, 9), 5);
    assert.equal(minutoEsperado(ps, 500, 5), 4);
    assert.equal(minutoEsperado(ps, 2000, 9), 20);
    assert.equal(minutoEsperado(ps, 3500, 9), null);
  });
  it("textos", () => {
    const c = { aviso: "tarde_y_adelanto", margenMin: 2 } as const;
    assert.equal(vozDeTiempo(2, "Troja", c), null);
    assert.equal(vozDeTiempo(3, "Troja", c), "Va 3 minutos tarde para Troja");
    assert.equal(vozDeTiempo(-3, "Troja", { ...c, aviso: "solo_tarde" }), null);
  });
});

it("lecturas: una mala se ignora y pasados 10 s se usan", () => {
  const l = (t: number, precisionM: number | null): Lectura => ({ t, punto: en(0, 0), precisionM, kph: null, rumbo: null });
  assert.equal(usoDeLectura(null, l(0, 45), 45).uso, "buena");
  assert.equal(usoDeLectura(null, l(0, null), 45).uso, "buena");
  const mala = usoDeLectura(null, l(1000, 60), 45);
  assert.deepEqual(mala, { uso: "ignorar", malasDesde: 1000 });
  assert.equal(usoDeLectura(1000, l(12_000, 60), 45).uso, "debil");
});

/** Cuadrícula de 7 × 7 cruces cada 100 m; la ruta sube por x = 300. */
function cuadricula(cambiar: (a: AristaRed, de: [number, number], a2: [number, number]) => void = () => {}): RedCalles {
  const nodos: Coord[] = [];
  const id = (x: number, y: number) => y * 7 + x;
  for (let y = 0; y < 7; y++) for (let x = 0; x < 7; x++) nodos.push(en(x * 100, y * 100));
  const aristas: AristaRed[] = [];
  for (let y = 0; y < 7; y++) {
    for (let x = 0; x < 7; x++) {
      for (const [dx, dy] of [[1, 0], [0, 1]]) {
        if (x + dx > 6 || y + dy > 6) continue;
        const a: AristaRed = { desde: id(x, y), hasta: id(x + dx, y + dy), ida: true, vuelta: true, glorieta: false, clase: "terciaria", largoM: 100, nombre: dx ? `Calle ${y}` : `Carrera ${x}`, forma: [] };
        cambiar(a, [x, y], [x + dx, y + dy]);
        aristas.push(a);
      }
    }
  }
  return { nodos, aristas, prohibiciones: [] };
}
const RUTA = indexarLinea([en(300, 0), en(300, 600)]);
/** Empieza donde se sale: solo se puede volver hacia adelante. */
const DESDE_AHI = indexarLinea([en(300, 200), en(300, 600)]);

describe("camino de regreso", () => {
  it("vuelve por la calle más corta, sin vuelta en U, y toma la ruta en su sentido", () => {
    // Iba al norte, siguió por la Calle 2 al oriente.
    const r = buscarRegreso(indexarRed(cuadricula()), DESDE_AHI, en(350, 200), 90, 0)!;
    assert.ok(r.largoM < 460, `${r.largoM}`);
    assert.ok(r.vuelveM >= 90);
    assert.deepEqual(r.giros.map((g) => g.maniobra), ["izquierda", "izquierda", "derecha"]);
    assert.equal(r.giros[0].calle, "Carrera 4");
  });

  it("respeta el sentido de las vías y los giros prohibidos", () => {
    const libre = buscarRegreso(indexarRed(cuadricula()), DESDE_AHI, en(350, 200), 90, 0)!;
    const sentido = cuadricula((a, de) => {
      if (de[0] === 4 && a.nombre === "Carrera 4") a.ida = false;
    });
    const r = buscarRegreso(indexarRed(sentido), DESDE_AHI, en(350, 200), 90, 0)!;
    assert.ok(r.largoM > libre.largoM);
    assert.ok(!r.giros.some((g) => g.calle === "Carrera 4" && g.maniobra === "izquierda"));

    const red = cuadricula();
    const busca = (nombre: string, desde: number) => red.aristas.findIndex((a) => a.nombre === nombre && a.desde === desde);
    red.prohibiciones.push({ de: busca("Calle 2", 17), nodo: 18, a: busca("Carrera 4", 18), solo: false });
    const p = buscarRegreso(indexarRed(red), DESDE_AHI, en(350, 200), 90, 0)!;
    assert.equal(libre.giros[0].maniobra, "izquierda");
    assert.equal(p.giros[0].maniobra, "derecha");
  });

  it("sin calles cerca no inventa camino", () => {
    assert.equal(buscarRegreso(indexarRed(cuadricula()), RUTA, en(3000, 3000), 90, 200), null);
  });

  it("nombra la maniobra por el ángulo", () => {
    assert.deepEqual([10, -45, 45, 90, -90, 175].map(maniobraDe), [null, "leve_izquierda", "leve_derecha", "derecha", "izquierda", "retorno"]);
  });
});

it("cobertura: dice qué tramo queda sin mapa o sin calles", () => {
  const red = indexarRed(cuadricula());
  const zona = (m: number): [number, number, number, number] => [...en(-m, -m), ...en(m, m)] as [number, number, number, number];
  assert.deepEqual(tramosSinCobertura(RUTA, zona(5000), red), []);
  assert.equal(tramosSinCobertura(RUTA, zona(1700), red)[0].motivo, "mapa");
  const larga = indexarLinea([en(300, 0), en(300, 1500)]);
  assert.deepEqual(tramosSinCobertura(larga, zona(9000), red).map((t) => t.motivo), ["calles"]);
});

it("paquete: solo lo encendido, en orden y con la voz que toca", () => {
  const base = { icono: "otro", tipo: "advertencia", voz_texto: null, voz_audio_seg: null, solo_con_lluvia: false, metros_antes: 150, repetir_cada_m: null, critico: false, fotos: [] } as const;
  const e: EntradaPaquete = {
    ruta: "X", trazado: { id: 4, version: 2, linea: [en(0, 0), en(0, 1000)] },
    guia: {
      salida_texto: "Salga", tiempo_aviso: "apagado", tiempo_margen_min: 3, sol_aviso: false, limites: [],
      giros: [{ id: "1", avance_m: 900, lat: 0, lon: 0, maniobra: "derecha", calle: null, origen: "auto", corregido: false, apagado: false, dificil: true, kml_id: 4 }, { id: "2", avance_m: 100, lat: 0, lon: 0, maniobra: "derecha", calle: null, origen: "auto", corregido: false, apagado: true, dificil: false, kml_id: 4 }],
    } as EntradaPaquete["guia"],
    puntos: [{ id: "b", abreviatura: "B", nombre: "B", orden: 2, radio_m: 40, avance_m: 800 }, { id: "a", abreviatura: "A", nombre: "A", orden: 1, radio_m: 40, avance_m: 200 }],
    planilla: [{ abreviatura: "A", minutos: 5, minutosPorHora: { "5": 4, "6": 5 } }],
    fotos: [{ id: "f", punto_id: "a", salida_ruta: null }, { id: "s", punto_id: null, salida_ruta: "X" }],
    avisos: [
      { ...base, id: "ok", texto: "Hola", voz_modo: "igual", estado: "publicado", anclas: [{ avance_m: 700, avance_fin_m: null, por_revisar: false }, { avance_m: 300, avance_fin_m: null, por_revisar: false }, { avance_m: 1, avance_fin_m: null, por_revisar: true }], fotos: [] },
      { ...base, id: "no", texto: "Apagado", voz_modo: "igual", estado: "apagado", anclas: [{ avance_m: 700, avance_fin_m: null, por_revisar: false }], fotos: [] },
    ],
  };
  const p = armarPaquete(e, "hoy");
  assert.deepEqual(p.giros.map((g) => g.avanceM), [900]);
  assert.deepEqual(p.puntos.map((x) => [x.abreviatura, x.minutos, x.fotos.length]), [["A", 5, 1], ["B", null, 0]]);
  assert.deepEqual(p.puntos[0].minutosPorHora, { "5": 4 });
  assert.deepEqual(p.avisos.map((a) => [a.id, a.avanceM, a.voz]), [["ok", 300, "Hola"], ["ok", 700, "Hola"]]);
  assert.deepEqual(p.salida, { texto: "Salga", fotos: ["s"] });
});

describe("hora de la cartulina", () => {
  it("cerca de la medianoche es la del día que corresponde", () => {
    const t = (s: string) => Date.parse(`${s}-05:00`);
    assert.equal(despachoCercano("23:50", t("2026-12-22T00:10:00")), t("2026-12-21T23:50:00"));
    assert.equal(despachoCercano("00:05", t("2026-12-21T23:55:00")), t("2026-12-22T00:05:00"));
    assert.equal(despachoCercano("04:50", t("2026-12-21T05:30:00")), t("2026-12-21T04:50:00"));
  });
});
