/**
 * Gestivo Ruta: los mapas de la hoja de ruta, dibujados con líneas en el PDF
 * a partir de la red de calles de `ruta_base` (OpenStreetMap). No pide mapas a
 * ningún servidor y se imprime nítido.
 */
import type { jsPDF } from "jspdf";
import type { LineaIndexada } from "../operativo/rutas-gps-reglas";
import type { Coord } from "../operativo/rutas-kml-reglas";
import { longitudDe, puntoEnAvance, rumboEnAvance, tramoDeLinea } from "./avance-reglas";
import type { ClaseRed, RedCalles } from "./red-reglas";

export interface Caja {
  x: number;
  y: number;
  w: number;
  h: number;
}
/** Un sitio numerado como en la lista. */
export interface MarcaHoja {
  n: number;
  avanceM: number;
  color: string;
}

const M_LAT = 111_320;
/** Ancho de cada clase de vía, en metros. */
const ANCHO_M: Record<ClaseRed, number> = { principal: 13, secundaria: 11, terciaria: 9, local: 7, servicio: 4.5 };
const COLOR_RUTA = "#4F46E5";
const COLOR_OTRA_PASADA = "#A5B4FC";

type XY = [number, number];

function proyeccion(caja: Caja, centro: Coord, mmPorM: number) {
  const mLon = M_LAT * Math.cos((centro[1] * Math.PI) / 180);
  const [cx, cy] = [caja.x + caja.w / 2, caja.y + caja.h / 2];
  return ([lon, lat]: Coord): XY => [cx + (lon - centro[0]) * mLon * mmPorM, cy - (lat - centro[1]) * M_LAT * mmPorM];
}

function trazo(doc: jsPDF, pts: XY[], ancho: number, color: string) {
  if (pts.length < 2) return;
  doc.setDrawColor(color);
  doc.setLineWidth(ancho);
  doc.lines(pts.slice(1).map((p, i) => [p[0] - pts[i][0], p[1] - pts[i][1]]), pts[0][0], pts[0][1], [1, 1], "S", false);
}

function recortado(doc: jsPDF, caja: Caja, dibujar: () => void) {
  doc.saveGraphicsState();
  doc.rect(caja.x, caja.y, caja.w, caja.h, null);
  doc.clip();
  doc.discardPath();
  doc.setLineCap("round");
  doc.setLineJoin("round");
  dibujar();
  doc.restoreGraphicsState();
  doc.setDrawColor("#94A3B8");
  doc.setLineWidth(0.3);
  doc.rect(caja.x, caja.y, caja.w, caja.h, "S");
}

/** Las calles que tocan la caja, ya en milímetros. */
function callesEn(red: RedCalles, caja: Caja, a: (c: Coord) => XY, clases: ReadonlySet<ClaseRed> | null) {
  const out: { pts: XY[]; clase: ClaseRed; nombre: string | null }[] = [];
  for (const e of red.aristas) {
    if (clases && !clases.has(e.clase)) continue;
    const pts = [red.nodos[e.desde], ...e.forma, red.nodos[e.hasta]].map(a);
    const [xs, ys] = [pts.map((p) => p[0]), pts.map((p) => p[1])];
    if (Math.max(...xs) < caja.x || Math.min(...xs) > caja.x + caja.w || Math.max(...ys) < caja.y || Math.min(...ys) > caja.y + caja.h) continue;
    out.push({ pts, clase: e.clase, nombre: e.nombre });
  }
  return out;
}

function flecha(doc: jsPDF, [x, y]: XY, rumboGrados: number, t: number, color: string) {
  const r = (rumboGrados * Math.PI) / 180;
  const p = (dx: number, dy: number): XY => [x + dx * Math.cos(r) - dy * Math.sin(r), y + dx * Math.sin(r) + dy * Math.cos(r)];
  const [a, b, c] = [p(0, -t), p(-t * 0.75, t * 0.7), p(t * 0.75, t * 0.7)];
  doc.setFillColor(color);
  doc.triangle(...a, ...b, ...c, "F");
}

