/**
 * Automáticos de la agenda (entrega 2, D2–D4 y E2). Los corre el cron de
 * seguimiento cada 15 minutos; la decisión de qué toca está en agenda.ts
 * (accionAgenda, pura y con pruebas). Cada paso se reserva con un UPDATE
 * condicional: dos corridas a la vez no lo repiten.
 *
 *  - 8:00  recordatorio de la cita a los citados de hoy;
 *  - 11:00 quien no ha confirmado queda para llamar (chat marcado para una persona);
 *  - hora + tolerancia sin llegada: «No asistió» (reversible);
 *  - unas horas después, el mismo día: el aviso para reprogramar a quien no asistió, si
 *    nadie corrigió la llegada (15-dic-2026; antes quedaba como borrador y casi nunca salía);
 *  Lo mismo con las salidas de reconocimiento de ruta (21-nov-2026), con sus mensajes;
 *  - 7:30  recordatorio de escuela a quien siga en escuela (una vez por día);
 *  - cita propuesta sin confirmar (reglas en ./plan-propuesta, 16-dic-2026): la que no salió se vuelve a
 *    intentar, la que no contesta se le recuerda y, si pasó la fecha, se le propone la siguiente;
 *    la que no se alcanzó a proponer de noche sale al empezar el horario;
 *  - 9:00 (ajuste) desde el día siguiente, otra fecha para quien no asistió o pidió cambio
 *    (reglas en ./otra-fecha, 28-dic-2026); si no contesta, a «Por llamar»;
 *  - 18:00 (ajuste) recordatorio de la prueba de manejo a los citados de mañana (28-dic-2026);
 *  - 18:00 (ajuste) recordatorio de la fase 2 de exámenes a los citados de mañana: va en ayunas (27-nov-2026).
 *
 * Nunca toca candidatos del chat de prueba. Si el profesor marcó que hoy no
 * puede (o cambió la hora) y la cita no se ha reprogramado, no se le recuerda
 * ni se le marca inasistencia: la agenda la muestra para reprogramar.
 */
import { createAdminClient } from "@/lib/supabase/admin";
import { ACTOR_SISTEMA, registrarEvento } from "@/lib/contratacion/servidor";
import { enHorario, horaBogota } from "@/lib/comunicaciones/seguimiento";
import { leerConfigSeguimiento } from "@/lib/comunicaciones/seguimiento-ejecutar";
import { fechaBogota } from "@/lib/tesoreria/recobros";
import { sumarDias } from "@/lib/tesoreria/calendario-pago";
import { TIPOS_CON_SEGUIMIENTO, tocaRecordatorioExamenF2, tocaRecordatorioVispera, accionAgenda, citasAfectadas, fechaEnTexto, horaEnTexto, hhmm, horaDelDia, leerRespuestaCita, reprogramacionesDe, citaVigente, tocaAvisoInasistencia, type AjustesAgenda, type Cita } from "./agenda";
import {
  CLAVE_INASISTENCIA,
  CLAVE_RECORDATORIO,
  CLAVE_VISPERA,
  aceptarOferta,
  avisarProceso,
  avisoInasistenciaAutomatico,
  cancelarCita,
  citarAutomaticamente,
  citasDeProceso,
  confirmarCita,
  conversacionDeProceso,
  fechaParaOfrecer,
  leerAjustesAgenda,
  leerDisponibilidad,
  marcarNoAsistio,
  pedirOtraFecha,
  propuestaConPlan,
  propuestaPendiente,
  repetirPropuesta,
  responderPropuestaConCitacion,
} from "./agenda-servidor";
import { diceQueNoSigue } from "./a-quien-escribir";
import { DIAS_PROPUESTAS } from "./plan-propuesta";
import { DIAS_PRIMERA_OFERTA, OFERTA_POR_LLAMAR, pasoOtraFecha } from "./otra-fecha";
import { crearLlamada } from "./por-llamar-servidor";
import { procesosEnEspera } from "./volver-a-contactar-servidor";
import type { DatosPrefiltro } from "./extraccion";
import { ultimosTextos } from "@/lib/comunicaciones/ultimos-textos";

export interface ResultadoAgendaCron {
  recordatorios: number;
  /** Recordatorios de la prueba de manejo la tarde anterior. */
  recordatoriosVispera?: number;
  /** Recordatorios de la víspera de la fase 2 de exámenes. */
  recordatoriosExamen?: number;
  alertas: number;
  inasistencias: number;
  /** Avisos para reprogramar enviados a quienes no asistieron hoy. */
  avisosInasistencia?: number;
  escuela: number;
  /** Citas de hoy que esperan reprogramación porque el profesor no puede. */
  porReprogramar: number;
  /** A cuántos se les ofreció otra fecha y cuántos pasaron a «Por llamar» (28-dic-2026). */
  otraFecha?: { ofrecidas: number; porLlamar: number };
  /** Citas propuestas que el aspirante no confirmó: el chat queda para llamarlo. */
  propuestasSinRespuesta?: number;
  /** Propuestas que salieron de nuevo: no habían salido o no las confirmó (15-dic-2026). */
  propuestasRepetidas?: number;
  /** De esas, a cuántos se les propuso otra fecha (16-dic-2026). */
  propuestasNuevaFecha?: number;
  /** Listos para citar a los que todavía no se les había propuesto fecha (quedaron listos de noche). */
  propuestasNuevas?: number;
  omitida?: string;
}

type FilaCita = Cita & { procesos_contratacion: { id: string; nombre: string | null; celular: string | null; origen: string | null } | { id: string; nombre: string | null; celular: string | null; origen: string | null }[] | null };
const uno = <T>(v: T | T[] | null): T | null => (Array.isArray(v) ? (v[0] ?? null) : v);

/** Horas que se le dan para confirmar la cita propuesta antes de dejar el chat para llamarlo. */
const HORAS_PROPUESTA_SIN_RESPUESTA = 4;

/**
 * `soloProcesos` (simulador del cron en el chat de prueba, 27-nov-2026): solo
 * esos procesos, incluidos los del chat de prueba (a ellos no les sale nada).
 * Sin la opción, el cron de siempre: sin candidatos del chat de prueba.
 */
