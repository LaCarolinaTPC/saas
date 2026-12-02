/**
 * Prueba real del SIMIT de conductores (2-dic-2026) contra la base de .env.local.
 * Consulta el SIMIT en Croma (¡cada consulta se cobra!), guarda en
 * conductores_simit, termina los pendientes, revisa que lo guardado cuadre con
 * la respuesta y arma el Excel del reporte con esos conductores.
 *
 *   npx tsx --env-file=.env.local --tsconfig tsconfig.json scripts/conductores-probar-simit.mts
 *   npx tsx --env-file=.env.local --tsconfig tsconfig.json scripts/conductores-probar-simit.mts --cedulas 123,456
 *   … --n 4            (cuántos elegir si no se dan cédulas; por defecto 4)
 *   … --excel ruta.xlsx (dónde guardar el Excel; por defecto no se guarda)
 *   … --sin-consultar   (no llama a Croma: solo revisa lo guardado y el Excel)
 *
 * Sin --cedulas elige conductores activos y, si puede, incluye alguno que en
 * Selección tuvo SIMIT con deuda (para ver comparendos de verdad).
 */
import fs from "node:fs";
import ExcelJS from "exceljs";
import { createAdminClient } from "@/lib/supabase/admin";
import {
  consultarSimitConductor,
  construirExcelSimit,
  filasReporteSimit,
  historialSimit,
  resolverSimitConductoresPendientes,
} from "@/lib/conductores/simit-servidor";

const args = process.argv.slice(2);
const arg = (k: string) => {
  const i = args.indexOf(k);
  return i >= 0 ? args[i + 1] : undefined;
};
const n = Number(arg("--n") ?? 4);
const rutaExcel = arg("--excel");
const fallos: string[] = [];
const comprobar = (ok: boolean, texto: string) => {
  console.log(`  ${ok ? "✔" : "✘"} ${texto}`);
  if (!ok) fallos.push(texto);
};

const db = createAdminClient();
console.log("Base:", process.env.NEXT_PUBLIC_SUPABASE_URL?.replace(/^https?:\/\/([^.]+).*/, "$1"));

let cedulas = (arg("--cedulas") ?? "").split(",").map((c) => c.replace(/\D/g, "")).filter(Boolean);
if (!cedulas.length) {
  const { filas } = await filasReporteSimit();
  const activas = new Set(filas.map((f) => f.cedula));
  // Alguno con deuda en Selección, para ver comparendos.
  const { data: conDeuda } = await db.from("procesos_contratacion").select("cedula").eq("simit", "deuda").limit(500);
  const conDeudaActivos = [...new Set((conDeuda ?? []).map((p) => String(p.cedula)).filter((c) => activas.has(c)))].slice(0, 2);
  const resto = filas.map((f) => f.cedula).filter((c) => !conDeudaActivos.includes(c));
  cedulas = [...conDeudaActivos, ...resto.sort(() => Math.random() - 0.5)].slice(0, n);
  console.log(`Elegidos ${cedulas.length} activos (${conDeudaActivos.length} con deuda en Selección).`);
}

const sinConsultar = args.includes("--sin-consultar");
console.log(sinConsultar ? "\n1) Sin consultar a Croma (--sin-consultar)" : "\n1) Consulta en Croma");
for (const c of sinConsultar ? [] : cedulas) {
  const t = Date.now();
  const r = await consultarSimitConductor(c, "prueba-script");
  console.log(`  ${c}: ${JSON.stringify(r)} (${Math.round((Date.now() - t) / 1000)} s)`);
  comprobar(r.ok, `${c}: la consulta se guardó`);
}

console.log("\n2) Pendientes (hasta 4 min)");
for (let vuelta = 0; vuelta < 16; vuelta++) {
  const { count } = await db.from("conductores_simit").select("id", { count: "exact", head: true }).in("cedula", cedulas).eq("estado", "pendiente");
  if (!count) break;
  console.log(`  ${count} pendiente(s); se reintenta en 15 s…`);
  await new Promise((r) => setTimeout(r, 15_000));
  await resolverSimitConductoresPendientes();
}

