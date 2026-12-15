/**
 * Última revisión de lo que escribió el asistente antes de enviarlo
 * (15-dic-2026, revisión de los chats de producción). Funciones puras:
 *  - limpiarTextoInterno: quita lo que no era para la persona (un hueco sin
 *    rellenar como «{{nombre}}» o «[sin nombre]», las anotaciones del sistema
 *    que el modelo copia, sus pensamientos en voz alta);
 *  - prometePersona: ¿le dijo que alguien del equipo le va a escribir, a llamar
 *    o a responder? Entonces el chat tiene que quedar marcado para esa persona:
 *    de 171 promesas en dos semanas, 130 no le llegaron a nadie.
 */

const HUECO_NOMBRE = String.raw`(?:\{\{?\s*nombre[^}\n]*\}\}?|\[\[?[^\][\n]*\bnombre\b[^\][\n]*\]\]?)`;
/** Con la coma que lleva delante («Gracias, [Nombre].»). */
const HUECO_CON_COMA_RE = new RegExp(String.raw`(,?)([ \t]*)${HUECO_NOMBRE}`, "gi");

/** Anotaciones que el sistema le pone al historial: el modelo a veces las copia con lo que «piensa» al lado. */
const ANOTACION_RE = /^\s*(\[(envi[oó]|intent[oó] enviar|lo que dice el audio|lectura autom[aá]tica|unsupported)(?!\p{L})|\(?nota del sistema)/iu;
/** Pensamientos en inglés («Hmm, I should be careful…»). */
const INGLES_RE = /\b(I should|I need to|I'll|let me|the (user|reply|message)|wait,? (I|the))\b/i;
/** Resumen para el equipo («Resumen: vive en Cali…»): se lo escribía a la persona. */
const RESUMEN_RE = /^\s*\*?resumen( para el equipo| interno)?\*?\s*:/i;
/** Cualquier marca que haya quedado sin interpretar. */
const MARCA_SUELTA_RE = /\[\[?\s*(TRANSFERIR|AUTORIZACI[OÓ]N|S[IÍ]_NO|REPROGRAMAR[^\]\n]*)\s*\]?\]/g;

/**
 * El texto sin lo interno. `nombre`: el nombre de pila, si se sabe, para
 * rellenar el hueco. Si no había nada más que texto interno, devuelve "".
 */
export function limpiarTextoInterno(texto: string, nombre = ""): string {
  const limpio = texto
    .split("\n")
    .filter((l) => !ANOTACION_RE.test(l) && !INGLES_RE.test(l) && !RESUMEN_RE.test(l))
    .map((l) =>
      l
        .replace(HUECO_CON_COMA_RE, (_m, coma: string, espacio: string) => (nombre ? `${coma}${espacio}${nombre}` : ""))
        .replace(MARCA_SUELTA_RE, "")
        .replace(/^\s*hmm+[,.…]*\s*(\p{L})/iu, (_m, letra: string) => letra.toUpperCase())
        .replace(/[ \t]+([,.!?])/g, "$1")
        .replace(/[ \t]+$/, "")
    )
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  // Si solo queda puntuación, no hay mensaje que enviar (un emoji solo sí vale).
  return /[^\s\p{P}]/u.test(limpio) ? limpio : "";
}

const plano = (t: string) =>
  t
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9ñ ]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();

const QUIEN = "(una persona|alguien|un asesor|una asesora|un companero|una companera|un reclutador|una reclutadora|un representante|una representante|gestion humana|el equipo|nuestro equipo)";
/** «Gestión Humana te escribirá», «una persona te va a llamar», «…para que te contacten». */
const TE_ESCRIBIRA = new RegExp(
  `\\b${QUIEN}\\b.{0,80}\\b((te|le|se) (lo |la |los |las )?(escribira|contactara|llamara|respondera|explicara|confirmara|comunicara)n?|(te|le) (va|van) a (escribir|contactar|llamar|responder|explicar|confirmar)|(te|le) (llame|llamen|contacte|contacten|escriba|escriban|responda|respondan|explique|expliquen|confirme|confirmen)|(contactara|comunicara|comunicaran) contigo)\\b`
);
/** «ya pasé tu caso al equipo», «dejé tu caso anotado», «voy a comunicar tu caso con…». */
const PASO_TU_CASO = /\b(pas(e|o|ar|amos)|deje|dejamos|dejo|dejar|comunic(o|ar|ue|aremos)|quedo)\b.{0,40}\b(tu|su|el|la|lo) ?(caso|mensaje|solicitud|queja|numero|proceso)?\b.{0,60}\b(equipo|gestion humana|persona|reclutador|reclutadora|representante)\b/;
/** «Gestión Humana revisará tu caso y te escribiremos con la respuesta». */
const REVISARA_Y = new RegExp(`\\b${QUIEN}\\b.{0,10}\\brevisara\\b.{0,80}\\by (te|le) (escribiremos|responderemos|contaremos|avisaremos|respondera|explicara|contactara|escribira|llamara)`);

/**
 * No es una promesa de atender este chat: el paso normal (lo citan solo), una
 * condición, un ofrecimiento que espera respuesta o lo que se explica más adelante.
 */
const NO_ES_PROMESA =
  /\b(siguientes pasos|para citarte|prueba de manejo|cuando (te|le|lo|la|corresponda|avancemos|la|nos)|durante el proceso|en la induccion|si (quieres|prefieres|hace falta|hay)|te puede|puedo|escribenos|estos dias|por este chat nunca)\b/;

/** ¿Le prometió que una persona lo va a atender? */
export function prometePersona(texto: string): boolean {
  return texto
    .split(/(?<=[.!?])\s+|\n+/)
    .filter((f) => !f.includes("?"))
    .map(plano)
    .some((f) => !NO_ES_PROMESA.test(f) && (TE_ESCRIBIRA.test(f) || PASO_TU_CASO.test(f) || REVISARA_Y.test(f)));
}
