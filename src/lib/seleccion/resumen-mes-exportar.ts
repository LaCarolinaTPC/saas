/** Excel y PDF de Candidatos › Resumen, hechos en el navegador con las personas que se ven (con sus filtros). */
import { descargarPdfTabla, type CeldaPdf } from "@/lib/exportar/pdf-tabla";
import { DE_QUIEN } from "./en-que-va";
import { agruparPorEtapa, contar, diasEnEtapa, terminado, type FilaResumen } from "./resumen-mes";

export interface DatosExportar {
  mes: string;
  nombreMes: string;
  filas: readonly FilaResumen[];
  /** Los filtros puestos, en palabras. */
  filtros: string[];
  leido: string;
}

const argb = (hex: string) => `FF${hex.replace("#", "")}`;
const momento = (iso: string) => new Date(iso).toLocaleString("es-CO", { timeZone: "America/Bogota", day: "numeric", month: "long", year: "numeric", hour: "numeric", minute: "2-digit" });
const archivo = (d: DatosExportar) => `candidatos_resumen_${d.mes}${d.filtros.length ? "_filtrado" : ""}`;
const depende = (f: FilaResumen) => (f.deQuien === "nadie" ? "" : DE_QUIEN[f.deQuien]);
/** En los terminados el título ya lo dice todo. */
const detalle = (f: FilaResumen) => (terminado(f.estado) ? "" : f.detalle);

export async function descargarExcelResumen(d: DatosExportar): Promise<void> {
  const libro = await libroResumen(d);
  const buffer = await libro.xlsx.writeBuffer();
  const url = URL.createObjectURL(new Blob([buffer], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = `${archivo(d)}.xlsx`;
  a.click();
  URL.revokeObjectURL(url);
}

/** Dos hojas: las cantidades por etapa y de quién dependen, y las personas con filtro en los encabezados. */
export async function libroResumen(d: DatosExportar) {
  const Excel = (await import("exceljs")).default;
  const libro = new Excel.Workbook();
  libro.creator = "Gestivo";
  const c = contar(d.filas);
  const grupos = agruparPorEtapa(d.filas);
  const titulo = (celda: import("exceljs").Cell) => {
    celda.font = { bold: true, color: { argb: "FFFFFFFF" } };
    celda.fill = { type: "pattern", pattern: "solid", fgColor: { argb: argb("#4F46E5") } };
  };

  const hoja = libro.addWorksheet("Cantidades");
  hoja.columns = [{ width: 36 }, { width: 12 }];
  hoja.addRow([`Resumen de candidatos · ${d.nombreMes}`]).font = { bold: true, size: 14 };
  hoja.addRow([`Leído el ${momento(d.leido)}`]);
  if (d.filtros.length) hoja.addRow([`Con filtro: ${d.filtros.join(" · ")}`]);
  hoja.addRow([]);
  hoja.addRow(["Etapa", "Personas"]).eachCell(titulo);
  for (const e of c.etapas) {
    const fila = hoja.addRow([e.etiqueta, e.n]);
    fila.getCell(1).fill = { type: "pattern", pattern: "solid", fgColor: { argb: argb(e.bg) } };
  }
  hoja.addRow(["Total", c.total]).font = { bold: true };
  if (c.deQuien.length) {
    hoja.addRow([]);
    hoja.addRow(["De quién dependen los que siguen en curso", "Personas"]).eachCell(titulo);
    for (const q of c.deQuien) hoja.addRow([q.etiqueta, q.n]);
    hoja.addRow(["En curso", c.enCurso]).font = { bold: true };
  }

  const personas = libro.addWorksheet("Personas", { views: [{ state: "frozen", xSplit: 2, ySplit: 1 }] });
  personas.columns = [
    { header: "Etapa", width: 26 },
    { header: "Persona", width: 34 },
    { header: "Cédula", width: 14 },
    { header: "Celular", width: 14 },
    { header: "En qué va", width: 44 },
    { header: "Detalle", width: 70 },
    { header: "De quién depende", width: 26 },
    { header: "Días en la etapa", width: 10 },
    { header: "Antecedentes", width: 34 },
    { header: "Reingreso", width: 11 },
    { header: "Vacante", width: 26 },
    { header: "Creado", width: 12 },
  ];
  personas.getRow(1).eachCell(titulo);
  personas.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: personas.columns.length } };
  const ahora = new Date(d.leido);
  for (const g of grupos)
    for (const f of g.filas) {
      const fila = personas.addRow([g.etiqueta, f.nombre, f.cedula, f.celular ?? "", f.titulo, detalle(f), depende(f), diasEnEtapa(f.desde, ahora) ?? "", f.antecedentes?.texto ?? "", f.reingreso ? "Sí" : "", f.vacante ?? "", f.fechaCreacion ?? ""]);
      fila.alignment = { vertical: "top", wrapText: true };
      fila.getCell(1).fill = { type: "pattern", pattern: "solid", fgColor: { argb: argb(g.bg) } };
    }
  return libro;
}

export async function descargarPdfResumen(d: DatosExportar): Promise<void> {
  const c = contar(d.filas);
  const ahora = new Date(d.leido);
  await descargarPdfTabla({
    archivo: archivo(d),
    modulo: "Candidatos",
    titulo: `Resumen de candidatos · ${d.nombreMes}`,
    contexto: [`Leído el ${momento(d.leido)}`, ...(d.filtros.length ? [`Con filtro: ${d.filtros.join(" · ")}`] : []), ...(c.deQuien.length ? [`En curso: ${c.deQuien.map((q) => `${q.etiqueta}: ${q.n}`).join(" · ")}`] : [])],
    resumen: [`Total: ${c.total}`, ...c.etapas.filter((e) => e.n).map((e) => `${e.etiqueta}: ${e.n}`)],
    orientacion: "landscape",
    columnas: [{ titulo: "Persona", ancho: 52 }, { titulo: "Cédula", ancho: 21 }, { titulo: "Celular", ancho: 21 }, { titulo: "En qué va" }, { titulo: "De quién depende", ancho: 37 }, { titulo: "Días", ancho: 11, alinear: "right" }],
    filas: [],
    secciones: agruparPorEtapa(d.filas).map((g) => ({
      titulo: `${g.etiqueta} (${g.filas.length})`,
      color: g.color,
      filas: g.filas.map((f): CeldaPdf[] => [
        `${f.nombre}${f.reingreso ? " (reingreso)" : ""}`,
        f.cedula,
        f.celular,
        [f.titulo, f.antecedentes?.texto, detalle(f)].filter(Boolean).join("\n"),
        depende(f),
        diasEnEtapa(f.desde, ahora),
      ]),
    })),
  });
}
