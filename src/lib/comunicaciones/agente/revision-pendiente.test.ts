import { test } from "node:test";
import assert from "node:assert/strict";
import { quedoEsperando } from "./revision-pendiente";

test("reconoce cuando nuestro último mensaje dejó a la persona esperando el resultado", () => {
  assert.equal(quedoEsperando("La verificación de tus datos está tardando un poco más de lo normal."), true);
  assert.equal(quedoEsperando("Seguimos revisando tus datos, Luis."), true);
  assert.equal(quedoEsperando("¿En qué ciudad vives?"), false);
  assert.equal(quedoEsperando(null), false);
});