function numero(doc: jsPDF, [x, y]: XY, n: number, color: string, r: number) {
  doc.setFillColor(color);
  doc.setDrawColor("#FFFFFF");
  doc.setLineWidth(0.4);
  doc.circle(x, y, r, "FD");
  doc.setFont("helvetica", "bold");
  doc.setFontSize(r * 4.2);
  doc.setTextColor("#FFFFFF");
  doc.text(String(n), x, y, { align: "center", baseline: "middle" });
  doc.setTextColor("#000000");
}

function norteEscalaYFuente(doc: jsPDF, caja: Caja, mmPorM: number) {
  const [x, y] = [caja.x + caja.w - 8, caja.y + 9];
  doc.setFillColor("#FFFFFF");
  doc.circle(x, y, 5.5, "F");
  flecha(doc, [x, y + 1.4], 0, 3, "#0F172A");
  doc.setFont("helvetica", "bold");
  doc.setFontSize(7);
  doc.setTextColor("#0F172A");
  doc.text("N", x, y - 2.2, { align: "center" });
  // La barra más larga que quepa en 45 mm.
  const largo = [5000, 2000, 1000, 500, 200, 100, 50].find((m) => m * mmPorM <= 45) ?? 50;
  const [bx, by] = [caja.x + 4, caja.y + caja.h - 4];
  doc.setFillColor("#FFFFFF");
  doc.rect(bx - 2, by - 5.5, largo * mmPorM + 4, 7.5, "F");
  doc.setDrawColor("#0F172A");
  doc.setLineWidth(0.6);
  doc.line(bx, by, bx + largo * mmPorM, by);
  doc.line(bx, by - 1.2, bx, by);
  doc.line(bx + largo * mmPorM, by - 1.2, bx + largo * mmPorM, by);
  doc.text(largo >= 1000 ? `${largo / 1000} km` : `${largo} m`, bx + (largo * mmPorM) / 2, by - 1.8, { align: "center" });
  const fuente = "© OpenStreetMap";
  doc.setFont("helvetica", "normal");
  doc.setFontSize(6);
  const w = doc.getTextWidth(fuente);
  doc.setFillColor("#FFFFFF");
  doc.rect(caja.x + caja.w - w - 3, caja.y + caja.h - 4, w + 3, 4, "F");
  doc.setTextColor("#475569");
  doc.text(fuente, caja.x + caja.w - w - 1.5, caja.y + caja.h - 1.3);
  doc.setTextColor("#000000");
}

/** La ruta completa, ajustada a la caja, con los relojes numerados. */
export function mapaCompleto(doc: jsPDF, caja: Caja, red: RedCalles, linea: LineaIndexada, marcas: MarcaHoja[]) {
  const [xs, ys] = [linea.coords.map((c) => c[0]), linea.coords.map((c) => c[1])];
  const centro: Coord = [(Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...ys) + Math.max(...ys)) / 2];
  const mLon = M_LAT * Math.cos((centro[1] * Math.PI) / 180);
  const mmPorM = Math.min((caja.w - 16) / ((Math.max(...xs) - Math.min(...xs)) * mLon), (caja.h - 16) / ((Math.max(...ys) - Math.min(...ys)) * M_LAT));
  const a = proyeccion(caja, centro, mmPorM);
  recortado(doc, caja, () => {
    doc.setFillColor("#F8FAFC");
    doc.rect(caja.x, caja.y, caja.w, caja.h, "F");
    for (const c of callesEn(red, caja, a, new Set(["principal", "secundaria", "terciaria"]))) trazo(doc, c.pts, c.clase === "principal" ? 0.5 : 0.25, "#CBD5E1");
    trazo(doc, linea.coords.map(a), 1, COLOR_RUTA);
    for (let m = 1000; m < longitudDe(linea); m += 2000) flecha(doc, a(puntoEnAvance(linea, m)), rumboEnAvance(linea, m), 1.3, "#312E81");
    for (const x of marcas) numero(doc, a(puntoEnAvance(linea, x.avanceM)), x.n, x.color, 2.3);
    norteEscalaYFuente(doc, caja, mmPorM);
  });
}

