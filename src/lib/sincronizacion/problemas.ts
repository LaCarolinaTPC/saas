/**
 * Qué se considera un problema en cada sincronización (14-dic-2026). PURO: lo
 * que lee está en servidor.ts; el correo, en aviso.ts.
 *
 * Nace de una contingencia real: del 12 al 14-dic-2026 no entró un solo punto
 * virtual y nadie se enteró, porque la corrida terminaba «ok».
 *
 * Las horas son las de vercel.json (docs/crons.md). Si se cambia una allá, hay
 * que cambiarla aquí.
 */
import type { CorridaGema } from "@/lib/gema/corridas";
import { diasPvPendientes } from "@/lib/gema/sync";
import { CORRIDA_VIGENTE_MIN, type FilaMgxCorridas, type FilaMgxTablas } from "@/lib/mgx/sync";
import { esFestivo, sumarDias } from "@/lib/tesoreria/calendario-pago";
import { DIAS_RECALCULO } from "@/lib/tesoreria/revision-timbradas-consolidado";

/** Lo que se vigila, en el orden en que se muestra. */
export const SISTEMAS = {
  gema: "GEMA",
  pasos: "Procesos que siguen a GEMA",
  riesgo: "Riesgo de conductores",
  timbradas: "Revisión de timbradas",
  mgx: "MGX",
  gps: "GPS de la flota",
  biometrico: "Biométrico",
  trm: "TRM del día",
} as const;
export type Sistema = keyof typeof SISTEMAS;

export interface Problema {
  sistema: Sistema;
  /** Lo identifica entre revisiones («mgx:tablas»): uno que sigue igual no se vuelve a avisar enseguida. */
  clave: string;
  titulo: string;
  detalle: string;
  queHacer: string;
}

const MIN = 60_000;
const HORA = 60 * MIN;
/** Ninguna corrida pasa de 5 min (maxDuration): media hora después ya se puede juzgar. */
const GRACIA_MS = 30 * MIN;

export const fechaLarga = (iso: string) =>
  new Intl.DateTimeFormat("es-CO", { timeZone: "UTC", day: "numeric", month: "long" }).format(new Date(`${iso}T12:00:00Z`));
export const fechaHora = (iso: string) =>
  new Intl.DateTimeFormat("es-CO", { timeZone: "America/Bogota", dateStyle: "medium", timeStyle: "short" }).format(new Date(iso));
/** La misma, cuando cierra la frase: «a. m.» ya trae su punto. */
export const fechaHoraFin = (iso: string) => fechaHora(iso).replace(/\.$/, "");
const diaBogota = (d: Date | number) => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Bogota" }).format(d);
const tecnico = (error: string | null | undefined) => (error ? ` Detalle técnico: ${error.slice(0, 300)}` : "");
const antesDe = (iso: string | null, limite: number) => !iso || Date.parse(iso) < limite;

/** La última corrida diaria de esa hora (de Bogotá) que ya debería haber terminado. */
export function corridaEsperada(ahora: Date, hora = "03:00"): Date {
  const juzgable = new Date(ahora.getTime() - GRACIA_MS);
  const deHoy = new Date(`${diaBogota(juzgable)}T${hora}:00-05:00`);
  return deHoy <= juzgable ? deHoy : new Date(deHoy.getTime() - 24 * HORA);
}

/**
 * ¿Arrancó la automática? Si alguien sincronizaba a mano a esa hora, el cron no
 * corre encima (candado de GEMA y de MGX): no es un fallo.
 */
function arranco(corridas: { origen: string; iniciada_at: string }[], esperada: number): boolean {
  return corridas.some((c) => {
    const t = Date.parse(c.iniciada_at);
    return c.origen === "cron" ? t >= esperada - 5 * MIN : t >= esperada - 6 * MIN && t <= esperada + 2 * MIN;
  });
}

// ── GEMA (3:00) ─────────────────────────────────────────────────────────────

export interface EstadoTabla {
  dataset: string;
  last_synced_date: string | null;
  last_run_at: string | null;
  status: string | null;
  error: string | null;
}

