import { test } from "node:test";
import assert from "node:assert/strict";
import { FALTA_PENDIENTE_A_MANO, faltasParaCitar, pasoTrasCitar, pendienteAMano, PASOS_INSCRIPCION, soloFaltaReingreso, type DatosParaCitar } from "./fases";
import type { ResultadoPreseleccionGuardado } from "@/lib/contratacion/constants";

const verde = (motivo = "OK") => ({ color: "verde" as const, motivo, origen: null });
const pre = (cambios: Partial<ResultadoPreseleccionGuardado> = {}): ResultadoPreseleccionGuardado =>
  ({ edad: verde(), residencia: verde(), licencia: verde(), simit: verde(), global: "pasa", incumplido: null, evaluado_at: "2026-12-04T00:00:00Z", ...cambios }) as ResultadoPreseleccionGuardado;

const completo: DatosParaCitar = {
  estado: "antecedentes",
  autorizacion: "si",
  reingreso: false,
  preseleccion: pre(),
  prefiltro: { cedula: "1", fecha_expedicion: "2010-01-01", edad: 30, ciudad: "Barranquilla", licencia: "C2", experiencia_meses: 24, hoja_vida: true, autorizacion: "si" },
  croma: "activo",
  antecedentes: { permite: true, veredicto: "limpio" },
};

test("con todo listo se puede citar", () => {
  assert.deepEqual(faltasParaCitar(completo), []);
});

test("cada fase que falta, en palabras y en orden", () => {
  const f = faltasParaCitar({ ...completo, estado: "pendiente", autorizacion: null, prefiltro: { cedula: "1" }, preseleccion: pre({ global: "incompleto", simit: { color: "pendiente", motivo: "Falta consultar el SIMIT.", origen: null } }), antecedentes: null });
  assert.match(f[0], /autorización/);
  assert.match(f[1], /Faltan datos: la fecha de expedición.*hoja de vida/);
  assert.match(f[2], /preselección no está completa — SIMIT: Falta consultar el SIMIT/);
});

test("antecedentes: sin consultar, pendientes, por revisar o rechazados no dejan citar", () => {
  assert.match(faltasParaCitar({ ...completo, antecedentes: null })[0], /no se han consultado/);
  assert.match(faltasParaCitar({ ...completo, antecedentes: { permite: false, veredicto: "pendiente" } })[0], /todavía no terminan/);
  assert.match(faltasParaCitar({ ...completo, antecedentes: { permite: false, veredicto: "revision" } })[0], /visto bueno/);
  assert.match(faltasParaCitar({ ...completo, antecedentes: { permite: false, veredicto: "descarta", decision: "rechazado" } })[0], /rechazó/);
  // Aprobado por una persona (permite): sí.
  assert.deepEqual(faltasParaCitar({ ...completo, antecedentes: { permite: true, veredicto: "revision", decision: "aprobado" } }), []);
});

test("no cumple, reingreso y traslado sin responder", () => {
  const rojo = { color: "rojo" as const, motivo: "No tiene licencia.", origen: null };
  assert.match(faltasParaCitar({ ...completo, preseleccion: pre({ licencia: rojo, global: "no_cumple", incumplido: "licencia" }) })[0], /No cumple: Licencia \(RUNT\) — No tiene licencia/);
  assert.match(faltasParaCitar({ ...completo, reingreso: true })[0], /reingreso/);
  assert.match(faltasParaCitar({ ...completo, preseleccion: pre({ residencia: { color: "pendiente", motivo: "Vive fuera", origen: "declarado" } as never }) })[0], /se traslada/);
});

test("solo falta aprobar el reingreso: se puede decidir al citarlo; con algo más pendiente, no", () => {
  assert.equal(soloFaltaReingreso(faltasParaCitar({ ...completo, reingreso: true })), true);
  assert.equal(soloFaltaReingreso(faltasParaCitar({ ...completo, reingreso: true, antecedentes: null })), false);
  assert.equal(soloFaltaReingreso(faltasParaCitar(completo)), false);
  assert.equal(soloFaltaReingreso(faltasParaCitar({ ...completo, antecedentes: null })), false);
});

test("Croma en pausa o sin configurar: no se exigen los antecedentes (los revisa una persona)", () => {
  assert.deepEqual(faltasParaCitar({ ...completo, estado: "pendiente", croma: "pausado", antecedentes: null }), []);
  assert.deepEqual(faltasParaCitar({ ...completo, croma: "sin_configurar", antecedentes: null }), []);
});

