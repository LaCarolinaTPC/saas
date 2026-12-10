/**
 * Costo del asistente y tope mensual (entrega 3, NF1). PURO.
 *
 * Cada llamada al modelo queda en `seleccion_consumos` con sus tokens y su
 * costo en dólares; el gasto del mes se compara con el tope en pesos
 * (ajustes `tope_mensual_cop` y `trm`). Al 80 % se avisa; al 100 % se detienen
 * los envíos y las consultas automáticas, y lo que hace una persona sigue.
 */

import { idModelo, type PrecioModelo, type PrecioVoz, type TablaPrecios, type TablaVoz } from "./precios-ia";

/**
 * Dólares por millón de tokens (entrada, salida), de respaldo: desde el 10-dic-2026 los precios
 * se toman al día de la lista pública de OpenRouter (precios-ia-servidor los fija con
 * `fijarPreciosVigentes`); estos valen si no se pudo leer. Un modelo que no está en ninguna
 * (OpenRouter elige solo) se cobra al precio del más caro, para no quedarse corto con el tope.
 */
export const PRECIOS_MODELO: Record<string, [number, number]> = {
  "claude-opus-5-5": [4, 20],
  "claude-sonnet-5-5": [2, 10],
  "claude-haiku-5-5": [0.1, 0.5],
};
const PRECIO_DESCONOCIDO: [number, number] = [4, 20];

/**
 * Los conceptos que van aparte (10-dic-2026): las pruebas y las novedades de Operativo. Cuentan
 * para el saldo de Claude, pero no para el costo de la selección ni para el tope mensual.
 */
export const CONCEPTOS_APARTE: readonly string[] = ["prueba", "novedades"];

let vigentes: TablaPrecios | null = null;
let vozVigente: TablaVoz | null = null;

/** Los precios al día (los fija el servidor antes de calcular un costo). null vuelve a los de respaldo. */
export function fijarPreciosVigentes(tabla: TablaPrecios | null, voz: TablaVoz | null = null): void {
  vigentes = tabla && Object.keys(tabla).length ? tabla : null;
  vozVigente = voz && Object.keys(voz).length ? voz : null;
}

/**
 * Precios de respaldo de la voz (10-dic-2026, los de OpenRouter y OpenAI ese día): si no se pudo
 * leer la lista. whisper-1 de OpenAI vale US$ 0,006 el minuto; whisper-large-v3-turbo de
 * OpenRouter, US$ 0,0002.
 */
export const PRECIOS_VOZ: TablaVoz = {
  "gpt-4o-mini-transcribe": { tipo: "tokens", entrada: 1.25, salida: 5 },
  "whisper-large-v3-turbo": { tipo: "minuto", usd: 0.0002 },
  "whisper-1": { tipo: "minuto", usd: 0.006 },
};

/** El precio de un modelo de transcripción, al día si se pudo leer. null si no se conoce. */
export function precioVoz(modelo: string | null | undefined): PrecioVoz | null {
  const id = idModelo(modelo);
  return vozVigente?.[id] ?? PRECIOS_VOZ[id] ?? null;
}

/**
 * Costo de una transcripción con el precio del modelo: por tokens si los hay y el modelo cobra
 * así; si no, por minutos de audio. null si no se conoce el precio. Pura (con los precios fijados).
 */
export function costoVoz(modelo: string | null | undefined, d: { tokensEntrada?: number; tokensSalida?: number; minutos: number }): number | null {
  const p = precioVoz(modelo);
  if (!p) return null;
  const usd =
    p.tipo === "tokens" && (d.tokensEntrada || d.tokensSalida)
      ? ((d.tokensEntrada ?? 0) * p.entrada + (d.tokensSalida ?? 0) * p.salida) / 1_000_000
      : p.tipo === "minuto"
        ? d.minutos * p.usd
        : null;
  return usd == null ? null : Math.round(usd * 1_000_000) / 1_000_000;
}

/** El id de la tabla que corresponde al modelo: exacto o el más largo que lo contenga («claude-haiku-5-5-20261101»). */
function buscar<T>(tabla: Record<string, T>, modelo: string | null | undefined): T | undefined {
  const m = idModelo(modelo);
  if (tabla[m]) return tabla[m];
  const id = Object.keys(tabla)
    .sort((a, b) => b.length - a.length)
    .find((k) => m.startsWith(`${k}-`) || m.includes(k));
  return id ? tabla[id] : undefined;
}

/** El precio completo del modelo (con la caché y el de los prompts largos), al día si se pudo leer. */
export function precioCompleto(modelo: string | null | undefined): PrecioModelo {
  const alDia = vigentes ? buscar(vigentes, modelo) : undefined;
  if (alDia) return alDia;
  const [entrada, salida] = buscar(PRECIOS_MODELO, modelo) ?? PRECIO_DESCONOCIDO;
  return { entrada, salida, cacheLectura: entrada * 0.1, cacheEscritura: entrada * 1.25 };
}

/** Precio del modelo (entrada, salida): por id exacto o por familia («anthropic/claude-haiku-5.5», «claude-haiku-5-5-20261101»). */
export function precioModelo(modelo: string | null | undefined): [number, number] {
  const p = precioCompleto(modelo);
  return [p.entrada, p.salida];
}

export function costoUsd(modelo: string | null | undefined, tokensEntrada: number | null | undefined, tokensSalida: number | null | undefined): number {
  const te = Math.max(0, Number(tokensEntrada) || 0);
  const ts = Math.max(0, Number(tokensSalida) || 0);
  const p = precioCompleto(modelo);
  const { entrada: e, salida: s } = p.largo && te >= p.largo.desdeTokens ? p.largo : p;
  return Math.round(((te * e + ts * s) / 1_000_000) * 1_000_000) / 1_000_000;
}

export type NivelTope = "normal" | "aviso" | "alcanzado";

export interface EstadoTope {
  gastoCop: number;
  topeCop: number;
  porcentaje: number;
  nivel: NivelTope;
}

/**
 * Sin tope (0) nunca se alcanza. `gastoCopExacto` (10-dic-2026): el gasto ya en pesos, cada uno con
 * la TRM de su día; sin él, el total en dólares por `trm`.
 */
export function estadoTope(gastoUsd: number, topeCop: number, trm: number, gastoCopExacto?: number): EstadoTope {
  const gastoCop = Math.round(gastoCopExacto != null ? Math.max(0, gastoCopExacto) : Math.max(0, gastoUsd) * Math.max(0, trm));
  const porcentaje = topeCop > 0 ? Math.round((gastoCop / topeCop) * 1000) / 10 : 0;
  return { gastoCop, topeCop, porcentaje, nivel: topeCop <= 0 ? "normal" : porcentaje >= 100 ? "alcanzado" : porcentaje >= 80 ? "aviso" : "normal" };
}

/** Primer instante del mes en Bogotá (UTC-5, sin horario de verano), en ISO. */
export function inicioMesBogota(ahora: Date): string {
  const bogota = new Date(ahora.getTime() - 5 * 3600_000);
  return new Date(Date.UTC(bogota.getUTCFullYear(), bogota.getUTCMonth(), 1, 5, 0, 0)).toISOString();
}
