/**
 * Verificación en la web de las novedades de la operación (4-dic-2026): reglas puras.
 * La búsqueda (IA con búsqueda web) está en novedades-verificacion-servidor.ts; aquí
 * están qué novedades se pueden verificar, qué se le pregunta a la IA y cómo se lee
 * su respuesta. Lo importante: solo cuenta como fuente un enlace que salió de verdad
 * en los resultados de la búsqueda (la IA no puede inventarse una URL).
 */
import { etiquetaCategoria, horaInicio, type Novedad } from "./novedades-reglas";

/**
 * Las que pueden salir en noticias o en cuentas oficiales. Las de flota, personal y fallas
 * son de puertas para adentro: ningún medio las publica, así que no se buscan.
 */
export const CATEGORIAS_VERIFICABLES = ["cierre_vias", "congestion", "clima", "emergencia_natural", "evento_especial", "restriccion_movilidad"] as const;

export function esVerificable(categoria: string): boolean {
  return (CATEGORIAS_VERIFICABLES as readonly string[]).includes(categoria);
}

export type EstadoVerificacion = "verificada" | "no_encontrada";

export interface FuenteNovedad {
  url: string;
  titulo: string;
  medio: string | null;
  /** Fecha de la publicación, «YYYY-MM-DD», si se sabe. */
  fecha: string | null;
}

export interface VerificacionNovedad {
  estado: EstadoVerificacion;
  fuentes: FuenteNovedad[];
  resumen: string | null;
  at: string;
  por: string | null;
}

/** Cuántas se buscan por cada clic del botón (cada búsqueda tarda unos segundos). */
export const MAX_POR_CLIC = 8;
export const MAX_FUENTES = 3;

export const SISTEMA_VERIFICACION = [
  "Verificas novedades de movilidad de una empresa de transporte público del área metropolitana de Barranquilla (Atlántico, Colombia): Barranquilla, Soledad, Malambo, Puerto Colombia y Galapa.",
  "Te dan una novedad que anotó el equipo de Operativo (tipo, fecha, lugar, ciudad y lo que pasó). Busca en la web si salió en noticias o en publicaciones oficiales: medios locales (El Heraldo, Zona Cero, Diario del Norte, Caracol Radio, Blu Radio, RCN, Emisora Atlántico, etc.), la Secretaría de Tránsito y Seguridad Vial de Barranquilla, la Alcaldía, la Gobernación del Atlántico, Transmetro, el IDEAM o la UNGRD.",
  "Solo cuenta si la fuente habla del MISMO hecho: el mismo tipo de novedad, en el mismo lugar o muy cerca (la misma vía, el mismo sector o el mismo barrio) y el mismo día (o anunciado antes para ese día, o publicado al día siguiente). Una noticia de otro día, de otro sitio o genérica no cuenta.",
  "Responde SOLO con un objeto JSON, sin texto antes ni después, con esta forma:",
  '{"encontrada": true o false, "resumen": "una o dos frases: qué dice la fuente, o qué buscaste y por qué no cuenta", "fuentes": [{"url": "enlace exacto de un resultado de la búsqueda", "titulo": "título", "medio": "nombre del medio o la entidad", "fecha": "YYYY-MM-DD o null"}]}',
  `Máximo ${MAX_FUENTES} fuentes, las más directas primero. Usa solo enlaces que aparecieron en los resultados de tu búsqueda; no inventes ni armes enlaces. Si no encontraste nada que cuente, "encontrada": false y "fuentes": [].`,
].join("\n");

