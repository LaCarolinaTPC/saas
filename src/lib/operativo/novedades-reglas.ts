/**
 * Novedades de la operación (Operativo › Novedades, 30-nov-2026): lo que
 * afectó el servicio en el día, anotado por Operativo. Cada novedad tiene una
 * novedad principal (de la lista fija de abajo), el lugar y las rutas
 * afectadas, y una serie de detalles adicionales, cada uno con su hora (por
 * ejemplo: 6:40 a. m. se cierra la vía; 8:15 a. m. se reabre). Reglas puras:
 * sin base de datos, para poder probarlas.
 */

/** Las novedades principales, en el orden en que se muestran. La clave es la que se guarda. */
export const CATEGORIAS_NOVEDAD = [
  { clave: "cierre_vias", etiqueta: "Cierre de vías", color: "#DC2626" },
  { clave: "congestion", etiqueta: "Congestión vehicular", color: "#EA580C" },
  { clave: "clima", etiqueta: "Condiciones climáticas adversas", color: "#0284C7" },
  { clave: "emergencia_natural", etiqueta: "Emergencias naturales", color: "#7C3AED" },
  { clave: "evento_especial", etiqueta: "Eventos especiales", color: "#DB2777" },
  { clave: "restriccion_movilidad", etiqueta: "Restricciones de movilidad", color: "#CA8A04" },
  { clave: "flota", etiqueta: "Disponibilidad de flota", color: "#059669" },
  { clave: "personal", etiqueta: "Disponibilidad de personal", color: "#0D9488" },
  { clave: "fallas", etiqueta: "Fallas tecnológicas y operativas", color: "#475569" },
] as const;

export type CategoriaNovedad = (typeof CATEGORIAS_NOVEDAD)[number]["clave"];

export const FECHA_RE = /^\d{4}-\d{2}-\d{2}$/;
export const HORA_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
export const MAX_DETALLE = 1000;
export const MAX_LUGAR = 200;
export const MAX_RUTAS = 200;
/** Días que se consultan de una vez en la lista. */
export const MAX_DIAS_CONSULTA = 62;

export function esCategoria(v: unknown): v is CategoriaNovedad {
  return CATEGORIAS_NOVEDAD.some((c) => c.clave === v);
}

export function etiquetaCategoria(clave: string): string {
  return CATEGORIAS_NOVEDAD.find((c) => c.clave === clave)?.etiqueta ?? clave;
}

export function colorCategoria(clave: string): string {
  return CATEGORIAS_NOVEDAD.find((c) => c.clave === clave)?.color ?? "#64748B";
}

/** La hora de ahora en Bogotá, «HH:MM» de 24 horas (para el valor por defecto del formulario). */
export function horaAhoraBogota(ahora: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-GB", { timeZone: "America/Bogota", hour: "2-digit", minute: "2-digit", hour12: false })
    .format(ahora)
    .replace(/^24:/, "00:");
}

