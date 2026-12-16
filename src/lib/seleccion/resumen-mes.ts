/**
 * Candidatos › Resumen (16-dic-2026, GH): en qué va cada persona de un mes, sin
 * abrir su ficha. Arriba las cantidades y abajo las personas por etapa, con el
 * mismo texto del resumen «En qué va» de la ficha. PURO: la lectura está en
 * ./resumen-mes-servidor.
 */
import { PROCESO_ESTADOS, type ProcesoEstado } from "@/lib/contratacion/constants";
import { DE_QUIEN, type DeQuien, type EnQueVa } from "./en-que-va";

export interface FilaResumen extends EnQueVa {
  id: string;
  candidatoId: string | null;
  nombre: string;
  cedula: string;
  celular: string | null;
  vacante: string | null;
  reingreso: boolean;
  estado: string;
  /** AAAA-MM-DD. */
  fechaCreacion: string | null;
  /** Cuándo entró a la etapa; null si el historial no lo dice. */
  desde: string | null;
}

export interface ResumenMes {
  /** AAAA-MM o «todos» (los que siguen en curso, de cualquier mes). */
  mes: string;
  filas: FilaResumen[];
  /** En curso que se crearon otros meses: no salen en este. */
  enCursoDeOtrosMeses: number;
  /** Cuándo se leyó (ISO). */
  leido: string;
}

export const MES_TODOS = "todos";

/** Los meses que se pueden elegir: el actual y los 11 anteriores, más «todos» (en curso de cualquier mes). */
export function mesesParaElegir(ahora: Date = new Date()): { valor: string; texto: string }[] {
  const bogota = new Date(ahora.getTime() - 5 * 3_600_000);
  const lista: { valor: string; texto: string }[] = [];
  for (let i = 0; i < 12; i++) {
    const d = new Date(Date.UTC(bogota.getUTCFullYear(), bogota.getUTCMonth() - i, 1));
    const texto = d.toLocaleDateString("es-CO", { month: "long", year: "numeric", timeZone: "UTC" });
    lista.push({ valor: d.toISOString().slice(0, 7), texto: `${i === 0 ? "Este mes · " : ""}${texto.charAt(0).toUpperCase()}${texto.slice(1)}` });
  }
  lista.push({ valor: MES_TODOS, texto: "En curso (todos los meses)" });
  return lista;
}

/** Días en la etapa, por el calendario de Bogotá; null si no se sabe. */
export function diasEnEtapa(desde: string | null, ahora: Date): number | null {
  if (!desde) return null;
  const dia = (d: Date) => Math.floor((d.getTime() - 5 * 3_600_000) / 86_400_000);
  return Math.max(0, dia(ahora) - dia(new Date(desde)));
}

/** Primero lo que le toca a Gestión Humana. */
const ORDEN_DE_QUIEN: DeQuien[] = ["gh", "profesor", "rutas", "laboratorio", "aspirante", "gestivo", "fecha", "nadie"];

export interface GrupoEtapa {
  estado: ProcesoEstado;
  etiqueta: string;
  bg: string;
  color: string;
  filas: FilaResumen[];
}

/** Las personas por etapa, en el orden del proceso. Las etapas sin nadie no salen. */
export function agruparPorEtapa(filas: readonly FilaResumen[]): GrupoEtapa[] {
  return PROCESO_ESTADOS.map((e) => ({
    estado: e.value,
    etiqueta: e.label,
    bg: e.bg,
    color: e.color,
    filas: filas
      .filter((f) => f.estado === e.value)
      .sort(
        (a, b) =>
          ORDEN_DE_QUIEN.indexOf(a.deQuien) - ORDEN_DE_QUIEN.indexOf(b.deQuien) ||
          a.titulo.localeCompare(b.titulo, "es") ||
          // El que lleva más tiempo, primero.
          (a.desde ?? "9").localeCompare(b.desde ?? "9") ||
          a.nombre.localeCompare(b.nombre, "es")
      ),
  })).filter((g) => g.filas.length > 0);
}

export const terminado = (estado: string) => estado === "contratado" || estado === "cierre";

export interface Cantidades {
  total: number;
  enCurso: number;
  contratados: number;
  cerrados: number;
  /** De los que siguen en curso, de quién depende el siguiente paso (solo los que tienen a alguien). */
  deQuien: { clave: DeQuien; etiqueta: string; n: number }[];
  /** Todas las etapas, también las que están en cero. */
  etapas: { estado: ProcesoEstado; etiqueta: string; bg: string; color: string; n: number }[];
}

export function contar(filas: readonly FilaResumen[]): Cantidades {
  const n = (f: (x: FilaResumen) => boolean) => filas.filter(f).length;
  return {
    total: filas.length,
    enCurso: n((f) => !terminado(f.estado)),
    contratados: n((f) => f.estado === "contratado"),
    cerrados: n((f) => f.estado === "cierre"),
    deQuien: ORDEN_DE_QUIEN.filter((q) => q !== "nadie")
      .map((q) => ({ clave: q, etiqueta: DE_QUIEN[q], n: n((f) => f.deQuien === q && !terminado(f.estado)) }))
      .filter((x) => x.n > 0),
    etapas: PROCESO_ESTADOS.map((e) => ({ estado: e.value, etiqueta: e.label, bg: e.bg, color: e.color, n: n((f) => f.estado === e.value) })),
  };
}

export interface FiltroResumen {
  texto: string;
  estado: string | null;
  deQuien: DeQuien | null;
}

const normalizar = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

/** Todas las palabras escritas, en el nombre, la cédula, el celular o lo que le falta. */
export function filtrar(filas: readonly FilaResumen[], f: FiltroResumen): FilaResumen[] {
  const palabras = normalizar(f.texto).split(/\s+/).filter(Boolean);
  return filas.filter((x) => {
    if (f.estado && x.estado !== f.estado) return false;
    if (f.deQuien && (x.deQuien !== f.deQuien || terminado(x.estado))) return false;
    if (!palabras.length) return true;
    const donde = normalizar([x.nombre, x.cedula, x.celular, x.titulo, x.detalle, x.antecedentes?.texto, x.vacante, x.reingreso ? "reingreso" : ""].filter(Boolean).join(" "));
    return palabras.every((p) => donde.includes(p));
  });
}
