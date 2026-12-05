import { test } from "node:test";
import assert from "node:assert/strict";
import { avisoFechasManuales, pasosFechasManuales } from "./fechas-manuales";

const base = {
  estado: "citado",
  fechaPrueba: null as string | null,
  fechaExamenes: null as string | null,
  hoy: "2026-12-04",
  ahora: "15:20",
  horaPrueba: "13:00",
  toleranciaMinutos: 30,
  horaLaboratorio: "06:30",
  citaPruebaVigente: false,
  citaExamenVigente: false,
  examenFase1Registrado: false,
  faltanParaCitar: [] as string[],
};
const ANTECEDENTES = "Los antecedentes (Policía, Procuraduría, Contraloría y RNMC) no se han consultado.";

test("las fases en orden: sin lo anterior listo, la fecha de la prueba no cita (y se dice qué falta)", () => {
  const pasos = pasosFechasManuales({ ...base, estado: "antecedentes", fechaPrueba: "2026-12-07", faltanParaCitar: [ANTECEDENTES] });
  assert.deepEqual(pasos, [{ tipo: "espera", fecha: "2026-12-07", cita: "prueba", faltan: [ANTECEDENTES] }]);
  assert.match(avisoFechasManuales(pasos)!, /no se citó.*antecedentes/i);
  // Puesto en «Citado» a mano sin lo anterior: tampoco.
  assert.equal(pasosFechasManuales({ ...base, fechaPrueba: "2026-12-07", faltanParaCitar: [ANTECEDENTES] })[0].tipo, "espera");
});

test("con todo listo: prueba más adelante se cita (desde antecedentes o citado)", () => {
  for (const estado of ["antecedentes", "citado", "pendiente"]) {
    assert.deepEqual(pasosFechasManuales({ ...base, estado, fechaPrueba: "2026-12-07" }), [{ tipo: "citar_prueba", fecha: "2026-12-07", hora: "13:00", hoy: false }]);
  }
});

test("prueba hoy: cita si no ha pasado la tolerancia; si pasó, queda para calificar", () => {
  assert.deepEqual(pasosFechasManuales({ ...base, fechaPrueba: "2026-12-04", ahora: "13:20" }), [{ tipo: "citar_prueba", fecha: "2026-12-04", hora: "13:00", hoy: true }]);
  assert.deepEqual(pasosFechasManuales({ ...base, fechaPrueba: "2026-12-04", ahora: "13:30" }), [{ tipo: "prueba_pasada", fecha: "2026-12-04" }]);
});

test("exámenes: nunca antes de aprobar la prueba", () => {
  // El caso de soporte: prueba ayer y exámenes hoy → la prueba queda para calificar; los exámenes esperan.
  const pasos = pasosFechasManuales({ ...base, fechaPrueba: "2026-12-03", fechaExamenes: "2026-12-04" });
  assert.deepEqual(pasos.map((p) => p.tipo), ["prueba_pasada", "espera"]);
  for (const estado of ["citado", "prueba_manejo", "en_escuela", "antecedentes"]) {
    assert.deepEqual(pasosFechasManuales({ ...base, estado, fechaExamenes: "2026-12-05" }).map((p) => p.tipo), ["espera"], estado);
  }
  assert.match(avisoFechasManuales(pasosFechasManuales({ ...base, estado: "prueba_manejo", fechaExamenes: "2026-12-05" }))!, /Aprobar la prueba/);
});

test("exámenes con la prueba aprobada (ya en «Exámenes fase 1») y sin cita: cita y orden si es más adelante", () => {
  assert.deepEqual(pasosFechasManuales({ ...base, estado: "en_examenes", fechaExamenes: "2026-12-05" }), [
    { tipo: "citar_examenes", fecha: "2026-12-05", hora: "06:30", enviarOrden: true },
  ]);
  assert.deepEqual(pasosFechasManuales({ ...base, estado: "en_examenes", fechaExamenes: "2026-12-04" }), [
    { tipo: "citar_examenes", fecha: "2026-12-04", hora: "06:30", enviarOrden: false },
  ]);
});

test("no repite ni se mete con lo que ya siguió su curso", () => {
  assert.deepEqual(pasosFechasManuales({ ...base, fechaPrueba: "2026-12-07", citaPruebaVigente: true }), []);
  assert.deepEqual(pasosFechasManuales({ ...base, estado: "en_examenes", fechaExamenes: "2026-12-05", citaExamenVigente: true }), []);
  assert.deepEqual(pasosFechasManuales({ ...base, estado: "en_examenes", fechaExamenes: "2026-12-05", examenFase1Registrado: true }), []);
  // En escuela o más adelante, la fecha de la prueba no vuelve a citar.
  assert.deepEqual(pasosFechasManuales({ ...base, estado: "en_escuela", fechaPrueba: "2026-12-07" }), []);
  assert.deepEqual(pasosFechasManuales({ ...base, estado: "en_examenes_fase2", fechaPrueba: "2026-12-03", fechaExamenes: "2026-12-04" }), []);
  assert.equal(avisoFechasManuales([]), null);
});