/** Una corrida «corriendo» de más tiempo murió sin cerrar (mismo umbral de gema_abrir_corrida, con holgura). */
const MUERTA_MS = 7 * MIN;
/** Se refrescan solas cada pocos minutos al abrir su pantalla: un fallo suelto se corrige en la siguiente. */
const AL_ABRIR_PANTALLA = new Set(["gps_ultimas_posiciones", "recobros_al_dia", "cartulina_hoy"]);
const GPS: Record<string, string> = {
  gps_kilometraje: "kilometraje",
  gps_bloqueos: "bloqueos del sensor",
  gps_eventos: "eventos",
};
const NOMBRES: Record<string, string> = {
  historico_despacho: "histórico de despacho",
  programacion: "programación",
  vehiculos: "vehículos",
  ingreso_tercero: "ingreso de tercero",
};
const nombreTabla = (d: string) => NOMBRES[d] ?? d.replace(/_/g, " ");
const SINCRONIZAR = "Pulse «Sincronizar ahora» en Tesorería › Parámetros.";

/**
 * «Parcial» por números provisionales del día en curso NO es un problema: es lo
 * normal al sincronizar de día y se completa solo. `corridas`: las de los
 * últimos dos días, la más reciente primero.
 */
export function problemasDeGema(d: { ahora: Date; corridas: CorridaGema[]; tablas: EstadoTabla[] }): Problema[] {
  const ahora = d.ahora.getTime();
  const problemas: Problema[] = [];
  const sistema = "gema" as const;
  const inicio = (c: CorridaGema) => Date.parse(c.iniciada_at);

  const esperada = corridaEsperada(d.ahora).getTime();
  if (!arranco(d.corridas, esperada)) {
    problemas.push({
      sistema,
      clave: "gema:sin_corrida",
      titulo: "La sincronización automática de GEMA (3:00 a. m.) no corrió",
      detalle: `No hay registro de la corrida del ${fechaLarga(diaBogota(esperada))}. Los datos de GEMA pueden estar desactualizados.`,
      queHacer: `${SINCRONIZAR} Pida además a Sistemas revisar la tarea programada en Vercel.`,
    });
  }

  // Tablas que fallaron en su última corrida (las del GPS van en problemasDeGps).
  const pv = d.tablas.find((t) => t.dataset === "puntos_virtuales");
  const pendientes = pv?.last_synced_date ? diasPvPendientes(pv.last_synced_date, diaBogota(d.ahora), new Date(ahora - GRACIA_MS)) : [];
  const conError = d.tablas.filter((t) => t.status === "error" && !AL_ABRIR_PANTALLA.has(t.dataset));
  for (const t of conError) {
    if (t.dataset in GPS) continue;
    if (t.dataset === "puntos_virtuales" && pendientes.length) continue; // va abajo, con los días
    problemas.push({
      sistema,
      clave: `gema:tabla:${t.dataset}`,
      titulo: `No se pudo actualizar de GEMA: ${nombreTabla(t.dataset)}`,
      detalle: `Los datos que se ven son los de la última vez que funcionó.${tecnico(t.error)}`,
      queHacer: `${SINCRONIZAR} Si vuelve a fallar, avise a Sistemas.`,
    });
  }

  // La última corrida se cortó o falló entera (si fue una tabla, ya salió arriba).
  const ultima = d.corridas.find((c) => c.estado !== "corriendo" || ahora - inicio(c) > MUERTA_MS);
  const cortada = ultima && (ultima.estado === "abandonada" || ultima.estado === "corriendo");
  if (ultima && (cortada || (ultima.estado === "error" && conError.length === 0))) {
    problemas.push({
      sistema,
      clave: "gema:corrida",
      titulo: cortada ? "La última sincronización con GEMA se cortó antes de terminar" : "La última sincronización con GEMA falló",
      detalle: `Es la ${ultima.origen === "cron" ? "automática" : "manual"} del ${fechaHoraFin(ultima.iniciada_at)}.${cortada ? "" : tecnico(ultima.error)}`,
      queHacer: `${SINCRONIZAR} Si vuelve a pasar, avise a Sistemas.`,
    });
  }

  // Días de puntos virtuales ya cerrados en GEMA que no han entrado.
  if (pendientes.length) {
    const cuales =
      pendientes.length === 1
        ? `del ${fechaLarga(pendientes[0])}`
        : `del ${fechaLarga(pendientes[0])} al ${fechaLarga(pendientes[pendientes.length - 1])} (${pendientes.length} días)`;
    problemas.push({
      sistema,
      clave: "gema:puntos_virtuales",
      titulo: `Faltan los puntos virtuales ${cuales}`,
      detalle: `La Revisión de cartulina, el mapa de calor y las alarmas están incompletos en esas fechas: no conviene gestionar ni cobrar diferencias de esos días.${pv?.status === "error" ? tecnico(pv.error) : ""}`,
      queHacer: `${SINCRONIZAR} Cada vez trae al menos un día. Si la fecha no avanza, avise a Sistemas.`,
    });
  }
  return problemas;
}

