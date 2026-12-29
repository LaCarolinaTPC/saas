/**
 * Agenda de citas de la selección (entrega 2, D1–D4): cuándo se cita, qué
 * toca hacer con cada cita según la hora, cómo se lee la respuesta del
 * aspirante y qué pasa cuando el profesor no puede. Parte pura, con pruebas;
 * lo que escribe en la base está en agenda-servidor.ts y agenda-ejecutar.ts.
 *
 * Las fechas son AAAA-MM-DD y las horas HH:MM, siempre de Bogotá.
 */
import { horaBogota } from "@/lib/comunicaciones/seguimiento";
import { esDiaHabilRecobro, fechaBogota } from "@/lib/tesoreria/recobros";
import { diaIso, sumarDias } from "@/lib/tesoreria/calendario-pago";

export type TipoCita = "prueba_manejo" | "examen_f1" | "examen_f2" | "psicotecnica" | "reconocimiento";

/**
 * Citas que se recuerdan, se confirman y se marcan (llegó / no asistió) con
 * las mismas reglas: la prueba de manejo y, desde el 21-nov-2026, cada salida
 * de reconocimiento de ruta.
 */
export const TIPOS_CON_SEGUIMIENTO: readonly TipoCita[] = ["prueba_manejo", "reconocimiento"];

export const ETIQUETA_TIPO_CITA: Record<TipoCita, string> = {
  prueba_manejo: "Prueba de manejo",
  examen_f1: "Exámenes, fase 1",
  examen_f2: "Exámenes, fase 2",
  psicotecnica: "Prueba psicotécnica",
  reconocimiento: "Reconocimiento de ruta",
};
export type EstadoCita = "programada" | "confirmada" | "pide_otra_fecha" | "asistio" | "no_asistio" | "reprogramada" | "cancelada";

/** Cita tal como se guarda en seleccion_citas. */
export interface Cita {
  id: string;
  proceso_id: string;
  tipo: TipoCita;
  fecha: string;
  /** HH:MM o HH:MM:SS (así la devuelve la base). */
  hora: string;
  estado: EstadoCita;
  reprogramada_por: "aspirante" | "empresa" | null;
  confirmada_at: string | null;
  llego_at: string | null;
  recordatorio_at: string | null;
  alerta_at: string | null;
  inasistencia_at: string | null;
  /** Cuándo se atendió el aviso para reprogramar (15-dic-2026); sin la migración no viene. */
  aviso_inasistencia_at?: string | null;
  /** Cuándo se le recordó la tarde anterior (28-dic-2026); sin la migración no viene. */
  recordatorio_vispera_at?: string | null;
  /** Otra fecha ofrecida a quien faltó o pidió cambio (28-dic-2026, ./otra-fecha); sin la migración no vienen. */
  oferta_paso?: number;
  oferta_at?: string | null;
  oferta_fecha?: string | null;
  creada_por: string | null;
  created_at: string;
  /** Dónde (entrega 4; la psicotécnica puede ser en una IPS). Vacío = la sede. */
  lugar?: string | null;
}

/** Estados en que la cita sigue en pie (se espera al aspirante). */
export const ESTADOS_CITA_VIGENTE: EstadoCita[] = ["programada", "confirmada", "pide_otra_fecha"];
/** Una hora después de la cita ya se da por pasada (puede llegar tarde o seguir allá). */
const MINUTOS_PASADA = 60;

/** ¿Es hoy, mañana o ya pasó? null: más adelante. `hoy` y `hora`, en Bogotá. */
export function cuandoEs(c: Pick<Cita, "fecha" | "hora">, hoy: string, hora: string): "hoy" | "mañana" | "pasada" | null {
  if (c.fecha < hoy) return "pasada";
  if (c.fecha === hoy) {
    const min = (h: string) => Number(h.slice(0, 2)) * 60 + Number(h.slice(3, 5));
    return min(hora) >= min(c.hora) + MINUTOS_PASADA ? "pasada" : "hoy";
  }
  return c.fecha === sumarDias(hoy, 1) ? "mañana" : null;
}

export const citaVigente = (c: Pick<Cita, "estado">) => ESTADOS_CITA_VIGENTE.includes(c.estado);

export const ESTADO_CITA_LABEL: Record<EstadoCita, string> = {
  programada: "Sin confirmar",
  confirmada: "Confirmó",
  pide_otra_fecha: "Pide otra fecha",
  asistio: "Llegó",
  no_asistio: "No asistió",
  reprogramada: "Reprogramada",
  cancelada: "Cancelada",
};

export interface AjustesAgenda {
  citaHoraSemana: string;
  citaHoraSabado: string;
  citaLimiteMismoDia: string;
  recordatorioCitaHora: string;
  alertaNoConfirmoHora: string;
  toleranciaInasistenciaMinutos: number;
  /**
   * Minutos después de la hora de la cita en que sale solo el aviso para reprogramar
   * (15-dic-2026). No sale apenas se marca «No asistió»: a veces sí llegó y se corrige después.
   */
  avisoInasistenciaMinutos: number;
  reprogramacionesMax: number;
  recordatorioEscuelaHora: string;
  laboratorioHora: string;
  rutasMinimas: number;
  /** Hora de cada salida de reconocimiento de ruta (21-nov-2026). */
  reconocimientoHora: string;
  /**
   * Cambio de las citas del mismo día por el profesor (24-nov-2026): solo por un
   * imprevisto y con al menos estos minutos antes de la primera cita afectada
   * (y de la hora nueva), para alcanzar a avisar a los aspirantes.
   */
  cambioMismoDiaMinutos: number;
  /**
   * Recordatorio de la fase 2 de exámenes la víspera (27-nov-2026): va en ayunas,
   * así que se le recuerda la tarde anterior, desde esta hora.
   */
  recordatorioExamenF2Activo: boolean;
  recordatorioExamenF2Hora: string;
  /**
   * Recordatorio de la prueba de manejo la tarde anterior (28-dic-2026): el del
   * mismo día no alcanza a salir para la prueba del sábado a las 8:00.
   */
  recordatorioVispera: ModoVispera;
  recordatorioVisperaHora: string;
  /** Ofrecerle otra fecha a quien no asistió o pidió cambio (28-dic-2026, ./otra-fecha). */
  otraFechaActiva: boolean;
  otraFechaHora: string;
  otraFechaIntentos: number;
  otraFechaHoras: number;
  /** A qué hora se le escribe a quien tiene fecha en «Volver a contactar el…». */
  volverAContactarHora: string;
  /** Horas esperando a una persona en el chat para entrar en «Por llamar». */
  porLlamarHoras: number;
  /** Quien vive lejos: no se le propone fecha hasta saber qué día llega; cada cuántos días y cuántas veces se le pregunta. */
  lejosEsperaLlegada: boolean;
  lejosPreguntarDias: number;
  lejosPreguntarVeces: number;
}

