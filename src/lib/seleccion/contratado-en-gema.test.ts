import { test } from "node:test";
import assert from "node:assert/strict";
import { decidirContratadoEnGema, motivoContratadoEnGema, type ConductorGema, type ProcesoEnCurso } from "./contratado-en-gema";

const proceso: ProcesoEnCurso = { id: "p1", cedula: "72334309", estado: "reconocimiento_ruta", fechaCreacion: "2026-11-25" };
const conductor: ConductorGema = { cedula: "72334309", codigo: "11265", estado: "ACTIVO", fechaIngreso: "2026-12-09", fechaReingreso: null, soloInformativo: false };

test("entró por GEMA después de iniciar el proceso: se contrata con la fecha de GEMA (caso Rago)", () => {
  assert.deepEqual(decidirContratadoEnGema(proceso, conductor, false), { contratar: true, fecha: "2026-12-09", codigo: "11265" });
  // El mismo día en que se creó el proceso (regularizado a mano) también cuenta.
  assert.equal(decidirContratadoEnGema({ ...proceso, fechaCreacion: "2026-12-09" }, conductor, false).contratar, true);
});

test("reingreso: manda la fecha de reingreso", () => {
  const r = decidirContratadoEnGema(proceso, { ...conductor, fechaIngreso: "2019-01-01", fechaReingreso: "2026-12-10" }, false);
  assert.deepEqual(r, { contratar: true, fecha: "2026-12-10", codigo: "11265" });
});

test("no se toca", () => {
  const porque = (c: ConductorGema | null, otro = false, p = proceso) => {
    const r = decidirContratadoEnGema(p, c, otro);
    return r.contratar ? "contratar" : r.porque;
  };
  assert.equal(porque(null), "sin_conductor");
  assert.equal(porque({ ...conductor, estado: "RETIRADO" }), "no_activo");
  assert.equal(porque({ ...conductor, soloInformativo: true }), "provisional");
  assert.equal(porque({ ...conductor, fechaIngreso: null }), "sin_fecha");
  // Ya trabajaba cuando se postuló: lo atienden las reglas del vínculo, no esto.
  assert.equal(porque({ ...conductor, fechaIngreso: "2026-11-01" }), "ya_trabajaba");
  assert.equal(porque(conductor, true), "otro_contratado");
});

test("motivo", () => {
  assert.equal(motivoContratadoEnGema("11265", "2026-12-09"), "Vinculado directamente en GEMA (código 11265) con ingreso el 2026-12-09: Gestivo lo pasa a «Contratado» solo.");
  assert.match(motivoContratadoEnGema(null, "2026-12-09"), /^Vinculado directamente en GEMA con ingreso/);
});
