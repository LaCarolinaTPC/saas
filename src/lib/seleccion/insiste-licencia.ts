/**
 * ¿La persona insiste en que sí tiene la licencia que el RUNT no muestra? (28-dic-2026)
 *
 * El RUNT tarda en mostrar una licencia recién sacada o renovada. A quien decía
 * «claro que la tengo» se le cerraba el proceso solo, sin que nadie lo mirara.
 * Función pura: el código que la usa ya sabe que el RUNT dijo que no.
 */
import { normalizarTexto } from "./preseleccion";

/** La va a sacar, está en trámite o no la tiene: no insiste. */
const TODAVIA_NO_RE =
  /\b(voy a|vamos a|me toca|tocara|tocaria|pienso|quiero|quisiera|sacarla|renovarla|saco|sacando|en tramite|tramitando|cuando (la|lo) (tenga|saque|renueve)|en cuanto|apenas (la|lo)|falta sacar)\b/;
const NO_TENGO_RE = /\b(no (la |lo |las )?tengo|no tengo|ninguna|sin licencia|sin pase|no cuento)\b/;
const COMO_QUE_NO_RE = /\b(como que no|porque no|por que no|no puede ser)\b/;

const RUNT_RE = /\brunt\b/;
const FALLA_RUNT_RE = /\b(no (me |le |la |lo |se )*(entra|sale|salga|aparece|aparezca|actualiza|ha actualizado|han actualizado|registra|carga|refleja|sube)|demora|tarda|error|equivocad[oa]|desactualizad[oa]|mal)\b/;
const LICENCIA_RE = /\b(licencia|pase|c ?[123])\b/;
const AFIRMA_TENER_RE = /\b(si|claro|obvio|obviamente|pero|como que no|por supuesto|yo) (que |si |yo |la |lo |mi )*(tengo|tiene)\b/;
const TENGO_LICENCIA_RE = /\btengo (la |mi |el |una |licencia |categoria |pase |de |conduccion )*(licencia|pase|c ?[23])\b/;
const AL_DIA_RE = /\b(licencia|pase)\b.{0,40}\b(vigente|renovad[oa]|al dia|activ[oa]|buen[oa])\b/;
const YA_LA_SAQUE_RE = /\b(la|lo|licencia|pase) (acabo de |acabe de |recien )?(saque|sacar|renove|renovar|refrende|refrendar|recategorice|recategorizar)\b|\b(saque|renove|refrende|recategorice) (la|mi|el) (licencia|pase|c ?[23])\b/;
const REVISEN_RE = /\b(revis(e|en|a|ar)|verifi(que|quen|ca|car)|consult(e|en|a|ar)|mir(e|en|a)|busqu(e|en))\b.{0,25}\b(bien|otra vez|de nuevo|nuevamente)\b/;

export function insisteEnLicencia(texto: string | null | undefined): boolean {
  const t = normalizarTexto(texto ?? "");
  if (!t) return false;
  // Licencia de otro país: el RUNT no la va a mostrar.
  if (/\b(venezuela|venezolan[oa]|extranjer[oa]|otro pais)\b/.test(t)) return false;
  // Solo la C1: no sirve para el cargo.
  if (/\bc ?1\b/.test(t) && !/\bc ?[23]\b/.test(t)) return false;
  const fallaElRunt = RUNT_RE.test(t) && FALLA_RUNT_RE.test(t);
  if (fallaElRunt || REVISEN_RE.test(t)) return true;
  if (TODAVIA_NO_RE.test(t)) return false;
  if (NO_TENGO_RE.test(t) && !COMO_QUE_NO_RE.test(t)) return false;
  if (YA_LA_SAQUE_RE.test(t) || AL_DIA_RE.test(t) || TENGO_LICENCIA_RE.test(t)) return true;
  // «Claro que la tengo», «Sí la tengo»: corto o hablando de la licencia; «sí tengo experiencia» no.
  return AFIRMA_TENER_RE.test(t) && !/\btengo (la )?(experiencia|\d+|anos|hijos|tiempo|moto|carro|cedula|foto|hoja)\b/.test(t) && (LICENCIA_RE.test(t) || /\b(la|lo) tengo\b/.test(t));
}
