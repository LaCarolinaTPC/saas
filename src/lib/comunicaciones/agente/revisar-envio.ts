/**
 * Última revisión de lo que escribió el asistente antes de enviarlo
 * (15-dic-2026, revisión de los chats de producción). Funciones puras:
 *  - limpiarTextoInterno: quita lo que no era para la persona (un hueco sin
 *    rellenar como «{{nombre}}» o «[sin nombre]», las anotaciones del sistema
 *    que el modelo copia, sus pensamientos en voz alta);
 *  - prometePersona: ¿le dijo que alguien del equipo le va a escribir, a llamar
 *    o a responder? Entonces el chat tiene que quedar marcado para esa persona:
 *    de 171 promesas en dos semanas, 130 no le llegaron a nadie.
 *
 * 28-dic-2026: también sus correcciones a media frase («Angie lo anota... no,
 * perdón: …», «(no, sin repetir nombre)»), que salieron en unos 25 mensajes.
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

const escapar = (t: string) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Lo que se dice a sí mismo sobre el nombre o la presentación: la frase entera sobra. */
const FRASE_PROPIA_RE =
  /(no lo uso\b|(as[ií] que|te respondo|te saludo) sin nombre\b|sin (usar |repetir )?(el |tu )?nombre$|tercera persona|no tengo tu nombre a[uú]n|tu nombre a[uú]n no lo s[eé]|ya me present[eé],? as[ií] que|eso ya lo dije antes)/i;
/** Entre paréntesis: «(no, sin tercera persona)», «(no sé tu nombre aún, así que no lo uso)», «(no, corrijo: …)». */
const PARENTESIS_PROPIO_RE = /[ \t]*\((?:no[,;:] |corrijo\b|espera[,:]|[^()\n]*(?:no lo uso|tercera persona|sin repetir|sin nombre))[^()\n]*\)?/gi;

/** Quita las correcciones que el modelo se hace a sí mismo a media frase. */
function sinCorrecciones(linea: string, asistente: string): string {
  let l = linea;
  // Un nombre puesto al azar, seguido de su duda: «Entiendo, Carlos... (no sé tu nombre aún, así que no lo uso).»
  l = l.replace(/,[ \t]*\p{Lu}\p{L}+[ \t]*(?:\.{3}|…)[ \t]*\(no[^()\n]*nombre[^()\n]*\)/gu, "");
  l = l.replace(PARENTESIS_PROPIO_RE, "").replace(/(\.{3}|…)[ \t]*\.(?!\.)/g, "$1");
  if (asistente) {
    const a = escapar(asistente);
    // «…, Angie lo anota... no, perdón: sé que vives en…» → «…. Sé que vives en…»
    l = l.replace(new RegExp(`(^|[,.!?][ \\t]*)${a}\\b[^.!?…\\n]{0,40}(?:\\.{3}|…)[ \\t]*(?:(?:no,?[ \\t]*)?(?:espera|perd[oó]n|corrijo|mejor dicho|aqu[ií] va)[ \\t]*[:,;.][ \\t]*)?([¡¿]?[^\\s¡¿]?)`, "giu"), (_m, antes: string, sigue: string) => {
      const signo = antes.trim();
      return `${signo ? (signo === "," ? ". " : `${signo} `) : ""}${sigue.toUpperCase()}`;
    });
    // Habla de sí mismo como de otra persona: «Gracias por contarme, Angie lo anota.»
    l = l.replace(new RegExp(`,[ \\t]*${a} (?:lo|la) (?:anota|tiene en cuenta|registra)(?=[ \\t]*[.!,])`, "giu"), "");
  }
  if (l === linea && !FRASE_PROPIA_RE.test(l)) return linea;
  const frases = l
    .split(/(?<=[.!?])[ \t]+/)
    .map((f) => f.trim())
    .filter((f) => f && !FRASE_PROPIA_RE.test(f.replace(/[.!?]+$/, "")));
  // Al corregirse a veces repite la frase: «Gracias por contarme. Gracias por contarme.»
  return frases.filter((f, i) => i === 0 || f.toLowerCase() !== frases[i - 1].toLowerCase()).join(" ");
}

/**
 * El texto sin lo interno. `nombre`: el nombre de pila, si se sabe, para
 * rellenar el hueco. `asistente`: cómo se llama el asistente. Si no había nada más que texto interno, devuelve "".
 */
export function limpiarTextoInterno(texto: string, nombre = "", asistente = ""): string {
  // «Respuesta correcta: …»: vale lo que sigue. «Gracias, Hugo...⏎Espera, no tengo tu nombre aún…»: sin ese nombre.
  const correcta = /^[ \t*]*respuesta correcta\*?[ \t]*:\*?/im.exec(texto);
  const base = (correcta ? texto.slice(correcta.index + correcta[0].length) : texto).replace(
    /,[ \t]*\p{Lu}\p{L}+[ \t]*(?:\.{3}|…)\s*(?=espera, no (?:tengo|s[eé]) tu nombre)/giu,
    ".\n\n"
  );
  const limpio = base
    .split("\n")
    .filter((l) => !ANOTACION_RE.test(l) && !INGLES_RE.test(l) && !RESUMEN_RE.test(l))
    .map((l) =>
      l
        .replace(/^\s*\[nombre\][ \t]+(?=espera|no )/i, "")
        .replace(HUECO_CON_COMA_RE, (_m, coma: string, espacio: string) => (nombre ? `${coma}${espacio}${nombre}` : ""))
        .replace(MARCA_SUELTA_RE, "")
        .replace(/^\s*hmm+[,.…]*\s*(\p{L})/iu, (_m, letra: string) => letra.toUpperCase())
        .replace(/[ \t]+([,.!?])/g, "$1")
        .replace(/[ \t]+$/, "")
    )
    .map((l) => sinCorrecciones(l, asistente.trim()))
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
