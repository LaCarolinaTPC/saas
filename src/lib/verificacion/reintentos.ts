/**
 * Cuándo se vuelve a consultar una fuente de Croma que falló (cron). PURO.
 *
 * Primero cada 30 minutos; después de `maximo` intentos fallidos en 24 horas,
 * cada 3 horas. Antes (hasta el 7-dic-2026) ahí se dejaba de insistir: si Croma
 * volvía, el proceso se quedaba quieto hasta el otro día. Y se cuentan intentos,
 * no fuentes: con las cuatro caídas, cada intento deja cuatro errores y el freno
 * saltaba al segundo.
 */
export const MINUTOS_ENTRE_REINTENTOS = 30;
export const MINUTOS_REINTENTO_LENTO = 180;

/**
 * Hasta cuándo se lanzan consultas nuevas en una pasada del cron (300 s en total). Con Croma caído
 * cada una puede tardar más de dos minutos: sin este corte se acababa el tiempo, el intento no
 * quedaba guardado y tampoco salían los recordatorios de citas ni las alertas, que van después.
 */
export const MS_PARA_LANZAR_CONSULTAS = 90_000;

/** ¿Todavía se puede lanzar otra consulta en esta pasada? Sin `limite`, sí. */
export const quedaTiempo = (limite: number | undefined, ahora: number = Date.now()): boolean => limite == null || ahora < limite;

/**
 * ¿Vale la pena volver a consultar el RNMC? No, si ya respondió: bien o a mano, sin el nombre (la
 * respuesta guardada sirve cuando algo confirme la identidad) o rechazando esa misma fecha de
 * expedición. Tampoco si sigue en curso o falta la fecha. `filas`: las de la cédula actual, de la más nueva.
 */
export function porQueNoConsultarRnmc(
  filas: readonly { estado: string; error: string | null; resultado?: unknown }[],
  fecha: string | null
): "sin_fecha" | "respondio" | "en_curso" | "fecha_rechazada" | "sin_nombre" | null {
  if (filas.some((f) => f.estado === "ok")) return "respondio";
  if (filas[0]?.estado === "pendiente") return "en_curso";
  if (!fecha) return "sin_fecha";
  const error = filas[0]?.estado === "error" ? String(filas[0].error ?? "") : "";
  if (/no coincide/i.test(error) && error.includes(fecha)) return "fecha_rechazada";
  if (/respondi[oó] sin el nombre/i.test(error)) {
    const usada = (filas[0].resultado as { fecha_expedicion_consultada?: string } | null)?.fecha_expedicion_consultada;
    if (!usada || usada === fecha) return "sin_nombre";
  }
  return null;
}

export interface FallaFuente {
  fuente: string;
  created_at: string;
}

/** `fallas`: los errores pasajeros de las últimas 24 horas, en cualquier orden. */
export function tocaReintentar(fallas: readonly FallaFuente[], maximo: number, ahora: number = Date.now()): boolean {
  if (!fallas.length) return true;
  const porFuente = new Map<string, number>();
  for (const f of fallas) porFuente.set(f.fuente, (porFuente.get(f.fuente) ?? 0) + 1);
  const intentos = Math.max(...porFuente.values());
  const ultima = Math.max(...fallas.map((f) => Date.parse(f.created_at)));
  const espera = intentos >= maximo ? MINUTOS_REINTENTO_LENTO : MINUTOS_ENTRE_REINTENTOS;
  return ahora - ultima >= espera * 60_000;
}
