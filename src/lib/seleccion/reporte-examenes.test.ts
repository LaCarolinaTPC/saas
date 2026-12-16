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

test("la fecha es la del examen, no la del día en que se marcó el resultado (16-dic-2026)", async () => {
  const { fechaDelExamen, fase2YaHecha } = await import("./examenes");
  // Examen del 27-nov marcado el 11-dic.
  assert.equal(fechaDelExamen({ programada: "2026-11-27", registrado: "2026-12-11", guardada: "2026-12-11" }), "2026-11-27");
  // La ficha dice un día posterior al resultado: vale el del resultado.
  assert.equal(fechaDelExamen({ programada: "2026-12-12", registrado: "2026-12-11", guardada: "2026-12-04" }), "2026-12-04");
  assert.equal(fechaDelExamen({ programada: "2026-12-17", registrado: "2026-12-16" }), "2026-12-16");
  assert.equal(fechaDelExamen({ programada: null, registrado: "2026-12-16" }), "2026-12-16");
  assert.equal(fechaDelExamen({ programada: "2026-12-17", registrado: null }), "2026-12-17");
  const f2 = (fechaFase2: string | null, previos: { fase: 1 | 2; resultado: "apto" | "pendiente" }[] = []) => fase2YaHecha({ fechaFase1: "2026-12-07", fechaFase2, hoy: "2026-12-11", previos });
  assert.equal(f2("2026-12-10"), true);
  assert.equal(f2("2026-12-12"), false, "todavía no llega el día");
  assert.equal(f2("2026-12-01"), false, "anterior a la fase 1: no es de este examen");
  assert.equal(f2(null), false);
  assert.equal(f2(null, [{ fase: 2, resultado: "apto" }]), true);
});

test("con fecha en la ficha y sin resultado también sale, con lo que se puede deducir", async () => {
  const { resultadosDeducidos, sinProcesosRepetidos, laboratorioUnico } = await import("./reporte-examenes");
  const d = (estado: string, causaCierre: string | null, fechaFase2: string | null) => Object.values(resultadosDeducidos({ estado, causaCierre, fechaFase2 })).join(" ");
  assert.equal(d("contratado", null, "2026-12-10"), "apto apto");
  assert.equal(d("cierre", "Exámenes médicos", null), "no_apto ");
  assert.equal(d("cierre", "Exámenes médicos", "2026-12-05"), "apto no_apto");
  assert.equal(d("cierre", "Desistimiento", "2026-12-02"), "apto pendiente");
  assert.equal(d("cierre", "Desistimiento", null), "pendiente ", "no se sabe si la hizo");

  // El mismo aspirante creado dos veces: una fila, la que tiene el resultado.
  const a = fila({ nombre: "reciente", deducido: true }), b = fila({ nombre: "viejo" });
  assert.deepEqual(sinProcesosRepetidos([a, b, fila({ cedula: "2" })]).map((f) => f.nombre), ["viejo", "A"]);
  assert.equal(sinProcesosRepetidos([a, { ...a, fechaFase1: "2026-12-01" }]).length, 2);

  const lab = (nombre: string, activo: boolean, cambiado = "2026-11-30") => ({ nombre, activo, creado: "2026-11-30", cambiado });
  assert.equal(laboratorioUnico([lab("Rescate", true), lab("Biobac", false)], "2026-12-07"), "Rescate");
  assert.equal(laboratorioUnico([lab("Rescate", true), lab("Biobac", false)], "2026-11-30"), null, "ese día se apagó el otro");
  assert.equal(laboratorioUnico([lab("Rescate", true), lab("Biobac", true)], "2026-12-07"), null);
  assert.equal(laboratorioUnico([lab("Rescate", true)], "2026-11-10"), null, "antes de que existiera");
});

test("Excel y Gestivo: una cédula con un dígito cambiado es la misma persona; lo registrado manda", async () => {
  const { unirFuentes } = await import("./estadisticas-examenes");
  const excel = fila({ cedula: "1049289162", nombre: "Juan Pérez Gómez", fuente: "historico" });
  const enGestivo = fila({ cedula: "1048289162", nombre: "JUAN PEREZ GOMEZ", laboratorio: null });
  assert.deepEqual(unirFuentes([excel], [enGestivo]).map((f) => [f.cedula, f.laboratorio]), [["1048289162", "RESCATE"]]);
  assert.equal(unirFuentes([excel], [{ ...enGestivo, fechaFase1: "2026-11-12" }]).length, 2, "otro día: no se adivina");
  // Nadie registró el resultado en Gestivo: vale el del Excel, y Gestivo completa lo pendiente.
  const ded = fila({ deducido: true, resultadoFase1: "apto", resultadoFase2: "apto" });
  const r = unirFuentes([fila({ fuente: "historico", resultadoFase2: "pendiente" })], [ded])[0];
  assert.deepEqual([r.resultadoFase2, r.deducido], ["apto", true]);
  const s = unirFuentes([fila({ fuente: "historico", resultadoFase1: "desistio", resultadoFase2: null, fechaFase2: null })], [{ ...ded, resultadoFase1: "pendiente", resultadoFase2: null }])[0];
  assert.deepEqual([s.resultadoFase1, s.resultadoFase2, s.deducido], ["desistio", null, false]);
});