export async function ejecutarAgenda(ahora: Date = new Date(), opciones: { soloProcesos?: string[] } = {}): Promise<ResultadoAgendaCron> {
  const r: ResultadoAgendaCron = { recordatorios: 0, alertas: 0, inasistencias: 0, escuela: 0, porReprogramar: 0 };
  const db = createAdminClient();
  const hoy = fechaBogota(ahora.toISOString());
  const solo = opciones.soloProcesos;
  let consultaCitas = db
    .from("seleccion_citas")
    .select("*, procesos_contratacion!inner(id, nombre, celular, origen, estado)")
    .eq("fecha", hoy)
    .in("tipo", [...TIPOS_CON_SEGUIMIENTO])
    .in("estado", ["programada", "confirmada", "pide_otra_fecha"]);
  if (solo) consultaCitas = consultaCitas.in("proceso_id", solo.length ? solo : ["00000000-0000-0000-0000-000000000000"]);
  const { data, error } = await consultaCitas;
  // Sin la migración de la entrega 2 no hay agenda.
  if (error) return { ...r, omitida: `consulta: ${error.message}` };

  const [a, excepciones, seguimiento] = await Promise.all([leerAjustesAgenda(), leerDisponibilidad(hoy, hoy), leerConfigSeguimiento().catch(() => null)]);
  // NF8 (25-nov-2026): los mensajes automáticos de la agenda (recordatorio de la cita y de la
  // escuela) solo salen dentro del horario permitido de los mensajes de WhatsApp; fuera de él
  // esperan a la siguiente corrida dentro del horario. La alerta para llamar y el «No asistió»
  // no le escriben al aspirante (el aviso sale después, en el horario), así que no dependen de él.
  const enHora = seguimiento ? enHorario(ahora, seguimiento.config.horaDesde, seguimiento.config.horaHasta) : true;
  // Ni candidatos del chat de prueba ni procesos ya cerrados o contratados.
  const citas = ((data ?? []) as FilaCita[]).filter((c) => {
    const p = uno(c.procesos_contratacion) as { origen?: string | null; estado?: string } | null;
    return (solo ? true : p?.origen !== "chat_prueba") && p?.estado !== "cierre" && p?.estado !== "contratado";
  });
  const ex = excepciones[0] ?? null;
  const sinCupo = new Set((ex ? citasAfectadas(citas, ex) : []).map((c) => c.id));
  r.porReprogramar = sinCupo.size;

  for (const c of citas) {
    if (sinCupo.has(c.id)) continue;
    const accion = accionAgenda(c, ahora, a);
    if (!accion) continue;
    const p = uno(c.procesos_contratacion);
    if (!p) continue;

    if (accion === "inasistencia") {
      // marcarNoAsistio solo cambia la cita si sigue en pie (reserva incluida).
      const m = await marcarNoAsistio(c.id, ACTOR_SISTEMA);
      if (m.ok) r.inasistencias++;
      continue;
    }

    if (accion === "recordatorio" && !enHora) continue;
    const columna = accion === "recordatorio" ? "recordatorio_at" : "alerta_at";
    const { data: tomada } = await db
      .from("seleccion_citas")
      .update({ [columna]: ahora.toISOString() })
      .eq("id", c.id)
      .is(columna, null)
      .in("estado", ["programada", "confirmada", "pide_otra_fecha"])
      .select("id");
    if (!tomada?.length) continue;

    if (accion === "recordatorio") {
      const { envio } = await avisarProceso(p.id, CLAVE_RECORDATORIO[c.tipo] ?? "recordatorio_cita", { fecha: c.fecha, hora: c.hora });
      await registrarEvento(p.id, { tipo: "cita", detalle: { accion: "recordatorio", tipo: c.tipo, fecha: c.fecha, hora: hhmm(c.hora), envio } }, ACTOR_SISTEMA);
      // Sin plantilla aprobada (o sin la dirección): se suelta para reintentar cuando se pueda enviar.
      if (envio === "sin_plantilla" || envio === "falta_dato") await db.from("seleccion_citas").update({ recordatorio_at: null }).eq("id", c.id);
      else r.recordatorios++;
      continue;
    }

    // No ha confirmado: el chat queda para una persona y la agenda muestra «Llamar».
    const conv = await conversacionDeProceso({ id: p.id, celular: p.celular, origen: p.origen, nombre: p.nombre });
    if (conv) await db.from("wa_conversaciones").update({ requiere_humano: true }).eq("id", conv.id);
    await registrarEvento(p.id, { tipo: "cita", detalle: { accion: "alerta_no_confirmo", tipo: c.tipo, fecha: c.fecha, hora: hhmm(c.hora) } }, ACTOR_SISTEMA);
    await crearLlamada({ procesoId: p.id, conversacionId: conv?.id, motivo: "no_confirmo", detalle: `${c.tipo === "reconocimiento" ? "Reconocimiento de ruta" : "Prueba de manejo"}, hoy a las ${horaEnTexto(c.hora)}` });
    r.alertas++;
  }

  // A quien no asistió hoy se le escribe para reprogramar (15-dic-2026). En el chat de prueba el texto ya se mostró al marcarlo.
  if (enHora && !solo) r.avisosInasistencia = await avisarInasistencias(ahora, hoy, a, seguimiento?.config.horaHasta);

  // A quienes Gestión Humana les puso «Volver a contactar el…» no se les insiste.
  const enEspera = await procesosEnEspera(ahora);
  // Otra fecha para quien no asistió o pidió cambio, desde el día siguiente.
  if (enHora) r.otraFecha = await ofrecerOtraFecha(ahora, hoy, a, enEspera, solo);

  // Cita propuesta sin respuesta (1-dic-2026): pasadas unas horas, el chat queda para que una persona lo llame
  // (una vez). No le escribe al aspirante, así que no depende del horario de WhatsApp.
  r.propuestasSinRespuesta = 0;
  let consultaPropuestas = db
    .from("procesos_contratacion_eventos")
    .select("proceso_id, created_at, procesos_contratacion!inner(id, nombre, celular, origen, estado)")
    .eq("tipo", "cita")
    .eq("detalle->>accion", "propuesta")
    .gte("created_at", new Date(ahora.getTime() - DIAS_PROPUESTAS * 86_400_000).toISOString())
    .lte("created_at", new Date(ahora.getTime() - 3_600_000).toISOString())
    .in("procesos_contratacion.estado", ["pendiente", "antecedentes"])
    .order("created_at", { ascending: false });
  if (solo) consultaPropuestas = consultaPropuestas.in("proceso_id", solo.length ? solo : ["00000000-0000-0000-0000-000000000000"]);
  const { data: propuestas } = await consultaPropuestas;
  const vistos = new Set<string>();
  for (const fila of (propuestas ?? []) as unknown as { proceso_id: string; procesos_contratacion: FilaCita["procesos_contratacion"] }[]) {
    const p = uno(fila.procesos_contratacion);
    if (!p || vistos.has(p.id) || (!solo && p.origen === "chat_prueba")) continue;
    vistos.add(p.id);
    if (enEspera.has(p.id)) continue;
    const conPlan = await propuestaConPlan(p.id, ahora);
    if (!conPlan) continue;
    const { prop, plan } = conPlan;
    // La que no salió, la que no confirma y la que ya pasó: sin que nadie lo pida, en el horario permitido.
    if (enHora && plan.que && plan.ya) {
      const rep = await repetirPropuesta(p.id, plan.que, ahora).catch((e) => {
        console.error("[agenda] repetir la propuesta:", e);
        return null;
      });
      if (rep?.ok) {
        r.propuestasRepetidas = (r.propuestasRepetidas ?? 0) + 1;
        if (plan.que === "nueva_fecha") r.propuestasNuevaFecha = (r.propuestasNuevaFecha ?? 0) + 1;
        continue;
      }
    }
    if (prop.avisada || ahora.getTime() - Date.parse(prop.at) < HORAS_PROPUESTA_SIN_RESPUESTA * 3_600_000) continue;
    const conv = await conversacionDeProceso({ id: p.id, celular: p.celular, origen: p.origen, nombre: p.nombre });
    if (conv) await db.from("wa_conversaciones").update({ requiere_humano: true }).eq("id", conv.id);
    await registrarEvento(p.id, { tipo: "cita", detalle: { accion: "propuesta_sin_respuesta", fecha: prop.fecha, hora: prop.hora } }, ACTOR_SISTEMA);
    await crearLlamada({ procesoId: p.id, conversacionId: conv?.id, motivo: "propuesta", detalle: `Prueba de manejo, ${fechaEnTexto(prop.fecha)} a las ${horaEnTexto(prop.hora)}` });
    r.propuestasSinRespuesta++;
  }

  // Listos para citar sin propuesta (15-dic-2026): terminaron los antecedentes de noche y no era hora de escribirles.
  if (enHora) r.propuestasNuevas = await proponerCitasPendientes(ahora, vistos, solo);

  // Prueba de manejo: la tarde anterior, a la hora del ajuste.
  if (enHora) r.recordatoriosVispera = await recordarVispera(ahora, hoy, a, solo);

  // Fase 2 de exámenes: la víspera, desde la hora del ajuste (va en ayunas). Dentro del horario de WhatsApp.
  if (enHora && a.recordatorioExamenF2Activo && horaBogota(ahora) >= a.recordatorioExamenF2Hora) {
    r.recordatoriosExamen = 0;
    let consultaF2 = db
      .from("seleccion_citas")
      .select("*, procesos_contratacion!inner(id, nombre, celular, origen, estado)")
      .eq("tipo", "examen_f2")
      .eq("fecha", sumarDias(hoy, 1))
      .is("recordatorio_at", null)
      .in("estado", ["programada", "confirmada", "pide_otra_fecha"]);
    if (solo) consultaF2 = consultaF2.in("proceso_id", solo.length ? solo : ["00000000-0000-0000-0000-000000000000"]);
    const { data: f2 } = await consultaF2;
    for (const c of (f2 ?? []) as FilaCita[]) {
      const p = uno(c.procesos_contratacion) as { id: string; origen?: string | null; estado?: string } | null;
      if (!p || (!solo && p.origen === "chat_prueba") || p.estado !== "en_examenes_fase2") continue;
      if (!tocaRecordatorioExamenF2(c, ahora, a)) continue;
      const { data: tomada } = await db.from("seleccion_citas").update({ recordatorio_at: ahora.toISOString() }).eq("id", c.id).is("recordatorio_at", null).select("id");
      if (!tomada?.length) continue;
      const { envio } = await avisarProceso(p.id, "recordatorio_examen_f2", { fecha: c.fecha, hora: c.hora });
      // Sin plantilla aprobada, sin el laboratorio o sin la migración del mensaje: se suelta para reintentar
      // en la siguiente corrida, sin llenar el historial con cada intento.
      if (envio === "sin_plantilla" || envio === "falta_dato" || envio === "sin_catalogo") {
        await db.from("seleccion_citas").update({ recordatorio_at: null }).eq("id", c.id);
        continue;
      }
      await registrarEvento(p.id, { tipo: "cita", detalle: { accion: "recordatorio", tipo: c.tipo, fecha: c.fecha, hora: hhmm(c.hora), envio } }, ACTOR_SISTEMA);
      r.recordatoriosExamen++;
    }
  }

  // Escuela: una vez por día, desde la hora configurada y antes de la clase, si hoy hay profesor.
  const horaClase = horaDelDia(hoy, a, excepciones);
  const ya = horaBogota(ahora);
  if (enHora && horaClase && ya >= a.recordatorioEscuelaHora && ya < horaClase) {
    let consultaEscuela = db
      .from("procesos_contratacion")
      .select("id, origen, escuela_recordatorio_fecha")
      .eq("estado", "en_escuela")
      .or(`escuela_recordatorio_fecha.is.null,escuela_recordatorio_fecha.neq.${hoy}`)
      .limit(200);
    if (solo) consultaEscuela = consultaEscuela.in("id", solo.length ? solo : ["00000000-0000-0000-0000-000000000000"]);
    const { data: enEscuela, error: eEscuela } = await consultaEscuela;
    if (!eEscuela) {
      // Solo a quien el profesor mandó a escuela con el registro nuevo: los procesos
      // viejos que quedaron en «En escuela» antes de la entrega 2 no reciben mensajes.
      const candidatos = (enEscuela ?? []).filter((x) => solo || x.origen !== "chat_prueba");
      const { data: registrados } = candidatos.length
        ? await db.from("seleccion_pruebas_manejo").select("proceso_id").eq("resultado", "escuela").in("proceso_id", candidatos.map((x) => x.id as string))
        : { data: [] };
      const conRegistro = new Set((registrados ?? []).map((x) => x.proceso_id as string));
      for (const p of candidatos.filter((x) => conRegistro.has(x.id as string))) {
        const { data: tomado } = await db
          .from("procesos_contratacion")
          .update({ escuela_recordatorio_fecha: hoy })
          .eq("id", p.id)
          .eq("estado", "en_escuela")
          .or(`escuela_recordatorio_fecha.is.null,escuela_recordatorio_fecha.neq.${hoy}`)
          .select("id");
        if (!tomado?.length) continue;
        const { envio } = await avisarProceso(p.id as string, "escuela", { fecha: hoy, hora: horaClase });
        if (envio === "enviado" || envio === "borrador") r.escuela++;
      }
    }
  }
  return r;
}