/** A quién se le recuerda la prueba la tarde anterior: a todos, solo si es en la mañana, o a nadie. */
export type ModoVispera = "siempre" | "manana" | "no";

/** Valores de la reunión con GH (2026-11-10); se cambian en seleccion_ajustes. */
export const AJUSTES_AGENDA_POR_DEFECTO: AjustesAgenda = {
  citaHoraSemana: "13:00",
  citaHoraSabado: "08:00",
  citaLimiteMismoDia: "12:00",
  recordatorioCitaHora: "08:00",
  alertaNoConfirmoHora: "11:00",
  toleranciaInasistenciaMinutos: 30,
  // 28-dic-2026: eran 180. El profesor registra la prueba de la 1:00 entre las 3:48 y las 4:45 p. m.
  avisoInasistenciaMinutos: 300,
  reprogramacionesMax: 2,
  recordatorioEscuelaHora: "07:30",
  // Salud Ocupacional, 21-nov-2026: a todos a las 6:30, por orden de llegada.
  laboratorioHora: "06:30",
  rutasMinimas: 2,
  reconocimientoHora: "09:00",
  cambioMismoDiaMinutos: 120,
  recordatorioExamenF2Activo: true,
  recordatorioExamenF2Hora: "18:00",
  recordatorioVispera: "siempre",
  recordatorioVisperaHora: "18:00",
  otraFechaActiva: true,
  otraFechaHora: "09:00",
  otraFechaIntentos: 2,
  otraFechaHoras: 48,
  volverAContactarHora: "09:00",
  porLlamarHoras: 24,
  lejosEsperaLlegada: true,
  lejosPreguntarDias: 7,
  lejosPreguntarVeces: 2,
};

const HORA_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
/** «13:00:00» o «13:00» → «13:00». */
export const hhmm = (hora: string | null | undefined): string => String(hora ?? "").slice(0, 5);

/** Lee los ajustes de la agenda; lo que falte o esté mal escrito queda con el valor por defecto. */
export function ajustesAgenda(filas: { clave: string; valor: unknown }[]): AjustesAgenda {
  const m = new Map(filas.map((f) => [f.clave, f.valor]));
  const d = AJUSTES_AGENDA_POR_DEFECTO;
  const hora = (k: string, def: string) => {
    const v = hhmm(String(m.get(k) ?? ""));
    return HORA_RE.test(v) ? v : def;
  };
  // 0 es válido (sin tolerancia, sin reprogramaciones).
  const num = (k: string, def: number) => {
    const v = m.get(k);
    const n = Number(v);
    return v !== undefined && v !== null && v !== "" && Number.isFinite(n) && n >= 0 ? n : def;
  };
  return {
    citaHoraSemana: hora("cita_hora_semana", d.citaHoraSemana),
    citaHoraSabado: hora("cita_hora_sabado", d.citaHoraSabado),
    citaLimiteMismoDia: hora("cita_limite_mismo_dia", d.citaLimiteMismoDia),
    recordatorioCitaHora: hora("recordatorio_cita_hora", d.recordatorioCitaHora),
    alertaNoConfirmoHora: hora("alerta_no_confirmo_hora", d.alertaNoConfirmoHora),
    toleranciaInasistenciaMinutos: num("tolerancia_inasistencia_minutos", d.toleranciaInasistenciaMinutos),
    avisoInasistenciaMinutos: num("aviso_inasistencia_minutos", d.avisoInasistenciaMinutos),
    reprogramacionesMax: num("reprogramaciones_max", d.reprogramacionesMax),
    recordatorioEscuelaHora: hora("recordatorio_escuela_hora", d.recordatorioEscuelaHora),
    laboratorioHora: hora("laboratorio_hora", d.laboratorioHora),
    rutasMinimas: num("rutas_minimas", d.rutasMinimas) || d.rutasMinimas,
    reconocimientoHora: hora("reconocimiento_hora", d.reconocimientoHora),
    cambioMismoDiaMinutos: num("cambio_mismo_dia_minutos", d.cambioMismoDiaMinutos),
    recordatorioExamenF2Activo: m.get("recordatorio_examen_f2_activo") !== false && m.get("recordatorio_examen_f2_activo") !== "false",
    recordatorioExamenF2Hora: hora("recordatorio_examen_f2_hora", d.recordatorioExamenF2Hora),
    recordatorioVispera: (["siempre", "manana", "no"] as const).find((x) => x === m.get("recordatorio_vispera")) ?? d.recordatorioVispera,
    recordatorioVisperaHora: hora("recordatorio_vispera_hora", d.recordatorioVisperaHora),
    otraFechaActiva: m.get("otra_fecha_activa") !== false && m.get("otra_fecha_activa") !== "false",
    otraFechaHora: hora("otra_fecha_hora", d.otraFechaHora),
    otraFechaIntentos: num("otra_fecha_intentos", d.otraFechaIntentos),
    otraFechaHoras: num("otra_fecha_horas", d.otraFechaHoras) || d.otraFechaHoras,
    volverAContactarHora: hora("volver_a_contactar_hora", d.volverAContactarHora),
    porLlamarHoras: num("por_llamar_horas", d.porLlamarHoras) || d.porLlamarHoras,
    lejosEsperaLlegada: m.get("lejos_espera_llegada") !== false && m.get("lejos_espera_llegada") !== "false",
    lejosPreguntarDias: num("lejos_preguntar_dias", d.lejosPreguntarDias) || d.lejosPreguntarDias,
    lejosPreguntarVeces: num("lejos_preguntar_veces", d.lejosPreguntarVeces) || d.lejosPreguntarVeces,
  };
}