// ── Lo que corre después de GEMA, en el mismo cron ──────────────────────────

/** Cómo terminaron (en `app_settings`, lo escribe el cron sync-gema): antes un fallo solo quedaba en los registros de Vercel. */
export const CLAVE_PASOS = "sincronizacion.pasos_gema";
export const PASOS = {
  financiera: { titulo: "Falló la consolidación de Financiera", queHacer: "Pulse «Consolidar ahora» en Financiera › Flota › Datos." },
  padrino: { titulo: "Fallaron los hitos del Plan Padrino", queHacer: "Pulse «Evaluar ahora» en Candidatos › Plan Padrino › Hitos." },
  examenes: { titulo: "Falló el control de exámenes periódicos", queHacer: "Pulse «Sincronizar ahora» en Exámenes periódicos." },
} as const;
export type Paso = keyof typeof PASOS;
export interface PasosGema {
  at: string;
  errores: Partial<Record<Paso, string>>;
}

export function leerPasos(valor: string | null | undefined): PasosGema | null {
  try {
    const v = JSON.parse(valor || "null") as Partial<PasosGema> | null;
    if (!v?.at || Number.isNaN(Date.parse(v.at))) return null;
    return { at: v.at, errores: v.errores ?? {} };
  } catch {
    return null;
  }
}

/** Sin registro todavía (recién desplegado) no se juzga. */
export function problemasDePasos(d: { ahora: Date; corridas: CorridaGema[]; pasos: PasosGema | null }): Problema[] {
  if (!d.pasos) return [];
  const { at, errores } = d.pasos;
  // La última automática que sí trajo datos: después de ella debían correr.
  const base = d.corridas.find((c) => c.origen === "cron" && c.terminada_at && c.resultados?.length);
  if (base && Date.parse(at) < Date.parse(base.iniciada_at) && d.ahora.getTime() - Date.parse(base.iniciada_at) > GRACIA_MS) {
    return [
      {
        sistema: "pasos",
        clave: "pasos:cortados",
        titulo: "No terminaron los procesos que siguen a la sincronización con GEMA",
        detalle: `Después de la corrida del ${fechaHora(base.iniciada_at)} no quedó registro de Financiera, los hitos del Plan Padrino ni el control de exámenes periódicos: es probable que Vercel la cortara por tiempo.`,
        queHacer: `${Object.values(PASOS).map((p) => p.queHacer).join(" ")} Avise a Sistemas si se repite mañana.`,
      },
    ];
  }
  return (Object.keys(PASOS) as Paso[])
    .filter((p) => errores[p])
    .map((p) => ({
      sistema: "pasos",
      clave: `pasos:${p}`,
      titulo: PASOS[p].titulo,
      detalle: `Corre después de la sincronización con GEMA; falló el ${fechaHoraFin(at)}.${tecnico(errores[p])}`,
      queHacer: `${PASOS[p].queHacer} El aviso se quita con la próxima corrida automática que salga bien.`,
    }));
}

// ── MGX (5:00) ──────────────────────────────────────────────────────────────

export type CorridaMgx = Pick<FilaMgxCorridas, "iniciada_at" | "actualizada_at" | "origen" | "estado" | "error">;
export type TablaMgx = Pick<FilaMgxTablas, "empresa" | "tabla" | "activa" | "estado" | "ultima_corrida_at" | "error">;

