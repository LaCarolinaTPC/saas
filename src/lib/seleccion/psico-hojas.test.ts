import { test } from "node:test";
import assert from "node:assert/strict";
import * as XLSX from "xlsx";
import { leerHojasResultados } from "./psico-hojas";
import { leerFilasResultados } from "./psico-resultados";

const CSV = "Cédula;Nombre;Fecha;Puntaje;Concepto\n8.787.752;Peña Ñu;01/12/2026;82%;Apto\n1234567;Ana;25/12/2026;40;No apto\n";
const leer = (buffer: Buffer, nombre = "r.csv", mime = "application/vnd.ms-excel") =>
  leerHojasResultados({ nombre, mime, buffer }).map(leerFilasResultados)[0];

test("CSV de resultados: las fechas son día/mes y las tildes llegan bien en cualquier codificación", () => {
  const casos = { utf8: Buffer.from(CSV), marca: Buffer.from("\ufeff" + CSV), windows: Buffer.from(CSV, "latin1"), comas: Buffer.from(CSV.replaceAll(";", ",")) };
  for (const [n, b] of Object.entries(casos)) {
    const f = leer(b);
    assert.ok(f, n);
    assert.deepEqual(f.map((x) => [x.cedula, x.nombre, x.fecha, x.puntaje, x.resultado]), [
      ["8787752", "Peña Ñu", "2026-12-01", 82, "apto"],
      ["1234567", "Ana", "2026-12-25", 40, "no_apto"],
    ], n);
  }
});

test("Excel de resultados: sigue igual, aunque el archivo se llame .csv", () => {
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([["Documento", "Fecha", "Resultado"], [8787752, "01/12/2026", "Apto"]]), "Hoja");
  for (const [tipo, nombre] of [["xlsx", "r.xlsx"], ["biff8", "r.xls"], ["xlsx", "r.csv"]] as const) {
    const f = leer(XLSX.write(wb, { type: "buffer", bookType: tipo }) as Buffer, nombre);
    assert.deepEqual([f?.[0].cedula, f?.[0].fecha, f?.[0].resultado], ["8787752", "2026-12-01", "apto"], nombre);
  }
});