/**
 * ¿Toca recordarle la prueba de manejo la tarde anterior? (28-dic-2026). La
 * cita es mañana, ya es la hora del ajuste, sigue en pie, no pidió otra fecha y
 * no se le ha recordado. Si la cita se creó hace menos de 6 horas no se repite:
 * la citación es reciente.
 */
export function tocaRecordatorioVispera(
  c: Pick<Cita, "tipo" | "fecha" | "hora" | "estado" | "recordatorio_vispera_at"> & { created_at?: string | null },
  ahora: Date,
  a: Pick<AjustesAgenda, "recordatorioVispera" | "recordatorioVisperaHora">
): boolean {
  if (a.recordatorioVispera === "no" || c.tipo !== "prueba_manejo" || c.recordatorio_vispera_at) return false;
  if (a.recordatorioVispera === "manana" && hhmm(c.hora) >= "12:00") return false;
  if (c.estado !== "programada" && c.estado !== "confirmada") return false;
  if (c.fecha !== sumarDias(fechaBogota(ahora.toISOString()), 1) || horaBogota(ahora) < a.recordatorioVisperaHora) return false;
  return !(c.created_at && ahora.getTime() - Date.parse(c.created_at) < 6 * 3_600_000);
}

/**
 * La cita que corresponde a una prueba de manejo registrada: la que sigue en
 * pie o, si no hay, la de ese mismo día que había quedado en «No asistió»
 * (28-dic-2026: el cron la marca a la media hora y el profesor registra la
 * prueba horas después; quedaba como inasistencia y le salía «te esperábamos
 * hoy»). `citas`: de la más reciente a la más vieja.
 */
export function citaDeLaPrueba(citas: Cita[], fecha: string): Cita | null {
  const deManejo = citas.filter((c) => c.tipo === "prueba_manejo");
  return deManejo.find((c) => citaVigente(c)) ?? deManejo.find((c) => c.estado === "no_asistio" && c.fecha === fecha) ?? null;
}

/**
 * ¿Toca el recordatorio de la víspera de la fase 2? (27-nov-2026). La cita es
 * mañana (hora de Bogotá), ya son las `recordatorioExamenF2Hora`, sigue en pie
 * y no se le ha recordado. Si la citación salió hace menos de 6 horas (la fase 1
 * se registró esa misma tarde), no se repite: el mensaje de la citación es reciente.
 */
export function tocaRecordatorioExamenF2(
  c: Pick<Cita, "tipo" | "fecha" | "estado" | "recordatorio_at"> & { created_at?: string | null },
  ahora: Date,
  a: Pick<AjustesAgenda, "recordatorioExamenF2Activo" | "recordatorioExamenF2Hora">
): boolean {
  if (!a.recordatorioExamenF2Activo || c.tipo !== "examen_f2" || c.recordatorio_at) return false;
  if (!["programada", "confirmada", "pide_otra_fecha"].includes(c.estado)) return false;
  const hoy = fechaBogota(ahora.toISOString());
  if (c.fecha !== sumarDias(hoy, 1)) return false;
  if (horaBogota(ahora) < a.recordatorioExamenF2Hora) return false;
  if (c.created_at && ahora.getTime() - new Date(c.created_at).getTime() < 6 * 3_600_000) return false;
  return true;
}

/** Motivos que permiten cambiar las citas de hoy: algo que no se podía prever. */
export const MOTIVOS_MISMO_DIA = ["enfermedad", "imprevisto"] as const;

/**
 * ¿Puede el profesor cambiar las citas de hoy? (24-nov-2026). Otro día, sí.
 * Hoy, solo si el motivo es un imprevisto (enfermedad o imprevisto, no un
 * permiso ni «otra hora» sin explicar), con la explicación escrita, y con al
 * menos `minutos` antes de la primera cita afectada y de la hora nueva: si no,
 * los aspirantes no alcanzan a enterarse. Devuelve el motivo del rechazo, o
 * null si se puede. PURO.
 */
export function validarCambioMismoDia(
  d: {
    fecha: string;
    hoy: string;
    /** Hora actual en Bogotá, «HH:MM». */
    ahora: string;
    disponible: boolean;
    hora?: string | null;
    motivo?: string | null;
    nota?: string | null;
    /** Horas de las citas de ese día que el cambio mueve. */
    afectadas: string[];
  },
  minutos: number
): string | null {
  if (d.fecha !== d.hoy || !d.afectadas.length) return null;
  const aMin = (h: string) => {
    const [hh, mm] = hhmm(h).split(":").map(Number);
    return hh * 60 + mm;
  };
  const ahora = aMin(d.ahora);
  const nota = String(d.nota ?? "").trim();
  if (!d.disponible && !(MOTIVOS_MISMO_DIA as readonly string[]).includes(String(d.motivo ?? ""))) {
    return "Las citas de hoy solo se pueden cambiar por un imprevisto (enfermedad u otro imprevisto). Un permiso se pide con anticipación.";
  }
  if (nota.length < 10) return "Para cambiar las citas de hoy, escriba qué pasó (el imprevisto) en la nota.";
  const primera = Math.min(...d.afectadas.map(aMin));
  const plazo = (m: number) => (m >= 60 ? `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ""}` : `${m} min`);
  if (primera - ahora < minutos) {
    return `Ya no se puede cambiar: la primera cita de hoy es a las ${hhmm(d.afectadas.find((h) => aMin(h) === primera)!)} y el cambio se hace con al menos ${plazo(minutos)} de anticipación, para avisar a los aspirantes. Comuníquese con Gestión Humana.`;
  }
  if (d.disponible && d.hora && aMin(d.hora) - ahora < minutos) {
    return `La hora nueva debe ser al menos ${plazo(minutos)} después de ahora, para que los aspirantes alcancen a llegar.`;
  }
  return null;
}

/**
 * Día de la siguiente salida de reconocimiento de ruta: el siguiente día hábil
 * después de `desde` en que el profesor no marcó que no puede (lo acompaña él).
 */
export function proximaFechaReconocimiento(desde: string, excepciones: ExcepcionProfesor[] = []): string {
  let d = desde;
  for (let i = 0; i < 60; i++) {
    d = siguienteDiaHabil(d);
    if (!excepciones.some((e) => e.fecha === d && !e.disponible)) return d;
  }
  return siguienteDiaHabil(desde);
}

