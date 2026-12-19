/**
 * Modo mantenimiento: un aviso que el administrador prende y apaga desde
 * Configuración para que todos sepan que Gestivo está en mantenimiento.
 * Solo informa: no bloquea el ingreso ni ninguna pantalla.
 *
 * Todas las horas son de Bogotá (UTC−5, sin horario de verano). Lo que el
 * administrador escribe en el formulario ("2026-12-19T15:30") es hora de
 * Bogotá y se guarda como instante ISO. PURO: sin base de datos.
 */

/** Clave en `app_settings` (texto JSON). La copia a desarrollo no la trae. */
export const CLAVE_MODO_MANTENIMIENTO = "modo_mantenimiento.aviso";

export const MENSAJE_POR_DEFECTO =
  "Estamos haciendo mantenimiento en Gestivo. Algunos datos que vienen de GEMA pueden no estar al día mientras terminamos.";

export const MAX_MENSAJE = 500;

export type ModoMantenimiento = {
  activo: boolean;
  mensaje: string;
  /** Instante ISO del regreso estimado, o null si no se fijó. */
  hasta: string | null;
  /** Instante ISO de la última vez que se prendió. */
  desde: string | null;
  actualizadoPor: string | null;
  actualizadoAt: string | null;
};

export const APAGADO: ModoMantenimiento = {
  activo: false,
  mensaje: MENSAJE_POR_DEFECTO,
  hasta: null,
  desde: null,
  actualizadoPor: null,
  actualizadoAt: null,
};

const TZ = "America/Bogota";

function instanteValido(v: unknown): string | null {
  if (typeof v !== "string" || !v) return null;
  return Number.isNaN(Date.parse(v)) ? null : v;
}

/** Lee lo guardado. Nunca lanza: un JSON dañado cuenta como apagado. */
export function leerModo(valor: string | null | undefined): ModoMantenimiento {
  if (!valor) return APAGADO;
  try {
    const o = JSON.parse(valor) as Record<string, unknown>;
    const mensaje = typeof o.mensaje === "string" && o.mensaje.trim() ? o.mensaje.trim() : MENSAJE_POR_DEFECTO;
    return {
      activo: o.activo === true,
      mensaje,
      hasta: instanteValido(o.hasta),
      desde: instanteValido(o.desde),
      actualizadoPor: typeof o.actualizadoPor === "string" ? o.actualizadoPor : null,
      actualizadoAt: instanteValido(o.actualizadoAt),
    };
  } catch {
    return APAGADO;
  }
}

/** "2026-12-19T15:30" (hora de Bogotá, como lo da <input type="datetime-local">) → ISO. */
export function bogotaAInstante(local: string): string | null {
  const m = /^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2})/.exec(local.trim());
  if (!m) return null;
  const t = Date.parse(`${m[1]}T${m[2]}:${m[3]}:00-05:00`);
  return Number.isNaN(t) ? null : new Date(t).toISOString();
}

/** ISO → "2026-12-19T15:30" en hora de Bogotá, para precargar el formulario. */
export function instanteABogota(iso: string | null): string {
  if (!iso) return "";
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return "";
  // Bogotá es UTC−5 fijo: se resta y se lee en UTC.
  return new Date(t - 5 * 3600_000).toISOString().slice(0, 16);
}

/** "sábado 19 de diciembre, 3:30 p. m." en hora de Bogotá. */
export function fechaHoraBogota(iso: string): string {
  return new Intl.DateTimeFormat("es-CO", {
    timeZone: TZ,
    weekday: "long",
    day: "numeric",
    month: "long",
    hour: "numeric",
    minute: "2-digit",
  }).format(new Date(iso));
}

/** "3:30 p. m." en hora de Bogotá. */
export function horaBogota(iso: string): string {
  return new Intl.DateTimeFormat("es-CO", { timeZone: TZ, hour: "numeric", minute: "2-digit" }).format(new Date(iso));
}

function mismoDiaBogota(a: Date, b: Date): boolean {
  const f = new Intl.DateTimeFormat("en-CA", { timeZone: TZ });
  return f.format(a) === f.format(b);
}

/**
 * Texto del regreso estimado para el aviso. Si la hora ya pasó no se muestra
 * (el aviso sigue hasta que el administrador lo apague). null = no hay texto.
 */
export function textoRegreso(hasta: string | null, ahora: Date): string | null {
  if (!hasta) return null;
  const fin = new Date(hasta);
  if (Number.isNaN(fin.getTime()) || fin.getTime() <= ahora.getTime()) return null;
  const cuando = mismoDiaBogota(fin, ahora) ? `hoy a las ${horaBogota(hasta)}` : fechaHoraBogota(hasta);
  return `Regreso estimado: ${cuando} (hora de Colombia).`;
}