test("ya citado o más adelante: no aplica (se reprograma); cerrado: no", () => {
  assert.deepEqual(faltasParaCitar({ ...completo, estado: "citado", autorizacion: null }), []);
  assert.deepEqual(faltasParaCitar({ ...completo, estado: "en_examenes", antecedentes: null }), []);
  assert.match(faltasParaCitar({ ...completo, estado: "cierre" })[0], /cerrado/);
});

test("inscribir a mano: después de citar, cada etapa en su paso (y hasta dónde se puede llegar)", () => {
  const base = { tieneCita: true, fase1: null, fase2: null };
  assert.deepEqual(pasoTrasCitar({ ...base, estado: "citado", tieneCita: false }), { paso: "cita", maximo: "cita" });
  assert.deepEqual(pasoTrasCitar({ ...base, estado: "citado" }), { paso: "prueba", maximo: "prueba" });
  assert.equal(pasoTrasCitar({ ...base, estado: "en_escuela" }).paso, "prueba");
  assert.equal(pasoTrasCitar({ ...base, estado: "en_examenes", fase1: "aplazado" }).paso, "examenes1");
  // La fase 2 y el reconocimiento van a la par; la contratación, con la fase 2 apta.
  assert.deepEqual(pasoTrasCitar({ ...base, estado: "en_examenes_fase2", fase1: "apto" }), { paso: "examenes2", maximo: "reconocimiento" });
  assert.deepEqual(pasoTrasCitar({ ...base, estado: "en_examenes_fase2", fase1: "apto", fase2: "apto" }), { paso: "reconocimiento", maximo: "contratacion" });
  assert.deepEqual(pasoTrasCitar({ ...base, estado: "reconocimiento_ruta" }), { paso: "reconocimiento", maximo: "contratacion" });
  for (const estado of ["listo_contratar", "contratado", "cierre"]) assert.equal(pasoTrasCitar({ ...base, estado }).paso, "contratacion");
  // Los pasos en el orden del proceso.
  assert.deepEqual(PASOS_INSCRIPCION.map((p) => p.id), ["datos", "requisitos", "antecedentes", "cita", "prueba", "examenes1", "examenes2", "reconocimiento", "contratacion"]);
});

test("queFaltaEnElPaso: dice qué falta en el paso en el que va", async () => {
  const { queFaltaEnElPaso } = await import("./fases");
  const base = {
    paso: "datos" as const, estado: "pendiente", autorizacion: null, celular: null, runtHecho: false, edad: null, fechaNacimiento: null,
    ciudad: null, traslado: null, experienciaMeses: null, hojaVida: false, faltanParaCitar: [], pendienteExamenes: null,
  };
  assert.equal(queFaltaEnElPaso(base).length, 3);
  assert.deepEqual(queFaltaEnElPaso({ ...base, autorizacion: "si", celular: "3001234567", runtHecho: true }), []);
  const req = queFaltaEnElPaso({ ...base, paso: "requisitos", edad: 30, ciudad: "Barranquilla", experienciaMeses: 12, hojaVida: true });
  assert.equal(req.length, 1);
  assert.match(req[0], /SIMIT/);
  assert.deepEqual(queFaltaEnElPaso({ ...base, paso: "antecedentes", faltanParaCitar: ["El RNMC"] }), ["El RNMC"]);
  assert.match(queFaltaEnElPaso({ ...base, paso: "prueba", pendienteExamenes: "prueba" })[0], /Listo para exámenes/);
});

test("«Pendiente» puesto a mano se respeta (16-dic-2026)", () => {
  const e = (x: Partial<NonNullable<Parameters<typeof pendienteAMano>[0]>>) => pendienteAMano({ actor: "usuario", estado_anterior: "antecedentes", estado_nuevo: "pendiente", ...x });
  assert.equal(e({}), true);
  assert.equal(e({ actor: "sistema" }), false);
  assert.equal(e({ estado_anterior: "cierre" }), false); // reabierto: sigue solo
  assert.equal(e({ estado_anterior: "pendiente", estado_nuevo: "antecedentes" }), false); // ya lo movieron
  assert.equal(e({ detalle: { sigue_solo: true } }), false); // reinicio del chat de prueba
  assert.equal(pendienteAMano(null), false);
  assert.deepEqual(faltasParaCitar({ ...completo, estado: "pendiente", pendienteAMano: true }), [FALTA_PENDIENTE_A_MANO]);
  assert.match(faltasParaCitar({ ...completo, estado: "pendiente" })[0], /todavía no pasa/);
});
