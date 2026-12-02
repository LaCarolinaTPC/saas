import { test } from "node:test";
import assert from "node:assert/strict";
import { columnasResumen, diasDesde, fechaSimit, resumirSimit } from "./simit";

// Forma real de Croma (2-dic-2026), con los datos personales cambiados.
const CON_DEUDAS = {
  clear: false,
  found: true,
  is_plate: false,
  holders: [],
  document_number: "1000000001",
  summary: { total: 1632781, total_fines: 1266222, payable_total: 1266222, total_agreements: 366559, payable_fines_count: 1 },
  fines: [
    {
      plate: "ABC123",
      amount: 1266222,
      status: "Pendiente",
      offender: { name: "PERSONA DE PRUEBA", document_type: "Cédula", document_number: "1000000001" },
      department: "Atlantico",
      infractions: [{ code: "D12", amount: 1266222, description: "Conducir un vehículo que, sin la debida autorización, se destine a un servicio diferente." }],
      infraction_at: "2026-11-24T11:59:00.000Z",
      is_comparendo: true,
      is_electronic: false,
      ticket_number: "08001000000053673230",
      amount_payable: 1266222,
      infraction_date: "2026-11-24",
      resolution_date: null,
      notification_date: null,
      resolution_number: null,
      traffic_authority: "Barranquilla",
    },
  ],
  payment_agreements: [
    {
      estado: "Acuerdo de pago",
      pendiente: 366559,
      resolucion: "20224",
      secretaria: "Barranquilla",
      totalPagar: 366559,
      totalAbonado: 91600,
      valorAcuerdo: 458159,
      fechaResolucion: "04/01/2022 00:00:00",
      cantCuotasAbonadas: 12,
      cantTotalCuotasPlanPago: 12,
    },
  ],
  driving_courses: [
    { estado: "Aplicado", fechaCurso: "31/01/2022 00:00:00", certificado: "BAR1-01014077", numeroMulta: "08001000000031279914", centroInstruccion: "CIA CENINTRA", ciudadRealizacion: "Barranquilla" },
  ],
};

const LIMPIO = { clear: true, fines: [], found: true, holders: [], summary: { total: 0, total_fines: 0, payable_total: 0, total_agreements: 0, payable_fines_count: 0 }, is_plate: false, driving_courses: [], payment_agreements: [] };

test("SIMIT con un comparendo, un acuerdo de pago y un curso", () => {
  const r = resumirSimit(CON_DEUDAS)!;
  assert.equal(r.encontrado, true);
  assert.equal(r.total, 1632781);
  assert.equal(r.totalComparendos, 1266222);
  assert.equal(r.totalAcuerdos, 366559);
  assert.deepEqual(r.comparendos[0], {
    numero: "08001000000053673230",
    fecha: "2026-11-24",
    placa: "ABC123",
    autoridad: "Barranquilla",
    departamento: "Atlantico",
    codigo: "D12",
    infraccion: "Conducir un vehículo que, sin la debida autorización, se destine a un servicio diferente.",
    valor: 1266222,
    valorAPagar: 1266222,
    estado: "Pendiente",
    electronico: false,
    fechaNotificacion: null,
    fechaResolucion: null,
    resolucion: null,
  });
  assert.deepEqual(r.acuerdos[0], { resolucion: "20224", secretaria: "Barranquilla", fecha: "2022-01-04", valorAcuerdo: 458159, abonado: 91600, pendiente: 366559, cuotasAbonadas: 12, cuotasTotal: 12, estado: "Acuerdo de pago" });
  assert.deepEqual(r.cursos[0], { fecha: "2022-01-31", certificado: "BAR1-01014077", centro: "CIA CENINTRA", ciudad: "Barranquilla", multa: "08001000000031279914", estado: "Aplicado" });
  assert.deepEqual(columnasResumen(r), { total: 1632781, total_comparendos: 1266222, total_acuerdos: 366559, n_comparendos: 1, n_acuerdos: 1, n_cursos: 1 });
});

test("SIMIT sin deudas, sin cuenta y respuestas que no son del SIMIT", () => {
  const limpio = resumirSimit(LIMPIO)!;
  assert.equal(limpio.total, 0);
  assert.equal(limpio.comparendos.length, 0);
  assert.deepEqual(resumirSimit({ found: false }), { encontrado: false, total: 0, totalComparendos: 0, totalAcuerdos: 0, comparendos: [], acuerdos: [], cursos: [] });
  assert.equal(resumirSimit(null), null);
  assert.equal(resumirSimit({ trabajo_id: "x" }), null);
  assert.deepEqual(columnasResumen(null), { total: null, total_comparendos: null, total_acuerdos: null, n_comparendos: null, n_acuerdos: null, n_cursos: null });
});

test("el sobre de un trabajo terminado de Croma también se lee", () => {
  assert.equal(resumirSimit({ job: { id: "j1", status: "completed" }, data: CON_DEUDAS })?.total, 1632781);
});

test("sin resumen, los totales salen de las listas", () => {
  const { summary: _s, ...sinResumen } = CON_DEUDAS;
  void _s;
  const r = resumirSimit(sinResumen)!;
  assert.equal(r.totalComparendos, 1266222);
  assert.equal(r.totalAcuerdos, 366559);
  assert.equal(r.total, 1632781);
});

test("fechas y días desde la consulta", () => {
  assert.equal(fechaSimit("31/01/2022 00:00:00"), "2022-01-31");
  assert.equal(fechaSimit("2026-11-24T11:59:00.000Z"), "2026-11-24");
  assert.equal(fechaSimit(""), null);
  assert.equal(diasDesde("2026-11-30T12:00:00Z", new Date("2026-12-02T13:00:00Z")), 2);
  assert.equal(diasDesde(null), null);
});