/** Un sitio a escala 1:2.500, con las calles y sus nombres. */
export function mapaAmpliado(doc: jsPDF, caja: Caja, red: RedCalles, linea: LineaIndexada, sitio: MarcaHoja, otras: MarcaHoja[]) {
  const mmPorM = 1000 / 2500;
  const a = proyeccion(caja, puntoEnAvance(linea, sitio.avanceM), mmPorM);
  const dentro = ([x, y]: XY, margen: number) => x > caja.x + margen && x < caja.x + caja.w - margen && y > caja.y + margen && y < caja.y + caja.h - margen;
  recortado(doc, caja, () => {
    doc.setFillColor("#EEF2F6");
    doc.rect(caja.x, caja.y, caja.w, caja.h, "F");
    const calles = callesEn(red, caja, a, null);
    for (const c of calles) trazo(doc, c.pts, ANCHO_M[c.clase] * mmPorM + 0.5, "#94A3B8");
    for (const c of calles) trazo(doc, c.pts, ANCHO_M[c.clase] * mmPorM, "#FFFFFF");

    // Las otras pasadas, claras; la de este sitio, encima y con flechas.
    const largo = longitudDe(linea);
    const [ini, fin] = [Math.max(0, sitio.avanceM - 450), Math.min(largo, sitio.avanceM + 450)];
    trazo(doc, linea.coords.map(a), 1.4, COLOR_OTRA_PASADA);
    trazo(doc, tramoDeLinea(linea, ini, fin).map(a), 2, COLOR_RUTA);
    for (let m = ini + 15; m < fin; m += 35) flecha(doc, a(puntoEnAvance(linea, m)), rumboEnAvance(linea, m), 0.9, "#FFFFFF");
    const deRuta: XY[] = [];
    for (let m = 0; m < largo; m += 10) {
      const p = a(puntoEnAvance(linea, m));
      if (dentro(p, 0)) deRuta.push(p);
    }

    // Nombres: en el pedazo recto más largo de cada calle, y otra vez si vuelve a salir lejos.
    doc.setFont("helvetica", "normal");
    doc.setFontSize(7.5);
    const pedazos = calles
      .flatMap((c) => (c.nombre ? c.pts.slice(1).map((q, i) => ({ nombre: c.nombre!, p: c.pts[i], q, ancho: ANCHO_M[c.clase] * mmPorM })) : []))
      .map((s) => ({ ...s, medio: [(s.p[0] + s.q[0]) / 2, (s.p[1] + s.q[1]) / 2] as XY, largo: Math.hypot(s.q[0] - s.p[0], s.q[1] - s.p[1]) }))
      .sort((x, y) => y.largo - x.largo);
    const puestos: { nombre: string; en: XY; r: number }[] = [];
    for (const s of pedazos) {
      const w = doc.getTextWidth(s.nombre);
      if (s.largo < Math.min(w * 0.7, 14) || !dentro(s.medio, w / 2 + 1)) continue;
      const lejos = (o: (typeof puestos)[number]) => Math.hypot(o.en[0] - s.medio[0], o.en[1] - s.medio[1]);
      if (puestos.some((o) => lejos(o) < (o.nombre === s.nombre ? 70 : (o.r + w) / 2.4))) continue;
      let ang = Math.atan2(s.q[1] - s.p[1], s.q[0] - s.p[0]);
      if (ang > Math.PI / 2 || ang <= -Math.PI / 2) ang += ang > 0 ? -Math.PI : Math.PI;
      const [ux, uy] = [Math.cos(ang), Math.sin(ang)];
      // Encima del trazado no se lee: va al lado de la calle.
      const enRuta = deRuta.some((p) => Math.hypot(p[0] - s.medio[0], p[1] - s.medio[1]) < 3.5);
      const baja = enRuta ? -(s.ancho / 2 + 0.9) : 0.95;
      const [x, y] = [s.medio[0] - (ux * w) / 2 - uy * baja, s.medio[1] - (uy * w) / 2 + ux * baja];
      doc.setTextColor("#334155");
      doc.text(s.nombre, x, y, { angle: (-ang * 180) / Math.PI });
      puestos.push({ nombre: s.nombre, en: s.medio, r: w });
    }
    for (const o of otras) {
      const p = a(puntoEnAvance(linea, o.avanceM));
      if (dentro(p, 3) && Math.hypot(p[0] - (caja.x + caja.w / 2), p[1] - (caja.y + caja.h / 2)) > 8) numero(doc, p, o.n, "#64748B", 2.4);
    }
    numero(doc, a(puntoEnAvance(linea, sitio.avanceM)), sitio.n, sitio.color, 4);
    norteEscalaYFuente(doc, caja, mmPorM);
  });
}
