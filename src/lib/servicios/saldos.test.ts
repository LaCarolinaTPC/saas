import { test } from "node:test";
import assert from "node:assert/strict";
import { AVISO_SALDO_PCT_POR_DEFECTO, baseOpenRouter, evaluarSaldo, pctAviso, textoSaldo } from "./saldos";
import { armarCorreoSaldo } from "../alerta-servicios";

const AT = "2026-12-10T16:00:00.000Z";

test("saldos: porcentaje de aviso por defecto, acotado y desde texto", () => {
  assert.equal(pctAviso(undefined), AVISO_SALDO_PCT_POR_DEFECTO);
  assert.equal(pctAviso(""), AVISO_SALDO_PCT_POR_DEFECTO);
  assert.equal(pctAviso("abc"), AVISO_SALDO_PCT_POR_DEFECTO);
  assert.equal(pctAviso(0), 0);
  assert.equal(pctAviso("25"), 25);
  assert.equal(pctAviso(140), 100);
  assert.equal(pctAviso(-3), 0);
});

test("saldos: Claude con US$ 50 escritos y US$ 44 gastados queda bajo el 15 %", () => {
  const s = evaluarSaldo({ id: "claude", restanteUsd: 6, baseUsd: 50, avisoPct: 15, desde: AT, at: AT });
  assert.equal(s.pct, 12);
  assert.equal(s.bajo, true);
  assert.equal(s.nombre, "Claude");
  assert.equal(textoSaldo(s), "quedan US$ 6,00 de US$ 50,00 (12 %)");
  const bien = evaluarSaldo({ id: "claude", restanteUsd: 30, baseUsd: 50, avisoPct: 15, at: AT });
  assert.equal(bien.bajo, false);
  assert.equal(bien.pct, 60);
});

test("saldos: gastado de más queda en cero y bajo, aunque el aviso esté en 0 %", () => {
  const s = evaluarSaldo({ id: "claude", restanteUsd: -1.2, baseUsd: 10, avisoPct: 0, at: AT });
  assert.equal(s.pct, 0);
  assert.equal(s.bajo, true);
  assert.equal(textoSaldo(s), "quedan US$ 0,00 de US$ 10,00 (0 %)");
});

test("saldos: la base de OpenRouter es la última recarga", () => {
  // Primera vez: el total cargado.
  const b1 = baseOpenRouter(null, { creditos: 20, restante: 14 });
  assert.deepEqual(b1, { creditos: 20, base: 20 });
  // Sin recarga: igual.
  assert.deepEqual(baseOpenRouter(b1, { creditos: 20, restante: 3 }), b1);
  // Recargó US$ 10 con US$ 3 que quedaban: la base es lo que queda ahora (13).
  const b2 = baseOpenRouter(b1, { creditos: 30, restante: 13 });
  assert.deepEqual(b2, { creditos: 30, base: 13 });
  const s = evaluarSaldo({ id: "openrouter", restanteUsd: 1.5, baseUsd: b2.base, avisoPct: 15, at: AT });
  assert.equal(s.pct, 11.5);
  assert.equal(s.bajo, true);
  assert.equal(textoSaldo(s), "quedan US$ 1,50 de US$ 13,00 (11,5 %)");
});

test("saldos: el correo dice qué pasa y dónde recargar", () => {
  const claude = evaluarSaldo({ id: "claude", restanteUsd: 4, baseUsd: 50, avisoPct: 15, at: AT });
  const c = armarCorreoSaldo("bajo", claude, { desarrollo: false, url: "https://x/estado" });
  assert.equal(c.asunto, "Gestivo: A Claude le queda poco saldo");
  assert.match(c.texto, /escriba el saldo nuevo/);
  assert.match(c.texto, /por debajo del 15 %/);
  const or = evaluarSaldo({ id: "openrouter", restanteUsd: 0, baseUsd: 20, avisoPct: 15, at: AT });
  const o = armarCorreoSaldo("recordatorio", or, { desarrollo: true, url: "https://x/estado" });
  assert.equal(o.asunto, "[PRUEBAS] Gestivo: OpenRouter se quedó sin saldo");
  assert.match(o.texto, /notas de voz/);
  assert.match(o.texto, /nota la recarga solo/);
  const r = armarCorreoSaldo("recargado", evaluarSaldo({ id: "openrouter", restanteUsd: 20, baseUsd: 20, at: AT }), { desarrollo: false, url: "u" });
  assert.equal(r.asunto, "Gestivo: OpenRouter volvió a tener saldo");
});
