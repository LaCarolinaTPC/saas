/**
 * Gestivo Ruta: avisos de la ruta («Cuidado, arroyo») y cómo suenan. Lógica
 * pura, compartida por Gestivo y por la app de la tableta: sin red, sin base y
 * sin DOM.
 *
 * Un aviso queda en un punto del trazado o en un tramo, y suena unos metros
 * antes. La voz puede leer el texto, leer otro texto, ser una grabación de una
 * persona o no sonar.
 */
import type { LineaIndexada } from "../operativo/rutas-gps-reglas";
import type { Coord } from "../operativo/rutas-kml-reglas";
import { candidatos, longitudDe } from "./avance-reglas";

export const TIPOS_AVISO = ["peligro", "advertencia", "recomendacion"] as const;
export type TipoAviso = (typeof TIPOS_AVISO)[number];
export const ETIQUETA_TIPO: Record<TipoAviso, string> = {
  peligro: "Peligro",
  advertencia: "Advertencia",
  recomendacion: "Recomendación",
};

/** Color de cada tipo en los mapas: fijo, igual en claro y en oscuro. */
export const COLOR_TIPO: Record<TipoAviso, string> = { peligro: "#DC2626", advertencia: "#D97706", recomendacion: "#2563EB" };

export const ICONOS_AVISO = [
  "otro", "arroyo", "colegio", "curva", "giro", "carril", "accidente", "camara", "confuso", "glorieta", "reductor", "puente", "angosta", "velocidad",
] as const;
export type IconoAviso = (typeof ICONOS_AVISO)[number];
export const ETIQUETA_ICONO: Record<IconoAviso, string> = {
  otro: "Otro",
  arroyo: "Arroyo",
  colegio: "Colegio",
  curva: "Curva",
  giro: "Giro",
  carril: "Carril",
  accidente: "Sitio de accidentes",
  camara: "Cámara",
  confuso: "Sitio confuso",
  glorieta: "Glorieta",
  reductor: "Reductor",
  puente: "Puente",
  angosta: "Calle angosta",
  velocidad: "Velocidad",
};

export const VOZ_MODOS = ["igual", "otro", "grabada", "ninguna"] as const;
export type VozModo = (typeof VOZ_MODOS)[number];
export const ETIQUETA_VOZ: Record<VozModo, string> = {
  igual: "La voz lee el texto",
  otro: "La voz lee otro texto",
  grabada: "Grabación de una persona",
  ninguna: "No suena",
};

export const ESTADOS_AVISO = ["publicado", "apagado"] as const;
export type EstadoAviso = (typeof ESTADOS_AVISO)[number];

/** Lo que cabe en la pantalla de la tableta. */
export const TEXTO_MAX = 35;
export const VOZ_TEXTO_MAX = 160;
/** Duración máxima de una grabación. */
export const AUDIO_MAX_SEG = 15;
/** Se deja medio segundo: el grabador corta un poco después del tope. */
export const AUDIO_TOLERANCIA_SEG = 0.5;
export const AUDIO_MAX_BYTES = 400 * 1024;
export const METROS_ANTES = { min: 30, max: 1000, porDefecto: 150 };
export const REPETIR_CADA_M = { min: 100, max: 5000 };
/** Hasta dónde del trazado se acepta un clic al poner un aviso. */
export const RADIO_CLIC_M = 50;
/** Un tramo más corto que esto es un punto. */
export const TRAMO_MIN_M = 20;
/** Un tramo más largo que esto casi seguro es un clic en la pasada equivocada. */
export const TRAMO_MAX_M = 5000;

export interface AnclaAviso {
  avanceM: number;
  /** Con fin, es un tramo. */
  avanceFinM: number | null;
}

export interface EntradaAviso {
  tipo: TipoAviso;
  icono: IconoAviso;
  texto: string;
  vozModo: VozModo;
  vozTexto: string | null;
  soloConLluvia: boolean;
  metrosAntes: number;
  repetirCadaM: number | null;
  estado: EstadoAviso;
  anclas: AnclaAviso[];
}

const limpio = (s: string | null | undefined) => (s ?? "").replace(/\s+/g, " ").trim();
const entero = (n: unknown) => Math.trunc(Number(n));

/**
 * Revisa y ordena lo que llega del formulario. `hayAudio`: si el aviso queda
 * con una grabación (la que ya tenía o la que viene en este guardado).
 */