/**
 * Se mira el resultado en las tablas, no solo la corrida: así una sincronización
 * a mano que lo arregla todo quita el aviso, y una a medias no.
 */
export function problemasDeMgx(d: { ahora: Date; corridas: CorridaMgx[]; tablas: TablaMgx[] }): Problema[] {
  const ahora = d.ahora.getTime();
  const sistema = "mgx" as const;
  const PULSE = "Un administrador puede pulsar «Sincronizar» en la sección de MGX de Tesorería › Parámetros.";
  const problemas: Problema[] = [];
  const esperada = corridaEsperada(d.ahora, "05:00").getTime();
  const corrio = arranco(d.corridas, esperada);
  if (!corrio) {
    problemas.push({
      sistema,
      clave: "mgx:sin_corrida",
      titulo: "La sincronización automática de MGX (5:00 a. m.) no corrió",
      detalle: `No hay registro de la corrida del ${fechaLarga(diaBogota(esperada))}. La contabilidad, la nómina y los inventarios de MGX pueden estar desactualizados.`,
      queHacer: `${PULSE} Pida además a Sistemas revisar la tarea programada en Vercel.`,
    });
  }

  const activas = d.tablas.filter((t) => t.activa);
  const listado = (ts: TablaMgx[]) => {
    const n = ts.map((t) => `${t.tabla} (${t.empresa})`);
    return n.length > 5 ? `${n.slice(0, 5).join(", ")} y ${n.length - 5} más` : n.join(", ");
  };
  const conError = activas.filter((t) => t.estado === "error");
  if (conError.length) {
    problemas.push({
      sistema,
      clave: "mgx:tablas",
      titulo: `No se ${conError.length === 1 ? "pudo actualizar 1 tabla" : `pudieron actualizar ${conError.length} tablas`} de MGX`,
      detalle: `${listado(conError)}.${tecnico(conError[0].error)}`,
      queHacer: `${PULSE} Si vuelve a fallar, avise a Sistemas.`,
    });
  }

  // Corrió pero no llegó a todas: se cortó, se cayó la conexión o no alcanzó el tiempo.
  const viva = d.corridas.some((c) => c.estado === "corriendo" && ahora - Date.parse(c.actualizada_at) < CORRIDA_VIGENTE_MIN * MIN);
  // Con una en curso, la tabla a medias es normal; las que nadie ha tocado hoy siguen faltando.
  const atrasadas = activas.filter(
    (t) => t.estado !== "error" && ((t.estado !== "ok" && !viva) || antesDe(t.ultima_corrida_at, esperada - 6 * MIN))
  );
  if (corrio && atrasadas.length) {
    const ultima = d.corridas.find((c) => c.origen === "cron");
    problemas.push({
      sistema,
      clave: "mgx:atrasadas",
      titulo: `La sincronización de MGX no terminó: ${atrasadas.length === 1 ? "falta 1 tabla" : `faltan ${atrasadas.length} tablas`}`,
      detalle: `${listado(atrasadas)}.${ultima && ultima.estado !== "ok" ? tecnico(ultima.error) : ""}`,
      queHacer: `${PULSE} Si no, sigue sola la próxima noche. Avise a Sistemas si se repite.`,
    });
  }
  return problemas;
}

// ── GPS (6:00) ──────────────────────────────────────────────────────────────

