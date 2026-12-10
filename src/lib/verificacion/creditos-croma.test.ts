import { test } from "node:test";
import assert from "node:assert/strict";
import { evaluarCreditos, leerEncabezadosCreditos } from "./creditos-croma";
import { armarCorreoCreditos, resumenCreditos } from "../alerta-servicios";

const h = (o: Record<string, string>) => new Headers(o);

test("leerEncabezadosCreditos: los tres encabezados de Croma", () => {
  assert.deepEqual(leerEncabezadosCreditos(h({ "X-RateLimit-Limit": "1500", "X-RateLimit-Remaining": "1490", "X-RateLimit-Reset": "2026-10-01T00:00:00.000Z" })), {
    restantes: 1490,
    limite: 1500,
    reinicioAt: "2026-10-01T00:00:00.000Z",
  });
});

test("leerEncabezadosCreditos: el límite de preguntar por un trabajo no es el saldo (visto el 10-dic-2026)", () => {
  const trabajo = h({ "X-RateLimit-Limit": "600", "X-RateLimit-Remaining": "599", "X-RateLimit-Reset": "2026-12-10T15:53:00.000Z", "RateLimit-Policy": '"jobStatus";q=600;w=60' });
  assert.equal(leerEncabezadosCreditos(trabajo), null);
  assert.equal(leerEncabezadosCreditos(trabajo, { esTrabajo: true }), null);
  // Con la política de créditos sí, venga de donde venga.
  const creditos = h({ "X-RateLimit-Limit": "1500", "X-RateLimit-Remaining": "1490", "RateLimit-Policy": '"credits";q=1500;w=2592000' });
  assert.equal(leerEncabezadosCreditos(creditos)?.restantes, 1490);
  assert.equal(leerEncabezadosCreditos(creditos, { esTrabajo: true })?.restantes, 1490);
  // Sin política: en una consulta se toma; al preguntar por un trabajo, no.
  const sinPolitica = h({ "X-RateLimit-Limit": "1500", "X-RateLimit-Remaining": "1490" });
  assert.equal(leerEncabezadosCreditos(sinPolitica)?.restantes, 1490);
  assert.equal(leerEncabezadosCreditos(sinPolitica, { esTrabajo: true }), null);
});

test("leerEncabezadosCreditos: sin el saldo (contador de Croma caído) no hay nada que guardar", () => {
  assert.equal(leerEncabezadosCreditos(h({ "X-RateLimit-Limit": "1500" })), null);
  assert.equal(leerEncabezadosCreditos(h({})), null);
  assert.equal(leerEncabezadosCreditos(h({ "X-RateLimit-Remaining": "abc" })), null);
});

test("leerEncabezadosCreditos: el reinicio en segundos también vale; uno ilegible se ignora", () => {
  assert.equal(leerEncabezadosCreditos(h({ "X-RateLimit-Remaining": "5", "X-RateLimit-Reset": "1798761600" }))?.reinicioAt, "2027-01-01T00:00:00.000Z");
  assert.equal(leerEncabezadosCreditos(h({ "X-RateLimit-Remaining": "5", "X-RateLimit-Reset": "mañana" }))?.reinicioAt, null);
});

const base = { restantes: 1200, limite: 1500, reinicioAt: "2027-01-01T00:00:00.000Z", at: "2026-12-10T12:00:00.000Z" };

test("evaluarCreditos: consultas, porcentaje y valor de una consulta con el plan", () => {
  const c = evaluarCreditos(base, { planUsd: 20, trm: 4000, avisoPct: 15, ahora: new Date(base.at) });
  assert.equal(c.consultas, 120);
  assert.equal(c.consultasMes, 150);
  assert.equal(c.pct, 80);
  assert.equal(c.bajo, false);
  assert.ok(Math.abs((c.usdConsulta ?? 0) - 20 / 150) < 1e-9);
  assert.equal(c.copConsulta, 533);
});

test("evaluarCreditos: bajo el porcentaje de aviso, o sin saldo para una consulta", () => {
  assert.equal(evaluarCreditos({ ...base, restantes: 200 }, { avisoPct: 15 }).bajo, true); // 13,3 %
  assert.equal(evaluarCreditos({ ...base, restantes: 230 }, { avisoPct: 15 }).bajo, false); // 15,3 %
  assert.equal(evaluarCreditos({ ...base, restantes: 9, limite: null }, {}).bajo, true);
  assert.equal(evaluarCreditos({ ...base, restantes: 50, limite: null }, {}).bajo, false);
  // Sin ajuste, el 15 % por defecto.
  assert.equal(evaluarCreditos({ ...base, restantes: 200 }).avisoPct, 15);
});

test("evaluarCreditos: al ritmo del mes, cuándo se acaban (solo si es antes de la recarga)", () => {
  // La ventana empezó el 2-dic (recarga 1-ene − 30 días); al 10-dic, a las 12, van 8,5 días.
  const rapido = evaluarCreditos({ ...base, restantes: 300 }, { ahora: new Date(base.at) }); // 1.200 gastados
  assert.ok(rapido.agotaAt && rapido.agotaAt < base.reinicioAt);
  assert.equal(rapido.agotaAt?.slice(0, 10), "2026-12-12");
  // Gastando poco alcanzan hasta la recarga.
  assert.equal(evaluarCreditos({ ...base, restantes: 1400 }, { ahora: new Date(base.at) }).agotaAt, null);
  // Sin fecha de recarga no se calcula.
  assert.equal(evaluarCreditos({ ...base, restantes: 300, reinicioAt: null }).agotaAt, null);
});

test("evaluarCreditos: sin plan o sin TRM no se inventa el valor", () => {
  const c = evaluarCreditos(base, { planUsd: 0, trm: 4000 });
  assert.equal(c.usdConsulta, null);
  assert.equal(c.copConsulta, null);
  assert.equal(evaluarCreditos(base, { planUsd: 20 }).copConsulta, null);
});

test("correo de créditos: bajo, sin créditos y recargado", () => {
  const o = { desarrollo: false, url: "https://gestivo/x" };
  const bajo = evaluarCreditos({ ...base, restantes: 150 }, { ahora: new Date(base.at) });
  assert.equal(resumenCreditos(bajo), "150 de 1.500 créditos (10 %): alcanzan para 15 consultas");
  const c1 = armarCorreoCreditos("bajo", bajo, o);
  assert.equal(c1.asunto, "Gestivo: A Croma le quedan pocos créditos");
  assert.match(c1.texto, /se recarga el 31 de diciembre|se recarga el 1 de enero/);
  const sin = armarCorreoCreditos("recordatorio", evaluarCreditos({ ...base, restantes: 0 }), { ...o, desarrollo: true });
  assert.equal(sin.asunto, "[PRUEBAS] Gestivo: Croma se quedó sin créditos");
  assert.match(sin.texto, /portal de la Policía/);
  assert.match(sin.texto, /cada 24 horas/);
  const rec = armarCorreoCreditos("recargado", evaluarCreditos(base), o);
  assert.equal(rec.asunto, "Gestivo: Croma volvió a tener créditos");
  assert.doesNotMatch(rec.html, /<script/);
});
