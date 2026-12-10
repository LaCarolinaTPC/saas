import { test } from "node:test";
import assert from "node:assert/strict";
import { conversorTrm, interpretarTrms, trmDelDia, type TrmDia } from "./trm";

test("interpretarTrms: filas de datos.gov.co (respuesta real del 10-dic-2026), ordenadas de vieja a nueva", () => {
  const json = [
    { valor: "3486.37", unidad: "COP", vigenciadesde: "2026-12-10T00:00:00.000", vigenciahasta: "2026-12-10T00:00:00.000" },
    { valor: "3490,5249", unidad: "COP", vigenciadesde: "2026-12-06T00:00:00.000", vigenciahasta: "2026-12-09T00:00:00.000" },
  ];
  assert.deepEqual(interpretarTrms(json), [
    { desde: "2026-12-06", valor: 3490.52 },
    { desde: "2026-12-10", valor: 3486.37 },
  ]);
});

test("interpretarTrms: descarta lo que no es razonable", () => {
  assert.deepEqual(interpretarTrms(null), []);
  assert.deepEqual(interpretarTrms({ error: "x" }), []);
  assert.deepEqual(
    interpretarTrms([
      { valor: "abc", vigenciadesde: "2026-12-01" },
      { valor: "3.4", vigenciadesde: "2026-12-02" }, // fuera del rango del ajuste
      { valor: "3486", unidad: "USD", vigenciadesde: "2026-12-03" },
      { valor: "3486" }, // sin fecha
    ]),
    [],
  );
});

const TABLA: TrmDia[] = [
  { desde: "2026-12-05", valor: 3500 }, // viernes: rige sábado, domingo y lunes festivo
  { desde: "2026-12-09", valor: 3490 },
  { desde: "2026-12-10", valor: 3486.37 },
];

test("trmDelDia: la última que rige en esa fecha", () => {
  assert.equal(trmDelDia(TABLA, "2026-12-05", 1), 3500);
  assert.equal(trmDelDia(TABLA, "2026-12-07", 1), 3500);
  assert.equal(trmDelDia(TABLA, "2026-12-09", 1), 3490);
  assert.equal(trmDelDia(TABLA, "2026-12-31", 1), 3486.37);
});

test("trmDelDia: antes de la primera, la primera; sin tabla, el respaldo", () => {
  assert.equal(trmDelDia(TABLA, "2026-01-01", 1), 3500);
  assert.equal(trmDelDia([], "2026-12-10", 3270), 3270);
});

test("conversorTrm: usa el día de Bogotá, no el de UTC", () => {
  const trmDe = conversorTrm([...TABLA].reverse(), 3270); // acepta la tabla en cualquier orden
  // 10-dic 02:00 UTC es todavía 9-dic 21:00 en Bogotá.
  assert.equal(trmDe("2026-12-10T02:00:00Z"), 3490);
  assert.equal(trmDe("2026-12-10T05:00:00Z"), 3486.37);
});

test("conversorTrm: sin fecha o con fecha inválida, el respaldo", () => {
  const trmDe = conversorTrm(TABLA, 3270);
  assert.equal(trmDe(null), 3270);
  assert.equal(trmDe(undefined), 3270);
  assert.equal(trmDe("no es fecha"), 3270);
});
