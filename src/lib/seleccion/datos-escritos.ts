/**
 * Revisión por código de los datos que da el aspirante (15-dic-2026). El modelo
 * leía bien casi siempre, pero no sabe hacer cuentas: le dijo a alguien de 1961
 * que cumplía la edad, aceptó «26/03/20001» como fecha y guardó un celular como
 * cédula. Funciones puras:
 *  - notasDeLoEscrito: lo que el asistente debe saber de las fechas y los números
 *    que la persona acaba de escribir, ya con la cuenta hecha;
 *  - notaEdad: la edad que ya se sabe, calculada, y si está en el rango;
 *  - corregirDatos: quita o acomoda lo que no puede ser antes de guardarlo.
 */
import { edadDesdeFecha, fechaValida, type DatosPrefiltro } from "./extraccion";
import { distancia } from "./preseleccion";

const MESES = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];
const numeroDeMes = (t: string): number => {
  const n = t.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
  if (n === "setiembre") return 9;
  return n.length < 3 ? 0 : MESES.findIndex((m) => m.startsWith(n)) + 1;
};
const FECHA_RE = /(?<![\d/.-])(\d{1,2})(?:\s*[/.-]\s*|\s+(?:del?\s+)?)(\d{1,2}|[a-záéíóú]{3,10})(?:\s*[/.-]\s*|\s+(?:del?\s+)?)(\d{2,6})(?!\d)/gi;

export interface FechaEscrita {
  /** Tal como la escribió. */
  texto: string;
  /** AAAA-MM-DD, o null si no puede ser una fecha. */
  fecha: string | null;
}

/** Las fechas completas (día, mes y año) de un texto. El día va antes que el mes; un año de dos cifras es de 1900 si con 2000 quedaría en el futuro. */
export function fechasEscritas(texto: string, hoy: string): FechaEscrita[] {
  const hoyAnio = Number(hoy.slice(0, 4));
  const r: FechaEscrita[] = [];
  for (const m of texto.matchAll(FECHA_RE)) {
    let dia = Number(m[1]);
    let mes = /^\d+$/.test(m[2]) ? Number(m[2]) : numeroDeMes(m[2]);
    // «07-27-1988»: el mes primero; con un «mes» 27 no hay duda.
    if (mes > 12 && dia <= 12) [dia, mes] = [mes, dia];
    if (!/^\d+$/.test(m[2]) && mes === 0) continue; // «2 años en 2020»: no es un mes.
    if (m[3].length === 3) continue;
    let anio = Number(m[3]);
    if (m[3].length === 2) anio += anio + 2000 > hoyAnio ? 1900 : 2000;
    const iso = `${anio}-${String(mes).padStart(2, "0")}-${String(dia).padStart(2, "0")}`;
    r.push({ texto: m[0].trim(), fecha: anio >= 1900 && anio <= hoyAnio + 30 ? fechaValida(iso) : null });
  }
  return r;
}

export interface RangoEdad {
  min: number;
  max: number;
}

const enRango = (edad: number, r: RangoEdad) =>
  edad < r.min ? `no cumple: es menor de ${r.min}` : edad > r.max ? `no cumple: pasa de ${r.max}` : `cumple: el cargo pide entre ${r.min} y ${r.max}`;

/** La edad que ya se sabe (de la fecha de nacimiento, o la que dijo), con la cuenta hecha. */
export function notaEdad(edad: number | null | undefined, rango: RangoEdad | null): string | null {
  if (edad == null || !rango) return null;
  return `- Edad de la persona, ya calculada por el sistema: ${edad} años (${enRango(edad, rango)}). No la calcules tú ni se la vuelvas a preguntar.`;
}

/** Una cédula colombiana tiene de 6 a 8 cifras, o 10 y empieza por 1. Hay documentos de extranjeros de 6 o 7. */
export function cedulaPosible(cedula: string): boolean {
  return /^[1-9]\d{4,7}$/.test(cedula) || /^1\d{9}$/.test(cedula);
}

/**
 * Notas sobre lo que acaba de escribir. `rango`: edades del cargo. No afirman
 * para qué es cada fecha (nacimiento, expedición o vencimiento): eso lo sabe
 * el asistente por la conversación.
 */
