/**
 * Precios de Claude al día (10-dic-2026): se leen de la lista pública de OpenRouter una vez al
 * día, se guardan en app_settings (`precios_ia`) y se fijan en ./consumos antes de calcular un
 * costo. Si OpenRouter no responde, siguen los últimos guardados; si nunca se leyeron, los de
 * respaldo del código. Nunca lanza. Solo servidor.
 */
import { fijarPreciosVigentes } from "./consumos";
import { interpretarPreciosOpenRouter, interpretarPreciosVoz, type TablaPrecios, type TablaVoz } from "./precios-ia";

const CLAVE = "precios_ia";
// Con todas las modalidades: sin el filtro no vienen los modelos de transcripción (10-dic-2026).
const URL_MODELOS = "https://openrouter.ai/api/v1/models?output_modalities=all";
/** Cada cuánto se vuelve a pedir la lista. */
const VIGENCIA_MS = 24 * 3_600_000;
/** Cada cuánto se relee lo guardado (otro servidor pudo actualizarlo). */
const MEMORIA_MS = 3_600_000;

export interface PreciosGuardados {
  at: string;
  modelos: TablaPrecios;
  /** Los modelos de transcripción de las notas de voz. */
  voz?: TablaVoz;
}

let memoria: { leidoMs: number; guardados: PreciosGuardados | null } | null = null;
let enCurso: Promise<PreciosGuardados | null> | null = null;

async function leerGuardados(): Promise<PreciosGuardados | null> {
  const { getSettingValue } = await import("@/lib/settings");
  const crudo = await getSettingValue(CLAVE);
  if (!crudo) return null;
  try {
    const p = JSON.parse(crudo) as PreciosGuardados;
    return p?.at && p.modelos && Object.keys(p.modelos).length ? p : null;
  } catch {
    return null;
  }
}

/** Pide la lista a OpenRouter y la guarda. null si no respondió o no trae modelos de Claude. */
export async function actualizarPreciosIa(): Promise<PreciosGuardados | null> {
  try {
    const res = await fetch(URL_MODELOS, { signal: AbortSignal.timeout(10_000), cache: "no-store" });
    if (!res.ok) return null;
    const json = await res.json();
    const modelos = interpretarPreciosOpenRouter(json);
    if (!Object.keys(modelos).length) return null;
    const guardados: PreciosGuardados = { at: new Date().toISOString(), modelos, voz: interpretarPreciosVoz(json) };
    const { setSettingValue } = await import("@/lib/settings");
    await setSettingValue(CLAVE, JSON.stringify(guardados)).catch(() => undefined);
    return guardados;
  } catch {
    return null;
  }
}

async function cargar(): Promise<PreciosGuardados | null> {
  let g = await leerGuardados().catch(() => null);
  // Sin los de voz (guardados antes del 10-dic-2026 por la tarde), también se vuelve a pedir.
  if (!g || !g.voz || Date.now() - Date.parse(g.at) >= VIGENCIA_MS) g = (await actualizarPreciosIa()) ?? g;
  return g;
}

/**
 * Deja fijados los precios al día para calcular costos y los devuelve (con su fecha). Se llama
 * antes de calcular el costo de una llamada a la IA; lee la base como mucho una vez por hora.
 */
export async function cargarPreciosIa(): Promise<PreciosGuardados | null> {
  if (memoria && Date.now() - memoria.leidoMs < MEMORIA_MS) return memoria.guardados;
  enCurso ??= cargar().finally(() => {
    enCurso = null;
  });
  const guardados = await enCurso;
  memoria = { leidoMs: Date.now(), guardados };
  fijarPreciosVigentes(guardados?.modelos ?? null, guardados?.voz ?? null);
  return guardados;
}
