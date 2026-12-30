/**
 * Gestivo Ruta: la hoja de ruta en PDF. Se arma en el navegador con jsPDF,
 * como los demás informes, desde la versión publicada.
 */
import type { jsPDF } from "jspdf";
import {
  MARGEN, PIE_ALTO, TOTAL_PAGINAS, ahoraBogota, cargarLogo, dibujarEncabezado, dibujarPie, saneaWinAnsi, type DocConAutoTable, type EncabezadoPdf,
} from "@/lib/exportar/pdf-tabla";
import { indexarLinea } from "@/lib/operativo/rutas-gps-reglas";
import { COLOR_NIVEL, ETIQUETA_NIVEL, fichaDe, textosDeFicha } from "./dificultad-reglas";
import { mapaAmpliado, mapaCompleto, type MarcaHoja } from "./hoja-mapas-navegador";
import { ETIQUETA_FILA, filasDeHoja, type TipoFila } from "./hoja-ruta-reglas";
import type { PaqueteRuta } from "./paquete";
import type { RedCalles } from "./red-reglas";
import { horaBogota, minutoDe } from "./tiempo-reglas";

const COLOR_FILA: Record<TipoFila, string> = {
  salida: "#4F46E5", reloj: "#0F172A", giro: "#475569", glorieta: "#0E7490", peligro: "#B91C1C", aviso: "#B45309", arroyo: "#1D4ED8", sol: "#A16207", llegada: "#4F46E5",
};
const km = (m: number) => (m / 1000).toFixed(1).replace(".", ",");

export interface FotoHoja {
  /** JPEG en base64. */
  dataUrl: string;
  ancho: number;
  alto: number;
}

export interface EntradaHoja {
  paquete: PaqueteRuta;
  red: RedCalles;
  /** Hora de la cartulina. */
  despachoT: number;
  /** Números de la lista que llevan hoja ampliada. */
  hojas: ReadonlySet<number>;
  fotos: ReadonlyMap<string, FotoHoja>;
  logo: string | null;
}

export async function armarHojaPdf({ paquete: p, red, despachoT, hojas, fotos, logo }: EntradaHoja): Promise<jsPDF> {
  const [{ jsPDF: JsPDF }, autoTable] = await Promise.all([import("jspdf"), import("jspdf-autotable").then((m) => m.default)]);
  const doc = new JsPDF({ unit: "mm", format: "letter", compress: true }) as DocConAutoTable;
  const [ancho, alto] = [doc.internal.pageSize.getWidth(), doc.internal.pageSize.getHeight()];
  const util = ancho - 2 * MARGEN;
  const linea = indexarLinea(p.linea);
  const ficha = fichaDe(p);
  const filas = filasDeHoja(p, despachoT);
  const marcas: MarcaHoja[] = filas.map((f) => ({ n: f.n, avanceM: f.avanceM, color: COLOR_FILA[f.tipo] }));
  const cuando = new Date(despachoT).toLocaleString("es-CO", { timeZone: "America/Bogota", dateStyle: "long", timeStyle: "short" }).replace(/[\u202f\u00a0]/g, " ").replace(/\.$/, "");
  const generado = ahoraBogota();
  const ultimo = p.puntos[p.puntos.length - 1];
  const inf: EncabezadoPdf = {
    modulo: "Guía de rutas · Hoja de ruta",
    titulo: p.ruta,
    contexto: [
      `Versión ${p.version}. Para salir el ${cuando}. Minutos desde la salida, según la planilla.`,
      "De los giros, la lista trae los de la izquierda, las glorietas y los difíciles; los demás se siguen en el mapa.",
    ],
    // Los minutos de esa hora de salida, no los más comunes.
    resumen: textosDeFicha({ ...ficha, minutos: ultimo ? minutoDe(ultimo, horaBogota(despachoT)) : null }),
  };
  doc.setProperties({ title: `Hoja de ruta - ${p.ruta}`, author: "La Carolina De Transporte", creator: "Gestivo" });

  // ── Primera hoja: ficha, mapa y lista ──
  let y = dibujarEncabezado(doc, inf, logo, generado);
  const nivel = `Nivel: ${ETIQUETA_NIVEL[ficha.nivel]}`;
  doc.setFont("helvetica", "bold");
  doc.setFontSize(9);
  const w = doc.getTextWidth(nivel) + 6;
  doc.setFillColor(COLOR_NIVEL[ficha.nivel]);
  doc.roundedRect(ancho - MARGEN - w, MARGEN + 6.5, w, 6, 1.5, 1.5, "F");
  doc.setTextColor("#FFFFFF");
  doc.text(nivel, ancho - MARGEN - w / 2, MARGEN + 10.7, { align: "center" });
  doc.setTextColor("#000000");
  mapaCompleto(doc, { x: MARGEN, y, w: util, h: 108 }, red, linea, marcas.filter((_, i) => filas[i].tipo === "reloj" || filas[i].tipo === "salida"));
  y += 112;
  autoTable(doc, {
    startY: y,
    margin: { top: MARGEN + 4, left: MARGEN, right: MARGEN, bottom: PIE_ALTO },
    head: [["N.º", "Km", "Minuto", "Qué", "Detalle", "Hoja"]],
    body: filas.map((f) => [
      { content: String(f.n), styles: { fontStyle: "bold" as const } },
      km(f.avanceM),
      f.minuto == null ? "" : String(f.minuto),
      { content: ETIQUETA_FILA[f.tipo], styles: { textColor: COLOR_FILA[f.tipo], fontStyle: "bold" as const } },
      saneaWinAnsi(f.texto),
      hojas.has(f.n) ? "ampliada" : "",
    ]),
    styles: { font: "helvetica", fontSize: 8.5, cellPadding: 1.1, overflow: "linebreak" },
    headStyles: { fillColor: [79, 70, 229], textColor: 255 },
    alternateRowStyles: { fillColor: [248, 250, 252] },
    columnStyles: { 0: { cellWidth: 11, halign: "center" }, 1: { cellWidth: 14, halign: "right" }, 2: { cellWidth: 16, halign: "right" }, 3: { cellWidth: 28 }, 5: { cellWidth: 18 } },
    rowPageBreak: "avoid",
  });

  // ── Una hoja por sitio, a 1:2.500 ──
  for (const f of filas.filter((x) => hojas.has(x.n))) {
    doc.addPage();
    doc.setFont("helvetica", "bold");
    doc.setFontSize(13);
    doc.setTextColor(COLOR_FILA[f.tipo]);
    const titulo = doc.splitTextToSize(saneaWinAnsi(`${f.n}. ${ETIQUETA_FILA[f.tipo]}: ${f.texto}`), util) as string[];
    doc.text(titulo, MARGEN, MARGEN + 5);
    let y0 = MARGEN + 5 + titulo.length * 5.4;
    doc.setFont("helvetica", "normal");
    doc.setFontSize(9);
    doc.setTextColor("#475569");
    doc.text(saneaWinAnsi(`${p.ruta} · km ${km(f.avanceM)}${f.minuto == null ? "" : ` · minuto ${f.minuto}`} · escala 1:2.500`), MARGEN, y0);
    doc.setTextColor("#000000");
    y0 += 3;
    const suyas = f.fotos.flatMap((id) => (fotos.has(id) ? [fotos.get(id)!] : [])).slice(0, 2);
    const altoFotos = suyas.length ? 80 : 0;
    mapaAmpliado(doc, { x: MARGEN, y: y0, w: util, h: alto - PIE_ALTO - y0 - (altoFotos ? altoFotos + 4 : 0) }, red, linea, { n: f.n, avanceM: f.avanceM, color: COLOR_FILA[f.tipo] }, marcas.filter((m) => m.n !== f.n));
    const hueco = (util - 4) / 2;
    suyas.forEach((foto, i) => {
      const e = Math.min(hueco / foto.ancho, altoFotos / foto.alto);
      doc.addImage(foto.dataUrl, "JPEG", MARGEN + i * (hueco + 4), alto - PIE_ALTO - altoFotos, foto.ancho * e, foto.alto * e);
    });
  }
  for (let i = 1; i <= doc.getNumberOfPages(); i++) {
    doc.setPage(i);
    dibujarPie(doc, i);
  }
  doc.putTotalPages(TOTAL_PAGINAS);
  return doc;
}

