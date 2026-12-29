import { test } from "node:test";
import assert from "node:assert/strict";
import { estadoReferidoPorHitos, evaluarHito, validarAprobacionHito, validarPago, type HechosPermanencia } from "./hitos";

const INGRESO = "2026-10-15";
const HITO = "2026-11-15";
const ok: HechosPermanencia = {
  referido: { estado: "ACTIVO", fechaRetiro: null },
  padrinoConductor: { estado: "ACTIVO", fechaRetiro: null },
  padrinoEmpleado: null,
  autorizacionEmpleado: null,
};

test("antes de su fecha el hito sigue pendiente", () => {
  assert.deepEqual(evaluarHito(HITO, INGRESO, "2026-11-14", ok), { estado: "pendiente", motivo: null });
});

test("a su fecha, con referido activo y padrino vigente, queda por aprobar", () => {
  assert.equal(evaluarHito(HITO, INGRESO, "2026-11-15", ok).estado, "por_aprobar");
});

test("referido retirado antes de la causación: no causado y cancela los siguientes", () => {
  const r = evaluarHito(HITO, INGRESO, "2026-11-20", { ...ok, referido: { estado: "RETIRADO", fechaRetiro: "2026-11-10" } });
  assert.equal(r.estado, "no_causado");
  assert.equal(r.estado === "no_causado" && r.cancelaSiguientes, true);
  assert.match(r.motivo ?? "", /10\/11\/2026/);
});

test("referido ya retirado: el hito futuro se cierra sin esperar su fecha", () => {
  const con = (fechaRetiro: string | null, estado = "RETIRADO") => evaluarHito(HITO, INGRESO, "2026-11-01", { ...ok, referido: { estado, fechaRetiro } });
  const r = con("2026-10-28");
  assert.equal(r.estado, "no_causado");
  assert.equal(r.estado === "no_causado" && r.cancelaSiguientes, true);
  // Sin fecha, con un retiro de otra vinculación o con uno que aún no llega, se espera.
  assert.equal(con(null).estado, "pendiente");
  assert.equal(con("2025-03-01").estado, "pendiente");
  assert.equal(con("2026-11-10").estado, "pendiente");
  assert.equal(con("2060-01-01", "ACTIVO").estado, "pendiente");
  // El retiro del padrino no cierra el hito antes de su fecha.
  assert.equal(evaluarHito(HITO, INGRESO, "2026-11-01", { ...ok, padrinoConductor: { estado: "RETIRADO", fechaRetiro: "2026-10-28" } }).estado, "pendiente");
});

test("retiro el mismo día de la causación tampoco causa; uno posterior sí", () => {
  assert.equal(evaluarHito(HITO, INGRESO, "2026-11-20", { ...ok, referido: { estado: "RETIRADO", fechaRetiro: HITO } }).estado, "no_causado");
  assert.equal(evaluarHito(HITO, INGRESO, "2026-11-20", { ...ok, referido: { estado: "RETIRADO", fechaRetiro: "2026-11-18" } }).estado, "por_aprobar");
});

test("sin dato de GEMA o con un retiro viejo, espera y avisa", () => {
  assert.match(evaluarHito(HITO, INGRESO, "2026-11-20", { ...ok, referido: null }).motivo ?? "", /GEMA todavía/);
  const viejo = evaluarHito(HITO, INGRESO, "2026-11-20", { ...ok, referido: { estado: "RETIRADO", fechaRetiro: "2025-03-01" } });
  assert.equal(viejo.estado, "pendiente");
  assert.match(viejo.motivo ?? "", /revise el dato/);
});

test("padrino sin contrato vigente: no causado, sin cancelar los siguientes", () => {
  const r = evaluarHito(HITO, INGRESO, "2026-11-20", { ...ok, padrinoConductor: { estado: "RETIRADO", fechaRetiro: "2026-11-01" } });
  assert.equal(r.estado, "no_causado");
  assert.equal(r.estado === "no_causado" && r.cancelaSiguientes, false);
  assert.match(r.motivo ?? "", /Padrino sin contrato/);
  // Se retiró después de la fecha: a la causación estaba vigente.
  assert.equal(evaluarHito(HITO, INGRESO, "2026-11-20", { ...ok, padrinoConductor: { estado: "RETIRADO", fechaRetiro: "2026-11-16" } }).estado, "por_aprobar");
});

