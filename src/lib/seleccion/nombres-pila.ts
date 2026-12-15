/**
 * Con qué nombre se saluda a alguien que todavía no lo ha dicho (15-dic-2026).
 * El nombre del perfil de WhatsApp muchas veces no es un nombre («Dios», «El
 * Zarco», «Mis hijos», «No»): en la revisión de los chats, más de 70 personas
 * recibieron un «Hola, Dios». Del perfil solo se usa la primera palabra si es
 * un nombre de pila conocido; si no, el mensaje sale sin nombre.
 *
 * La lista sale de los nombres frecuentes entre los conductores. No trae
 * nombres de mujer a propósito: casi siempre el perfil era de la esposa o la
 * mamá que presta el teléfono, y se saludaba con ese nombre al aspirante. A una
 * aspirante se le saluda sin nombre hasta que lo diga o se lea de su cédula.
 */
import { nombresCoinciden } from "@/lib/verificacion/nombres";
import { primerNombre } from "./mensajes";

const NOMBRES = new Set(
  `luis jose juan carlos jorge jesus jhon jhonn ricardo oscar manuel miguel alvaro alexander daniel eduardo victor edwin leonardo pedro william
  cristian cristhian christian cesar jaime edgar angel omar diego orlando jairo john roberto kevin fernando fabian brayan francisco nelson jean yeison sergio ronald
  hector harold ruben gabriel elkin alex camilo eder wilson edinson wilman moises wilmer ivan gustavo jonathan nestor marlon richard jeison german
  guillermo erick osvaldo freddy fredy martin yair isaias henry henrry hernan anderson rodolfo johan duvan nicolas felix darwin rodrigo franklin jaider aldair
  raul deivis wilfrido fabio dairo willian hugo gerson jader pablo gerardo adrian jefferson jeferson yeferson efrain edgardo jhonny norbey sebastian robinson ignacio
  roger alexis emilio julian randy michael yeiner breyner josue isaac geovanny marcos marco walter jhonatan heiner milton adalberto danny giovanny
  arnold eris wilmar elvis robert ernesto eider esneider breiner holman oswaldo larry jhan ramiro israel darinel billy libardo janer deiver
  sneyder yeimer james diogenes maicol deimer lewis duber douglas leonard fausto andy reginaldo tomas jhony edilson keiner bladimir vladimir joel eladio
  harry geider ismael leonel arnaldo otoniel einer yeider emiro edward johnny robin reynaldo reinaldo ezequiel ever onilson heber misael rene elver fredys
  giovanni brandon dainer eduar osman jimmy osneider boris wilber jacinto ferney dagoberto eugenio teobaldo custodio darley deiber nixon eduard yamil
  jhonathan leopoldo octavio yoel bairon didier abelardo yoiner davinson osmar arnulfo rigoberto donaldo dionicio evaristo johnatan ronny kenny gilberto
  erik jahir edson yerson gilbert edison jeiner gonzalo nilson abel anuar wilder yilmar benjamin anthony eligio silvestre isidro rogelio saul dennis
  andres david javier rafael julio enrique jair alejandro mauricio antonio armando alberto mario arturo esteban stiven steven alfredo elias samuel hernando eliecer felipe
  augusto santiago adolfo yamid neider frank efren albeiro emmanuel emanuel carmelo dario alfonso yesid joaquin agustin yefry faber jerson hermes noe ariel
  aurelio renato albert yorman salvador danilo humberto emerson uriel aldemar gregorio wilfran ovidio wilinton argemiro ceferino celio mateo matias
  simon lucas lorenzo lazaro ulises virgilio vicente ramon pascual placido mariano marcelo marcelino luciano hilario horacio heriberto feliciano fidel ezequias
  eliseo edilberto domingo deiby cristobal clemente candido bernardo bartolome aristides alirio alcides apolinar amaury alonso`
    .split(/\s+/)
    .filter(Boolean)
);

/** «Jesús es mi pastor», «Ángel de Dios»: empieza por un nombre, pero es una frase. */
const FRASE = new Set(["es", "te", "mi", "me", "de", "del", "y", "esta", "vive", "con"]);

const plano = (t: string) => t.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

/** Nombre de pila del perfil de WhatsApp, o "" si lo que pusieron no es un nombre. */
export function nombreDelPerfil(perfil: string | null | undefined): string {
  const nombre = primerNombre(perfil);
  if (!nombre || !NOMBRES.has(plano(nombre))) return "";
  const segunda = plano((perfil ?? "").replace(/[^\p{L}\s'-]/gu, " ").trim().split(/\s+/)[1] ?? "");
  return FRASE.has(segunda) ? "" : nombre;
}

/**
 * Nombre de pila del proceso. La Policía y el RNMC traen los apellidos primero
 * («BLANCO ARBOLEDA JONATAN JAVIER») y ese nombre reemplaza al del RUNT: salía
 * «Hola, Blanco» (15-dic-2026). Con el nombre del RUNT (nombres primero) se sabe
 * el orden; sin él, se mira si lo que hay al principio son apellidos y más
 * adelante aparece un nombre conocido. Si no es claro, la primera palabra.
 */
export function nombreDePila(nombre: string | null | undefined, runt?: string | null): string {
  const limpio = (nombre ?? "").trim();
  if (!limpio || limpio.toUpperCase() === "POR CONFIRMAR") return "";
  if (runt?.trim() && nombresCoinciden(runt, limpio)) return primerNombre(runt);
  const palabras = limpio.split(/\s+/);
  const conocido = (p: string | undefined) => !!p && NOMBRES.has(plano(p));
  if (palabras.length >= 3 && !conocido(palabras[0]) && !conocido(palabras[1])) {
    const i = palabras.findIndex((p, k) => k >= 2 && conocido(p));
    if (i > 0) return primerNombre(palabras[i]);
  }
  return primerNombre(limpio);
}

/** El primero que sirva: lo que dijo en el chat, el del proceso (cédula o RUNT) o, si es un nombre, el del perfil. */
export function nombreParaSaludar(d: { dicho?: string | null; proceso?: string | null; perfil?: string | null }): string {
  return primerNombre(d.dicho) || nombreDePila(d.proceso) || nombreDelPerfil(d.perfil);
}
