/**
 * Gestivo Ruta: ficha y nivel de dificultad de una ruta, para escoger en qué
 * orden las aprende una persona. Pura.
 */
import type { PaqueteRuta } from "./paquete";

export type Nivel = "facil" | "moderado" | "dificil";
export const ETIQUETA_NIVEL: Record<Nivel, string> = { facil: "Fácil", moderado: "Moderado", dificil: "Difícil" };
/** Colores fijos, legibles con letra blanca. */
export const COLOR_NIVEL: Record<Nivel, string> = { facil: "#047857", moderado: "#B45309", dificil: "#B91C1C" };

export interface FichaDificultad {
  nivel: Nivel;
  km: number;
  /** Del último reloj; null si GEMA no trae los minutos. */
  minutos: number | null;
  giros: number;
  girosIzquierda: number;
  glorietas: number;
  kmZonaEscolar: number;
  peligros: number;
  criticos: number;
  arroyos: number;
}

/** Cuánto pesa cada cosa. Por confirmar con el coordinador de rutas. */
const PESO = { km: 0.2, giro: 0.25, izquierda: 1, glorieta: 3, kmEscolar: 8, peligro: 3, critico: 3, arroyo: 2 };
/** Puntos desde los que una ruta es moderada y difícil. Por confirmar con el coordinador de rutas. */
export const CORTES = { moderado: 80, dificil: 125 };
/** Lo que dura una zona escolar que solo tiene su comienzo. */
const ZONA_ESCOLAR_M = 200;

export function puntosDe(f: Omit<FichaDificultad, "nivel">): number {
  return (
    f.km * PESO.km + f.giros * PESO.giro + f.girosIzquierda * PESO.izquierda + f.glorietas * PESO.glorieta +
    f.kmZonaEscolar * PESO.kmEscolar + f.peligros * PESO.peligro + f.criticos * PESO.critico + f.arroyos * PESO.arroyo
  );
}

export function fichaDe(p: PaqueteRuta): FichaDificultad {
  const unicos = (f: (a: PaqueteRuta["avisos"][number]) => boolean) => p.avisos.filter(f).length;
  let escolarM = 0;
  let hasta = 0;
  for (const a of p.avisos.filter((x) => x.icono === "colegio").sort((x, y) => x.avanceM - y.avanceM)) {
    const fin = a.avanceFinM ?? a.avanceM + ZONA_ESCOLAR_M;
    escolarM += Math.max(0, fin - Math.max(a.avanceM, hasta));
    hasta = Math.max(hasta, fin);
  }
  const f = {
    km: Math.round(p.longitudM / 100) / 10,
    minutos: p.puntos[p.puntos.length - 1]?.minutos ?? null,
    giros: p.giros.length,
    girosIzquierda: p.giros.filter((g) => g.maniobra === "izquierda" || g.maniobra === "leve_izquierda").length,
    glorietas: p.giros.filter((g) => g.maniobra === "glorieta").length,
    kmZonaEscolar: Math.round(escolarM / 100) / 10,
    peligros: unicos((a) => a.tipo === "peligro" && !a.soloConLluvia),
    criticos: unicos((a) => a.critico),
    arroyos: unicos((a) => a.icono === "arroyo" || a.soloConLluvia),
  };
  const puntos = puntosDe(f);
  return { nivel: puntos >= CORTES.dificil ? "dificil" : puntos >= CORTES.moderado ? "moderado" : "facil", ...f };
}

/** La ficha en palabras, para la pantalla y el PDF. */
export function textosDeFicha(f: FichaDificultad): string[] {
  const n = (x: number, uno: string, varios: string) => (x ? [`${x.toLocaleString("es-CO")} ${x === 1 ? uno : varios}`] : []);
  return [
    `${f.km.toLocaleString("es-CO")} km`,
    ...n(f.minutos ?? 0, "minuto", "minutos"),
    `${f.giros} giros (${f.girosIzquierda} a la izquierda)`,
    ...n(f.glorietas, "glorieta", "glorietas"),
    ...n(f.kmZonaEscolar, "km en zona escolar", "km en zona escolar"),
    ...n(f.peligros, "peligro", "peligros"),
    ...n(f.arroyos, "arroyo", "arroyos"),
  ];
}