test("padrino que se retira y vuelve antes del hito: pierde lo que no se había causado", () => {
  // Se retiró el 2026-10-20 (después del ingreso del referido) y reingresó el 2026-11-01.
  const volvio: HechosPermanencia = { ...ok, padrinoConductor: { estado: "ACTIVO", fechaRetiro: "2026-10-20", inicio: "2026-11-01" } };
  const r = evaluarHito(HITO, INGRESO, "2026-11-20", volvio);
  assert.equal(r.estado, "no_causado");
  assert.equal(r.estado === "no_causado" && r.cancelaSiguientes, false);
  assert.match(r.motivo ?? "", /reingresó el 01\/11\/2026/);
  // GEMA ya no guarda el retiro: con solo el reingreso posterior al ingreso del referido también se pierde.
  assert.equal(evaluarHito(HITO, INGRESO, "2026-11-20", { ...ok, padrinoConductor: { estado: "ACTIVO", fechaRetiro: null, inicio: "2026-11-01" } }).estado, "no_causado");
  // Un hito que se causó antes del retiro sí se paga.
  assert.equal(evaluarHito("2026-10-18", "2026-09-18", "2026-11-20", volvio).estado, "por_aprobar");
  // La parte del referido no depende del padrino.
  assert.equal(evaluarHito(HITO, INGRESO, "2026-11-20", volvio, { beneficiario: "referido", modoEmpleados: "excluidos" }).estado, "por_aprobar");
  // Un reingreso anterior al ingreso del referido no cuenta.
  assert.equal(evaluarHito(HITO, INGRESO, "2026-11-20", { ...ok, padrinoConductor: { estado: "ACTIVO", fechaRetiro: "2025-01-01", inicio: "2025-06-01" } }).estado, "por_aprobar");
});

test("padrino que pasa de conductor a empleado sin hueco conserva el hito", () => {
  const paso: HechosPermanencia = {
    ...ok,
    padrinoConductor: { estado: "RETIRADO", fechaRetiro: "2026-10-31", inicio: "2020-01-01" },
    padrinoEmpleado: { status: "activo", fechaRetiro: null, inicio: "2026-11-01" },
    autorizacionEmpleado: { revocadoEl: null },
  };
  assert.equal(evaluarHito(HITO, INGRESO, "2026-11-20", paso).estado, "por_aprobar");
  // Con un hueco entre los dos vínculos, no.
  const hueco = { ...paso, padrinoEmpleado: { status: "activo", fechaRetiro: null, inicio: "2026-11-10" } };
  assert.equal(evaluarHito(HITO, INGRESO, "2026-11-20", hueco).estado, "no_causado");
});

test("empleado padrino: vigente y autorizado", () => {
  const emp = (status: string, autorizado: boolean): HechosPermanencia => ({
    ...ok,
    padrinoConductor: null,
    padrinoEmpleado: { status, fechaRetiro: null },
    autorizacionEmpleado: autorizado ? { revocadoEl: null } : null,
  });
  assert.equal(evaluarHito(HITO, INGRESO, "2026-11-20", emp("activo", true)).estado, "por_aprobar");
  assert.match(evaluarHito(HITO, INGRESO, "2026-11-20", emp("activo", false)).motivo ?? "", /autorizado/);
  assert.equal(evaluarHito(HITO, INGRESO, "2026-11-20", emp("retirado", true)).estado, "no_causado");
});

