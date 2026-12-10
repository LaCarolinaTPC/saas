import { test } from "node:test";
import assert from "node:assert/strict";
import { anotarValorCroma, normalizarValoresCroma, valorCromaDelDia } from "./valor-croma";
import { calcularDetalleCostos } from "./costos";

test("valor de Croma por día: el de su día, el primero para lo anterior, y solo se guarda si cambia", () => {
  const lista = normalizarValoresCroma([{ desde: "2026-12-20", usd: 0.0125 }, { desde: "2026-12-10", usd: 0.01 }, { desde: "malo", usd: 1 }, { desde: "2026-12-11", usd: 0 }]);
  assert.deepEqual(lista, [
    { desde: "2026-12-10", usd: 0.01 },
    { desde: "2026-12-20", usd: 0.0125 },
  ]);
  assert.equal(valorCromaDelDia(lista, "2026-12-01T15:00:00Z"), 0.01); // antes del primero
  assert.equal(valorCromaDelDia(lista, "2026-12-19T15:00:00Z"), 0.01);
  // 20-dic a las 2 a. m. de Bogotá ya es el 20.
  assert.equal(valorCromaDelDia(lista, "2026-12-20T07:00:00Z"), 0.0125);
  // 20-dic a la 1 a. m. UTC todavía es el 19 en Bogotá.
  assert.equal(valorCromaDelDia(lista, "2026-12-20T01:00:00Z"), 0.01);
  assert.equal(valorCromaDelDia([], "2026-12-20T07:00:00Z"), null);
  // Sin cambio: la misma lista (no se guarda). Con cambio: se agrega; el mismo día, se reemplaza.
  assert.equal(anotarValorCroma(lista, "2026-12-25", 0.0125), lista);
  const otra = anotarValorCroma(lista, "2026-12-25", 0.02);
  assert.deepEqual(otra.at(-1), { desde: "2026-12-25", usd: 0.02 });
  assert.deepEqual(anotarValorCroma(otra, "2026-12-25", 0.03).at(-1), { desde: "2026-12-25", usd: 0.03 });
  assert.equal(anotarValorCroma(otra, "2026-12-25", 0.03).length, 3);
});

test("costos: cada consulta a Croma con el valor y la TRM de su día", () => {
  const d = calcularDetalleCostos({
    rango: { desde: "2026-12-01", hasta: "2026-12-31" },
    consumos: [],
    consultas: [
      { proveedor: "croma", fuente: "runt", estado: "ok", consultado_por: "Agente IA", created_at: "2026-12-15T15:00:00Z" },
      { proveedor: "croma", fuente: "runt", estado: "ok", consultado_por: "Agente IA", created_at: "2026-12-22T15:00:00Z" },
    ],
    cromaCostoCop: 0,
    cromaValores: [
      { desde: "2026-12-10", usd: 0.01 },
      { desde: "2026-12-20", usd: 0.02 },
    ],
    trm: 4000,
    trmDias: [
      { desde: "2026-12-15", valor: 4000 },
      { desde: "2026-12-22", valor: 3500 },
    ],
    aspirantes: 0,
    contratados: 0,
  });
  assert.ok(Math.abs(d.croma.usd - 0.03) < 1e-9);
  assert.ok(Math.abs(d.croma.cop - (40 + 70)) < 1e-6);
  assert.equal(d.cromaCostoUsd, 0.02); // el vigente
  assert.equal(d.croma.sinValor, false);
});