/**
 * Recordatorio de la prueba de manejo la tarde anterior (28-dic-2026: a los
 * ocho citados de un sábado a las 8:00 nunca les llegó el del mismo día). Una
 * vez por cita. No sale si el profesor ya marcó que mañana no puede: esa cita
 * se va a mover.
 */
async function recordarVispera(ahora: Date, hoy: string, a: AjustesAgenda, solo?: string[]): Promise<number> {
  if (a.recordatorioVispera === "no" || horaBogota(ahora) < a.recordatorioVisperaHora) return 0;
  const db = createAdminClient();
  const manana = sumarDias(hoy, 1);
  let consulta = db
    .from("seleccion_citas")
    .select("*, procesos_contratacion!inner(id, nombre, celular, origen, estado)")
    .eq("tipo", "prueba_manejo")
    .eq("fecha", manana)
    .is("recordatorio_vispera_at", null)
    .in("estado", ["programada", "confirmada"]);
  if (solo) consulta = consulta.in("proceso_id", solo.length ? solo : ["00000000-0000-0000-0000-000000000000"]);
  const { data, error } = await consulta;
  // Sin la migración 20261228221747 no hay recordatorio de la víspera.
  if (error || !data?.length) return 0;
  const [ex] = await leerDisponibilidad(manana, manana);
  const sinCupo = new Set((ex ? citasAfectadas(data as FilaCita[], ex) : []).map((c) => c.id));
  let enviados = 0;
  for (const c of data as FilaCita[]) {
    const p = uno(c.procesos_contratacion) as { id: string; origen?: string | null; estado?: string } | null;
    if (!p || sinCupo.has(c.id) || (!solo && p.origen === "chat_prueba") || p.estado === "cierre" || p.estado === "contratado") continue;
    if (!tocaRecordatorioVispera(c, ahora, a)) continue;
    const { data: tomada } = await db.from("seleccion_citas").update({ recordatorio_vispera_at: ahora.toISOString() }).eq("id", c.id).is("recordatorio_vispera_at", null).in("estado", ["programada", "confirmada"]).select("id");
    if (!tomada?.length) continue;
    const { envio } = await avisarProceso(p.id, CLAVE_VISPERA, { fecha: c.fecha, hora: c.hora });
    // Sin la plantilla aprobada por Meta o sin la dirección: se suelta y se reintenta, sin llenar el historial.
    if (envio === "sin_plantilla" || envio === "falta_dato" || envio === "sin_catalogo") {
      await db.from("seleccion_citas").update({ recordatorio_vispera_at: null }).eq("id", c.id);
      continue;
    }
    await registrarEvento(p.id, { tipo: "cita", detalle: { accion: "recordatorio_vispera", tipo: c.tipo, fecha: c.fecha, hora: hhmm(c.hora), envio } }, ACTOR_SISTEMA);
    enviados++;
  }
  return enviados;
}