/** Lo que se le pregunta a la IA sobre una novedad. PURO. */
export function consultaVerificacion(n: Pick<Novedad, "fecha" | "categoria" | "lugar" | "ciudad" | "rutas" | "detalles">): string {
  const hora = horaInicio({ detalles: n.detalles });
  const detalles = n.detalles.map((d) => `- ${d.hora.slice(0, 5)}: ${d.detalle}`).join("\n");
  return [
    `Tipo: ${etiquetaCategoria(n.categoria)}`,
    `Fecha: ${n.fecha}${hora ? ` (desde las ${hora})` : ""}`,
    `Lugar: ${n.lugar ?? "sin lugar"}${n.ciudad ? `, ${n.ciudad}` : ""}, Atlántico, Colombia`,
    n.rutas ? `Rutas de bus afectadas (nombres internos de la empresa, no salen en noticias): ${n.rutas}` : null,
    detalles ? `Lo que anotó Operativo:\n${detalles}` : null,
    "",
    "¿Salió este hecho en noticias o en publicaciones oficiales? Busca y responde con el JSON.",
  ]
    .filter((l) => l !== null)
    .join("\n");
}

/** URL comparable: sin protocolo, sin «www.», sin «#…», sin barra final y en minúsculas. PURO. */
export function urlComparable(url: string): string {
  return String(url ?? "")
    .trim()
    .replace(/^https?:\/\//i, "")
    .replace(/^www\./i, "")
    .replace(/#.*$/, "")
    .replace(/\/+$/, "")
    .toLowerCase();
}

/** El último objeto JSON del texto (la IA a veces escribe algo antes). null si no hay. PURO. */
export function extraerJson(texto: string): unknown {
  const t = String(texto ?? "").replace(/```(?:json)?/gi, "");
  for (let fin = t.lastIndexOf("}"); fin >= 0; fin = t.lastIndexOf("}", fin - 1)) {
    for (let ini = t.lastIndexOf("{", fin); ini >= 0; ini = t.lastIndexOf("{", ini - 1)) {
      try {
        return JSON.parse(t.slice(ini, fin + 1));
      } catch {
        // sigue probando con un «{» anterior
      }
    }
  }
  return null;
}

const texto = (v: unknown, max: number): string => String(v ?? "").trim().replace(/\s+/g, " ").slice(0, max);

export interface RespuestaLeida {
  encontrada: boolean;
  resumen: string | null;
  /** Las fuentes que dio la IA, todavía sin comprobar. */
  candidatas: FuenteNovedad[];
}

/** El JSON de la respuesta de la IA, sin comprobar las fuentes. null si no se entiende. PURO. */
export function leerRespuesta(respuesta: string): RespuestaLeida | null {
  const j = extraerJson(respuesta);
  if (!j || typeof j !== "object" || Array.isArray(j)) return null;
  const o = j as Record<string, unknown>;
  if (typeof o.encontrada !== "boolean") return null;
  const candidatas: FuenteNovedad[] = [];
  for (const f of Array.isArray(o.fuentes) ? o.fuentes : []) {
    if (!f || typeof f !== "object") continue;
    const r = f as Record<string, unknown>;
    const url = texto(r.url, 1000);
    if (!/^https?:\/\//i.test(url) || candidatas.some((x) => urlComparable(x.url) === urlComparable(url))) continue;
    const fecha = texto(r.fecha, 10);
    candidatas.push({ url, titulo: texto(r.titulo, 200), medio: texto(r.medio, 80) || null, fecha: /^\d{4}-\d{2}-\d{2}$/.test(fecha) ? fecha : null });
    if (candidatas.length >= MAX_FUENTES + 2) break;
  }
  return { encontrada: o.encontrada, resumen: texto(o.resumen, 600) || null, candidatas };
}

/**
 * Decide con las fuentes comprobadas: una candidata cuenta solo si su URL está en `validas`
 * (salió en la búsqueda o se abrió y el titular coincide). Se guarda la URL y, si la candidata
 * no traía título, el de la página. «encontrada» sin ninguna fuente válida queda «no_encontrada». PURO.
 */
export function decidirVerificacion(
  leida: RespuestaLeida,
  validas: { url: string; titulo?: string | null }[]
): { estado: EstadoVerificacion; fuentes: FuenteNovedad[]; resumen: string | null } {
  const porUrl = new Map(validas.map((v) => [urlComparable(v.url), v] as const));
  const fuentes: FuenteNovedad[] = [];
  for (const c of leida.candidatas) {
    const v = porUrl.get(urlComparable(c.url));
    if (!v) continue;
    fuentes.push({ ...c, url: v.url, titulo: c.titulo || texto(v.titulo, 200) || v.url });
    if (fuentes.length >= MAX_FUENTES) break;
  }
  let resumen = leida.resumen;
  const estado: EstadoVerificacion = leida.encontrada && fuentes.length ? "verificada" : "no_encontrada";
  if (leida.encontrada && !fuentes.length) {
    resumen = `La IA dijo haberla encontrado, pero ningún enlace se pudo comprobar (no salió en la búsqueda o la página no tiene ese titular)${resumen ? `: ${resumen}` : "."}`;
  }
  return { estado, fuentes, resumen };
}

/** Lee la respuesta y la decide con las URL que salieron en la búsqueda. null si no se entiende. PURO. */
export function leerVerificacion(
  respuesta: string,
  vistas: { url: string; titulo?: string | null }[]
): { estado: EstadoVerificacion; fuentes: FuenteNovedad[]; resumen: string | null } | null {
  const leida = leerRespuesta(respuesta);
  return leida ? decidirVerificacion(leida, vistas) : null;
}

const decodificar = (t: string) =>
  t
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;|&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&nbsp;/g, " ");

/** Los titulares de una página: <title>, og:title, twitter:title y el primer <h1>. PURO. */
export function titulosDeHtml(html: string): string[] {
  const h = String(html ?? "");
  const out: string[] = [];
  const agregar = (t: string | undefined) => {
    const limpio = decodificar(String(t ?? "").replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").trim();
    if (limpio && !out.includes(limpio)) out.push(limpio);
  };
  agregar(h.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1]);
  for (const m of h.matchAll(/<meta\s[^>]*(?:property|name)=["'](?:og:title|twitter:title)["'][^>]*>/gi)) agregar(m[0].match(/content=["']([^"']*)["']/i)?.[1]);
  agregar(h.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i)?.[1]);
  return out;
}

const VACIAS = new Set(["para", "como", "este", "esta", "estos", "estas", "desde", "hasta", "entre", "sobre", "porque", "cuando", "donde", "tras", "ante", "segun", "durante", "todo", "todos", "with", "from", "that", "this"]);
const palabras = (t: string) =>
  String(t ?? "")
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length >= 4 && !VACIAS.has(w));

/**
 * ¿La página tiene el titular que dijo la IA? Al menos 2 palabras y el 60 % de las del título
 * afirmado aparecen en los titulares de la página. Así un enlace inventado de un medio que
 * responde «200» con su portada (un 404 disfrazado) no pasa. PURO.
 */
export function tituloCoincide(afirmado: string, titulos: string[]): boolean {
  const buscadas = [...new Set(palabras(afirmado))];
  if (buscadas.length < 2) return false;
  const enPagina = new Set(titulos.flatMap(palabras));
  const halladas = buscadas.filter((w) => enPagina.has(w)).length;
  return halladas >= 2 && halladas / buscadas.length >= 0.6;
}

/** «verificada»/«no_encontrada» guardado en la base → el estado, o null. PURO. */
export function leerEstado(v: unknown): EstadoVerificacion | null {
  return v === "verificada" || v === "no_encontrada" ? v : null;
}

/** Fuentes guardadas (jsonb) → lista limpia. PURO. */
export function leerFuentes(v: unknown): FuenteNovedad[] {
  if (!Array.isArray(v)) return [];
  return v
    .filter((f): f is Record<string, unknown> => !!f && typeof f === "object" && typeof (f as Record<string, unknown>).url === "string")
    .map((f) => ({
      url: String(f.url),
      titulo: texto(f.titulo, 200) || String(f.url),
      medio: texto(f.medio, 80) || null,
      fecha: typeof f.fecha === "string" && /^\d{4}-\d{2}-\d{2}$/.test(f.fecha) ? f.fecha : null,
    }));
}
