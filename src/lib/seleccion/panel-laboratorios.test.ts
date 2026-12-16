import { test } from "node:test";
import assert from "node:assert/strict";
import { filasOrdenes, filtrarOrdenes, resumenLaboratorios, type CitaOrden, type EnvioOrden, type ProcesoOrden } from "./panel-laboratorios";

const proceso = (id: string, extra: Partial<ProcesoOrden> = {}): ProcesoOrden => ({
  id, nombre: `ASPIRANTE ${id}`, cedula: `100${id}`, estado: "en_examenes", estadoEtiqueta: "Exámenes médicos · fase 1", laboratorioId: "rescate", prueba: false, ...extra,
});
const cita = (id: string, procesoId: string, fase: 1 | 2, fecha: string): CitaOrden => ({ id, procesoId, fase, fecha, estado: "programada" });
const envio = (id: string, citaIds: string[], at: string, extra: Partial<EnvioOrden> = {}): EnvioOrden => ({ id, laboratorioId: "rescate", canal: "whatsapp", resultado: "enviado", at, citaIds, ...extra });

test("órdenes: una fila por cita con su último envío; respondió, falta confirmar o sin respuesta", () => {
  const hoy = "2026-12-01";
  const filas = filasOrdenes(
    {
      envios: [
        envio("e1", ["c1", "c2"], "2026-11-26T22:00:00Z", { laboratorioId: "biobac", canal: "correo" }),
        envio("e2", ["c3"], "2026-11-27T15:00:00Z"),
        envio("e3", ["c3"], "2026-11-28T15:00:00Z"), // reenvío
        envio("e4", ["c4"], "2026-11-29T15:00:00Z", { resultado: "simulado" }),
        envio("e5", ["c5"], "2026-11-29T16:00:00Z"),
        envio("e6", ["c6"], "2026-11-30T16:00:00Z", { resultado: "fallido" }),
      ],
      citas: [cita("c1", "p1", 1, "2026-11-27"), cita("c2", "p2", 1, "2026-11-27"), cita("c3", "p3", 2, "2026-11-28"), cita("c4", "p4", 1, "2026-11-30"), cita("c5", "p5", 1, "2026-11-30"), cita("c6", "p6", 1, "2026-12-02")],
      procesos: [proceso("p1"), proceso("p2"), proceso("p3"), proceso("p4"), proceso("p5", { prueba: true }), proceso("p6")],
      examenes: [{ procesoId: "p1", fase: 1, resultado: "no_apto", at: "2026-11-27T20:00:00Z", causa: "Columna", porLaboratorio: true }, { procesoId: "p3", fase: 1, resultado: "apto", at: null, causa: null }],
      avisos: [{ procesoId: "p2", fase: 1, laboratorioId: "biobac" }],
    },
    hoy
  );
  // Sin la simulada (c4) ni el candidato de prueba (c5).
  assert.deepEqual(filas.map((f) => f.citaId).sort(), ["c1", "c2", "c3", "c6"]);
  const de = (id: string) => filas.find((f) => f.citaId === id)!;
  assert.equal(de("c1").respuesta, "respondio");
  assert.equal(de("c1").resultado, "no_apto");
  assert.equal(de("c1").laboratorioId, "biobac");
  assert.equal(de("c2").respuesta, "por_confirmar");
  // La fase 2 de p3 no tiene resultado (el apto es de la fase 1): sin respuesta, con su reenvío.
  assert.equal(de("c3").respuesta, "sin_respuesta");
  assert.equal(de("c3").envios, 2);
  assert.equal(de("c3").enviadaAt, "2026-11-28T15:00:00Z");
  assert.equal(de("c3").diasSinRespuesta, 3);
  assert.equal(de("c6").envioFallido, true);
  assert.equal(de("c6").diasSinRespuesta, 0);

  const r = resumenLaboratorios(filas);
  assert.deepEqual(r.get("biobac"), { laboratorioId: "biobac", enviados: 2, respondidos: 1, aMano: 0, porConfirmar: 1, sinRespuesta: 0, atrasados: 0, fallidos: 0 });
  assert.deepEqual(r.get("rescate"), { laboratorioId: "rescate", enviados: 2, respondidos: 0, aMano: 0, porConfirmar: 0, sinRespuesta: 2, atrasados: 1, fallidos: 1 });
  assert.deepEqual(filtrarOrdenes(filas, { laboratorioId: "rescate", respuesta: "sin_respuesta" }).map((f) => f.citaId).sort(), ["c3", "c6"]);
});

test("un resultado que escribió una persona no es respuesta del laboratorio (16-dic-2026)", () => {
  const filas = filasOrdenes(
    {
      envios: [envio("e1", ["c1"], "2026-12-11T15:00:00Z"), envio("e2", ["c2"], "2026-12-16T19:00:00Z")],
      citas: [cita("c1", "p1", 2, "2026-12-12"), cita("c2", "p2", 1, "2026-12-17")],
      procesos: [proceso("p1"), proceso("p2")],
      examenes: [{ procesoId: "p1", fase: 2, resultado: "apto", at: null, causa: null }, { procesoId: "p2", fase: 1, resultado: "apto", at: null, causa: null, porLaboratorio: true }],
      avisos: [],
    },
    "2026-12-16"
  );
  assert.deepEqual(Object.fromEntries(filas.map((f) => [f.procesoId, f.respuesta])), { p1: "a_mano", p2: "respondio" });
});