/** Procesos que ya tienen registrada la prueba de manejo de ese día: vinieron, diga lo que diga la cita. */
async function conPruebaRegistrada(procesos: string[], fecha: string): Promise<Set<string>> {
  if (!procesos.length) return new Set();
  const { data } = await createAdminClient().from("seleccion_pruebas_manejo").select("proceso_id").in("proceso_id", procesos).gte("fecha", fecha);
  return new Set((data ?? []).map((x) => x.proceso_id as string));
}

/**
 * Aviso «¿Quieres que la reprogramemos?» a quien no asistió hoy, horas después
 * de la cita para dar tiempo de corregir a quien sí llegó (el 5 y el 12-dic se
 * corrigieron dos). Sale una vez por cita. No sale si ya tiene otra cita, si
 * escribió después de la hora (el asistente ya conversa con la persona) o si el
 * mensaje está en «revisar» (quedó como borrador al marcarla).
 *
 * Si había avisado que no podía, si dijo que no sigue o si el chat lo lleva una
 * persona, queda como borrador: «te esperábamos hoy» sobra y decide una persona.
 */
export async function avisarInasistencias(ahora: Date, hoy: string, a: AjustesAgenda, finHorario?: string): Promise<number> {
  const db = createAdminClient();
  const { data, error } = await db
    .from("seleccion_citas")
    .select("*, procesos_contratacion!inner(id, nombre, celular, origen, estado)")
    .eq("fecha", hoy)
    .eq("estado", "no_asistio")
    .is("aviso_inasistencia_at", null)
    .in("tipo", [...TIPOS_CON_SEGUIMIENTO]);
  // Sin la migración 20261215172523 el aviso queda como borrador al marcar la inasistencia.
  if (error) return 0;
  // 28-dic-2026: a dos que presentaron la prueba les llegó «te esperábamos hoy».
  const yaPresentaron = await conPruebaRegistrada((data ?? []).filter((c) => c.tipo === "prueba_manejo").map((c) => c.proceso_id as string), hoy);
  let enviados = 0;
  for (const c of (data ?? []) as FilaCita[]) {
    if (c.tipo === "prueba_manejo" && yaPresentaron.has(c.proceso_id)) continue;
    const p = uno(c.procesos_contratacion) as { id: string; nombre: string | null; celular: string | null; origen: string | null; estado?: string } | null;
    if (!p || p.origen === "chat_prueba" || p.estado === "cierre" || p.estado === "contratado" || !tocaAvisoInasistencia(c, ahora, a, finHorario)) continue;
    const clave = CLAVE_INASISTENCIA[c.tipo] ?? "inasistencia";
    if (!(await avisoInasistenciaAutomatico(c, clave))) continue;
    // Se reserva solo si sigue en «No asistió»: si la corrigieron mientras tanto, no sale.
    const { data: tomada } = await db.from("seleccion_citas").update({ aviso_inasistencia_at: ahora.toISOString() }).eq("id", c.id).eq("estado", "no_asistio").is("aviso_inasistencia_at", null).select("id");
    if (!tomada?.length) continue;
    const [citas, propuesta, conv] = await Promise.all([citasDeProceso(p.id), propuestaPendiente(p.id), conversacionDeProceso({ id: p.id, celular: p.celular, origen: p.origen, nombre: p.nombre })]);
    if (propuesta || citas.some((x) => x.tipo === c.tipo && citaVigente(x))) continue;
    const horaCita = Date.parse(`${c.fecha}T${hhmm(c.hora)}:00-05:00`);
    const yaConversa = !!conv?.ultimoEntranteAt && Date.parse(conv.ultimoEntranteAt) >= horaCita;
    if (yaConversa) continue;
    const paraPersona = !!conv && (!(await sePuedeInsistir(conv.id)) || (await avisoQueNoPodia(p.id, c)));
    const cuando = { fecha: c.fecha, hora: c.hora };
    let { envio } = await avisarProceso(p.id, clave, cuando, { directo: false, soloBorrador: paraPersona });
    // Que no se pierda: si no salió, queda como borrador para que lo envíe una persona.
    if (envio === "sin_plantilla" || envio === "fallido") envio = (await avisarProceso(p.id, clave, cuando, { directo: false, soloBorrador: true })).envio;
    await registrarEvento(p.id, { tipo: "cita", detalle: { accion: "aviso_inasistencia", tipo: c.tipo, fecha: c.fecha, hora: hhmm(c.hora), envio } }, ACTOR_SISTEMA);
    if (envio === "enviado") enviados++;
  }
  return enviados;
}