/** Día en que el profesor no puede (disponible = false) o puede a otra hora (disponible = true y hora). */
export interface ExcepcionProfesor {
  fecha: string;
  disponible: boolean;
  hora: string | null;
  motivo?: string | null;
  nota?: string | null;
}

/** Hora normal de la prueba de manejo ese día (sábado tiene la suya). */
export function horaNormal(fecha: string, a: AjustesAgenda): string {
  return diaIso(fecha) === 6 ? a.citaHoraSabado : a.citaHoraSemana;
}

/**
 * ¿Hay prueba de manejo ese día y a qué hora? null si no es día hábil o si el
 * profesor no puede. Si ese día puede a otra hora, devuelve esa.
 */
export function horaDelDia(fecha: string, a: AjustesAgenda, excepciones: ExcepcionProfesor[] = []): string | null {
  if (!esDiaHabilRecobro(fecha)) return null;
  const ex = excepciones.find((e) => e.fecha === fecha);
  if (ex && !ex.disponible) return null;
  const otra = ex?.hora ? hhmm(ex.hora) : "";
  return HORA_RE.test(otra) ? otra : horaNormal(fecha, a);
}

/**
 * Próxima cita para la prueba de manejo: hoy, si es antes de la hora límite,
 * hay prueba y su hora no ha pasado; si no, el siguiente día con prueba. Salta
 * domingos, festivos y los días en que el profesor no puede.
 */
export function proximaCita(
  ahora: Date,
  a: AjustesAgenda,
  excepciones: ExcepcionProfesor[] = [],
  desdeManana = false,
  /** No antes de ese día (vive lejos o dijo cuándo llega, 15-dic-2026). */
  noAntes: string | null = null
): { fecha: string; hora: string } {
  const hoy = fechaBogota(ahora.toISOString());
  const ya = horaBogota(ahora);
  const minima = noAntes && noAntes > hoy ? noAntes : null;
  if (!desdeManana && !minima) {
    const h = horaDelDia(hoy, a, excepciones);
    if (h && ya < a.citaLimiteMismoDia && ya < h) return { fecha: hoy, hora: h };
  }
  let d = minima ? sumarDias(minima, -1) : hoy;
  // 60 días es de sobra: solo se agota si el profesor está fuera dos meses.
  for (let i = 0; i < 60; i++) {
    d = sumarDias(d, 1);
    const h = horaDelDia(d, a, excepciones);
    if (h) return { fecha: d, hora: h };
  }
  return { fecha: sumarDias(hoy, 1), hora: a.citaHoraSemana };
}

/**
 * Fecha y hora que elige el profesor para la fase 1 de exámenes (27-nov-2026):
 * bien escritas, nunca antes de ahora (hora de Bogotá) y dentro de los próximos
 * `maxDias` días. null si sirven; si no, el motivo para mostrarle.
 */
export function validarFechaElegida(c: { fecha: string; hora: string }, ahora: Date, maxDias = 60): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(c.fecha ?? ""))) return "Elige la fecha.";
  if (!HORA_RE.test(hhmm(c.hora))) return "Elige la hora.";
  const hoy = fechaBogota(ahora.toISOString());
  if (`${c.fecha} ${hhmm(c.hora)}` < `${hoy} ${horaBogota(ahora)}`) return "La fecha y la hora no pueden ser anteriores a este momento.";
  if (c.fecha > sumarDias(hoy, maxDias)) return `Elige una fecha de los próximos ${maxDias} días.`;
  return null;
}

/** El siguiente día hábil (lunes a sábado, sin festivos) después de `fecha`. */
export function siguienteDiaHabil(fecha: string): string {
  let d = fecha;
  do d = sumarDias(d, 1);
  while (!esDiaHabilRecobro(d));
  return d;
}

/** Municipios desde los que se viene y se vuelve el mismo día: se citan como quien vive en la ciudad. */
const CERCA = ["malambo", "galapa", "puerto colombia", "sabanagrande", "santo tomas", "palmar de varela", "baranoa", "polonuevo", "tubara", "juan de acosta", "ponedera", "sabanalarga", "sitio nuevo", "sitionuevo"];
/** Días que se le dan a quien viene de lejos y no dijo cuándo llega. */
export const DIAS_DESDE_LEJOS = 3;
/** Más lejos que esto no se le propone todavía una fecha: se espera a que se acerque. */
export const DIAS_PROPUESTA_LEJOS = 45;
const NUMEROS: Record<string, number> = { un: 1, una: 1, dos: 2, tres: 3, cuatro: 4, cinco: 5, seis: 6, siete: 7, ocho: 8, diez: 10, quince: 15, veinte: 20, treinta: 30 };

/** «Cualquier día», «cuando ustedes digan»: viene cuando se le cite. No «cuando me salga el trabajo». */
const CUANDO_DIGAN_RE = /\b(cualquier (dia|fecha|momento)|cuando (ustedes|usted|tu|me) (quieran?|digan?|digas|citen?|avisen?|llamen?|indiquen?)|a la fecha que|(el|la) (dia|fecha) que (me|ustedes|usted|tu)|lo (antes|mas pronto) posible|de una|de inmediato|inmediat[oa](mente)?|disponibilidad inmediata)\b/;

