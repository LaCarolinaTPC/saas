import { test } from "node:test";
import assert from "node:assert/strict";
import { interpretarConsulta, policiaAntecedentesCumplidos } from "./interpretacion";

test("interpretación por fuente: lo principal y los hallazgos resaltados", () => {
  const pol = interpretarConsulta("policia", { full_name: "ANA RUIZ", has_records: true, status: "TIENE ASUNTOS PENDIENTES" });
  assert.deepEqual(pol.find((d) => d.etiqueta.startsWith("¿Asuntos"))?.valor, "Sí");
  assert.equal(pol.find((d) => d.etiqueta.startsWith("¿Asuntos"))?.alerta, true);
  const con = interpretarConsulta("contraloria", { is_fiscal_responsible: false, records: [], status: "NO SE ENCUENTRA REPORTADO" });
  assert.equal(con.find((d) => d.etiqueta === "Procesos reportados")?.valor, "0");
  const rnmc = interpretarConsulta("rnmc", { found: false, message: "La fecha no corresponde" });
  assert.equal(rnmc[0].alerta, true);
  const proc = interpretarConsulta("procuraduria", { found: false });
  assert.equal(proc.find((d) => d.etiqueta.startsWith("¿Antecedentes"))?.valor, "No (no registrado)");
  assert.deepEqual(interpretarConsulta("runt", null), []);
});

test("Policía: «actualmente no es requerido» son antecedentes ya cumplidos, no asuntos pendientes (caso del 9-dic-2026)", () => {
  const cumplidos = {
    full_name: "PEREZ GOMEZ JUAN",
    has_records: true,
    status: "La Policía Nacional de Colombia informa:\nApellidos y Nombres: PEREZ GOMEZ JUAN\nACTUALMENTE NO ES REQUERIDO POR AUTORIDAD JUDICIAL ALGUNA\nEsta consulta es válida siempre y cuando...",
  };
  assert.equal(policiaAntecedentesCumplidos(cumplidos), true);
  const d = interpretarConsulta("policia", cumplidos);
  assert.equal(d.find((x) => x.etiqueta.startsWith("¿Asuntos pendientes"))?.valor, "No");
  assert.equal(d.find((x) => x.etiqueta === "¿Registra antecedentes?")?.alerta, true);
  // Sin antecedentes, o con asuntos pendientes de verdad: como siempre.
  const limpio = { full_name: "X", has_records: false, status: "NO TIENE ASUNTOS PENDIENTES CON LAS AUTORIDADES JUDICIALES" };
  assert.equal(policiaAntecedentesCumplidos(limpio), false);
  assert.equal(interpretarConsulta("policia", limpio).find((x) => x.etiqueta.startsWith("¿Asuntos pendientes"))?.valor, "No");
  const pendiente = { full_name: "X", has_records: true, status: "TIENE ASUNTOS PENDIENTES CON LAS AUTORIDADES JUDICIALES" };
  assert.equal(policiaAntecedentesCumplidos(pendiente), false);
  assert.equal(interpretarConsulta("policia", pendiente).find((x) => x.etiqueta.startsWith("¿Asuntos pendientes"))?.valor, "Sí");
});
