import { test } from "node:test";
import assert from "node:assert/strict";
import { pendienteDeGh, pendientesDeGh, type ProcesoDetenido } from "./detenidos";

const AHORA = new Date("2026-12-15T13:00:00Z");
const hace = (dias: number) => new Date(AHORA.getTime() - dias * 86_400_000).toISOString();
const p = (x: Partial<ProcesoDetenido> = {}): ProcesoDetenido => ({
  id: "1", nombre: "ANA PEREZ", cedula: "123", estado: "antecedentes", antecedentes: "limpio", decision: null, reingresoPorAprobar: false,
  hojaVida: true, noCumple: null, licenciaPorRevisar: false, desde: hace(5), revisionDesde: null, listoDesde: null, propuesta: null, ...x,
});

test("anotación sin decidir: se recuerda desde el día siguiente; decidida, no", () => {
  const r = pendienteDeGh(p({ antecedentes: "revision", revisionDesde: hace(3.2) }), AHORA)!;
  assert.match(r.detalle, /decida si sigue.*hace 3 días/);
  assert.equal(pendienteDeGh(p({ antecedentes: "revision", revisionDesde: hace(0.5) }), AHORA), null);
  assert.equal(pendienteDeGh(p({ antecedentes: "revision", decision: "aprobado", revisionDesde: hace(3) }), AHORA), null);
});

test("qué espera cada uno", () => {
  assert.match(pendienteDeGh(p({ hojaVida: false }), AHORA)!.detalle, /hoja de vida/);
  assert.match(pendienteDeGh(p({ noCumple: "64 años: fuera del rango de 20 a 57." }), AHORA)!.detalle, /Ya no cumple: 64 años.*Decida/);
  assert.match(pendienteDeGh(p({ reingresoPorAprobar: true }), AHORA)!.detalle, /reingreso/);
  assert.match(pendienteDeGh(p({ propuesta: { fecha: "2026-12-14", at: hace(2) }, listoDesde: hace(2) }), AHORA)!.detalle, /lunes 14 de diciembre: llámelo/);
  assert.match(pendienteDeGh(p({ listoDesde: hace(1) }), AHORA)!.detalle, /cítelo/);
  assert.match(pendienteDeGh(p({ estado: "pendiente", licenciaPorRevisar: true }), AHORA)!.detalle, /foto de la licencia/);
  // Se están consultando los antecedentes: no es de una persona.
  assert.equal(pendienteDeGh(p({ antecedentes: "pendiente" }), AHORA), null);
});

test("primero lo que se decide y, dentro, el que más espera", () => {
  const l = pendientesDeGh([p({ id: "a", hojaVida: false }), p({ id: "b", antecedentes: "revision", revisionDesde: hace(2) }), p({ id: "c", antecedentes: "descarta", revisionDesde: hace(9) })], AHORA);
  assert.deepEqual(l.map((x) => x.id), ["c", "b", "a"]);
});
