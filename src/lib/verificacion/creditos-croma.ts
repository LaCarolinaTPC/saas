/**
 * Saldo de créditos de Croma (10-dic-2026). Croma no tiene una consulta de
 * saldo: cada respuesta trae X-RateLimit-Limit (créditos del mes),
 * X-RateLimit-Remaining (los que quedan) y X-RateLimit-Reset (cuándo se
 * recargan). llamarCroma los guarda con cada llamada en servicios_llamadas y
 * aquí se interpreta el último conocido: cuántas consultas alcanzan, cuánto vale
 * cada una con el plan y si queda poco (lo usan la barra, el panel de estado y
 * la alerta por correo). Una consulta en vivo gasta 10 créditos; las que fallan,
 * las que Croma tenía guardadas y preguntar por un trabajo no gastan.
 *
 * Croma advierte que los encabezados pueden no venir (si su contador está
 * caído): entonces vale el último que llegó, con su fecha.
 *
 * Todo lo de aquí es puro (llega al navegador por proveedores.ts); la lectura de la base está en creditos-croma-servidor.ts.
 */

/** Créditos que gasta una consulta en vivo (todas las de Gestivo). */
export const CREDITOS_POR_CONSULTA = 10;

/** Por defecto se avisa con menos del 15 % del saldo del mes. */
export const AVISO_PCT_POR_DEFECTO = 15;

/** La ventana del plan: 30 días (RateLimit-Policy w=2592000). */
const VENTANA_MS = 30 * 24 * 3_600_000;

export interface SaldoCroma {
  restantes: number;
  limite: number | null;
  reinicioAt: string | null;
}

export interface CreditosCroma extends SaldoCroma {
  /** Cuándo se leyó (la llamada que trajo el saldo). */
  at: string;
  /** Consultas en vivo que alcanzan con lo que queda. */
  consultas: number;
  /** Consultas en vivo que da el plan al mes. */
  consultasMes: number | null;
  /** Lo que queda, en % del saldo del mes. */
  pct: number | null;
  /** Queda menos del porcentaje de aviso (o ya no queda nada). */
  bajo: boolean;
  avisoPct: number;
  /** A este ritmo, cuándo se acaban; null si alcanzan hasta la recarga o no se puede calcular. */
  agotaAt: string | null;
  /** Valor de una consulta con el plan (plan ÷ consultas del mes). */
  usdConsulta: number | null;
  copConsulta: number | null;
  planUsd: number | null;
}

const entero = (v: string | null | undefined): number | null => {
  if (v == null || String(v).trim() === "") return null;
  const n = Number(String(v).trim());
  return Number.isFinite(n) && n >= 0 ? Math.floor(n) : null;
};

/**
 * El saldo que traen los encabezados de una respuesta de Croma, o null si no vienen o son de otro
 * límite. Ojo (probado el 10-dic-2026): al preguntar por un trabajo (GET /jobs/…) los mismos
 * encabezados X-RateLimit-* traen el límite de esas preguntas (600 por minuto, RateLimit-Policy
 * `"jobStatus";q=600;w=60`), no los créditos. Solo vale la política `"credits"`; sin ese encabezado,
 * solo en las consultas (`esTrabajo` = false).
 */
export function leerEncabezadosCreditos(h: Pick<Headers, "get">, opciones: { esTrabajo?: boolean } = {}): SaldoCroma | null {
  const politica = h.get("ratelimit-policy")?.trim() ?? "";
  if (politica ? !/^"?credits"?\s*(;|$)/i.test(politica) : opciones.esTrabajo) return null;
  const restantes = entero(h.get("x-ratelimit-remaining"));
  if (restantes == null) return null;
  const limite = entero(h.get("x-ratelimit-limit"));
  const reinicio = h.get("x-ratelimit-reset")?.trim() ?? "";
  // Croma lo manda como fecha ISO; si algún día llega en segundos (epoch), también vale.
  let reinicioAt: string | null = null;
  if (reinicio) {
    const n = Number(reinicio);
    const d = Number.isFinite(n) ? new Date(n > 1e12 ? n : n * 1000) : new Date(reinicio);
    reinicioAt = Number.isNaN(d.getTime()) ? null : d.toISOString();
  }
  return { restantes, limite: limite && limite > 0 ? limite : null, reinicioAt };
}

/** Qué significa el saldo: cuántas consultas alcanzan, si queda poco y cuánto vale cada una. Pura. */
export function evaluarCreditos(
  s: SaldoCroma & { at: string },
  opciones: { avisoPct?: number | null; planUsd?: number | null; trm?: number | null; ahora?: Date } = {}
): CreditosCroma {
  const ahora = (opciones.ahora ?? new Date()).getTime();
  const avisoPct = Number.isFinite(Number(opciones.avisoPct)) && opciones.avisoPct != null ? Math.min(100, Math.max(0, Number(opciones.avisoPct))) : AVISO_PCT_POR_DEFECTO;
  const consultas = Math.floor(s.restantes / CREDITOS_POR_CONSULTA);
  const consultasMes = s.limite ? Math.floor(s.limite / CREDITOS_POR_CONSULTA) : null;
  const pct = s.limite ? Math.round((s.restantes / s.limite) * 1000) / 10 : null;
  // Sin el límite no hay porcentaje: se avisa solo cuando no alcanza ni para una consulta.
  const bajo = consultas < 1 || (pct != null && pct < avisoPct);

  // El ritmo del mes: lo gastado desde que empezó la ventana (recarga − 30 días).
  let agotaAt: string | null = null;
  const reinicio = s.reinicioAt ? new Date(s.reinicioAt).getTime() : NaN;
  const leido = new Date(s.at).getTime();
  if (s.limite && Number.isFinite(reinicio) && reinicio > leido) {
    const transcurrido = leido - (reinicio - VENTANA_MS);
    const gastado = s.limite - s.restantes;
    if (transcurrido > 3_600_000 && gastado > 0) {
      const porMs = gastado / transcurrido;
      const fin = leido + s.restantes / porMs;
      if (fin < reinicio) agotaAt = new Date(Math.max(fin, ahora)).toISOString();
    }
  }

  const planUsd = Number(opciones.planUsd) > 0 ? Number(opciones.planUsd) : null;
  const usdConsulta = planUsd && consultasMes ? planUsd / consultasMes : null;
  const trm = Number(opciones.trm) > 0 ? Number(opciones.trm) : null;
  const copConsulta = usdConsulta != null && trm ? Math.round(usdConsulta * trm) : null;
  return { ...s, consultas, consultasMes, pct, bajo, avisoPct, agotaAt, usdConsulta, copConsulta, planUsd };
}
