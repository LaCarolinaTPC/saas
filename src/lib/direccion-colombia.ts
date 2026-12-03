/**
 * Direcciones de Colombia con la nomenclatura de la DIAN (3-dic-2026, pedido para el «Lugar o
 * vía» de Operativo › Novedades; sirve para cualquier otra dirección). Se arma por partes, como
 * el generador de direcciones de la DIAN: tipo de vía y número (con letra, BIS y cuadrante),
 * «#» la vía que cruza, «-» la placa, la ciudad y una referencia libre. De ahí salen el texto
 * legible («Calle 74 B # 26 C - 7») y la codificación DIAN («CL 74 B 26 C 7»). Reglas puras.
 */

/** Tipos de vía con su abreviatura de la DIAN, en el orden en que se ofrecen. */
export const TIPOS_VIA = [
  { clave: "CL", nombre: "Calle" },
  { clave: "KR", nombre: "Carrera" },
  { clave: "AV", nombre: "Avenida" },
  { clave: "AC", nombre: "Avenida Calle" },
  { clave: "AK", nombre: "Avenida Carrera" },
  { clave: "DG", nombre: "Diagonal" },
  { clave: "TV", nombre: "Transversal" },
  { clave: "CQ", nombre: "Circular" },
  { clave: "CV", nombre: "Circunvalar" },
  { clave: "AU", nombre: "Autopista" },
  { clave: "CT", nombre: "Carretera" },
  { clave: "VT", nombre: "Variante" },
  { clave: "TC", nombre: "Troncal" },
  { clave: "BL", nombre: "Bulevar" },
  { clave: "VI", nombre: "Vía" },
  { clave: "KM", nombre: "Kilómetro" },
] as const;

export const CUADRANTES = [
  { clave: "SUR", nombre: "Sur" },
  { clave: "ESTE", nombre: "Este" },
  { clave: "NORTE", nombre: "Norte" },
  { clave: "OESTE", nombre: "Oeste" },
] as const;

/** Las ciudades donde opera la empresa, para elegir rápido (se puede escribir cualquier otra). */
export const CIUDADES_FRECUENTES = ["Barranquilla", "Soledad", "Malambo", "Puerto Colombia", "Galapa"] as const;
export const CIUDAD_POR_DEFECTO = "Barranquilla";
export const LETRAS = "ABCDEFGHIJKLMNOPQRSTUVWXYZ".split("");
export const MAX_REFERENCIA = 150;
export const MAX_CIUDAD = 60;

/** Un número de vía con sus complementos: «74 B BIS SUR». */
export interface Tramo {
  numero: string;
  letra: string;
  bis: boolean;
  cuadrante: string;
}

export interface DireccionCo {
  via: string;
  principal: Tramo;
  cruce: Tramo;
  placa: string;
  referencia: string;
  ciudad: string;
}

const tramoVacio = (): Tramo => ({ numero: "", letra: "", bis: false, cuadrante: "" });

export function direccionVacia(ciudad: string = CIUDAD_POR_DEFECTO): DireccionCo {
  return { via: "", principal: tramoVacio(), cruce: tramoVacio(), placa: "", referencia: "", ciudad };
}

const limpio = (v: unknown) => String(v ?? "").trim().replace(/\s+/g, " ");
const soloDigitos = (v: unknown) => String(v ?? "").replace(/\D/g, "").replace(/^0+(?=\d)/, "").slice(0, 3);
const letra = (v: unknown) => {
  const l = String(v ?? "").trim().toUpperCase();
  return LETRAS.includes(l) ? l : "";
};
const cuadrante = (v: unknown) => (CUADRANTES.some((c) => c.clave === v) ? String(v) : "");

/** La placa admite número y letra: «7», «7A» → «7 A». */
function placa(v: unknown): string {
  const m = String(v ?? "").toUpperCase().replace(/[^0-9A-Z]/g, "").match(/^(\d{1,3})([A-Z]?)/);
  return m ? [m[1], m[2]].filter(Boolean).join(" ") : "";
}

