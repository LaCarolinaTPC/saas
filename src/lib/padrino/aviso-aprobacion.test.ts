import { test } from "node:test";
import assert from "node:assert/strict";
import { armarCorreoAprobacion, armarCorreoAprobado, enlaceHito, motivoNoSeDecide, retornoDeAviso, type HitoAviso } from "./aviso-aprobacion";

const ID = "18f01482-c7e9-436e-b477-50f40d16072b";
const h: HitoAviso = { id: ID, descripcion: "Cumplido mes 1", valor: 100000, fechaCausacion: "2026-12-13", beneficiario: "padrino", padrino: "ANA <PÉREZ>", referido: "LUIS DÍAZ" };

test("un correo con un enlace directo por cada pago", () => {
  const c = armarCorreoAprobacion([h, { ...h, id: "otro", beneficiario: "referido", valor: 50000 }], { base: "https://x.co" });
  assert.match(c.asunto, /2 pagos pendientes por aprobar \(\$150\.000\)/);
  assert.ok(c.texto.includes(`https://x.co/candidatos/plan-padrino/hitos?hito=${ID}`) && c.texto.includes("?hito=otro"));
  assert.match(c.texto, /\$50\.000 para LUIS DÍAZ \(referido\)/);
  assert.match(c.texto, /Se causó el 13\/12\/2026/);
  assert.ok(c.html.includes("ANA &lt;PÉREZ&gt;") && !c.html.includes("<PÉREZ>"));
  assert.match(armarCorreoAprobacion([h], { base: "", desarrollo: true }).asunto, /^\[Desarrollo\] Plan Padrino: 1 pago pendiente/);
});

test("el enlace dice por qué ya no se puede decidir", () => {
  const x = { estado: "por_aprobar", aprobado_por_email: null, referido: { created_by: "angie" } };
  const edith = { puedeAprobar: true, usuarioId: "edith" };
  assert.equal(motivoNoSeDecide(x, edith), null);
  assert.match(motivoNoSeDecide({ ...x, estado: "aprobado", aprobado_por_email: "e@x.co" }, edith)!, /«Aprobado» \(e@x\.co\)/);
  assert.match(motivoNoSeDecide(x, { puedeAprobar: true, usuarioId: "angie" })!, /otra persona/);
  assert.match(motivoNoSeDecide(x, { puedeAprobar: false, usuarioId: "edith" })!, /permiso/);
  assert.match(motivoNoSeDecide(null, edith)!, /no existe/);
});

test("al aprobar se avisa quién y cuándo, y que falta el pago", () => {
  const c = armarCorreoAprobado([{ ...h, aprobadoPor: "e@x.co", aprobadoAt: "2026-12-30T02:30:00Z", observacion: "<ok>" }], { base: "https://x.co" });
  assert.match(c.asunto, /^Plan Padrino: 1 pago aprobado, pendiente de pago \(\$100\.000\)$/);
  assert.match(c.texto, /Aprobó: e@x\.co, 29\/12\/2026/); // hora de Bogotá
  assert.ok(c.texto.includes("https://x.co/candidatos/plan-padrino/hitos?vista=aprobado"));
  assert.ok(c.html.includes("&lt;ok&gt;") && !c.html.includes("<ok>"));
});

test("tras iniciar sesión solo se vuelve a los enlaces de los avisos", () => {
  const r = (ruta: string, q: string) => retornoDeAviso(ruta, new URLSearchParams(q));
  const H = "/candidatos/plan-padrino/hitos";
  assert.equal(r(H, `hito=${ID}`), enlaceHito("", ID));
  assert.equal(r(H, "vista=aprobado"), `${H}?vista=aprobado`);
  assert.equal(r(H, ""), null);
  assert.equal(r(H, "hito=//malo.com"), null);
  assert.equal(r("/usuarios", `hito=${ID}`), null);
});
