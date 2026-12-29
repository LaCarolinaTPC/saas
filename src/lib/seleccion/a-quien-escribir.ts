/**
 * A quién NO se le escribe solo (revisión de los chats de producción,
 * 15-dic-2026). Reglas PURAS, compartidas por los recordatorios, la
 * reactivación y «Reactivar la IA».
 *
 * De 180 avisos que salieron de más, 134 eran de reactivación: «solo nos falta
 * tu hoja de vida» a quien la IA ya le había dicho que no cumplía, o a quien
 * había contestado «ya no me interesa». La reactivación no miraba ni los
 * requisitos ni lo último que se habló.
 */
import { PREFILTRO_VACIO, edadEfectiva, faltantes, type DatosPrefiltro } from "./extraccion";
import { evaluarPreseleccion, normalizarTexto, type ReglasPreseleccion } from "./preseleccion";

export const NOMBRE_REQUISITO: Record<string, string> = { edad: "edad", residencia: "ciudad de residencia", licencia: "licencia", simit: "multas (SIMIT)" };

export interface PreseleccionDelProceso {
  global?: string;
  incumplido?: string | null;
}

/**
 * El requisito de la preselección que no cumple: según su proceso o, si el
 * semáforo del proceso todavía no existe, según lo que dijo en el chat. null si
 * cumple o no se sabe.
 */
export function requisitoIncumplido(
  preseleccion: PreseleccionDelProceso | null | undefined,
  prefiltro: Partial<DatosPrefiltro> | null | undefined,
  reglas: ReglasPreseleccion | null,
  ahora: Date
): string | null {
  if (preseleccion?.global === "no_cumple") return NOMBRE_REQUISITO[preseleccion.incumplido ?? ""] ?? "la preselección";
  if (preseleccion?.global || !prefiltro || !reglas) return null;
  const d = { ...PREFILTRO_VACIO, ...prefiltro };
  const hoy = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Bogota" }).format(ahora);
  const r = evaluarPreseleccion(
    {
      edad: edadEfectiva(d, hoy),
      ciudad: d.ciudad,
      dispuestoTraslado: d.dispuesto_traslado,
      licencia: d.licencia,
      licenciaVerificada: false,
      licenciaRunt: null,
      licenciaRenovara: d.renovara_licencia,
      simitEstado: null,
      simitValor: null,
      simitVerificado: false,
      experienciaMeses: d.experiencia_meses,
    },
    reglas,
    ahora
  );
  return r.global === "no_cumple" ? (NOMBRE_REQUISITO[r.incumplido ?? ""] ?? "la preselección") : null;
}

/**
 * ¿El último mensaje del aspirante es una negativa a seguir? Solo frases
 * claras: es la red para lo que la lectura de la IA no marcó como «desiste».
 */
export function diceQueNoSigue(texto: string | null | undefined): boolean {
  const t = normalizarTexto(texto ?? "");
  if (!t || t.split(" ").length > 40) return false;
  // «No me interesa el salario, me interesa el trabajo», «si me interesa»: no es una negativa.
  if (/\bsi (me interesa|estoy interesad[oa]|quiero)\b/.test(t)) return false;
  return (
    /\bya no (me interesa|estoy interesad[oa]|quiero|deseo|gracias)\b/.test(t) ||
    /\bno (me interesa|estoy interesad[oa])( (la|el|en|mas|por|gracias|seguir|continuar).*)?$/.test(t) ||
    /^([a-z0-9]+ ){0,2}no( muchas)? gra[cs]ias\b/.test(t) ||
    /^no me interesa\b/.test(t) ||
    /\bno (quiero|deseo|voy a) (seguir|continuar)\b/.test(t) ||
    /\bdesisto\b/.test(t) ||
    /\bya (consegui|encontre|me salio|tengo) (un |otro |una )*(trabajo|empleo|oferta|camello)\b/.test(t) ||
    /\bno me (escriban?|escribas|molesten?|molestes) mas\b/.test(t)
  );
}

/**
 * ¿Lo último que le dijimos fue que no sigue? La IA lo dice con sus palabras:
 * red para los chats donde el dato que lo descarta no quedó guardado.
 */