export function notasDeLoEscrito(texto: string, hoy: string, rango: RangoEdad | null): string[] {
  const notas: string[] = [];
  const fechas = fechasEscritas(texto, hoy);
  // Con la cédula al lado, o si lo dice, la fecha es la de expedición: no hay nada que advertir de la edad.
  const expedicion = /\bexp/i.test(texto) || /(?<!\d)(1\.?\d{3}\.?\d{3}\.?\d{3}|\d{1,2}\.?\d{3}\.?\d{3})(?!\d)/.test(texto);
  for (const f of fechas) {
    if (!f.fecha) {
      notas.push(`- «${f.texto}» no puede ser una fecha (el día, el mes o el año están mal escritos): no la des por buena; pídele con amabilidad que la escriba de nuevo con día, mes y año.`);
      continue;
    }
    const edad = edadDesdeFecha(f.fecha, hoy);
    if (expedicion && (edad == null || edad < 25)) continue;
    if (edad != null && edad >= 18 && rango) notas.push(`- «${f.texto}»: solo si es su fecha de nacimiento, hoy tiene ${edad} años (${enRango(edad, rango)}). No hagas tú la cuenta.`);
    else if (f.fecha <= hoy) notas.push(`- «${f.texto}» no puede ser la fecha de nacimiento de un conductor (tendría menos de 18 años): si se la pediste, pregúntale si es otra fecha, como la de expedición de la cédula.`);
  }
  // Números sueltos, sin contar los que son parte de una fecha.
  let resto = texto;
  for (const f of fechas) resto = resto.replace(f.texto, " ");
  for (const m of resto.matchAll(/(?<![\d+])\d{1,3}(?:[.,' ]?\d{3}){2,3}(?!\d)|(?<![\d+])\d{9,12}(?!\d)/g)) {
    const n = m[0].replace(/\D/g, "");
    if (cedulaPosible(n)) continue;
    if (/^(57)?3\d{9}$/.test(n)) notas.push(`- «${m[0]}» es un número de celular, no una cédula: no lo tomes como su cédula; si se la pediste, pídele el número de la cédula.`);
    else if (n.length >= 9) notas.push(`- «${m[0]}» tiene ${n.length} cifras y una cédula tiene entre 6 y 8, o 10 y empieza por 1: si es su cédula, le falta o le sobra un número; pídele que la revise y la escriba de nuevo.`);
  }
  return [...new Set(notas)];
}

/**
 * La cédula distinta de la registrada que la persona acaba de escribir, o null
 * (28-dic-2026: uno la corrigió con el proceso ya cerrado, la IA le dijo «ya la
 * revisé» y nunca se consultó). Cuenta si se parece a la registrada (hasta tres
 * cifras cambiadas) o si el mensaje habla de la cédula o de un error.
 */
export function cedulaCorregida(texto: string, registrada: string | null | undefined): string | null {
  const actual = String(registrada ?? "").replace(/\D/g, "");
  if (!actual) return null;
  const loDice = /c[eé]dula|\bc\.? ?c\b|documento|identificaci|equivoqu|correg|corrij|correct|error|me falt[oó]/i.test(texto);
  const numeros = [...texto.matchAll(/(?<![\d+/.-])\d{1,3}(?:[.,' ]?\d{3}){1,3}(?![\d/-])|(?<![\d+/.-])\d{5,10}(?![\d/-])/g)].map((m) => m[0].replace(/\D/g, "")).filter((n) => cedulaPosible(n));
  // Si también escribió la registrada, no la está corrigiendo.
  if (numeros.includes(actual)) return null;
  return numeros.reverse().find((n) => (n.length >= 6 && loDice) || distancia(n, actual) <= 3) ?? null;
}

/** ¿Son dos cédulas distintas y la nueva puede ser una cédula? */
export function esOtraCedula(registrada: string | null | undefined, nueva: string | null | undefined): boolean {
  const a = String(registrada ?? "").replace(/\D/g, "");
  const b = String(nueva ?? "").replace(/\D/g, "");
  return !!a && !!b && a !== b && cedulaPosible(b);
}

/**
 * ¿Ya le pedimos confirmar la edad? («Para confirmar: ¿naciste el 5 de marzo de
 * 1965?»). Así se le pregunta una sola vez. `nuestros`: los mensajes nuestros del chat.
 */
export function yaConfirmamosLaEdad(nuestros: string[]): boolean {
  return nuestros.some((m) => /confirm[^¿?]{0,60}¿[^?]*(naciste|naci[oó]|a[ñn]os|nacimiento)[^?]*\?/i.test(m));
}

const sumarAnios = (fecha: string, anios: number) => `${Number(fecha.slice(0, 4)) + anios}${fecha.slice(4)}`;

/** Lo extraído del chat, sin lo que no puede ser. `celular`: el del chat, con o sin el 57. */
export function corregirDatos<T extends Pick<DatosPrefiltro, "cedula" | "fecha_expedicion" | "fecha_nacimiento" | "edad">>(d: T, hoy: string, celular?: string | null): T {
  const r = { ...d };
  const cel = (celular ?? "").replace(/\D/g, "").slice(-10);
  if (r.cedula && ((cel.length === 10 && r.cedula === cel) || /^3\d{9}$/.test(r.cedula) || r.cedula.length > 10)) r.cedula = null;
  // La expedición no puede ser de mañana.
  if (r.fecha_expedicion && r.fecha_expedicion > hoy) r.fecha_expedicion = null;

  if (r.fecha_nacimiento) {
    const edad = edadDesdeFecha(r.fecha_nacimiento, hoy);
    const exp = r.fecha_expedicion;
    if (exp === r.fecha_nacimiento && edad != null && r.edad != null && Math.abs(edad - r.edad) > 1) {
      // La misma fecha en las dos y la edad que dijo no cuadra: es la de expedición, no nació ese día.
      r.fecha_nacimiento = null;
    } else if (exp && exp < r.fecha_nacimiento && (edadDesdeFecha(exp, hoy) ?? 0) >= 18) {
      // Quedaron al revés: la cédula no se expide antes de nacer.
      r.fecha_expedicion = r.fecha_nacimiento;
      r.fecha_nacimiento = exp;
    } else if (edad == null || (edad < 18 && r.edad != null && r.edad >= 18)) {
      // «Nació» hace poco y dijo otra edad: era la fecha de expedición.
      if (!exp && edad != null) r.fecha_expedicion = r.fecha_nacimiento;
      r.fecha_nacimiento = null;
    }
  }
  // La cédula se expide a los 18: una expedición anterior (o igual al nacimiento) está mal leída.
  if (r.fecha_expedicion && r.fecha_nacimiento && r.fecha_expedicion < sumarAnios(r.fecha_nacimiento, 17)) r.fecha_expedicion = null;
  return r;
}
