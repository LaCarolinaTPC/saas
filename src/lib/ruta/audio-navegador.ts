/**
 * Gestivo Ruta: la voz grabada de un aviso, en el navegador. Dos caminos que
 * terminan igual (un audio corto y liviano que suena en la tableta):
 *  - `grabar`: con el micrófono, hasta 15 segundos.
 *  - `prepararAudio`: un archivo que la persona sube (una nota de voz, un MP3).
 *    Si ya es liviano y de un formato que la tableta toca, va tal cual; si no
 *    (un WAV, un archivo pesado), se vuelve a grabar aquí mismo en Opus.
 */
import { AUDIO_MAX_SEG, AUDIO_TOLERANCIA_SEG, formatoDeAudio } from "./avisos-reglas";

/** Voz: con 24 kbps se entiende bien y 15 segundos pesan unos 45 KB. */
const BITS_POR_SEGUNDO = 24_000;
/** Un archivo subido más pesado que esto se vuelve a codificar. */
const DIRECTO_MAX_BYTES = 200 * 1024;
const FORMATOS = ["audio/webm;codecs=opus", "audio/mp4", "audio/ogg;codecs=opus", "audio/webm"];

export interface AudioListo {
  blob: Blob;
  seg: number;
}

function formatoGrabacion(): string {
  if (typeof MediaRecorder === "undefined") throw new Error("Este navegador no puede grabar audio. Pruebe con Chrome o suba un archivo.");
  const f = FORMATOS.find((m) => MediaRecorder.isTypeSupported(m));
  if (!f) throw new Error("Este navegador no puede grabar en un formato que suene en la tableta. Pruebe con Chrome.");
  return f;
}

/** Graba un flujo de audio hasta que se llame `detener` o pase el tope. */
function grabarFlujo(flujo: MediaStream, alTerminar: () => void): { detener: () => void; resultado: Promise<AudioListo> } {
  const mimeType = formatoGrabacion();
  const grabador = new MediaRecorder(flujo, { mimeType, audioBitsPerSecond: BITS_POR_SEGUNDO });
  const partes: Blob[] = [];
  let inicio = 0;
  let tope: ReturnType<typeof setTimeout> | undefined;
  const detener = () => {
    if (grabador.state !== "inactive") grabador.stop();
  };
  const resultado = new Promise<AudioListo>((resolver, rechazar) => {
    grabador.ondataavailable = (e) => {
      if (e.data.size) partes.push(e.data);
    };
    grabador.onerror = () => rechazar(new Error("Falló la grabación."));
    grabador.onstart = () => {
      inicio = performance.now();
      tope = setTimeout(detener, AUDIO_MAX_SEG * 1000);
    };
    grabador.onstop = () => {
      clearTimeout(tope);
      alTerminar();
      const seg = Math.min((performance.now() - inicio) / 1000, AUDIO_MAX_SEG);
      const blob = new Blob(partes, { type: mimeType.split(";")[0] });
      if (!blob.size || seg < 0.3) rechazar(new Error("No quedó nada grabado."));
      else resolver({ blob, seg: Math.round(seg * 10) / 10 });
    };
  });
  grabador.start();
  return { detener, resultado };
}

export interface Grabacion {
  detener: () => void;
  resultado: Promise<AudioListo>;
}

/** Empieza a grabar con el micrófono. Se detiene sola a los 15 segundos. */
export async function grabar(): Promise<Grabacion> {
  formatoGrabacion();
  if (!navigator.mediaDevices?.getUserMedia) throw new Error("Este navegador no deja usar el micrófono.");
  let flujo: MediaStream;
  try {
    flujo = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true } });
  } catch (e) {
    const nombre = e instanceof DOMException ? e.name : "";
    if (nombre === "NotAllowedError") throw new Error("El navegador no tiene permiso para usar el micrófono. Actívelo en el candado de la barra de direcciones.");
    if (nombre === "NotFoundError") throw new Error("No se encontró un micrófono en este equipo.");
    throw new Error("No se pudo abrir el micrófono.");
  }
  return grabarFlujo(flujo, () => flujo.getTracks().forEach((t) => t.stop()));
}

/** Vuelve a codificar un audio ya leído: lo «toca» en silencio hacia un grabador (tarda lo que dura). */
async function recodificar(ctx: AudioContext, audio: AudioBuffer): Promise<AudioListo> {
  const destino = ctx.createMediaStreamDestination();
  const fuente = ctx.createBufferSource();
  fuente.buffer = audio;
  fuente.connect(destino);
  const g = grabarFlujo(destino.stream, () => fuente.disconnect());
  fuente.onended = g.detener;
  fuente.start();
  const r = await g.resultado;
  return { blob: r.blob, seg: Math.round(Math.min(audio.duration, AUDIO_MAX_SEG) * 10) / 10 };
}

/**
 * Deja listo un archivo de audio que la persona subió. No lo recorta: si dura
 * más de 15 segundos lo dice, para que escoja qué parte quiere.
 */
export async function prepararAudio(archivo: File): Promise<AudioListo> {
  if (archivo.size > 20 * 1024 * 1024) throw new Error("El archivo es demasiado grande. El aviso dura máximo 15 segundos.");
  const bytes = await archivo.arrayBuffer();
  const Contexto = window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  const ctx = new Contexto();
  try {
    let audio: AudioBuffer;
    try {
      // decodeAudioData se queda con el arreglo: se le pasa una copia.
      audio = await ctx.decodeAudioData(bytes.slice(0));
    } catch {
      throw new Error("No se pudo leer ese archivo como audio. Sirven MP3, M4A, OGG, WebM y WAV.");
    }
    if (audio.duration > AUDIO_MAX_SEG + AUDIO_TOLERANCIA_SEG) {
      throw new Error(`El audio dura ${Math.round(audio.duration)} segundos y el aviso admite máximo ${AUDIO_MAX_SEG}. Recórtelo o grábelo aquí.`);
    }
    if (audio.duration < 0.3) throw new Error("El audio está vacío.");
    const formato = formatoDeAudio(new Uint8Array(bytes.slice(0, 16)));
    if (formato && archivo.size <= DIRECTO_MAX_BYTES) {
      return { blob: new Blob([bytes], { type: formato.mime }), seg: Math.round(audio.duration * 10) / 10 };
    }
    if (ctx.state === "suspended") await ctx.resume();
    return await recodificar(ctx, audio);
  } finally {
    void ctx.close();
  }
}

/** Lee un texto con la voz del navegador, en español: para oír cómo sonará (la tableta usa su propia voz). */
export function leerEnVozAlta(texto: string): boolean {
  if (typeof speechSynthesis === "undefined") return false;
  const u = new SpeechSynthesisUtterance(texto);
  u.lang = "es-CO";
  const voces = speechSynthesis.getVoices();
  const voz = voces.find((v) => v.lang.toLowerCase().startsWith("es-co")) ?? voces.find((v) => v.lang.toLowerCase().startsWith("es"));
  if (voz) u.voice = voz;
  speechSynthesis.cancel();
  speechSynthesis.speak(u);
  return true;
}
