import { test } from "node:test";
import assert from "node:assert/strict";
import { efectoRequisito, explicarRequisito } from "./explicacion";
import { CATALOGO_REQUISITOS } from "./politica";
import { DATO_SIN_PROCESO, resumenDecision, type Requisito } from "./reglas";

const req = (x: Partial<Requisito>): Requisito => ({ codigo: "P6", titulo: "t", estado: "revisar", dato: "d", ...x });

test("explicación: todo lo que no está en verde dice por qué y qué hacer; lo verde no", () => {
  for (const { codigo } of CATALOGO_REQUISITOS) {
    assert.equal(explicarRequisito(req({ codigo, estado: "cumple" })), null);
    for (const estado of ["revisar", "no_cumple"] as const) {
      const e = explicarRequisito(req({ codigo, estado }));
      assert.ok(e?.porque && e.hacer, `${codigo} ${estado}`);
    }
  }
  assert.match(explicarRequisito(req({ codigo: "R9", dato: DATO_SIN_PROCESO }))!.porque, /todavía no existe/);
});

test("explicación: «frena» coincide con lo que bloquea la decisión", () => {
  for (const estado of ["cumple", "revisar", "no_cumple"] as const)
    for (const bloquea of [true, false, undefined])
      for (const momento of ["registro", "contratacion", undefined] as const) {
        const q = req({ estado, bloquea, momento });
        const r = resumenDecision({ padrino: [q], referido: [], evaluadoEl: "2026-12-07" });
        const e = efectoRequisito(q);
        assert.equal(e?.frena ?? false, r.bloqueantes > 0, JSON.stringify(q));
        assert.equal(/pide escribir una observación/.test(e?.texto ?? ""), r.observar > 0, JSON.stringify(q));
      }
});