export function problemasDeGps(d: { ahora: Date; tablas: EstadoTabla[] }): Problema[] {
  const sistema = "gps" as const;
  const esperada = corridaEsperada(d.ahora, "06:00").getTime();
  const tablas = d.tablas.filter((t) => t.dataset in GPS);
  const QUE = "Pulse «Sincronizar ahora» en Tesorería › Parámetros (también trae el GPS).";
  const problemas: Problema[] = [];

  const sinCorrer = tablas.filter((t) => antesDe(t.last_run_at, esperada - 5 * MIN));
  if (sinCorrer.length) {
    problemas.push({
      sistema,
      clave: "gps:sin_corrida",
      titulo: "La sincronización del GPS (6:00 a. m.) no corrió completa",
      detalle: `Sin actualizar desde antes del ${fechaLarga(diaBogota(esperada))}: ${sinCorrer.map((t) => GPS[t.dataset]).join(", ")}.`,
      queHacer: `${QUE} Pida además a Sistemas revisar la tarea programada en Vercel.`,
    });
  }
  // Los marcadores quedan en hoy o ayer: más atrás, corre pero no avanza.
  const limite = sumarDias(diaBogota(esperada), -2);
  for (const t of tablas) {
    if (sinCorrer.includes(t)) continue;
    const atrasado = t.last_synced_date != null && t.last_synced_date < limite;
    if (t.status !== "error" && !atrasado) continue;
    problemas.push({
      sistema,
      clave: `gps:${t.dataset}`,
      titulo: t.status === "error" ? `No se pudo actualizar del GPS: ${GPS[t.dataset]}` : `El GPS está atrasado: ${GPS[t.dataset]}`,
      detalle: `${t.last_synced_date ? `Hay datos hasta el ${fechaLarga(t.last_synced_date)}.` : "Todavía no hay datos."}${t.status === "error" ? tecnico(t.error) : ""}`,
      queHacer: `${QUE} Si sigue igual, avise a Sistemas.`,
    });
  }
  return problemas;
}

// ── Cálculos diarios: riesgo (4:00) y revisión de timbradas (4:30) ──────────

export function problemasDeRiesgo(d: { ahora: Date; corridas: { ejecutada_at: string; estado: string; error: string | null }[] }): Problema[] {
  const esperada = corridaEsperada(d.ahora, "04:00").getTime();
  const deHoy = d.corridas.filter((c) => Date.parse(c.ejecutada_at) >= esperada - 5 * MIN);
  if (deHoy.some((c) => c.estado === "ok")) return [];
  const fallo = deHoy[0];
  return [
    {
      sistema: "riesgo",
      clave: fallo ? "riesgo:error" : "riesgo:sin_corrida",
      titulo: fallo ? "Falló el análisis de riesgo de conductores" : "El análisis de riesgo de conductores (4:00 a. m.) no corrió",
      detalle: `La pantalla de Riesgo muestra el último cálculo que salió bien.${tecnico(fallo?.error)}`,
      queHacer: "Pulse «Recalcular» en Riesgo predictivo de conductores. Si vuelve a fallar, avise a Sistemas.",
    },
  ];
}

/** Los días que el cron de las 4:30 debió recalcular (los mismos de su ruta). */
export function diasTimbradas(ahora: Date): string[] {
  const dia = diaBogota(corridaEsperada(ahora, "04:30"));
  return Array.from({ length: DIAS_RECALCULO }, (_, i) => sumarDias(dia, i - DIAS_RECALCULO));
}

export function problemasDeTimbradas(d: { ahora: Date; fotos: { fecha_viaje: string; calculado_at: string }[] }): Problema[] {
  const esperada = corridaEsperada(d.ahora, "04:30").getTime();
  const por = new Map(d.fotos.map((f) => [f.fecha_viaje, f.calculado_at]));
  const dias = diasTimbradas(d.ahora);
  const faltan = dias.filter((f) => antesDe(por.get(f) ?? null, esperada - 5 * MIN));
  if (!faltan.length) return [];
  const ninguno = faltan.length === dias.length;
  return [
    {
      sistema: "timbradas",
      clave: ninguno ? "timbradas:sin_corrida" : "timbradas:dias",
      titulo: ninguno
        ? "El recálculo de la revisión de timbradas (4:30 a. m.) no corrió"
        : `La revisión de timbradas quedó sin recalcular ${faltan.length === 1 ? "1 día" : `${faltan.length} días`}`,
      detalle: `El consolidado puede no mostrar pendientes nuevos ${faltan.length === 1 ? `del ${fechaLarga(faltan[0])}` : `entre el ${fechaLarga(faltan[0])} y el ${fechaLarga(faltan[faltan.length - 1])}`}.`,
      queHacer: "Abra esos días en Tesorería › Revisión cartulina: cada uno se recalcula al abrirlo. Si se repite, avise a Sistemas.",
    },
  ];
}