/** Cuántas ofertas salen por vuelta (cada una son varias consultas a la base). */
const MAX_OFERTAS = 15;

/**
 * Otra fecha para quien no asistió a la prueba de manejo o pidió cambio y no lo
 * acordó (28-dic-2026; reglas en ./otra-fecha). Solo con el proceso todavía en
 * «Citado», sin otra cita en pie y sin la prueba registrada.
 */
export async function ofrecerOtraFecha(ahora: Date, hoy: string, a: AjustesAgenda, enEspera: Set<string>, solo?: string[]): Promise<{ ofrecidas: number; porLlamar: number }> {
  const r = { ofrecidas: 0, porLlamar: 0 };
  if (!a.otraFechaActiva || horaBogota(ahora) < a.otraFechaHora) return r;
  const db = createAdminClient();
  let consulta = db
    .from("seleccion_citas")
    .select("*, procesos_contratacion!inner(id, nombre, celular, origen, estado)")
    .eq("tipo", "prueba_manejo")
    .in("estado", ["no_asistio", "pide_otra_fecha"])
    .lt("oferta_paso", OFERTA_POR_LLAMAR)
    .eq("procesos_contratacion.estado", "citado")
    // Las ya empezadas siguen hasta agotar los intentos; las demás, solo si son recientes (pasoOtraFecha).
    .or(`oferta_paso.gt.0,fecha.gte.${sumarDias(hoy, -DIAS_PRIMERA_OFERTA)}`)
    .order("fecha", { ascending: false })
    .limit(200);
  if (solo) consulta = consulta.in("proceso_id", solo.length ? solo : ["00000000-0000-0000-0000-000000000000"]);
  const { data, error } = await consulta;
  // Sin la migración 20261228231108 no se ofrece nada.
  if (error) return r;
  const citas = ((data ?? []) as FilaCita[]).filter((c) => !enEspera.has(c.proceso_id) && (solo || uno(c.procesos_contratacion)?.origen !== "chat_prueba"));
  if (!citas.length) return r;
  const presentaron = await conPruebaRegistrada(citas.map((c) => c.proceso_id), sumarDias(hoy, -60));
  for (const c of citas) {
    if (r.ofrecidas >= MAX_OFERTAS) break;
    if (presentaron.has(c.proceso_id)) continue;
    const base = { cita: c, hoy, hora: horaBogota(ahora), ahora, ajustes: a, sinCambios: false, textos: null };
    const libre = { pausado: false, cerrado: false, prefiltro: null, ultimoEntranteAt: null };
    const todas = await citasDeProceso(c.proceso_id);
    if (todas.some((x) => x.id !== c.id && x.tipo === "prueba_manejo" && citaVigente(x))) continue;
    const pidioEl = c.estado === "pide_otra_fecha" ? await cuandoPidioOtra(c) : null;
    // Primero con las fechas: el chat solo se lee si ya le toca.
    if (!pasoOtraFecha({ ...base, pidioEl, chat: libre })) continue;
    const p = uno(c.procesos_contratacion)!;
    const conv = await conversacionDeProceso({ id: p.id, celular: p.celular, origen: p.origen, nombre: p.nombre });
    const { data: chat } = conv ? await db.from("wa_conversaciones").select("agente_pausado, estado, prefiltro").eq("id", conv.id).maybeSingle() : { data: null };
    const que = pasoOtraFecha({
      ...base,
      pidioEl,
      sinCambios: reprogramacionesDe(todas) >= a.reprogramacionesMax,
      chat: p.origen === "chat_prueba" ? libre : conv && chat ? { pausado: !!chat.agente_pausado, cerrado: chat.estado === "cerrada", prefiltro: (chat.prefiltro as Partial<DatosPrefiltro> | null) ?? null, ultimoEntranteAt: conv.ultimoEntranteAt } : null,
      textos: conv ? await ultimosTextos(conv.id) : null,
    });
    if (!que) continue;
    const dia = que === "ofrecer" ? await fechaParaOfrecer(c, ahora) : null;
    const paso = c.oferta_paso ?? 0;
    // Se reserva solo si nadie la movió ni la ofreció mientras tanto.
    const { data: tomada } = await db
      .from("seleccion_citas")
      .update(dia ? { oferta_paso: paso + 1, oferta_at: ahora.toISOString(), oferta_fecha: dia.fecha } : { oferta_paso: OFERTA_POR_LLAMAR })
      .eq("id", c.id)
      .eq("estado", c.estado)
      .eq("oferta_paso", paso)
      .select("id");
    if (!tomada?.length) continue;
    const llamar = async (porque: string) => {
      await crearLlamada({ procesoId: p.id, conversacionId: conv?.id, motivo: "otra_fecha", detalle: `${c.estado === "no_asistio" ? "No asistió" : "Pidió otra fecha"} (${fechaEnTexto(c.fecha)}). ${porque}` });
      r.porLlamar++;
    };
    if (!dia) {
      await llamar(paso > 0 ? "No contestó las fechas que se le ofrecieron." : chat?.agente_pausado ? "El asistente está en pausa en su chat." : reprogramacionesDe(todas) >= a.reprogramacionesMax ? "Ya cambió la cita las veces permitidas." : "No se le pudo escribir por WhatsApp.");
      continue;
    }
    const { envio } = await avisarProceso(p.id, "cita_otra_fecha", dia);
    if (envio === "enviado" || envio === "prueba" || envio === "borrador") {
      await registrarEvento(p.id, { tipo: "cita", detalle: { accion: "otra_fecha_ofrecida", tipo: c.tipo, fecha: dia.fecha, hora: hhmm(dia.hora), envio } }, ACTOR_SISTEMA);
      r.ofrecidas++;
      continue;
    }
    // Sin plantilla aprobada, sin la dirección o rechazado por WhatsApp: no se insiste, lo llama una persona.
    await db.from("seleccion_citas").update({ oferta_paso: OFERTA_POR_LLAMAR, oferta_fecha: null }).eq("id", c.id);
    await llamar("El mensaje con otra fecha no salió por WhatsApp.");
  }
  return r;
}