/** El día que dijo que llega (AAAA-MM-DD), «ya» si ya está, «cuando_digan» si viene cuando se le cite, o null si no se entiende. */
export function fechaDeLlegada(texto: string | null | undefined, hoy: string): string | "ya" | "cuando_digan" | null {
  const t = normalizar(texto ?? "");
  if (!t) return null;
  if (/\bya (estoy|vivo|llegue|me mude|me traslade|ando|me encuentro)\b|\b(estoy|vivo) (aqui|aca|ya) (en|mismo)\b/.test(t)) return "ya";
  const existe = (anio: number, mes: number, dia: number) => {
    const f = `${anio}-${String(mes).padStart(2, "0")}-${String(dia).padStart(2, "0")}`;
    return dia >= 1 && dia <= 31 && new Date(`${f}T12:00:00Z`).getUTCDate() === dia ? f : null;
  };
  const anioHoy = Number(hoy.slice(0, 4));
  const mesHoy = Number(hoy.slice(5, 7));
  /** El año que deja la fecha más cerca de hoy; hasta cuatro meses atrás cuenta como que ya pasó. */
  const enMes = (mes: number, dia: number) => {
    const deEste = existe(anioHoy, mes, dia);
    return deEste && deEste >= sumarDias(hoy, -120) ? deEste : existe(anioHoy + 1, mes, dia);
  };
  const conDia = /\b(\d{1,2})o? (?:del? (?:mes de )?)?([a-z]+)\b/g;
  for (const m of t.matchAll(conDia)) {
    const mes = m[2] === "setiembre" ? 8 : MESES.indexOf(m[2]);
    if (mes < 0) continue;
    const f = enMes(mes + 1, Number(m[1]));
    return !f ? null : f <= hoy ? "ya" : f;
  }
  const dentroDe = /\b(?:en |dentro de )?(?:unos |unas |como )?(\d{1,2}|un|una|dos|tres|cuatro|cinco|seis|siete|ocho|diez|quince|veinte|treinta) (dias?|semanas?|mes|meses)\b/.exec(t);
  if (dentroDe && !/\bhace\b/.test(t)) {
    const n = NUMEROS[dentroDe[1]] ?? Number(dentroDe[1]);
    return sumarDias(hoy, dentroDe[2].startsWith("semana") ? n * 7 : dentroDe[2].startsWith("mes") ? n * 30 : n);
  }
  const lunes = sumarDias(hoy, 8 - diaIso(hoy));
  if (/\b(proxima|otra|siguiente) semana\b|\bsemana (que viene|entrante|siguiente)\b/.test(t)) return lunes;
  if (/\bpasado manana\b/.test(t)) return sumarDias(hoy, 2);
  if (/\b(manana mismo|(?:para|desde|a partir de|llego|viajo|salgo|estaria|estare) manana)\b|^manana$/.test(t)) return sumarDias(hoy, 1);
  if (/\bhoy( mismo)?\b/.test(t)) return sumarDias(hoy, 1);
  // «El viernes»: el que sigue (16-dic-2026).
  const dia = DIAS.findIndex((x) => new RegExp(`\\b${normalizar(x)}\\b`).test(t));
  if (dia >= 0) return sumarDias(hoy, (dia - (diaIso(hoy) % 7) + 7) % 7 || 7);
  // «El 15», «desde el 5»: el próximo día con ese número.
  const suelto = /\b(?:el|al|del) (?:dia )?(\d{1,2})\b(?! ?(?:de|del|a|am|pm|:|horas?)\b)/.exec(t);
  if (suelto) {
    for (let i = 0; i <= 2; i++) {
      const f = existe(anioHoy + Math.floor((mesHoy - 1 + i) / 12), ((mesHoy - 1 + i) % 12) + 1, Number(suelto[1]));
      if (f && f > hoy) return f;
    }
  }
  const mes = MESES.findIndex((m) => new RegExp(`\\b${m}\\b`).test(t));
  if (mes >= 0 && mes + 1 !== mesHoy) {
    const f = enMes(mes + 1, /\b(mediados|mitad)\b/.test(t) ? 15 : /\b(finales|fin|final)\b/.test(t) ? 25 : 1);
    if (f) return f <= hoy ? "ya" : f;
  }
  if (/\b(mediados|mitad) de(l)? mes\b/.test(t)) return hoy.slice(8) < "15" ? `${hoy.slice(0, 7)}-15` : null;
  if (/\b(proximo|otro) mes\b|\bmes (que viene|entrante)\b/.test(t)) return existe(mesHoy === 12 ? anioHoy + 1 : anioHoy, (mesHoy % 12) + 1, 1);
  if (CUANDO_DIGAN_RE.test(t)) return "cuando_digan";
  return null;
}

/**
 * Lo que se guarda en `llegada_ciudad` (28-dic-2026): «en 15 días» queda como «en
 * 15 días (hacia el 12 de enero)». Sin la fecha, leído una semana después corría una semana más.
 */
export function llegadaConFecha(texto: string, hoy: string): string {
  const f = fechaDeLlegada(texto, hoy);
  if (!f || f === "ya" || f === "cuando_digan" || new RegExp(`\\b\\d{1,2}o? (?:del? )?(?:${MESES.join("|")})\\b`).test(normalizar(texto))) return texto;
  return `${texto} (hacia el ${Number(f.slice(8))} de ${MESES[Number(f.slice(5, 7)) - 1]})`;
}

export type LlegadaLejos = { estado: "no_aplica" | "ya" | "cuando_digan" | "no_se_sabe" } | { estado: "fecha"; fecha: string };

/** ¿Se sabe cuándo llega quien vive lejos? «no_aplica»: vive en la ciudad o en un municipio vecino. */
export function llegadaLejos(p: { viveFuera: boolean; ciudad: string | null | undefined; llegada: string | null | undefined }, hoy: string): LlegadaLejos {
  if (!p.viveFuera) return { estado: "no_aplica" };
  const f = fechaDeLlegada(p.llegada, hoy);
  if (f === "ya" || f === "cuando_digan") return { estado: f };
  if (f) return { estado: "fecha", fecha: f };
  const ciudad = normalizar(p.ciudad ?? "");
  return { estado: CERCA.some((c) => ciudad.includes(c)) ? "no_aplica" : "no_se_sabe" };
}

/**
 * Desde qué día se puede citar a quien vive fuera (15-dic-2026): se le proponía
 * el día siguiente a quien escribía desde Cundinamarca, decía que sí y no
 * alcanzaba a llegar. Vale lo que dijo («el 20 de diciembre», «la próxima
 * semana», «en 15 días»); si no se entiende, `DIAS_DESDE_LEJOS` días. null: sin límite.
 */
export function noCitarAntesDe(p: { viveFuera: boolean; ciudad: string | null | undefined; llegada: string | null | undefined }, hoy: string): string | null {
  const l = llegadaLejos(p, hoy);
  if (l.estado === "no_aplica" || l.estado === "ya") return null;
  return l.estado === "fecha" && l.fecha <= sumarDias(hoy, DIAS_PROPUESTA_LEJOS) ? l.fecha : sumarDias(hoy, DIAS_DESDE_LEJOS);
}

/**
 * Qué hacer con quien vive lejos y ya está listo para citar (28-dic-2026: de 26
 * citados que viven lejos llegaron pocos). `preguntas`: cuándo se le preguntó, de la más nueva.
 *  - proponer: se sabe cuándo llega y está cerca, o la opción está apagada;
 *  - esperar: dijo una fecha lejana, o hace poco se le preguntó;
 *  - preguntar: no se sabe y ya toca; - llamar: no contestó ninguna.
 */