// ── Biométrico: el programa del PC de ZKAccess envía cada pocos minutos ─────

/**
 * El último momento en que ese PC debía estar prendido: lunes a sábado sin
 * festivos, de 10 a. m. a 8 p. m. Lo apagan algunas noches, domingos y festivos
 * (medido del 14-nov al 14-dic-2026).
 */
export function momentoBiometrico(ahora: Date): Date {
  let dia = diaBogota(ahora);
  let hasta = ahora.getTime();
  for (;;) {
    const abre = Date.parse(`${dia}T10:00:00-05:00`);
    const domingo = new Date(`${dia}T12:00:00Z`).getUTCDay() === 0;
    if (!domingo && !esFestivo(dia) && hasta >= abre) return new Date(Math.min(hasta, Date.parse(`${dia}T20:00:00-05:00`)));
    dia = sumarDias(dia, -1);
    hasta = Date.parse(`${dia}T23:59:59-05:00`);
  }
}

export function problemasDeBiometrico(d: {
  ahora: Date;
  envio: { recibido_at: string; error: string | null; agente: string | null } | null;
  ultimaHuellaAt: string | null;
}): Problema[] {
  if (!d.envio) return []; // nunca se ha usado
  const sistema = "biometrico" as const;
  const ref = momentoBiometrico(d.ahora).getTime();
  const pc = d.envio.agente?.replace(/\s*\(.*$/, "").trim() || "del biométrico";
  if (antesDe(d.envio.recibido_at, ref - 3 * HORA)) {
    return [
      {
        sistema,
        clave: "biometrico:sin_envios",
        titulo: "El biométrico dejó de enviar las marcaciones",
        detalle: `Lo último que llegó fue el ${fechaHoraFin(d.envio.recibido_at)}. En Marcaciones puede aparecer como ausente gente que sí vino.`,
        queHacer: `Revise que el PC ${pc} esté prendido, con internet y con el agente del biométrico abierto (junto al reloj de Windows). Al volver, envía solo lo atrasado.`,
      },
    ];
  }
  if (d.envio.error) {
    return [
      {
        sistema,
        clave: "biometrico:error",
        titulo: "No se pudo guardar lo que envió el biométrico",
        detalle: `Fue el ${fechaHora(d.envio.recibido_at)}; el agente lo vuelve a intentar.${tecnico(d.envio.error)}`,
        queHacer: "Si el aviso sigue mañana, avise a Sistemas.",
      },
    ];
  }
  if (d.ultimaHuellaAt && antesDe(d.ultimaHuellaAt, ref - 18 * HORA)) {
    return [
      {
        sistema,
        clave: "biometrico:sin_huellas",
        titulo: "El biométrico reporta, pero no llegan huellas",
        detalle: `La última huella es del ${fechaHoraFin(d.ultimaHuellaAt)}. El PC ${pc} sí está enviando: lo más probable es que no alcance el lector.`,
        queHacer: "Revise que el lector de la entrada esté prendido y conectado a la red. Al volver, se envía solo lo atrasado.",
      },
    ];
  }
  return [];
}

// ── TRM (7:00, con el reporte de selección) ─────────────────────────────────

/** Una TRM de viernes rige hasta el primer día hábil: con puentes, hasta 5 días. */
const DIAS_TRM = 6;

export function problemasDeTrm(d: { ahora: Date; automatica: boolean; ultima: string | null }): Problema[] {
  if (!d.automatica || !d.ultima || d.ultima >= sumarDias(diaBogota(d.ahora), -DIAS_TRM)) return [];
  return [
    {
      sistema: "trm",
      clave: "trm:atrasada",
      titulo: `La TRM no se actualiza desde el ${fechaLarga(d.ultima)}`,
      detalle: "Se trae de datos.gov.co a las 7:00 a. m. Los costos de Selección en pesos se siguen calculando con esa TRM.",
      queHacer: "Avise a Sistemas para revisar la tarea programada. Mientras tanto no hay que hacer nada.",
    },
  ];
}