export function validarAviso(
  e: EntradaAviso,
  longitudM: number,
  hayAudio: boolean
): { ok: true; aviso: EntradaAviso } | { ok: false; error: string } {
  const mal = (error: string) => ({ ok: false as const, error });
  if (!TIPOS_AVISO.includes(e.tipo)) return mal("Escoja el tipo de aviso.");
  if (!ICONOS_AVISO.includes(e.icono)) return mal("Icono no válido.");
  if (!ESTADOS_AVISO.includes(e.estado)) return mal("Estado no válido.");
  const texto = limpio(e.texto);
  if (!texto) return mal("Escriba el texto del aviso.");
  if (texto.length > TEXTO_MAX) return mal(`El texto no puede pasar de ${TEXTO_MAX} letras: es lo que cabe en la pantalla de la tableta.`);

  if (!VOZ_MODOS.includes(e.vozModo)) return mal("Escoja cómo suena el aviso.");
  const vozTexto = e.vozModo === "otro" ? limpio(e.vozTexto) : null;
  if (e.vozModo === "otro" && !vozTexto) return mal("Escriba lo que debe decir la voz.");
  if (vozTexto && vozTexto.length > VOZ_TEXTO_MAX) return mal(`Lo que dice la voz no puede pasar de ${VOZ_TEXTO_MAX} letras.`);
  if (e.vozModo === "grabada" && !hayAudio) return mal("Grabe o suba el audio del aviso, o escoja otra forma de sonar.");

  const metrosAntes = entero(e.metrosAntes);
  if (!Number.isFinite(metrosAntes) || metrosAntes < METROS_ANTES.min || metrosAntes > METROS_ANTES.max) {
    return mal(`«Avisar antes» debe estar entre ${METROS_ANTES.min} y ${METROS_ANTES.max} metros.`);
  }

  if (!Array.isArray(e.anclas) || !e.anclas.length) return mal("Marque en el mapa dónde va el aviso.");
  if (e.anclas.length > 4) return mal("Un aviso puede sonar en máximo 4 pasadas de la ruta.");
  const anclas: AnclaAviso[] = [];
  for (const a of e.anclas) {
    const avanceM = Number(a.avanceM);
    const fin = a.avanceFinM == null ? null : Number(a.avanceFinM);
    if (!Number.isFinite(avanceM) || avanceM < 0 || avanceM > longitudM + 1) return mal("El aviso quedó por fuera del trazado: márquelo de nuevo.");
    if (fin != null) {
      if (!Number.isFinite(fin) || fin > longitudM + 1) return mal("El final del tramo quedó por fuera del trazado: márquelo de nuevo.");
      if (fin - avanceM < TRAMO_MIN_M) return mal(`El tramo debe terminar más adelante en la ruta (al menos ${TRAMO_MIN_M} m).`);
      if (fin - avanceM > TRAMO_MAX_M) return mal(`El tramo es muy largo (máximo ${TRAMO_MAX_M / 1000} km). Márquelo de nuevo.`);
    }
    anclas.push({ avanceM: Math.round(avanceM * 10) / 10, avanceFinM: fin == null ? null : Math.round(fin * 10) / 10 });
  }
  anclas.sort((a, b) => a.avanceM - b.avanceM);
  const esTramo = anclas.some((a) => a.avanceFinM != null);
  if (esTramo && anclas.length > 1) return mal("Un tramo va en una sola pasada de la ruta. Para la otra pasada, cree otro aviso.");

  let repetirCadaM: number | null = null;
  if (esTramo && e.repetirCadaM != null && String(e.repetirCadaM) !== "") {
    repetirCadaM = entero(e.repetirCadaM);
    if (!Number.isFinite(repetirCadaM) || repetirCadaM < REPETIR_CADA_M.min || repetirCadaM > REPETIR_CADA_M.max) {
      return mal(`«Repetir cada» debe estar entre ${REPETIR_CADA_M.min} y ${REPETIR_CADA_M.max} metros.`);
    }
  }

  return {
    ok: true,
    aviso: {
      tipo: e.tipo, icono: e.icono, texto, vozModo: e.vozModo, vozTexto, soloConLluvia: Boolean(e.soloConLluvia),
      metrosAntes, repetirCadaM, estado: e.estado, anclas,
    },
  };
}

/** Lo que lee la voz de la tableta; null si suena una grabación o no suena. */
export function textoDeVoz(a: { texto: string; vozModo: VozModo; vozTexto: string | null }): string | null {
  if (a.vozModo === "igual") return a.texto;
  if (a.vozModo === "otro") return a.vozTexto;
  return null;
}

/** Las pasadas de la ruta por donde se hizo clic, en avance (vacío: el clic cayó lejos del trazado). */
export function pasadasEnClic(linea: LineaIndexada, punto: Coord, radioM = RADIO_CLIC_M): number[] {
  return candidatos(linea, punto, radioM).map((c) => Math.round(c.avanceM * 10) / 10);
}

/**
 * El tramo que resulta de marcar el otro extremo con un clic, cuando un extremo
 * ya está en `desdeM`. Vale la pasada más cercana a ese extremo, hasta
 * TRAMO_MAX_M: adelante, el clic es el final; atrás, el clic pasa a ser el
 * inicio (la persona marcó los extremos al revés de como va el bus). Así un
 * clic «atrás» no se va a la pasada de vuelta, 20 km después. null si no hay.
 */
export function finDeTramo(linea: LineaIndexada, desdeM: number, punto: Coord, radioM = RADIO_CLIC_M): AnclaAviso | null {
  const cerca = pasadasEnClic(linea, punto, radioM)
    .map((m) => ({ m, d: Math.abs(m - desdeM) }))
    .filter((p) => p.d >= TRAMO_MIN_M && p.d <= TRAMO_MAX_M)
    .sort((a, b) => a.d - b.d)[0];
  if (!cerca) return null;
  const otro = Math.min(cerca.m, longitudDe(linea));
  return otro > desdeM ? { avanceM: desdeM, avanceFinM: otro } : { avanceM: otro, avanceFinM: desdeM };
}

/** Formato de un audio por sus primeros bytes; null si no es de los que suenan en la tableta. */
export function formatoDeAudio(b: Uint8Array): { ext: string; mime: string } | null {
  const ascii = (desde: number, n: number) => String.fromCharCode(...b.slice(desde, desde + n));
  if (b.length < 12) return null;
  if (b[0] === 0x1a && b[1] === 0x45 && b[2] === 0xdf && b[3] === 0xa3) return { ext: "webm", mime: "audio/webm" };
  if (ascii(0, 4) === "OggS") return { ext: "ogg", mime: "audio/ogg" };
  if (ascii(4, 4) === "ftyp") return { ext: "m4a", mime: "audio/mp4" };
  if (ascii(0, 3) === "ID3" || (b[0] === 0xff && (b[1] & 0xe0) === 0xe0 && (b[1] & 0x06) !== 0)) return { ext: "mp3", mime: "audio/mpeg" };
  return null;
}