test("la autorización se mira a la fecha de causación, no a la de hoy", () => {
  const emp = (revocadoEl: string | null): HechosPermanencia => ({
    ...ok,
    padrinoConductor: null,
    padrinoEmpleado: { status: "activo", fechaRetiro: null },
    autorizacionEmpleado: { revocadoEl },
  });
  // Revocada después de la causación: el hito ya se había causado y se respeta.
  assert.equal(evaluarHito(HITO, INGRESO, "2026-11-20", emp("2026-11-18")).estado, "por_aprobar");
  // Revocada antes o el mismo día de la causación: no se causa.
  const r = evaluarHito(HITO, INGRESO, "2026-11-20", emp("2026-11-10"));
  assert.equal(r.estado, "no_causado");
  assert.match(r.motivo ?? "", /se revocó el 10\/11\/2026/);
  assert.equal(evaluarHito(HITO, INGRESO, "2026-11-20", emp(HITO)).estado, "no_causado");
});

test("el padrino vale por cualquiera de sus vínculos, sin depender del tipo registrado", () => {
  // Conductor retirado que siguió como empleado autorizado: contrato vigente.
  const h: HechosPermanencia = {
    ...ok,
    padrinoConductor: { estado: "RETIRADO", fechaRetiro: "2026-11-01" },
    padrinoEmpleado: { status: "activo", fechaRetiro: null },
    autorizacionEmpleado: { revocadoEl: null },
  };
  assert.equal(evaluarHito(HITO, INGRESO, "2026-11-20", h).estado, "por_aprobar");
  // Empleado vigente pero nunca autorizado: no causa aunque exista el vínculo.
  assert.equal(evaluarHito(HITO, INGRESO, "2026-11-20", { ...h, autorizacionEmpleado: null }).estado, "no_causado");
});

test("estado del referido según sus hitos", () => {
  assert.equal(estadoReferidoPorHitos([{ estado: "pagado" }, { estado: "pendiente" }]), "en_seguimiento");
  assert.equal(estadoReferidoPorHitos([{ estado: "pagado" }, { estado: "aprobado" }]), "en_seguimiento");
  assert.equal(estadoReferidoPorHitos([{ estado: "pagado" }, { estado: "pagado" }]), "completado");
  assert.equal(estadoReferidoPorHitos([{ estado: "pagado" }, { estado: "no_causado" }, { estado: "cancelado" }]), "terminado");
  // Un hito que sobró al pasar a otra versión (cancelado) no impide completar; solo cancelados, no.
  assert.equal(estadoReferidoPorHitos([{ estado: "pagado" }, { estado: "cancelado" }]), "completado");
  assert.equal(estadoReferidoPorHitos([{ estado: "cancelado" }]), "terminado");
});

test("aprobación: segregación, desempeño y observación", () => {
  const base = { estado: "por_aprobar", aprobar: true, observacion: "", requiereDesempeno: false, desempenoSatisfactorio: false, aprobadorId: "u2", registradoPorId: "u1" };
  assert.equal(validarAprobacionHito(base), null);
  assert.match(validarAprobacionHito({ ...base, aprobadorId: "u1" }) ?? "", /otra persona/);
  assert.match(validarAprobacionHito({ ...base, requiereDesempeno: true }) ?? "", /desempeño/);
  assert.equal(validarAprobacionHito({ ...base, requiereDesempeno: true, desempenoSatisfactorio: true }), null);
  assert.match(validarAprobacionHito({ ...base, aprobar: false }) ?? "", /por qué/);
  assert.match(validarAprobacionHito({ ...base, estado: "pendiente" }) ?? "", /no está por aprobar/);
});

test("pago: solo aprobados, fecha no futura y referencia", () => {
  assert.equal(validarPago("aprobado", "2026-11-30", "Nómina 2026-11-2", "2026-12-01"), null);
  assert.match(validarPago("por_aprobar", "2026-11-30", "x", "2026-12-01") ?? "", /aprobados/);
  assert.match(validarPago("aprobado", "2026-12-05", "x", "2026-12-01") ?? "", /futura/);
  // La referencia es opcional (11-dic-2026); solo tiene tope.
  assert.equal(validarPago("aprobado", "2026-11-30", " ", "2026-12-01"), null);
  assert.equal(validarPago("aprobado", "2026-11-30", "", "2026-12-01"), null);
  assert.match(validarPago("aprobado", "2026-11-30", "x".repeat(121), "2026-12-01") ?? "", /120/);
});
