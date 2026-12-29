/**
 * Hojas de un archivo de resultados de la psicotécnica (Excel o CSV). PURO.
 *
 * El CSV se lee como texto, sin que la librería interprete nada: ella toma
 * 01/12/2026 como 12 de enero (mes/día) y no reconoce el UTF-8 sin marca, así
 * que «Cédula» llegaba dañada y el archivo se rechazaba (29-dic-2026). De las
 * fechas se encarga leerFecha, que las entiende día/mes.
 */
import * as XLSX from "xlsx";

/** Texto de un CSV: UTF-8 (con o sin marca) o, si no lo es, el de Excel en Windows. */
export function textoCsv(b: Uint8Array): string {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(b);
  } catch {
    return new TextDecoder("windows-1252").decode(b);
  }
}

export function leerHojasResultados(a: { nombre: string; mime: string; buffer: Buffer }): unknown[][][] {
  // Un Excel de verdad empieza por PK (.xlsx) o D0CF (.xls), aunque se llame .csv.
  const binario = ["504b", "d0cf"].includes(a.buffer.subarray(0, 2).toString("hex"));
  const csv = !binario && (/\.csv$/i.test(a.nombre) || /csv/i.test(a.mime));
  const wb = csv ? XLSX.read(textoCsv(a.buffer), { type: "string", raw: true }) : XLSX.read(a.buffer, { type: "buffer", cellDates: true });
  return wb.SheetNames.map((n) => XLSX.utils.sheet_to_json<unknown[]>(wb.Sheets[n], { header: 1, raw: true, defval: null, blankrows: false }));
}