export function pasoLlegada(
  l: LlegadaLejos,
  preguntas: readonly string[],
  a: Pick<AjustesAgenda, "lejosEsperaLlegada" | "lejosPreguntarDias" | "lejosPreguntarVeces">,
  ahora: Date
): "proponer" | "esperar" | "preguntar" | "llamar" {
  if (!a.lejosEsperaLlegada || l.estado === "no_aplica" || l.estado === "ya" || l.estado === "cuando_digan") return "proponer";
  if (l.estado === "fecha") return l.fecha <= sumarDias(fechaBogota(ahora.toISOString()), DIAS_PROPUESTA_LEJOS) ? "proponer" : "esperar";
  if (!preguntas.length) return "preguntar";
  if (ahora.getTime() - Date.parse(preguntas[0]) < a.lejosPreguntarDias * 86_400_000) return "esperar";
  return preguntas.length < a.lejosPreguntarVeces ? "preguntar" : "llamar";
}

/** ¿Lo que escribió dice cuándo llega? Solo mensajes claros: «mañana te aviso» o una pregunta no cuentan. */
export function respondeLlegada(texto: string | null | undefined, hoy: string): ReturnType<typeof fechaDeLlegada> {
  const t = normalizar(texto ?? "");
  if (!t || t.length > 220 || /\?/.test(texto ?? "")) return null;
  if (/\b(aviso|avisare|confirmo|confirmare|escribo|escribire|llamo|llamare|digo|dire|cuento|contare)\b/.test(t)) return null;
  if (/\b(no se|no estoy segur[oa]|todavia no|aun no|no puedo|no voy|no me traslado|no sabria|no tengo (fecha|claro))\b/.test(t)) return null;
  return fechaDeLlegada(texto, hoy);
}

const DIAS = ["domingo", "lunes", "martes", "miércoles", "jueves", "viernes", "sábado"];
const MESES = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];

/** «2026-11-19» → «jueves 19 de noviembre». */
export function fechaEnTexto(fecha: string): string {
  const [, m, d] = fecha.split("-").map(Number);
  return `${DIAS[diaIso(fecha) % 7]} ${d} de ${MESES[m - 1]}`;
}