export function leDijimosQueNoSigue(texto: string | null | undefined): boolean {
  // «Vives en otra ciudad… ¿te trasladarías?»: todavía se le está preguntando.
  // Lo mismo si termina preguntando por la edad o la licencia (28-dic-2026: «Para confirmar: ¿naciste el…?»).
  if (/¿[^?]*(mudar|traslad|vivir|desplaz|naciste|nacimiento|años|tienes (la )?(licencia|c2|c3))[^?]*\?\s*$/i.test((texto ?? "").trim())) return false;
  // «Sin esos datos no podemos continuar», «si no cumples…»: es una condición, no un rechazo.
  const t = normalizarTexto(texto ?? "").replace(/\b(sin (esa|ese|esos|esas|eso|tu autorizacion)|si no) .{0,80}/g, " ");
  return /\b(no cumpl(es|e|irias)|no (fuiste|fue|quedaste|quedas) preseleccionad[oa]|no continuas en el proceso|no es posible (aplicar|continuar|avanzar|seguir)|no (puedes|podrias) aplicar|no podemos (continuar|avanzar|seguir) (con (tu|el|la|esta|este)|en (el|la|esta|este)|por ahora)|por ahora no (podemos|puedes) (continuar|avanzar|seguir))\b/.test(t);
}

/** Preguntas de cortesía con las que se despide: no quieren decir que el proceso sigue. */
const CORTESIA = /\b(algo mas|alguna otra|otra (duda|pregunta|cosa)|alguna (duda|pregunta)|te (puedo|podemos) ayudar|te gustaria que te avis)/;

/**
 * ¿Ya le dijimos que no sigue y nada cambió después? (28-dic-2026). Mirar solo
 * el último mensaje no bastaba: tras el rechazo la persona da las gracias, la IA
 * contesta «¡Con gusto! Que tengas un excelente día» y a los dos días le salía
 * «todavía tenemos vacantes». `nuestros`: del más reciente al más viejo, sin
 * los avisos automáticos. Si después del rechazo se le volvió a preguntar algo
 * o se le dijo que sí cumple, el proceso siguió.
 */
export function yaLeDijimosQueNo(nuestros: (string | null | undefined)[]): boolean {
  for (const m of nuestros) {
    if (leDijimosQueNoSigue(m)) return true;
    const t = normalizarTexto(m ?? "");
    if (!t) continue;
    if (/\?/.test(m ?? "") && !CORTESIA.test(t)) return false;
    if (/\b(si cumples|cumples (con )?(el|la|los|las|todos)|seguimos con|sigamos con|continuamos con|retomamos|te esperamos|revisa (que|si|el|tu|bien)|confirmame|quedaste registrad[oa]|ya quedas registrad[oa])\b/.test(t)) return false;
  }
  return false;
}

/**
 * ¿Quedamos en que él escribe cuando pueda? («Cuando regreses a Barranquilla,
 * escríbenos por aquí»). A esa persona no se le propone otra fecha sola (16-dic-2026).
 */
export function quedoEnEscribir(texto: string | null | undefined): boolean {
  return /\b(cuando|si mas adelante|apenas|en cuanto) [^.?!]{0,90}\b(escribenos|escribeme|escribirnos|escribirme|nos escribes|me escribes|avisanos|avisame)\b/.test(sinTildes(texto));
}
/** normalizarTexto quita los signos; aquí hace falta saber dónde termina la frase. */
const sinTildes = (t: string | null | undefined) => (t ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/\s+/g, " ");

/**
 * Motivo por el que no se le escribe, o null. `ultimoEntrante` y
 * `ultimoNuestro`: los textos de los últimos mensajes que no son automáticos.
 */
export function motivoParaNoEscribir(p: {
  preseleccion: PreseleccionDelProceso | null | undefined;
  prefiltro: Partial<DatosPrefiltro> | null | undefined;
  reglas: ReglasPreseleccion | null;
  ahora: Date;
  ultimoEntrante?: string | null;
  ultimoNuestro?: string | null;
}): string | null {
  if (p.prefiltro?.desiste === true) return "dijo que no sigue en el proceso";
  if (p.prefiltro?.busca_trabajo === false) return "no busca trabajo";
  const requisito = requisitoIncumplido(p.preseleccion, p.prefiltro, p.reglas, p.ahora);
  if (requisito) return `no cumple: ${requisito}`;
  if (diceQueNoSigue(p.ultimoEntrante)) return "su último mensaje dice que no sigue";
  if (leDijimosQueNoSigue(p.ultimoNuestro)) return "lo último que le dijimos es que no sigue";
  return null;
}

/**
 * ¿La hoja de vida es lo único que le falta? El primer aviso de reactivación
 * dice «solo nos falta tu hoja de vida»: solo es cierto en ese caso (no cuentan
 * la licencia, que sale del RUNT, ni la experiencia, que no frena y está en la hoja de vida).
 */
export function soloFaltaHojaDeVida(prefiltro: Partial<DatosPrefiltro> | null | undefined): boolean {
  if (!prefiltro) return false;
  const f = faltantes({ ...PREFILTRO_VACIO, ...prefiltro }).filter((x) => x !== "licencia" && x !== "experiencia");
  return f.length === 1 && f[0] === "hoja de vida";
}