console.log("\n3) Lo guardado");
for (const c of cedulas) {
  const { consultas } = await historialSimit(c);
  const u = consultas[0];
  if (!u) {
    comprobar(false, `${c}: no hay consulta guardada`);
    continue;
  }
  const r = u.resumen;
  console.log(`  ${c}: ${u.estado} · total ${u.total} · comparendos ${u.n_comparendos} ($${u.total_comparendos}) · acuerdos ${u.n_acuerdos} ($${u.total_acuerdos}) · cursos ${u.n_cursos}${u.error ? ` · error: ${u.error}` : ""}`);
  comprobar(u.estado !== "pendiente", `${c}: terminó (${u.estado})`);
  if (r) {
    comprobar(u.n_comparendos === r.comparendos.length && u.n_acuerdos === r.acuerdos.length && u.n_cursos === r.cursos.length, `${c}: los conteos guardados cuadran con la respuesta`);
    comprobar(Math.abs((u.total ?? 0) - r.total) <= 1, `${c}: el total guardado (${u.total}) cuadra con el de la respuesta (${r.total})`);
    comprobar(r.comparendos.every((m) => m.valor != null || m.valorAPagar != null), `${c}: cada comparendo trae valor`);
    for (const m of r.comparendos.slice(0, 3)) console.log(`     · ${m.fecha} ${m.placa ?? ""} ${m.codigo ?? ""} ${m.valorAPagar ?? m.valor} ${m.estado ?? ""} — ${(m.infraccion ?? "").slice(0, 70)}`);
    for (const a of r.acuerdos.slice(0, 2)) console.log(`     · acuerdo ${a.resolucion} ${a.secretaria ?? ""}: pendiente ${a.pendiente}, ${a.cuotasAbonadas}/${a.cuotasTotal} cuotas`);
  }
}

console.log("\n4) Reporte en Excel");
const buffer = await construirExcelSimit({ cedulas });
const libro = new ExcelJS.Workbook();
await libro.xlsx.load(buffer as unknown as ArrayBuffer);
// Filas con datos: actualRowCount no cuenta la fila vacía; se quitan título, subtítulo y encabezado.
const filasDe = (hoja: string) => Math.max(0, (libro.getWorksheet(hoja)?.actualRowCount ?? 0) - 3);
const hojas = libro.worksheets.map((h) => h.name);
comprobar(JSON.stringify(hojas) === JSON.stringify(["Resumen", "Comparendos", "Acuerdos de pago", "Cursos"]), `hojas: ${hojas.join(", ")}`);
comprobar(filasDe("Resumen") === cedulas.length + 1, `Resumen: ${filasDe("Resumen") - 1} conductores + fila de totales`);
const guardadas = await Promise.all(cedulas.map((c) => historialSimit(c)));
const ultimas = guardadas.map((h) => h.consultas.find((x) => x.estado !== "pendiente")?.resumen ?? null);
const esperados = {
  Comparendos: ultimas.reduce((a, r) => a + (r?.comparendos.length ?? 0), 0),
  "Acuerdos de pago": ultimas.reduce((a, r) => a + (r?.acuerdos.length ?? 0), 0),
  Cursos: ultimas.reduce((a, r) => a + (r?.cursos.length ?? 0), 0),
};
for (const [hoja, esperado] of Object.entries(esperados)) comprobar(filasDe(hoja) === esperado, `${hoja}: ${filasDe(hoja)} filas (esperadas ${esperado})`);
if (rutaExcel) {
  fs.writeFileSync(rutaExcel, buffer);
  console.log(`  Excel guardado en ${rutaExcel}`);
}

console.log(fallos.length ? `\n✘ ${fallos.length} comprobaciones fallaron.` : "\n✔ Todo bien.");
console.log("Cédulas probadas:", cedulas.join(","));
process.exit(fallos.length ? 1 : 0);
