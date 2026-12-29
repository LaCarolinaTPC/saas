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
  /** Para respetar lo que pide Croma («Try again in about 20 minutes»). */
  error?: string | null;
}

// ── Espera por fuente (28-dic-2026) ────────────────────────────────────────
// La Procuraduría y la Contraloría fallan por ratos largos. Repetir a los pocos
// minutos no sirve (1 acierto de 46) y a las 4 horas sí (6 de 13); aun así se
// llegó a 22 consultas por persona, casi todas porque escribía en el chat. Ahora
// cada fuente espera más tras cada falla, igual en el chat y en el cron.

/** Minutos de espera después de la 1.ª, 2.ª y 3.ª falla seguidas. */
export interface EsperasFuente {
  minutos: [number, number, number];
  /** Después de la última, la revisa una persona y se sigue probando cada tantas horas. */
  horasDespues: number;
}
export const ESPERAS_FUENTE: EsperasFuente = { minutos: [15, 60, 240], horasDespues: 12 };
/** El cron pasa cada 15 minutos: sin este margen, «15 minutos» serían 30. */
const HOLGURA_MIN = 2;

export function esperasFuente(filas: readonly { clave: string; valor: unknown }[]): EsperasFuente {
  const m = new Map(filas.map((f) => [f.clave, f.valor]));
  const num = (clave: string, def: number) => {
    const n = Number(m.get(clave) ?? NaN);
    return Number.isFinite(n) && n > 0 ? n : def;
  };
  const [a, b, c] = ESPERAS_FUENTE.minutos;
  return {
    minutos: [num("fuente_reintento1_minutos", a), num("fuente_reintento2_minutos", b), num("fuente_reintento3_minutos", c)],
    horasDespues: num("fuente_reintento_despues_horas", ESPERAS_FUENTE.horasDespues),
  };
}

/** Los minutos que pide Croma cuando sabe que la fuente está caída; null si no dice. */
export function minutosQuePide(error: string | null | undefined): number | null {
  const m = /try again in (?:about )?(\d+) (second|minute|hour)/i.exec(error ?? "");
  if (!m) return null;
  const n = Number(m[1]);
  return m[2].toLowerCase() === "second" ? Math.ceil(n / 60) : m[2].toLowerCase() === "hour" ? n * 60 : n;
}

/**
 * Qué hacer con una fuente que viene fallando. `fallas`: las de esa fuente y esa
 * cédula desde la última respuesta buena, en cualquier orden.
 *  - consultar: ya se puede volver a preguntar;
 *  - agotada: ya falló después de todas las esperas; la revisa una persona.
 */
export function pasoFuente(fallas: readonly Pick<FallaFuente, "created_at" | "error">[], e: EsperasFuente = ESPERAS_FUENTE, ahora: number = Date.now()): { consultar: boolean; agotada: boolean } {
  if (!fallas.length) return { consultar: true, agotada: false };
  const n = fallas.length;
  const ultima = fallas.reduce((a, b) => (Date.parse(b.created_at) > Date.parse(a.created_at) ? b : a));
  const agotada = n > e.minutos.length;
  const base = agotada ? e.horasDespues * 60 : e.minutos[n - 1];
  const espera = Math.max(base, Math.min(minutosQuePide(ultima.error) ?? 0, 24 * 60));
  return { consultar: ahora - Date.parse(ultima.created_at) >= (espera - HOLGURA_MIN) * 60_000, agotada };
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