function normalizarTramo(t: Partial<Tramo> | null | undefined): Tramo {
  return { numero: soloDigitos(t?.numero), letra: letra(t?.letra), bis: t?.bis === true, cuadrante: cuadrante(t?.cuadrante) };
}

/** «barranquilla» → «Barranquilla» si es una de las frecuentes; si no, tal cual (limpia). */
export function normalizarCiudad(v: unknown): string {
  const c = limpio(v).slice(0, MAX_CIUDAD);
  return CIUDADES_FRECUENTES.find((f) => f.toLowerCase() === c.toLowerCase()) ?? c;
}

export function normalizarDireccion(d: Partial<DireccionCo> | null | undefined): DireccionCo {
  return {
    via: TIPOS_VIA.some((t) => t.clave === d?.via) ? String(d?.via) : "",
    principal: normalizarTramo(d?.principal),
    cruce: normalizarTramo(d?.cruce),
    placa: placa(d?.placa),
    referencia: limpio(d?.referencia).slice(0, MAX_REFERENCIA),
    ciudad: normalizarCiudad(d?.ciudad),
  };
}

const nombreVia = (clave: string) => TIPOS_VIA.find((t) => t.clave === clave)?.nombre ?? "";
const nombreCuadrante = (clave: string) => CUADRANTES.find((c) => c.clave === clave)?.nombre ?? "";

function tramoTexto(t: Tramo): string {
  return [t.numero, t.letra, t.bis ? "Bis" : "", nombreCuadrante(t.cuadrante)].filter(Boolean).join(" ");
}

function tramoDian(t: Tramo): string {
  return [t.numero, t.letra, t.bis ? "BIS" : "", t.cuadrante].filter(Boolean).join(" ");
}

/** «Calle 74 B Bis Sur # 26 C - 7» (sin ciudad ni referencia). Vacío si no hay vía. PURO. */
export function textoDireccion(d: DireccionCo): string {
  if (!d.via || !d.principal.numero) return "";
  let t = `${nombreVia(d.via)} ${tramoTexto(d.principal)}`;
  if (d.cruce.numero) t += ` # ${tramoTexto(d.cruce)}`;
  if (d.cruce.numero && d.placa) t += ` - ${d.placa}`;
  return t;
}

/** Codificación DIAN: abreviaturas, en mayúsculas, sin «#» ni «-»: «CL 74 B BIS SUR 26 C 7». PURO. */
export function codigoDian(d: DireccionCo): string {
  if (!d.via || !d.principal.numero) return "";
  return [d.via, tramoDian(d.principal), d.cruce.numero ? tramoDian(d.cruce) : "", d.cruce.numero ? d.placa : ""].filter(Boolean).join(" ");
}

export function direccionVaciaDeDatos(d: DireccionCo): boolean {
  return !d.via && !d.principal.numero && !d.cruce.numero && !d.placa && !d.referencia;
}

/**
 * Valida la dirección. Sin nada escrito devuelve `null` (es opcional). Con algo, pide el tipo
 * de vía y su número (o al menos la referencia), la vía que cruza si hay placa, y la ciudad.
 * PURO.
 */
export function validarDireccion(
  entrada: Partial<DireccionCo> | null | undefined
): { ok: true; valor: { direccion: DireccionCo; texto: string; dian: string; ciudad: string } | null } | { ok: false; error: string } {
  const d = normalizarDireccion(entrada);
  if (direccionVaciaDeDatos(d)) return { ok: true, valor: null };
  if (d.via && !d.principal.numero) return { ok: false, error: `Escriba el número de la ${nombreVia(d.via).toLowerCase()}.` };
  if (!d.via && (d.principal.numero || d.cruce.numero)) return { ok: false, error: "Elija el tipo de vía (Calle, Carrera, Avenida…)." };
  if (d.placa && !d.cruce.numero) return { ok: false, error: "Para la placa (después del «-») escriba también la vía que cruza (después del «#»)." };
  if (!d.ciudad) return { ok: false, error: "Escriba la ciudad." };
  const texto = [textoDireccion(d), d.referencia].filter(Boolean).join(" · ");
  return { ok: true, valor: { direccion: d, texto, dian: codigoDian(d), ciudad: d.ciudad } };
}
