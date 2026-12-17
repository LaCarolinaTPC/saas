/**
 * Verificación de la dirección de una novedad con Google (17-dic-2026): reglas puras.
 * La llamada a la Address Validation API está en novedades-direccion-servidor.ts; aquí están qué se le
 * pregunta a Google y cómo se lee lo que contesta.
 *
 * Tres resultados: «confirmada» (Google confirma cada parte: la vía, el número, el sitio),
 * «aproximada» (conoce la vía o el sitio pero no confirma el número, la corrigió o la ubica en
 * otro municipio) y «no_encontrada» (no reconoce ni la vía ni el sitio). Solo se deja guardar la
 * «confirmada» (pedido del 17-dic-2026); las otras dos solo se ven al comprobar o en novedades anteriores.
 */
import { CIUDADES_FRECUENTES, TIPOS_VIA, CUADRANTES, normalizarDireccion, type DireccionCo, type Tramo } from "@/lib/direccion-colombia";

export type EstadoDireccion = "confirmada" | "aproximada" | "no_encontrada";

export interface DireccionGoogle {
  estado: EstadoDireccion;
  /** La dirección como la escribe Google («Cl. 74 #26c-7, Barranquilla, Atlántico, Colombia»). */
  formateada: string | null;
  lat: number | null;
  lng: number | null;
  placeId: string | null;
  /** Por qué quedó aproximada o no encontrada, en una frase. */
  nota: string | null;
  /** Lo que se le preguntó a Google. */
  consulta: string;
  at: string;
  por: string | null;
}

/** Lo que sale de leer la respuesta de Google, antes de saber quién y cuándo. */
export type LecturaGoogle = Pick<DireccionGoogle, "estado" | "formateada" | "lat" | "lng" | "placeId" | "nota">;

const nombreVia = (clave: string) => TIPOS_VIA.find((t) => t.clave === clave)?.nombre ?? "";
const nombreCuadrante = (clave: string) => CUADRANTES.find((c) => c.clave === clave)?.nombre ?? "";

/** «74 B Bis Sur» → «74B Bis Sur»: Google entiende mejor la letra pegada al número. */
function tramoGoogle(t: Tramo): string {
  return [`${t.numero}${t.letra}`, t.bis ? "Bis" : "", nombreCuadrante(t.cuadrante)].filter(Boolean).join(" ");
}

/**
 * Lo que se le manda a Google, por partes: la línea de la dirección («Calle 74B #26C-7»), la
 * ciudad y el departamento. Con la dirección por partes va solo la nomenclatura (la referencia
 * —«sentido norte»— lo confunde); sin ella, la referencia o el lugar escrito a mano. null si no
 * hay qué buscar. PURO.
 */
export function partesGoogle(n: { direccion?: Partial<DireccionCo> | null; lugar?: string | null; ciudad?: string | null }): { linea: string; ciudad: string; departamento: string } | null {
  const d = n.direccion ? normalizarDireccion(n.direccion) : null;
  let linea = "";
  if (d?.via && d.principal.numero) {
    linea = `${nombreVia(d.via)} ${tramoGoogle(d.principal)}`;
    if (d.cruce.numero) linea += ` #${tramoGoogle(d.cruce)}`;
    if (d.cruce.numero && d.placa) linea += `-${d.placa.replace(/\s+/g, "")}`;
  } else {
    linea = String(d?.referencia || n.lugar || "").trim().replace(/\s+/g, " ");
  }
  if (!linea) return null;
  const ciudad = String(d?.ciudad || n.ciudad || "").trim();
  // Soledad y Puerto Colombia existen en otros departamentos: a las de la operación se les pone el suyo.
  const departamento = CIUDADES_FRECUENTES.some((c) => c.toLowerCase() === ciudad.toLowerCase()) ? "Atlántico" : "";
  return { linea, ciudad, departamento };
}

/** Lo mismo en una línea, para dejar anotado qué se preguntó: «Calle 74B #26C-7, Barranquilla, Atlántico, Colombia». PURO. */
export function consultaGoogle(n: { direccion?: Partial<DireccionCo> | null; lugar?: string | null; ciudad?: string | null }): string {
  const p = partesGoogle(n);
  return p ? [p.linea, p.ciudad, p.departamento, "Colombia"].filter(Boolean).join(", ") : "";
}

const plano = (t: unknown) =>
  String(t ?? "")
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();

/** Partes que solo dicen la zona (ciudad, departamento, barrio…): no son «la dirección». */
const DE_ZONA = /^(locality|country|postal_code|postal_code_suffix|postal_town|administrative_area_level_\d|sublocality(_level_\d)?|neighborhood|political)$/;
/** Partes que son el número dentro de la vía. */
const DE_NUMERO = /^(street_number|subpremise|premise)$/;

interface ComponenteCrudo {
  componentName?: { text?: unknown };
  componentType?: unknown;
  confirmationLevel?: unknown;
  inferred?: unknown;
  replaced?: unknown;
  spellCorrected?: unknown;
}

/**
 * Lee la respuesta de la Address Validation API (el objeto `result`). Google devuelve la
 * dirección partida en componentes (vía, número, sitio, ciudad…) y dice de cada uno si lo
 * confirma. Se miran los que escribió la persona (no los que Google dedujo). PURO.
 */