/** «13:00» → «1:00 p. m.». */
export function horaEnTexto(hora: string): string {
  const [h, m] = hhmm(hora).split(":").map(Number);
  if (!Number.isFinite(h) || !Number.isFinite(m)) return hhmm(hora);
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}:${String(m).padStart(2, "0")} ${h < 12 ? "a. m." : "p. m."}`;
}

/** Minutos desde la medianoche de una hora HH:MM. */
const minutos = (hora: string) => {
  const [h, m] = hhmm(hora).split(":").map(Number);
  return h * 60 + m;
};

export type AccionAgenda = "recordatorio" | "alerta_no_confirmo" | "inasistencia" | null;

/**
 * Qué toca hacer ahora con una cita de hoy (el cron lo revisa cada 15 min):
 * - a la hora + tolerancia, sin llegada registrada → no asistió;
 * - desde la hora de la alerta, sin confirmar → llamar;
 * - desde la hora del recordatorio → recordatorio (una vez).
 * Una cita de otro día, o que ya no está vigente, no hace nada.
 */
export function accionAgenda(c: Cita, ahora: Date, a: AjustesAgenda): AccionAgenda {
  if (!TIPOS_CON_SEGUIMIENTO.includes(c.tipo) || !citaVigente(c)) return null;
  const hoy = fechaBogota(ahora.toISOString());
  if (c.fecha !== hoy) return null;
  const ya = horaBogota(ahora);
  if (!c.inasistencia_at && !c.llego_at && minutos(ya) >= minutos(c.hora) + a.toleranciaInasistenciaMinutos) return "inasistencia";
  // Ya pasó la hora: ni recordatorio ni alerta (se le espera hasta la tolerancia).
  if (ya >= hhmm(c.hora)) return null;
  if (!c.alerta_at && c.estado === "programada" && ya >= a.alertaNoConfirmoHora) return "alerta_no_confirmo";
  // Avisó que no puede ese día: no se le dice «te esperamos hoy» (15-dic-2026).
  if (!c.recordatorio_at && c.estado !== "pide_otra_fecha" && ya >= a.recordatorioCitaHora) return "recordatorio";
  return null;
}

/** Margen antes de que termine el horario de los mensajes: si la cita fue tarde, el aviso sale a esa hora. */
const MARGEN_FIN_HORARIO_MIN = 30;

/**
 * Hora («HH:MM») en que le sale solo el aviso para reprogramar a quien no
 * asistió: la de la cita más la espera, sin pasarse del horario de los
 * mensajes (el aviso dice «hoy»: no puede quedar para mañana).
 */
export function horaAvisoInasistencia(hora: string, a: AjustesAgenda, finHorario = "20:00"): string {
  const cita = minutos(hora);
  const tope = minutos(finHorario) - MARGEN_FIN_HORARIO_MIN;
  const m = Math.max(cita + a.toleranciaInasistenciaMinutos, Math.min(cita + a.avisoInasistenciaMinutos, tope));
  return `${String(Math.floor(Math.min(m, 1439) / 60)).padStart(2, "0")}:${String(Math.min(m, 1439) % 60).padStart(2, "0")}`;
}

/** ¿Ya toca avisarle a quien no asistió? Solo el mismo día y una vez. */
export function tocaAvisoInasistencia(c: Cita, ahora: Date, a: AjustesAgenda, finHorario?: string): boolean {
  if (!TIPOS_CON_SEGUIMIENTO.includes(c.tipo) || c.estado !== "no_asistio" || c.aviso_inasistencia_at) return false;
  return c.fecha === fechaBogota(ahora.toISOString()) && horaBogota(ahora) >= horaAvisoInasistencia(c.hora, a, finHorario);
}

const normalizar = (t: string) =>
  t
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9ñ ]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();

export type RespuestaCita = "confirma" | "pide_otra_fecha" | "no_interesa" | null;

/**
 * Lee la respuesta del aspirante a la citación, al recordatorio o al aviso de
 * inasistencia. Los botones de las plantillas llegan como texto («Sí, voy»,
 * «Necesito otra fecha», «Sí, reprogramar», «Ya no me interesa»). Solo
 * respuestas cortas y claras: lo demás lo atiende el asistente o una persona.
 */
export function interpretarRespuestaCita(texto: string): RespuestaCita {
  const t = normalizar(texto);
  // «Por favor anular la cita, no pude salir por el transporte» (15-dic-2026): aunque sea largo, no viene ese día.
  if (pideAnularCita(t)) return /\b(no me interesa|ya no quiero|no (quiero|voy a) seguir|desisto)\b/.test(t) ? "no_interesa" : "pide_otra_fecha";
  if (!t || t.split(" ").length > 8) return null;
  if (/\b(ya no me interesa|no me interesa|no estoy interesad[oa]|ya no quiero|no voy a ir|no ire|desisto)\b/.test(t)) return "no_interesa";
  if (/\b(otra fecha|otro dia|reprogram\w*|no puedo (ir|asistir|ese dia|hoy|manana)|no alcanzo|cambiar la (fecha|cita|hora))\b/.test(t)) return "pide_otra_fecha";
  if (/^(si|sii+|claro|listo|ok|okay|dale|confirmo|confirmado|de acuerdo|ahi estare|alla estare|si voy|si señor|si señora|si claro|si confirmo|si asisto|si asistire|voy|asistire|alli estare)\b/.test(t)) {
    return "confirma";
  }
  if (diceNosVemos(t)) return "confirma";
  return null;
}

/** Lo que puede acompañar a «nos vemos» sin cambiarle el sentido: saludos, el día y la hora. */
const JUNTO_A_NOS_VEMOS = new Set(
  ("si claro listo ok okay dale bueno bien vale perfecto entonces pues gracias muchas senor senora senorita manana hoy alla ahi alli el la las a al de del dia una p m am pm tarde dios mediante quiere primero favor").split(" ")
);

/**
 * «Mañana nos vemos», «Listo, nos vemos el miércoles»: viene (16-dic-2026: se quedó sin
 * cita uno que escribió «Mañana nos vems»). Cualquier otra palabra («nos vemos en enero»,
 * «nos vemos luego») lo deja sin leer: lo atiende el asistente.
 */
function diceNosVemos(t: string): boolean {
  if (!/\bnos (vemos|vems|vemo|vemoss|bemos)\b/.test(t)) return false;
  const dias = DIAS.map(normalizar);
  return t
    .replace(/\bnos (vemos|vems|vemo|vemoss|bemos)\b/, " ")
    .split(" ")
    .filter(Boolean)
    .every((w) => JUNTO_A_NOS_VEMOS.has(w) || dias.includes(w) || MESES.includes(w) || /^\d{1,2}$/.test(w));
}

/** Pide anular la cita. No cuenta una pregunta ni «no me cancelen la cita». */
function pideAnularCita(t: string): boolean {
  if (t.split(" ").length > 40 || /\bno (me |la |se |vayan a |quiero )*(anul|cancel)/.test(t) || /^(si |y si |puedo |se puede |que pasa )/.test(t)) return false;
  return /\b(anul|cancel)\w*\b.{0,20}\b(cita|prueba|citacion)\b/.test(t);
}

/** Días y meses que también son nombres o apellidos, cuando no los acompaña nada que los haga fecha: «Hola, Julio». */
const TAMBIEN_NOMBRE = /(?<!\b(?:en|de|a|para|hasta|desde|este|proximo|mes|el|del|y|o) )\b(?:julio|abril|mayo|domingo)\b(?! \d)/g;

/**
 * Días y meses nombrados en un texto ya normalizado que no son los de `fecha`.
 * `nuestro`: el mensaje es de la empresa y puede llamarlo por su nombre (16-dic-2026: a
 * «Hola, Julio. ¿Puedes venir el jueves 10 de diciembre?» el «sí» quedaba en duda por «julio»).
 */
function nombraOtroDia(texto: string, fecha: string, nuestro = false): boolean {
  const t = nuestro ? texto.replace(TAMBIEN_NOMBRE, " ") : texto;
  const [, mes, dia] = fecha.split("-").map(Number);
  const suyo = DIAS[diaIso(fecha) % 7];
  if (DIAS.some((d) => d !== suyo && new RegExp(`\\b${normalizar(d)}\\b`).test(t))) return true;
  if (MESES.some((m, i) => i + 1 !== mes && new RegExp(`\\b${m}\\b`).test(t))) return true;
  return [...t.matchAll(/\b(\d{1,2}) de ([a-z]+)\b/g)].some((x) => MESES.includes(x[2]) && Number(x[1]) !== dia)
    || [...t.matchAll(/\bel (\d{1,2})\b/g)].some((x) => Number(x[1]) !== dia);
}

/**
 * El día que nombra con «hoy» o «mañana», o el día de la semana de la cita: true si es el de
 * `fecha`, false si es otro, null si no nombra ninguno. «Mañana en la mañana» es mañana;
 * «en la mañana» sola es la hora.
 */
function nombraSuDia(t: string, fecha: string, hoy: string): boolean | null {
  const manana = new Date(Date.parse(`${hoy}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
  const sinHora = t.replace(/\b(en|por|de) la manana\b/g, " ");
  if (/\bpasado manana\b/.test(sinHora)) return false;
  if (/\bmanana\b/.test(sinHora)) return fecha === manana;
  if (/\bhoy\b/.test(sinHora)) return fecha === hoy;
  return new RegExp(`\\b${normalizar(DIAS[diaIso(fecha) % 7])}\\b`).test(sinHora) ? true : null;
}

/**
 * De qué habla el último mensaje que le enviamos antes de su respuesta:
 * - «persona»: le dijimos que una persona le escribirá;
 * - «otra_fecha»: nombra un día distinto del de la cita (el que le ofreció el asistente);
 * - «cita»: nombra el día de la cita;
 * - «otro»: no nombra ninguno.
 */
export type ReferenciaRespuesta = "persona" | "otra_fecha" | "cita" | "otro";

