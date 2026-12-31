import { TextToSpeech } from "@capacitor-community/text-to-speech";

let audio: HTMLAudioElement | null = null;
let turno = 0;

export function callar() {
  audio?.pause();
  audio = null;
  turno++;
  void TextToSpeech.stop().catch(() => {});
}
/** false si no sonó. Dice el texto, o toca la grabación si la hay. El motor de la guía ya evita que se encimen. */
export async function decir(texto: string, grabacion: string | null): Promise<boolean> {
  callar();
  console.log(`[voz] ${texto}`);
  if (grabacion) {
    audio = new Audio(grabacion);
    try {
      await audio.play();
      return true;
    } catch {
      // Una grabación que no suena: se lee el texto.
    }
  }
  const mia = ++turno;
  try {
    await TextToSpeech.speak({ text: texto, lang: "es-US" });
    return true;
  } catch (e) {
    // Si otra la interrumpió, no es una falla.
    if (mia !== turno) return true;
    console.log(`[voz] falló: ${e}`);
    return false;
  }
}
