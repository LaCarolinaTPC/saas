import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { estadoDeEquipo, leerInforme, rutasAtrasadas, siguienteNumero, type EquipoRuta } from "./tabletas-reglas";

const PUBLICADAS = [{ ruta: "A", version: 2 }, { ruta: "B", version: 1 }];
const equipo = (x: Partial<EquipoRuta> = {}): EquipoRuta => ({ situacion: "activa", vinculado: true, actualizadoAt: "2026-12-31", rutas: PUBLICADAS, faltan: 0, ...x });

describe("equipos de Gestivo Ruta", () => {
  it("está al día solo con la última versión de todas y sin archivos por bajar", () => {
    assert.equal(estadoDeEquipo(equipo(), PUBLICADAS, null), "al_dia");
    assert.equal(estadoDeEquipo(equipo({ faltan: 1 }), PUBLICADAS, null), "por_actualizar");
    assert.equal(estadoDeEquipo(equipo({ actualizadoAt: null, rutas: [] }), [], null), "por_actualizar");
    const viejo = [{ ruta: "A", version: 1 }];
    assert.deepEqual(rutasAtrasadas(viejo, PUBLICADAS), ["A", "B"]);
    assert.equal(estadoDeEquipo(equipo({ rutas: viejo }), PUBLICADAS, null), "por_actualizar");
  });
  it("con un mapa más nuevo que su última actualización, le falta actualizar", () => {
    assert.equal(estadoDeEquipo(equipo(), PUBLICADAS, "2027-01-02T10:00:00Z"), "por_actualizar");
    assert.equal(estadoDeEquipo(equipo(), PUBLICADAS, "2026-12-29T10:00:00Z"), "al_dia");
  });
  it("la situación que puso una persona manda, y sin clave todavía espera", () => {
    assert.equal(estadoDeEquipo(equipo({ situacion: "con_sistemas" }), PUBLICADAS, null), "con_sistemas");
    assert.equal(estadoDeEquipo(equipo({ situacion: "desautorizada", vinculado: false }), PUBLICADAS, null), "desautorizada");
    assert.equal(estadoDeEquipo(equipo({ vinculado: false }), PUBLICADAS, null), "esperando");
  });
  it("propone el primer número libre", () => {
    assert.equal(siguienteNumero([]), 1);
    assert.equal(siguienteNumero([1, 2, 4]), 3);
  });
  it("no recibe informes dañados", () => {
    const bien = { app: "0.1.0", bateria: 80, faltan: 0, rutas: PUBLICADAS };
    assert.deepEqual(leerInforme({ ...bien, otra: 1 }), bien);
    assert.equal(leerInforme({ ...bien, bateria: undefined })?.bateria, null);
    for (const x of [null, {}, { ...bien, bateria: 120 }, { ...bien, rutas: [{ ruta: 1 }] }, { ...bien, faltan: -1 }]) assert.equal(leerInforme(x), null);
  });
});