/** Qué día pidió otra fecha para esa cita (AAAA-MM-DD en Bogotá). */
async function cuandoPidioOtra(c: Cita): Promise<string | null> {
  const { data } = await createAdminClient().from("procesos_contratacion_eventos").select("created_at").eq("proceso_id", c.proceso_id).eq("tipo", "cita").eq("detalle->>accion", "pide_otra_fecha").eq("detalle->>fecha", c.fecha).order("created_at", { ascending: false }).limit(1);
  return data?.[0] ? fechaBogota(data[0].created_at as string) : null;
}

/** ¿Había dicho que no podía ir a esa cita? (al marcar «No asistió» se pierde el estado «pide otra fecha»). */
async function avisoQueNoPodia(procesoId: string, c: Cita): Promise<boolean> {
  const { data } = await createAdminClient()
    .from("procesos_contratacion_eventos")
    .select("detalle, created_at")
    .eq("proceso_id", procesoId)
    .eq("tipo", "cita")
    .in("detalle->>accion", ["pide_otra_fecha", "confirmada"])
    .eq("detalle->>fecha", c.fecha)
    .order("created_at", { ascending: false })
    .limit(1);
  // Cuenta lo último que dijo: si después confirmó, se le esperaba.
  return (data?.[0]?.detalle as { accion?: string } | undefined)?.accion === "pide_otra_fecha";
}

/** ¿Se le puede volver a escribir? No si el chat lo lleva una persona, si está cerrado o si dijo que no sigue. */
async function sePuedeInsistir(conversacionId: string): Promise<boolean> {
  const { data } = await createAdminClient().from("wa_conversaciones").select("agente_pausado, estado, prefiltro").eq("id", conversacionId).maybeSingle();
  if (!data || data.agente_pausado || data.estado === "cerrada") return false;
  if ((data.prefiltro as { desiste?: boolean } | null)?.desiste) return false;
  return !diceQueNoSigue((await ultimosTextos(conversacionId)).entrante);
}

/** Cuántas propuestas nuevas salen por vuelta (cada una son varias consultas a la base). */
const MAX_PROPUESTAS_NUEVAS = 10;

/**
 * Propone la cita a quien quedó «Listo para citar» y todavía no tiene una
 * propuesta: los que terminaron los antecedentes fuera del horario. Las mismas
 * condiciones de la cita automática (citarAutomaticamente).
 */
