/**
 * Fuentes de Croma apagadas mientras fallan (10-dic-2026). PURO.
 *
 * Desde el aviso de la barra de estado (Comunicaciones, Candidatos) una
 * persona apaga la fuente que no responde, por ejemplo la Procuraduría:
 *   - el proceso no la espera: sigue sin ella y queda la observación «falta X»;
 *   - no se consulta en el turno del aspirante ni al inscribirlo;
 *   - el cron prueba una sola consulta cada 30 minutos (el freno de abajo) y,
 *     si responde, la fuente se enciende sola y se completa lo que faltaba.
 *
 * El freno también vale con la fuente encendida: en la cola del cron, si las dos
 * últimas consultas a esa fuente (de cualquier aspirante) fallaron por Croma, no
 * se sigue probando con los demás hasta que pasen 30 minutos. Así no se gastan
 * consultas ni se llena cada aspirante de intentos sin resultado (fuentes-apagadas-freno.ts).
 *
 * Este archivo no importa nada del servidor: lo usa también la barra de estado.
 */
export const FUENTES_APAGABLES = ["runt", "simit", "policia", "procuraduria", "contraloria", "rnmc"] as const;
export type FuenteApagable = (typeof FUENTES_APAGABLES)[number];

export const NOMBRE_APAGABLE: Record<FuenteApagable, string> = {
  runt: "RUNT",
  simit: "SIMIT",
  policia: "Policía",
  procuraduria: "Procuraduría",
  contraloria: "Contraloría",
  rnmc: "RNMC",
};

/** Qué pasa con el proceso mientras la fuente está apagada (para el aviso y la confirmación). */
export const MIENTRAS_APAGADA: Record<FuenteApagable, string> = {
  runt: "el asistente pide la categoría y una foto de la licencia, y vale la que dice el aspirante (con la observación)",
  simit: "el SIMIT no frena la preselección; queda la observación de que falta",
  policia: "los antecedentes siguen sin la Policía, con la observación de que falta",
  procuraduria: "los antecedentes siguen sin la Procuraduría, con la observación de que falta",
  contraloria: "los antecedentes siguen sin la Contraloría, con la observación de que falta",
  rnmc: "el RNMC se busca en el portal de la Policía (si está activado); si no, sigue sin él, con la observación",
};

export type FuenteApagada = { desde: string; por: string | null };
export type FuentesApagadas = Partial<Record<FuenteApagable, FuenteApagada>>;

export const CLAVE_FUENTES_APAGADAS = "croma_fuentes_apagadas";

/** Cada cuánto se prueba una fuente que falla (o que está apagada). */
export const MINUTOS_ENTRE_SONDEOS = 30;
/** Fallos seguidos (de cualquier aspirante) para dejar de probar en la cola. */
export const FALLOS_PARA_FRENAR = 2;

export const esFuenteApagable = (f: unknown): f is FuenteApagable => typeof f === "string" && (FUENTES_APAGABLES as readonly string[]).includes(f);

/** Lee el valor guardado (jsonb): solo las fuentes conocidas y con fecha. */
export function leerFuentesApagadas(valor: unknown): FuentesApagadas {
  if (!valor || typeof valor !== "object" || Array.isArray(valor)) return {};
  const fuera: FuentesApagadas = {};
  for (const [k, v] of Object.entries(valor as Record<string, unknown>)) {
    if (!esFuenteApagable(k) || !v || typeof v !== "object") continue;
    const desde = (v as { desde?: unknown }).desde;
    if (typeof desde !== "string" || Number.isNaN(Date.parse(desde))) continue;
    const por = (v as { por?: unknown }).por;
    fuera[k] = { desde, por: typeof por === "string" ? por : null };
  }
  return fuera;
}