/** «18:05» → «6:05 p. m.»; lo que no sea una hora se devuelve tal cual. */
export function horaLegible(hhmm: string | null | undefined): string {
  const m = String(hhmm ?? "").match(/^(\d{1,2}):(\d{2})/);
  if (!m) return String(hhmm ?? "");
  const h = Number(m[1]);
  const sufijo = h < 12 ? "a. m." : "p. m.";
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}:${m[2]} ${sufijo}`;
}

/** «07:30:00» (como lo devuelve la base) → «07:30». */
export function horaCorta(v: string | null | undefined): string {
  return String(v ?? "").slice(0, 5);
}

export interface DatosNovedad {
  fecha: string;
  categoria: string;
  lugar?: string | null;
  rutas?: string | null;
}

export interface DatosDetalle {
  hora: string;
  detalle: string;
}

/** Valida y limpia los datos de una novedad. Devuelve el error o los datos listos para guardar. PURO. */
export function validarNovedad(
  d: DatosNovedad,
  hoy: string
): { ok: true; valor: { fecha: string; categoria: CategoriaNovedad; lugar: string | null; rutas: string | null } } | { ok: false; error: string } {
  const fecha = String(d.fecha ?? "").trim();
  if (!FECHA_RE.test(fecha)) return { ok: false, error: "La fecha no es válida." };
  if (fecha > hoy) return { ok: false, error: "No se pueden anotar novedades de días que no han llegado." };
  if (!esCategoria(d.categoria)) return { ok: false, error: "Elija la novedad principal de la lista." };
  const lugar = String(d.lugar ?? "").trim().replace(/\s+/g, " ");
  if (lugar.length > MAX_LUGAR) return { ok: false, error: `El lugar no puede pasar de ${MAX_LUGAR} caracteres.` };
  const rutas = String(d.rutas ?? "").trim().replace(/\s+/g, " ");
  if (rutas.length > MAX_RUTAS) return { ok: false, error: `Las rutas no pueden pasar de ${MAX_RUTAS} caracteres.` };
  return { ok: true, valor: { fecha, categoria: d.categoria, lugar: lugar || null, rutas: rutas || null } };
}

/** Valida y limpia un detalle adicional (hora obligatoria). PURO. */
export function validarDetalle(d: DatosDetalle): { ok: true; valor: { hora: string; detalle: string } } | { ok: false; error: string } {
  const hora = String(d.hora ?? "").trim().slice(0, 5);
  if (!HORA_RE.test(hora)) return { ok: false, error: "Escriba la hora del detalle (por ejemplo 06:40)." };
  const detalle = String(d.detalle ?? "").trim();
  if (!detalle) return { ok: false, error: "Escriba el detalle." };
  if (detalle.length > MAX_DETALLE) return { ok: false, error: `El detalle no puede pasar de ${MAX_DETALLE} caracteres.` };
  return { ok: true, valor: { hora, detalle } };
}

export interface DetalleNovedad {
  id: string;
  hora: string;
  detalle: string;
  autor: string | null;
  creadoAt: string;
}

export interface Novedad {
  id: string;
  fecha: string;
  categoria: string;
  lugar: string | null;
  rutas: string | null;
  autor: string | null;
  creadoAt: string;
  detalles: DetalleNovedad[];
}

/** Detalles en orden de hora (y de anotación cuando dos tienen la misma hora). PURO. */
export function ordenarDetalles(detalles: DetalleNovedad[]): DetalleNovedad[] {
  return [...detalles].sort((a, b) => horaCorta(a.hora).localeCompare(horaCorta(b.hora)) || a.creadoAt.localeCompare(b.creadoAt));
}

/** Hora con la que empieza la novedad: la de su primer detalle. PURO. */
export function horaInicio(n: Pick<Novedad, "detalles">): string | null {
  return ordenarDetalles(n.detalles)[0]?.hora ? horaCorta(ordenarDetalles(n.detalles)[0].hora) : null;
}

/** Novedades por día (el más reciente primero) y, dentro del día, por la hora de su primer detalle. PURO. */
export function agruparPorDia(novedades: Novedad[]): { fecha: string; novedades: Novedad[] }[] {
  const dias = new Map<string, Novedad[]>();
  for (const n of novedades) {
    const lista = dias.get(n.fecha) ?? [];
    lista.push({ ...n, detalles: ordenarDetalles(n.detalles) });
    dias.set(n.fecha, lista);
  }
  return [...dias.entries()]
    .sort((a, b) => b[0].localeCompare(a[0]))
    .map(([fecha, lista]) => ({
      fecha,
      novedades: lista.sort((a, b) => (horaInicio(a) ?? "99:99").localeCompare(horaInicio(b) ?? "99:99") || a.creadoAt.localeCompare(b.creadoAt)),
    }));
}

/** Cuántas novedades hay de cada categoría (todas las categorías, también las que tienen 0). PURO. */
export function conteoPorCategoria(novedades: Pick<Novedad, "categoria">[]): { clave: CategoriaNovedad; etiqueta: string; color: string; total: number }[] {
  return CATEGORIAS_NOVEDAD.map((c) => ({ ...c, total: novedades.filter((n) => n.categoria === c.clave).length }));
}
