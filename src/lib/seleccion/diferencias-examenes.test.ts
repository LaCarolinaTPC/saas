import { test } from "node:test";
import assert from "node:assert/strict";
import { diferenciasConExcel } from "./diferencias-examenes";
import type { FilaReporteExamen } from "./reporte-examenes";

const periodo = { desde: "2026-12-01", hasta: "2026-12-16" };
const fila = (extra: Partial<FilaReporteExamen> = {}): FilaReporteExamen => ({
  cedula: "1001", nombre: "JUAN PEREZ GOMEZ", laboratorio: "RESCATE", fechaFase1: "2026-12-07", resultadoFase1: "apto", fechaFase2: "2026-12-10", resultadoFase2: "apto", causa: null, fuente: "gestivo", ...extra,
});
const comparar = (excel: FilaReporteExamen[], gestivo: FilaReporteExamen[], cargadoEl = "2026-12-16") => diferenciasConExcel({ excel, gestivo, periodo, cargadoEl });

test("diferencias: iguales no salen; fecha, cédula, resultado y laboratorio distintos sí", () => {
  assert.deepEqual(comparar([fila()], [fila()]), []);
  const [d] = comparar([fila({ cedula: "1009", fechaFase2: "2026-12-09", resultadoFase2: "no_apto", laboratorio: "BIOBAC SST - IPS" })], [fila()]);
  assert.equal(d.tipo, "no_coincide");
  assert.equal(d.cedula, "1001", "la de Gestivo, para abrir la ficha");
  assert.deepEqual(d.datos.map((x) => [x.campo, x.excel, x.gestivo]), [
    ["Cédula", "1009", "1001"],
    ["Fecha fase 2", "09/12/2026", "10/12/2026"],
    ["Resultado fase 2", "No apto", "Apto"],
    ["Laboratorio", "BIOBAC", "RESCATE"],
  ]);
  // El laboratorio que se dedujo no se reclama.
  assert.deepEqual(comparar([fila({ laboratorio: "BIOBAC" })], [fila({ laboratorioDeducido: true })]), []);
});

test("diferencias: sin registrar en Gestivo aunque se deduzca; el Excel pendiente no es diferencia", () => {
  const [d] = comparar([fila()], [fila({ deducido: true, resultadoFase2: "pendiente" })]);
  assert.deepEqual(d.datos.map((x) => `${x.campo}: ${x.gestivo}`), ["Resultado fase 1: sin registrar", "Resultado fase 2: sin registrar"]);
  assert.deepEqual(comparar([fila({ resultadoFase2: "pendiente", fechaFase2: null })], [fila()]), []);
});

test("diferencias: quién falta en cada lado, y lo posterior a la carga no se reclama", () => {
  const r = comparar(
    [fila({ cedula: "2", nombre: "SOLO EXCEL" }), fila({ cedula: "3", nombre: "CON PROCESO", estadoCodigo: "contratado", estadoProceso: "Contratado" }), fila({ cedula: "4", nombre: "OTRO MES", fechaFase1: "2026-10-01", fechaFase2: null, resultadoFase2: null })],
    [fila({ cedula: "5", nombre: "SOLO GESTIVO" }), fila({ cedula: "6", nombre: "DE HOY", fechaFase1: "2026-12-16", fechaFase2: null, resultadoFase2: null })]
  );
  assert.deepEqual(r.map((d) => [d.nombre, d.tipo]), [["CON PROCESO", "falta_en_gestivo"], ["SOLO EXCEL", "falta_en_gestivo"], ["SOLO GESTIVO", "falta_en_excel"]]);
  assert.match(r[0].queHacer[0], /fechas/);
  assert.match(r[1].queHacer[0], /Inscribir a mano/);
  assert.deepEqual(comparar([], [fila()], "2026-12-01"), []);
});

test("diferencias: lo de antes de que Gestivo llevara los exámenes no se compara", () => {
  const anio = { desde: "2026-01-01", hasta: "2026-12-16" };
  const viejo = fila({ cedula: "9", fechaFase1: "2026-11-10", fechaFase2: "2026-11-11" });
  assert.deepEqual(diferenciasConExcel({ excel: [viejo], gestivo: [], periodo: anio, cargadoEl: "2026-12-16" }), []);
  // La fase 1 en noviembre y la fase 2 ya en diciembre: sí.
  assert.equal(diferenciasConExcel({ excel: [{ ...viejo, fechaFase2: "2026-12-07" }], gestivo: [], periodo: anio, cargadoEl: "2026-12-16" }).length, 1);
});
