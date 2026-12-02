/**
 * Búsqueda de referidos y padrinos en el registro del Plan Padrino (2-dic-2026).
 * PURO: se prueba con busqueda.test.ts.
 *
 * Antes se buscaba el texto seguido dentro del nombre: «ALDAIR DORADO MORAN» no
 * encontraba «ALDAIR ISMAEL DORADO MORAN», ni «CHARLES GUZMAN» a «GUZMAN VENECIA
 * CHARLES ALBERTO» (GEMA guarda «APELLIDOS NOMBRES»). Ahora cada palabra debe
 * estar en el nombre, en cualquier orden. Las vocales con tilde se vuelven
 * comodín de una letra («Guzmán» encuentra «GUZMAN»).
 */

export type Busqueda = { tipo: "documento"; patron: string } | { tipo: "nombre"; patrones: string[] };

/** Caracteres que romperían el filtro de PostgREST (.or, ilike). */
const PROHIBIDOS = /[%,()*\\_]/g;

/** Una palabra → patrón para ilike: «%guzm_n%». */
function patronDe(palabra: string): string {
  return `%${palabra.replace(/[áéíóúüÁÉÍÓÚÜ]/g, "_")}%`;
}

/**
 * Lo escrito → cómo buscar. Solo dígitos (con puntos o espacios): por documento.
 * Si no, por palabras (de 2 letras o más; «de», «la» también cuentan). null si
 * no hay nada que buscar (menos de 3 caracteres útiles).
 */
export function armarBusqueda(q: string): Busqueda | null {
  const t = (q ?? "").replace(PROHIBIDOS, " ").replace(/\s+/g, " ").trim();
  if (t.replace(/\s/g, "").length < 3) return null;
  const digitos = t.replace(/[\s.]/g, "");
  if (/^\d+$/.test(digitos)) return { tipo: "documento", patron: `%${digitos}%` };
  const palabras = [...new Set(t.split(" ").filter((p) => p.length >= 2))].slice(0, 6);
  if (!palabras.length) return null;
  return { tipo: "nombre", patrones: palabras.map(patronDe) };
}
