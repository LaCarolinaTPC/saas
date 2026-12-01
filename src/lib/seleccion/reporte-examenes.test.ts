import { test } from "node:test";
import assert from "node:assert/strict";
import { etapaFinal, faseEnPeriodo, filasDelPeriodo, resolverPeriodoReporte, resumenPorLaboratorio, type FilaReporteExamen } from "./reporte-examenes";

const fila = (extra: Partial<FilaReporteExamen>): FilaReporteExamen => ({
  cedula: "1",
  nombre: "A",
  laboratorio: "RESCATE",
  fechaFase1: "2026-11-10",
  resultadoFase1: "apto",
  fechaFase2: "2026-11-11",
  resultadoFase2: "apto",
  causa: null,
  fuente: "gestivo",
  ...extra,
});

test("hasta dónde llegó: en la fase 1 separa columna de sustancias psicoactivas (cobran distinto)", () => {
  assert.equal(etapaFinal(fila({})), "completo_apto");
  assert.equal(etapaFinal(fila({ resultadoFase2: "no_apto" })), "f2_no_apto");
  assert.equal(etapaFinal(fila({ resultadoFase2: "desistio" })), "f2_desistio");
  assert.equal(etapaFinal(fila({ resultadoFase2: "pendiente" })), "f2_pendiente");
  const f1 = (causa: string | null, r: FilaReporteExamen["resultadoFase1"] = "no_apto") => etapaFinal(fila({ resultadoFase1: r, resultadoFase2: null, causa }));
  assert.equal(f1("COLUMNA"), "f1_columna");
  assert.equal(f1("Espondilosis lumbar"), "f1_columna");
  assert.equal(f1("SUSTANCIAS PSICOACTIVAS"), "f1_psicoactivas");
  assert.equal(f1("SUSTANCIAS PSICOATIVAS"), "f1_psicoactivas");
  assert.equal(f1("SUSTANCIAS PSICOACTIVAS + COLUMNA"), "f1_columna_y_psicoactivas");
  assert.equal(f1("CALCULOS RENALES + COLUMNA"), "f1_columna");
  assert.equal(f1("DIABETICO NO CONTROLADO"), "f1_no_apto_otra");
  assert.equal(f1(null), "f1_no_apto_otra");
  assert.equal(f1("SIN EXPLICACION", "desistio"), "f1_desistio");
  assert.equal(f1(null, "pendiente"), "f1_pendiente");
  assert.equal(f1(null, "aplazado"), "f1_pendiente");
});

test("periodo: entra quien hizo la fase 1 o la fase 2 en el periodo (lo que factura el laboratorio)", () => {
  const p = { desde: "2026-11-01", hasta: "2026-11-30" };
  assert.equal(faseEnPeriodo(fila({}), p), "Fase 1 y 2");
  assert.equal(faseEnPeriodo(fila({ fechaFase2: "2026-12-01" }), p), "Fase 1");
  assert.equal(faseEnPeriodo(fila({ fechaFase1: "2026-10-31" }), p), "Fase 2");
  assert.equal(faseEnPeriodo(fila({ fechaFase1: "2026-10-01", fechaFase2: "2026-10-02" }), p), null);
  // No llegó a la fase 2: su fecha no cuenta.
  assert.equal(faseEnPeriodo(fila({ fechaFase1: "2026-10-31", resultadoFase1: "no_apto", resultadoFase2: null, fechaFase2: "2026-11-02" }), p), null);
  const filas = [
    fila({ cedula: "1", laboratorio: "RESCATE" }),
    fila({ cedula: "2", laboratorio: "BIOBAC", resultadoFase1: "no_apto", resultadoFase2: null, causa: "COLUMNA" }),
    fila({ cedula: "3", laboratorio: "RESCATE", fechaFase1: "2026-10-30", fechaFase2: "2026-11-02" }),
    fila({ cedula: "4", laboratorio: "RESCATE", fechaFase1: "2026-09-01", fechaFase2: "2026-09-02" }),
  ];
  const todas = filasDelPeriodo(filas, p);
  assert.deepEqual(todas.map((f) => f.cedula), ["2", "3", "1"]);
  assert.deepEqual(filasDelPeriodo(filas, p, "biobac").map((f) => f.cedula), ["2"]);
  const r = resumenPorLaboratorio(todas);
  const rescate = r.find((x) => x.laboratorio === "RESCATE")!;
  assert.equal(rescate.fase1, 1);
  assert.equal(rescate.fase2, 2);
  assert.equal(rescate.etapas.completo_apto, 1);
  assert.equal(r.find((x) => x.laboratorio === "BIOBAC")!.etapas.f1_columna, 1);
});

test("periodo pedido: sin fechas, el mes en curso; al revés se ordena; máximo un año", () => {
  assert.deepEqual(resolverPeriodoReporte(null, null, "2026-12-01"), { desde: "2026-12-01", hasta: "2026-12-01" });
  assert.deepEqual(resolverPeriodoReporte("2026-11-30", "2026-11-01", "2026-12-01"), { desde: "2026-11-01", hasta: "2026-11-30" });
  assert.deepEqual(resolverPeriodoReporte("2020-01-01", "2026-11-30", "2026-12-01"), { desde: "2025-11-30", hasta: "2026-11-30" });
  assert.deepEqual(resolverPeriodoReporte("2026-02-30", "x", "2026-12-15"), { desde: "2026-12-01", hasta: "2026-12-15" });
});

test("laboratorio por la primera palabra: el de Gestivo y el del Excel son el mismo", async () => {
  const { laboratorioCorto, filasDelPeriodo } = await import("./reporte-examenes");
  assert.equal(laboratorioCorto("BIOBAC SST - IPS"), "BIOBAC");
  assert.equal(laboratorioCorto("Rescate"), "RESCATE");
  assert.equal(laboratorioCorto("  "), null);
  const p = { desde: "2026-11-01", hasta: "2026-11-30" };
  const filas = [fila({ cedula: "1", laboratorio: "BIOBAC SST - IPS" }), fila({ cedula: "2", laboratorio: "BIOBAC", fuente: "historico" })];
  assert.deepEqual(filasDelPeriodo(filas, p, "Biobac sst - ips").map((f) => [f.cedula, f.laboratorio]), [["1", "BIOBAC"], ["2", "BIOBAC"]]);
});

test("estado del candidato: filtro y conteo (también «sin proceso en Gestivo»)", async () => {
  const { filtrarPorEstado, conteoPorEstado, SIN_PROCESO } = await import("./reporte-examenes");
  const filas = [
    fila({ cedula: "1", estadoCodigo: "contratado", estadoProceso: "Contratado" }),
    fila({ cedula: "2", estadoCodigo: "cierre", estadoProceso: "Cierre de proceso" }),
    fila({ cedula: "3", estadoCodigo: "contratado", estadoProceso: "Contratado" }),
    fila({ cedula: "4", estadoCodigo: null }),
  ];
  assert.deepEqual(filtrarPorEstado(filas, "contratado").map((f) => f.cedula), ["1", "3"]);
  assert.deepEqual(filtrarPorEstado(filas, SIN_PROCESO).map((f) => f.cedula), ["4"]);
  assert.equal(filtrarPorEstado(filas, "").length, 4);
  assert.deepEqual(conteoPorEstado(filas), [
    { estado: "contratado", etiqueta: "Contratado", n: 2 },
    { estado: "cierre", etiqueta: "Cierre de proceso", n: 1 },
    { estado: SIN_PROCESO, etiqueta: "Sin proceso en Gestivo", n: 1 },
  ]);
});