async function proponerCitasPendientes(ahora: Date, conPropuesta: Set<string>, solo?: string[]): Promise<number> {
  const db = createAdminClient();
  let consulta = db
    .from("procesos_contratacion_eventos")
    .select("proceso_id, detalle, created_at, procesos_contratacion!inner(estado, origen)")
    .eq("detalle->>listo_para_citar", "true")
    .gte("created_at", new Date(ahora.getTime() - 7 * 86_400_000).toISOString())
    .eq("procesos_contratacion.estado", "antecedentes")
    .order("created_at", { ascending: false })
    .limit(200);
  consulta = solo ? consulta.in("proceso_id", solo.length ? solo : ["00000000-0000-0000-0000-000000000000"]) : consulta.eq("procesos_contratacion.origen", "whatsapp_agente");
  const { data } = await consulta;
  const revisados = new Set<string>();
  let nuevas = 0;
  for (const e of (data ?? []) as unknown as { proceso_id: string; detalle: { faltan?: unknown[] } | null }[]) {
    if (nuevas >= MAX_PROPUESTAS_NUEVAS) break;
    // Vale la marca más reciente. Si quedó listo con algo por revisar a mano, lo cita una persona.
    if (revisados.has(e.proceso_id)) continue;
    revisados.add(e.proceso_id);
    if (conPropuesta.has(e.proceso_id) || e.detalle?.faltan?.length) continue;
    if ((await citarAutomaticamente(e.proceso_id).catch(() => null))?.ok) nuevas++;
  }
  // Quien vive lejos y no había dicho qué día llega, o llega más adelante (28-dic-2026): puede
  // llevar semanas listo. Aquí se le vuelve a preguntar o se le propone cuando se acerca su fecha.
  let lejos = db
    .from("procesos_contratacion_eventos")
    .select("proceso_id, procesos_contratacion!inner(estado, origen)")
    .in("detalle->>accion", ["pregunta_llegada", "espera_llegada"])
    .gte("created_at", new Date(ahora.getTime() - 120 * 86_400_000).toISOString())
    .eq("procesos_contratacion.estado", "antecedentes")
    .order("created_at", { ascending: true })
    .limit(500);
  lejos = solo ? lejos.in("proceso_id", solo.length ? solo : ["00000000-0000-0000-0000-000000000000"]) : lejos.eq("procesos_contratacion.origen", "whatsapp_agente");
  const { data: esperan } = await lejos;
  for (const id of new Set((esperan ?? []).map((x) => x.proceso_id as string))) {
    if (nuevas >= MAX_PROPUESTAS_NUEVAS) break;
    if (revisados.has(id) || conPropuesta.has(id)) continue;
    if ((await citarAutomaticamente(id).catch(() => null))?.ok) nuevas++;
  }
  return nuevas;
}

/**
 * Avisa a Gestión Humana que el aspirante no viene a una cita guardada
 * (15-dic-2026: uno pidió anularla de madrugada, nadie se enteró y el profesor
 * lo esperó). Una vez por cita.
 */
async function avisarQueNoViene(cita: Cita, procesoId: string, conversacionId: string, texto: string, cancelada: boolean): Promise<void> {
  const { notificar, enlaceProceso } = await import("./notificaciones-servidor");
  const { data: p } = await createAdminClient().from("procesos_contratacion").select("nombre, cedula").eq("id", procesoId).maybeSingle();
  await notificar("chats", {
    clave: `cita:${cita.id}:${cancelada ? "cancelada" : "otra_fecha"}`,
    titulo: `${String(p?.nombre ?? "").trim() || "Un aspirante"} no viene a la cita del ${fechaEnTexto(cita.fecha)} a las ${horaEnTexto(cita.hora)}`,
    detalle: `Escribió: «${texto.replace(/\s+/g, " ").trim().slice(0, 300)}». ${cancelada ? "La cita quedó cancelada; decida si se cierra el proceso." : "El asistente le ofrece otro día; si no lo acepta, muévale la cita en Citas y profesor."}`,
    enlace: enlaceProceso(p?.cedula as string | null, procesoId),
    procesoId,
    conversacionId,
  });
}

/** Lo que escribió y el último mensaje que le habíamos enviado antes (los que no salieron no cuentan). */
async function mensajeYAnterior(conversacionId: string, mensajeId: string): Promise<{ texto: string; anterior: string | null } | null> {
  const db = createAdminClient();
  const { data: m } = await db.from("wa_mensajes").select("contenido, direccion, timestamp").eq("id", mensajeId).maybeSingle();
  if (!m || m.direccion !== "entrante") return null;
  const { data: previos } = await db
    .from("wa_mensajes")
    .select("contenido")
    .eq("conversacion_id", conversacionId)
    .eq("direccion", "saliente")
    .or("estado.is.null,estado.neq.failed")
    .neq("contenido", "")
    .lte("timestamp", m.timestamp as string)
    .order("timestamp", { ascending: false })
    .limit(1);
  return { texto: String(m.contenido ?? ""), anterior: (previos?.[0]?.contenido as string | undefined) ?? null };
}

/**
 * Respuesta del aspirante a la citación o al recordatorio (los botones «Sí,
 * voy» y «Necesito otra fecha» llegan como texto). La llama el webhook antes
 * del asistente, esté o no pausado: confirma la cita o la deja marcada para
 * que una persona la mueva. Nunca reprograma ni cierra sola.
 *
 * Vale para la prueba de manejo y para la salida de reconocimiento de ruta (la
 * más próxima de las que siguen en pie). Si pide otra fecha, el asistente le
 * pregunta por qué y le ofrece solo el siguiente día hábil (22-nov-2026).
 *
 * `atendida`: dijo que sí a la pregunta antes de citar y le salió la
 * citación (4-dic-2026): esa es la respuesta y el asistente no contesta. La
 * cita se guarda cuando confirme esa citación (5-dic-2026).
 *
 * 12-dic-2026: un «sí» solo vale para la fecha del último mensaje que le
 * enviamos (leerRespuestaCita). Si el asistente le ofreció otro día, lo
 * resuelve el asistente; si está pausado, una persona.
 */