export function referenciaDeMensaje(anterior: string, fecha: string): ReferenciaRespuesta {
  const t = normalizar(anterior);
  if (/\b(una persona|gestion humana|un asesor|una asesora|alguien|un companero|una companera)\b.{0,60}\b(te|le|se) (escrib|contact|llam|comunic)\w*/.test(t)) return "persona";
  if (nombraOtroDia(t, fecha, true)) return "otra_fecha";
  const [, mes, dia] = fecha.split("-").map(Number);
  return new RegExp(`\\b${dia} de ${MESES[mes - 1]}\\b|\\b${normalizar(DIAS[diaIso(fecha) % 7])}\\b`).test(t) ? "cita" : "otro";
}

/** ¿La última pregunta del mensaje es si puede venir? null: el mensaje no pregunta nada. */
function preguntaSiViene(anterior: string): boolean | null {
  const ultima = anterior.match(/[^¿?]*\?/g)?.at(-1);
  if (!ultima) return null;
  const t = normalizar(ultima);
  if (/\bpor que\b/.test(t)) return false;
  return /\b(pued\w*|podria\w*|podras|vien\w*|venir|vendr\w*|confirma\w*|asist\w*|ir|sirve|queda bien|te parece|de acuerdo)\b/.test(t);
}

/**
 * La respuesta del aspirante a la cita, mirando a qué mensaje responde
 * (caso del 11-dic-2026: dijo «No» al sábado 12, el asistente le ofreció el
 * lunes 14, contestó «Si» y salió la citación del sábado; después le dijimos
 * que una persona le escribiría y su «Ok» confirmó el sábado).
 *
 * Un «sí» solo confirma `fecha` si el mensaje anterior habla de esa fecha. Si
 * habla de otra, o no es claro, `enDuda`: lo atiende el asistente, que sabe qué
 * día ofreció, o una persona si el asistente está pausado. Un «no» suelto solo
 * cuenta si le preguntamos si podía venir ese día.
 *
 * Si él mismo nombra el día de la cita («mañana nos vemos», 16-dic-2026), vale aunque el
 * mensaje anterior fuera un saludo; si nombra otro («mañana» y la cita no es mañana), en duda.
 *
 * `estado`: el de la cita guardada, o «propuesta» si todavía no se guarda. `hoy`: AAAA-MM-DD en Bogotá.
 */
export function leerRespuestaCita(
  texto: string,
  p: { fecha: string; anterior: string | null; estado: EstadoCita | "propuesta"; hoy?: string }
): { respuesta: RespuestaCita; enDuda: boolean } {
  const r = interpretarRespuestaCita(texto);
  const anterior = p.anterior?.trim();
  const si = (respuesta: RespuestaCita) => ({ respuesta, enDuda: false });
  if (r === "no_interesa" || r === "pide_otra_fecha") return si(r);
  const t = normalizar(texto);
  const ref = anterior ? referenciaDeMensaje(anterior, p.fecha) : null;

  if (r === "confirma") {
    const duda = { respuesta: null, enDuda: true };
    // «Sí, pero el lunes», «listo, en enero»: acepta otro día, no este.
    const suDia = nombraSuDia(t, p.fecha, p.hoy ?? fechaBogota(new Date().toISOString()));
    if (nombraOtroDia(t, p.fecha) || suDia === false) return duda;
    if (!ref) return si(r);
    if (ref === "otra_fecha") return duda;
    if (ref === "otro" && suDia) return si(r);
    if (ref === "cita" && preguntaSiViene(anterior!) !== false) return si(r);
    if (p.estado === "propuesta") return duda;
    // Con la cita guardada, el recordatorio («te esperamos hoy») no nombra el día: sigue valiendo.
    const explicita = /^(si )*(voy|confirmo|confirmado|asisto|asistire|ahi estare|alla estare|alli estare)\b/.test(t) && !/\b(pendiente|atent[oa])\b/.test(t);
    if (ref === "persona") return explicita && p.estado !== "pide_otra_fecha" ? si(r) : duda;
    return explicita || p.estado !== "pide_otra_fecha" ? si(r) : duda;
  }

  if (ref !== "cita" || !t || t.split(" ").length > 12) return si(null);
  if (/\b(no me (sirve|queda|es posible|da tiempo)|no (es|esta) muy pronto|(muy|demasiado) pronto|ese dia no|no puedo|no podria|no podre|no voy a poder|no creo que pueda|no tengo como ir)\b/.test(t)) return si("pide_otra_fecha");
  if (/^no( no)*( señora?)?$/.test(t) && preguntaSiViene(anterior!)) return si("pide_otra_fecha");
  return si(null);
}

/** Reprogramaciones pedidas por el aspirante (las de la empresa no cuentan). */
export function reprogramacionesDe(citas: Pick<Cita, "tipo" | "estado" | "reprogramada_por">[], tipo: TipoCita = "prueba_manejo"): number {
  return citas.filter((c) => c.tipo === tipo && c.estado === "reprogramada" && c.reprogramada_por !== "empresa").length;
}

/** ¿Ya gastó las reprogramaciones permitidas? (se propone el cierre por desistimiento; lo confirma una persona) */
export function superaReprogramaciones(citas: Pick<Cita, "tipo" | "estado" | "reprogramada_por">[], a: AjustesAgenda, tipo: TipoCita = "prueba_manejo"): boolean {
  return reprogramacionesDe(citas, tipo) > a.reprogramacionesMax;
}

/**
 * Citas de ese día que ya no caben con la excepción del profesor. Prueba de
 * manejo: todas las vigentes si no puede; las de otra hora si cambió la hora.
 * Reconocimiento de ruta (lo acompaña el profesor, a su propia hora): solo si
 * ese día no puede.
 */
export function citasAfectadas<T extends Pick<Cita, "tipo" | "estado" | "fecha" | "hora">>(citas: T[], ex: ExcepcionProfesor): T[] {
  return citas.filter((c) => {
    // El reconocimiento de ruta ya no depende del profesor (24-nov-2026): solo la prueba de manejo.
    if (c.tipo !== "prueba_manejo" || c.fecha !== ex.fecha || !citaVigente(c)) return false;
    if (!ex.disponible) return true;
    return c.tipo === "prueba_manejo" && Boolean(ex.hora) && hhmm(c.hora) !== hhmm(ex.hora);
  });
}

/** Rutas ya aprendidas (con al menos una salida «aprendida»), sin repetir. */
export function rutasAprendidas(salidas: { ruta: string; resultado: string }[]): string[] {
  return [...new Set(salidas.filter((s) => s.resultado === "aprendida").map((s) => s.ruta))];
}