export function leerRespuestaGoogle(respuesta: unknown, ciudad: string | null | undefined): LecturaGoogle {
  const nada = (nota: string): LecturaGoogle => ({ estado: "no_encontrada", formateada: null, lat: null, lng: null, placeId: null, nota });
  const res = ((respuesta ?? {}) as { result?: unknown }).result as
    | { address?: { formattedAddress?: unknown; addressComponents?: unknown; unresolvedTokens?: unknown }; geocode?: { location?: { latitude?: unknown; longitude?: unknown }; placeId?: unknown } }
    | undefined;
  const comps = (Array.isArray(res?.address?.addressComponents) ? res.address.addressComponents : []) as ComponenteCrudo[];
  if (!res || !comps.length) return nada("Google no reconoce esa dirección.");
  const tipo = (c: ComponenteCrudo) => String(c.componentType ?? "");
  const nombre = (c: ComponenteCrudo) => String(c.componentName?.text ?? "").trim();
  const ok = (c: ComponenteCrudo) => c.confirmationLevel === "CONFIRMED";
  // Lo que escribió la persona y es de la dirección: la vía, el número, el sitio.
  const propios = comps.filter((c) => c.inferred !== true && !DE_ZONA.test(tipo(c)));
  const anclas = propios.filter((c) => !DE_NUMERO.test(tipo(c)));
  const sinConfirmar = propios.filter((c) => !ok(c));
  if (!anclas.some(ok)) {
    const cuales = (anclas.length ? anclas : propios).map(nombre).filter(Boolean);
    return nada(cuales.length ? `Google no reconoce «${cuales.join(" ")}» en esa ciudad.` : "Google no reconoce esa dirección.");
  }
  const lat = Number(res.geocode?.location?.latitude);
  const lng = Number(res.geocode?.location?.longitude);
  const base = {
    formateada: String(res.address?.formattedAddress ?? "").trim() || null,
    lat: Number.isFinite(lat) ? lat : null,
    lng: Number.isFinite(lng) ? lng : null,
    placeId: res.geocode?.placeId ? String(res.geocode.placeId) : null,
  };
  const loc = comps.find((c) => tipo(c) === "locality");
  if (ciudad && loc && nombre(loc) && plano(nombre(loc)) !== plano(ciudad)) {
    return { ...base, estado: "aproximada", nota: `Google la ubica en ${nombre(loc)}, no en ${String(ciudad).trim()}.` };
  }
  if (sinConfirmar.length) {
    const via = anclas.filter(ok).map(nombre).join(" ");
    return { ...base, estado: "aproximada", nota: `Google conoce «${via}», pero no confirma «${sinConfirmar.map(nombre).join(" ")}».` };
  }
  if (propios.some((c) => c.replaced === true || c.spellCorrected === true)) {
    return { ...base, estado: "aproximada", nota: "Google la corrigió: compare con la que escribió." };
  }
  if (Array.isArray(res.address?.unresolvedTokens) && res.address.unresolvedTokens.length) {
    return { ...base, estado: "aproximada", nota: `Google no entendió «${res.address.unresolvedTokens.join(" ")}».` };
  }
  return { ...base, estado: "confirmada", nota: null };
}

/** Enlace al punto en Google Maps (con el identificador del lugar, si lo hay). PURO. */
export function enlaceMapa(g: Pick<DireccionGoogle, "formateada" | "lat" | "lng" | "placeId">): string | null {
  const consulta = g.lat != null && g.lng != null ? `${g.lat},${g.lng}` : g.formateada;
  if (!consulta) return null;
  const s = new URLSearchParams({ api: "1", query: consulta });
  if (g.placeId) s.set("query_place_id", g.placeId);
  return `https://www.google.com/maps/search/?${s.toString()}`;
}

/** Lo guardado en `direccion_google` (jsonb) → el resultado, o null si no hay o no se entiende. PURO. */
export function leerDireccionGoogle(v: unknown): DireccionGoogle | null {
  if (!v || typeof v !== "object" || Array.isArray(v)) return null;
  const o = v as Record<string, unknown>;
  if (o.estado !== "confirmada" && o.estado !== "aproximada" && o.estado !== "no_encontrada") return null;
  const num = (x: unknown) => (typeof x === "number" && Number.isFinite(x) ? x : null);
  const txt = (x: unknown) => (typeof x === "string" && x.trim() ? x.trim() : null);
  return {
    estado: o.estado,
    formateada: txt(o.formateada),
    lat: num(o.lat),
    lng: num(o.lng),
    placeId: txt(o.placeId),
    nota: txt(o.nota),
    consulta: txt(o.consulta) ?? "",
    at: txt(o.at) ?? "",
    por: txt(o.por),
  };
}

/** El error es porque falta la columna `direccion_google` (migración de abajo). */
export function faltaDireccionGoogle(msg: string): boolean {
  return /direccion_google/.test(msg) && /(does not exist|schema cache|Could not find)/i.test(msg);
}

export const MIGRACION_DIRECCION_GOOGLE = "Falta aplicar la migración 20261217153257 (dirección de las novedades verificada en Google).";
export const SIN_LLAVE_GOOGLE = "Falta la llave de Google (GOOGLE_MAPS_API_KEY) para verificar direcciones.";