export async function procesarRespuestaCita(
  conversacionId: string,
  mensajeId: string
): Promise<{ respuesta: "confirma" | "pide_otra_fecha" | "no_interesa" | null; atendida: boolean }> {
  const db = createAdminClient();
  const { data: conv } = await db.from("wa_conversaciones").select("proceso_id, agente_pausado").eq("id", conversacionId).maybeSingle();
  const procesoId = (conv?.proceso_id as string | null) ?? null;
  if (!procesoId) return { respuesta: null, atendida: false };
  // 27-nov-2026: también la fase 2 de exámenes (responde al recordatorio de la víspera): solo se confirma o
  // queda para una persona; no tiene alerta de «no confirmó» ni «No asistió» (el resultado lo da el laboratorio).
  const citas = (await citasDeProceso(procesoId)).filter((c) => TIPOS_CON_SEGUIMIENTO.includes(c.tipo) || c.tipo === "examen_f2");
  // Se le había ofrecido otra fecha (28-dic-2026): su «sí» a ese mensaje mueve la cita; si tampoco puede, el
  // asistente le ofrece la que siga. Lo demás (una pregunta, un saludo) sigue el camino de siempre.
  const conOferta = citas.find((c) => c.tipo === "prueba_manejo" && c.oferta_fecha && (c.estado === "no_asistio" || c.estado === "pide_otra_fecha"));
  if (conOferta && !citas.some((c) => c.id !== conOferta.id && c.tipo === "prueba_manejo" && citaVigente(c))) {
    const m = await mensajeYAnterior(conversacionId, mensajeId);
    const r = m && leerRespuestaCita(m.texto, { fecha: conOferta.oferta_fecha!, anterior: m.anterior, estado: "propuesta" }).respuesta;
    if (r === "confirma") {
      const movida = await aceptarOferta(conOferta, ACTOR_SISTEMA);
      if (movida?.ok) {
        // «Listo, te esperamos…» ya es la respuesta. Si no salió, contesta el asistente (o una persona, si está en pausa).
        if (movida.envio !== "enviado" && conv?.agente_pausado) await db.from("wa_conversaciones").update({ requiere_humano: true }).eq("id", conversacionId);
        return { respuesta: "confirma", atendida: movida.envio === "enviado" };
      }
    } else if (r === "pide_otra_fecha") {
      await registrarEvento(procesoId, { tipo: "cita", detalle: { accion: "otra_fecha_no_puede", tipo: "prueba_manejo", fecha: conOferta.oferta_fecha, hora: hhmm(conOferta.hora) } }, ACTOR_SISTEMA);
      if (conv?.agente_pausado) await db.from("wa_conversaciones").update({ requiere_humano: true }).eq("id", conversacionId);
      return { respuesta: r, atendida: false };
    } else if (r === "no_interesa" && conOferta.estado === "no_asistio") {
      // Ya no hay cita que liberar: cerrar el proceso lo decide una persona.
      await db.from("wa_conversaciones").update({ requiere_humano: true }).eq("id", conversacionId);
      return { respuesta: r, atendida: false };
    }
  }
  // La que sigue en pie más próxima (las citas vienen de la más reciente a la más vieja).
  const cita = citas.filter((c) => citaVigente(c)).sort((x, y) => `${x.fecha} ${x.hora}`.localeCompare(`${y.fecha} ${y.hora}`))[0];
  if (!cita) {
    // Cita propuesta sin confirmar (1-dic-2026): «Sí, voy» la guarda confirmada; si pide otra
    // fecha, el asistente le ofrece el siguiente día. Pausado en este chat, queda para una persona.
    const prop = await propuestaPendiente(procesoId);
    if (prop) {
      const m = await mensajeYAnterior(conversacionId, mensajeId);
      if (!m) return { respuesta: null, atendida: false };
      const { respuesta: r, enDuda } = leerRespuestaCita(m.texto, { fecha: prop.fecha, anterior: m.anterior, estado: "propuesta" });
      const { hecho, citacion } = await responderPropuestaConCitacion(procesoId, r, ACTOR_SISTEMA);
      const sinResolver = enDuda || (r === "confirma" && !hecho);
      if (hecho === "no_interesa" || ((hecho === "otra_fecha" || hecho === "vencida" || sinResolver) && conv?.agente_pausado)) {
        await db.from("wa_conversaciones").update({ requiere_humano: true }).eq("id", conversacionId);
      }
      // Doble confirmación (5-dic-2026): el «sí» a la pregunta solo envía la citación. Ese mensaje no pasa
      // al asistente (con su marca guardaría la cita con un solo «sí»); si la citación no salió, queda para una persona.
      if (hecho === "aceptada" && citacion?.envio !== "enviado") await db.from("wa_conversaciones").update({ requiere_humano: true }).eq("id", conversacionId);
      return { respuesta: hecho ? r : null, atendida: hecho === "aceptada" };
    }
    // No llegó y responde al aviso: el asistente le pregunta qué pasó y le ofrece
    // el siguiente día hábil; si está pausado en este chat, queda para una persona.
    const ultima = citas.find((c) => c.estado !== "reprogramada" && c.estado !== "cancelada");
    if (ultima?.estado === "no_asistio" && conv?.agente_pausado) await db.from("wa_conversaciones").update({ requiere_humano: true }).eq("id", conversacionId);
    return { respuesta: null, atendida: false };
  }
  const m = await mensajeYAnterior(conversacionId, mensajeId);
  if (!m) return { respuesta: null, atendida: false };
  const { respuesta: r, enDuda } = leerRespuestaCita(m.texto, { fecha: cita.fecha, anterior: m.anterior, estado: cita.estado });
  if (enDuda && conv?.agente_pausado) await db.from("wa_conversaciones").update({ requiere_humano: true }).eq("id", conversacionId);
  if (r === "confirma") {
    if (cita.estado !== "confirmada") await confirmarCita(cita.id, ACTOR_SISTEMA);
  } else if (r === "pide_otra_fecha") {
    if (cita.estado !== "pide_otra_fecha") {
      await pedirOtraFecha(cita.id, ACTOR_SISTEMA);
      await avisarQueNoViene(cita, procesoId, conversacionId, m.texto, false);
    }
    // El asistente le pregunta por qué, intenta que vaya y, si no, le ofrece el
    // siguiente día hábil. Solo si está pausado en este chat queda para una persona.
    // La del laboratorio (fase 2) la mueve siempre una persona.
    if (conv?.agente_pausado || cita.tipo === "examen_f2") await db.from("wa_conversaciones").update({ requiere_humano: true }).eq("id", conversacionId);
  } else if (r === "no_interesa") {
    // La cita se libera y se avisa (15-dic-2026); el cierre por desistimiento lo decide una persona.
    // La del laboratorio la tiene ya el laboratorio: esa la mueve una persona.
    if (cita.tipo !== "examen_f2") {
      await cancelarCita(cita.id, "El aspirante dijo que no sigue en el proceso.", ACTOR_SISTEMA);
      await avisarQueNoViene(cita, procesoId, conversacionId, m.texto, true);
    }
    await db.from("wa_conversaciones").update({ requiere_humano: true }).eq("id", conversacionId);
  }
  return { respuesta: r, atendida: false };
}