/** Deja una foto lista para el PDF: JPEG y de un tamaño que se imprime bien. */
async function fotoParaPdf(url: string): Promise<FotoHoja> {
  const r = await fetch(url);
  if (!r.ok) throw new Error("No se pudo leer una foto. Recargue la página.");
  const img = await createImageBitmap(await r.blob());
  const e = Math.min(1, 1200 / Math.max(img.width, img.height));
  const lienzo = document.createElement("canvas");
  [lienzo.width, lienzo.height] = [Math.round(img.width * e), Math.round(img.height * e)];
  lienzo.getContext("2d")!.drawImage(img, 0, 0, lienzo.width, lienzo.height);
  img.close();
  return { dataUrl: lienzo.toDataURL("image/jpeg", 0.85), ancho: lienzo.width, alto: lienzo.height };
}

export async function descargarHoja(e: { paquete: PaqueteRuta; redUrl: string; urls: Record<string, string>; despachoT: number; hojas: ReadonlySet<number> }): Promise<void> {
  const { leerRed } = await import("./red-reglas");
  const r = await fetch(e.redUrl);
  if (!r.ok) throw new Error("No se pudo leer el mapa de calles. Recargue la página.");
  const red = leerRed(new Uint8Array(await r.arrayBuffer()));
  const ids = [...new Set(filasDeHoja(e.paquete, e.despachoT).filter((f) => e.hojas.has(f.n)).flatMap((f) => f.fotos))].filter((id) => e.urls[id]);
  const [logo, ...listas] = await Promise.all([cargarLogo(), ...ids.map((id) => fotoParaPdf(e.urls[id]))]);
  const doc = await armarHojaPdf({ paquete: e.paquete, red, despachoT: e.despachoT, hojas: e.hojas, fotos: new Map(ids.map((id, i) => [id, listas[i]])), logo });
  doc.save(`Hoja de ruta ${e.paquete.ruta.replace(/[^\wÁÉÍÓÚÑáéíóúñ -]/g, "")} v${e.paquete.version}.pdf`);
}
