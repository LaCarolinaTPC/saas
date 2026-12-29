/**
 * Agenda de citas, del lado del servidor (entrega 2, D1–D4): citar,
 * reprogramar, confirmar, registrar la llegada o la inasistencia, y los días en
 * que el profesor no puede. La lógica de fechas está en agenda.ts (pura).
 *
 * Con candidatos del chat de prueba (origen «chat_prueba») no sale nada por
 * WhatsApp: el texto del mensaje se devuelve para mostrarlo en el chat de prueba.
 */
import { anotarMensajePrueba } from "./mensajes-prueba";
import type { ExamenAsistente } from "@/lib/comunicaciones/agente/motor";
import { createAdminClient } from "@/lib/supabase/admin";
import { ACTOR_SISTEMA, cambiarEstadoProceso, registrarEvento, type ActorProceso } from "@/lib/contratacion/servidor";
import { enHorario, horaBogota, ventanaAbierta } from "@/lib/comunicaciones/seguimiento";
import { esDiaHabilRecobro, fechaBogota } from "@/lib/tesoreria/recobros";
import {
  ajustesAgenda,
  citaVigente,
  cuandoEs,
  citasAfectadas,
  fechaEnTexto,
  hhmm,
  horaAvisoInasistencia,
  horaDelDia,
  horaEnTexto,
  llegadaConFecha,
  llegadaLejos,
  noCitarAntesDe,
  pasoLlegada,
  respondeLlegada,
  proximaCita,
  proximaFechaReconocimiento,
  reprogramacionesDe,
  superaReprogramaciones,
  validarCambioMismoDia,
  type AjustesAgenda,
  type Cita,
  type ExcepcionProfesor,
  type TipoCita,
} from "./agenda";
import { enviarMensajeDirecto, enviarMensajeSeleccion, prepararMensaje, type ResultadoEnvio, textoPropioValido } from "./envio";
import type { DatosPrefiltro } from "./extraccion";
import { nombreDePila } from "./nombres-pila";
import { ofertaSigueEnPie } from "./otra-fecha";
import { DIAS_PROPUESTAS, planPropuesta, type EnvioPropuesta, type PlanPropuesta, type QueHaceGestivo } from "./plan-propuesta";
import { ultimosTextos } from "@/lib/comunicaciones/ultimos-textos";
import { fechaCreible } from "@/lib/contratacion/fechas";
import { NOTA_TRASLADO_POR_SU_CUENTA, notaCitacion, reglasDesdeAjustes, seTrasladaPorSuCuenta } from "./preseleccion";
import { faltaParaCitar, inicioVigenteProceso, leerAjustes, leerMensaje, valorAjuste, valoresFijos } from "./servidor";
import type { ResumenRunt } from "@/lib/verificacion/proveedores";
import type { CitaAsistente } from "@/lib/comunicaciones/agente/motor";

const FECHA_RE = /^\d{4}-\d{2}-\d{2}$/;
const HORA_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

/** Resultado de un envío de la agenda: lo de WhatsApp o «prueba» (no sale nada; el texto va al chat de prueba). */
export type EnvioAgenda = ResultadoEnvio | "programado" | "prueba" | "sin_conversacion" | "sin_catalogo";

export interface ResultadoAgenda {
  ok: boolean;
  error?: string;
  citaId?: string;
  /** Texto del mensaje (enviado, dejado como borrador o, en el chat de prueba, para mostrarlo). */
  texto?: string;
  envio?: EnvioAgenda;
  /** El aspirante ya gastó las reprogramaciones permitidas: se propone cerrar por desistimiento. */
  proponeCierre?: boolean;
  /** Se registró como citado por otro medio: no se envió nada (10-dic-2026). */
  yaCitado?: boolean;
  /** Mensaje del catálogo con el que se avisó (el chat de prueba muestra los botones de su plantilla). */
  clave?: ClaveCita;
  /**
   * Aceptó la fecha preguntada, pero la citación todavía no salió: la envía quien
   * llamó, después de su propia respuesta (el asistente). La cita no está guardada.
   */
  citacionPendiente?: boolean;
  /** Solo se le preguntó si puede venir: la cita todavía no está guardada (4-dic-2026). */
  preguntada?: boolean;
  /** No se citó porque falta una fase anterior (4-dic-2026): qué falta, en palabras. */
  faltan?: string[];
}

/** El error de citar sin la fase anterior lista. */
export function errorFaltaParaCitar(faltan: string[]): string {
  return `Todavía no se puede citar a la prueba de manejo. Falta: ${faltan.join(" ")}`;
}

/** Mensajes con los que se cita o se mueve una cita. */
export type ClaveCita = "consulta_cita" | "citacion" | "cita_reprogramada" | "cita_movida_empresa" | "reconocimiento_reprogramado";

/**
 * Al mover una cita: si la pidió el aspirante se le responde «cita_reprogramada»
 * («Listo, te esperamos…»); si la movió la empresa (la agenda o el profesor que
 * no puede), «cita_movida_empresa», que explica el cambio y tiene plantilla.
 * Una salida de reconocimiento de ruta tiene su propio mensaje (21-nov-2026).
 */
export const claveReprogramacion = (por: "aspirante" | "empresa", tipo: TipoCita = "prueba_manejo"): ClaveCita =>
  tipo === "reconocimiento" ? "reconocimiento_reprogramado" : por === "empresa" ? "cita_movida_empresa" : "cita_reprogramada";

/** Aviso cuando no llega, por tipo de cita. */
export const CLAVE_INASISTENCIA: Partial<Record<TipoCita, string>> = { prueba_manejo: "inasistencia", reconocimiento: "inasistencia_reconocimiento" };
/** Recordatorio del día de la cita, por tipo. */
export const CLAVE_RECORDATORIO: Partial<Record<TipoCita, string>> = { prueba_manejo: "recordatorio_cita", reconocimiento: "recordatorio_reconocimiento", examen_f2: "recordatorio_examen_f2" };
/** Recordatorio de la prueba de manejo la tarde anterior (28-dic-2026). */
export const CLAVE_VISPERA = "recordatorio_cita_vispera";

/** El mensaje de esa clave; sin la migración de «cita_movida_empresa», el de «cita_reprogramada». */
async function mensajeDeCita(clave: string) {
  const m = await leerMensaje(clave);
  if (m || clave !== "cita_movida_empresa") return { m, clave };
  return { m: await leerMensaje("cita_reprogramada"), clave: "cita_reprogramada" };
}

interface ProcesoAgenda {
  id: string;
  nombre: string | null;
  cedula: string | null;
  celular: string | null;
  estado: string;
  origen: string | null;
  licencia_runt: ResumenRunt | null;
  /** Restricciones leídas de la foto de la licencia y aceptadas (entrega 4). */
  licencia_restricciones?: string | null;
  ciudad_residencia?: string | null;
  dispuesto_traslado?: boolean | null;
}

const COLUMNAS_PROCESO = "id, nombre, cedula, celular, estado, origen, licencia_runt, ciudad_residencia, dispuesto_traslado";

/**
 * Nota de la citación: los lentes, si su licencia los exige, y, si vive fuera y
 * se traslada, que el traslado corre por su cuenta (GH, 1-dic-2026).
 */
function notaDeCitacion(p: ProcesoAgenda, ajustes: { clave: string; valor: unknown }[]): string | null {
  const traslado = seTrasladaPorSuCuenta(p.ciudad_residencia, p.dispuesto_traslado, reglasDesdeAjustes(ajustes)) ? NOTA_TRASLADO_POR_SU_CUENTA : null;
  return [notaCitacion(p.licencia_runt, p.licencia_restricciones), traslado].filter(Boolean).join(" ") || null;
}

/** Solo la nota del traslado: la pregunta antes de citar no habla de los lentes (eso va en la citación). */
function notaDeTraslado(p: ProcesoAgenda, ajustes: { clave: string; valor: unknown }[]): string | null {
  return seTrasladaPorSuCuenta(p.ciudad_residencia, p.dispuesto_traslado, reglasDesdeAjustes(ajustes)) ? NOTA_TRASLADO_POR_SU_CUENTA : null;
}

/** ¿Vive fuera y se traslada? (para el asistente). */
async function trasladoPorSuCuenta(procesoId: string): Promise<boolean> {
  const p = await leerProceso(procesoId);
  return !!p && seTrasladaPorSuCuenta(p.ciudad_residencia, p.dispuesto_traslado, reglasDesdeAjustes(await leerAjustes()));
}

async function leerProceso(procesoId: string): Promise<ProcesoAgenda | null> {
  const db = createAdminClient();
  const con = await db.from("procesos_contratacion").select(`${COLUMNAS_PROCESO}, licencia_restricciones`).eq("id", procesoId).maybeSingle();
  if (!con.error) return (con.data as ProcesoAgenda | null) ?? null;
  // Sin la migración de la entrega 4 no existe licencia_restricciones.
  const { data } = await db.from("procesos_contratacion").select(COLUMNAS_PROCESO).eq("id", procesoId).maybeSingle();
  return (data as ProcesoAgenda | null) ?? null;
}

export async function leerAjustesAgenda(): Promise<AjustesAgenda> {
  return ajustesAgenda(await leerAjustes());
}

/** Días en que el profesor no puede o puede a otra hora, en el rango (vacío si falta la migración). */
export async function leerDisponibilidad(desde: string, hasta: string): Promise<ExcepcionProfesor[]> {
  const { data, error } = await createAdminClient()
    .from("seleccion_disponibilidad_profesor")
    .select("fecha, disponible, hora, motivo, nota")
    .gte("fecha", desde)
    .lte("fecha", hasta)
    .order("fecha");
  if (error) return [];
  return (data ?? []) as ExcepcionProfesor[];
}

const hoy = (ahora: Date = new Date()) => fechaBogota(ahora.toISOString());
const enDias = (fecha: string, n: number) => {
  const d = new Date(`${fecha}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

/** Excepciones del profesor de hoy en adelante (dos meses). */
export async function excepcionesProximas(ahora: Date = new Date()): Promise<ExcepcionProfesor[]> {
  const h = hoy(ahora);
  return leerDisponibilidad(h, enDias(h, 62));
}

/** Fecha y hora que se proponen para citar (saltan los días sin profesor). */
export async function citaPropuesta(ahora: Date = new Date(), desdeManana = false, noAntes: string | null = null): Promise<{ fecha: string; hora: string }> {
  const [a, ex] = await Promise.all([leerAjustesAgenda(), excepcionesProximas(ahora)]);
  return proximaCita(ahora, a, ex, desdeManana, noAntes);
}

/** Dónde vive y qué dijo de cuándo llega. */
async function datosDeLlegada(p: ProcesoAgenda, ajustes: { clave: string; valor: unknown }[]): Promise<{ viveFuera: boolean; ciudad: string | null; llegada: string | null }> {
  const viveFuera = seTrasladaPorSuCuenta(p.ciudad_residencia, p.dispuesto_traslado, reglasDesdeAjustes(ajustes));
  let llegada: string | null = null;
  if (viveFuera) {
    // Sin la migración 20261120011552 no existe la columna: vale el plazo por defecto.
    const { data } = await createAdminClient().from("procesos_contratacion").select("llegada_ciudad").eq("id", p.id).maybeSingle();
    llegada = (data?.llegada_ciudad as string | null | undefined) ?? null;
  }
  return { viveFuera, ciudad: p.ciudad_residencia ?? null, llegada };
}

/** Las veces que se le preguntó qué día llega, de la más nueva. */
async function preguntasDeLlegada(procesoId: string): Promise<string[]> {
  const { data } = await createAdminClient().from("procesos_contratacion_eventos").select("created_at").eq("proceso_id", procesoId).eq("tipo", "cita").eq("detalle->>accion", "pregunta_llegada").gte("created_at", await inicioVigenteProceso(procesoId)).order("created_at", { ascending: false }).limit(20);
  return (data ?? []).map((x) => x.created_at as string);
}

/**
 * Vive lejos y no se sabe qué día llega (28-dic-2026): en vez de proponerle una
 * fecha a la que no alcanza, se le pregunta; sin respuesta, otra vez a los días
 * del ajuste y después queda en «Por llamar». Con una fecha muy lejana se espera
 * a que se acerque. true si por ahora no hay que proponerle la cita.
 */
async function esperaSuLlegada(p: ProcesoAgenda, ajustes: { clave: string; valor: unknown }[], ahora: Date): Promise<boolean> {
  const a = ajustesAgenda(ajustes);
  const l = llegadaLejos(await datosDeLlegada(p, ajustes), hoy(ahora));
  if (pasoLlegada(l, [], a, ahora) === "proponer") return false;
  const que = pasoLlegada(l, l.estado === "fecha" ? [] : await preguntasDeLlegada(p.id), a, ahora);
  const yaAnotado = async (accion: string) => {
    const { data } = await createAdminClient().from("procesos_contratacion_eventos").select("id").eq("proceso_id", p.id).eq("detalle->>accion", accion).gte("created_at", await inicioVigenteProceso(p.id)).limit(1);
    return !!data?.length;
  };
  if (que === "esperar") {
    if (l.estado === "fecha" && !(await yaAnotado("espera_llegada"))) await registrarEvento(p.id, { tipo: "cita", detalle: { accion: "espera_llegada", fecha: l.fecha } }, ACTOR_SISTEMA);
    return true;
  }
  const { crearLlamada } = await import("./por-llamar-servidor");
  const llamar = async (porque: string) => {
    if (await yaAnotado("llegada_por_llamar")) return;
    await registrarEvento(p.id, { tipo: "cita", detalle: { accion: "llegada_por_llamar" } }, ACTOR_SISTEMA);
    await crearLlamada({ procesoId: p.id, motivo: "llegada", detalle: `Vive en ${p.ciudad_residencia ?? "otra ciudad"} y ya puede presentar la prueba. ${porque} Pregúntele qué día llega y cítelo.` });
  };
  if (que === "llamar") {
    await llamar("No ha dicho qué día estaría en la ciudad.");
    return true;
  }
  // Sin la migración no existe el mensaje: se le propone la cita con unos días de margen, como antes.
  if (!(await leerMensaje("pregunta_llegada").catch(() => null))) return false;
  const { envio } = await avisar(p, "pregunta_llegada", { fecha: hoy(ahora), hora: a.citaHoraSemana }, { directo: true, respetarRevisar: true });
  await registrarEvento(p.id, { tipo: "cita", detalle: { accion: "pregunta_llegada", envio } }, ACTOR_SISTEMA);
  // Con la ventana cerrada y la plantilla sin aprobar no le llegó: lo llama una persona.
  if (envio !== "enviado" && envio !== "prueba") await llamar("El mensaje para preguntarle qué día llega no salió por WhatsApp.");
  return true;
}

/** ¿Se le preguntó qué día llega y todavía no se sabe? El asistente lo tiene en cuenta. */
export async function esperandoLlegada(conversacionId: string, ahora: Date = new Date()): Promise<string | null> {
  const { data } = await createAdminClient().from("wa_conversaciones").select("proceso_id").eq("id", conversacionId).maybeSingle();
  const procesoId = (data?.proceso_id as string | null) ?? null;
  return procesoId ? llegadaPendiente(procesoId, ahora) : null;
}

/** El proceso con la pregunta sin responder. */
async function llegadaPendiente(procesoId: string, ahora: Date): Promise<string | null> {
  if (!(await preguntasDeLlegada(procesoId)).length) return null;
  const p = await leerProceso(procesoId);
  if (!p || !["pendiente", "antecedentes"].includes(p.estado)) return null;
  const l = llegadaLejos(await datosDeLlegada(p, await leerAjustes()), hoy(ahora));
  return l.estado === "no_se_sabe" ? procesoId : null;
}

/**
 * Contestó qué día llega (webhook): se guarda y, si ya se le puede proponer una
 * fecha, sale la pregunta de la cita. `atendida`: ese mensaje es la respuesta y
 * el asistente no contesta. Lo que no es claro lo conversa el asistente.
 */
export async function procesarLlegada(conversacionId: string, mensajeId: string, ahora: Date = new Date()): Promise<{ atendida: boolean }> {
  const db = createAdminClient();
  const { data: m } = await db.from("wa_mensajes").select("contenido, direccion").eq("id", mensajeId).maybeSingle();
  const f = m?.direccion === "entrante" ? respondeLlegada(m.contenido as string | null, hoy(ahora)) : null;
  if (!f) return { atendida: false };
  const procesoId = await esperandoLlegada(conversacionId, ahora);
  if (!procesoId) return { atendida: false };
  return { atendida: await guardarLlegada(procesoId, String(m!.contenido), ahora) };
}

/** Guarda lo que dijo y propone la cita. true si le salió el mensaje de la cita. */
export async function guardarLlegada(procesoId: string, texto: string, ahora: Date = new Date()): Promise<boolean> {
  const dijo = llegadaConFecha(texto.replace(/\s+/g, " ").trim().slice(0, 100), hoy(ahora));
  const { error } = await createAdminClient().from("procesos_contratacion").update({ llegada_ciudad: dijo }).eq("id", procesoId);
  if (error) return false;
  await registrarEvento(procesoId, { tipo: "cita", detalle: { accion: "dijo_llegada", texto: dijo } }, ACTOR_SISTEMA);
  const r = await citarAutomaticamente(procesoId);
  return r?.ok === true && (r.envio === "enviado" || r.envio === "prueba");
}

/** La fecha que Gestivo le propone solo a ese aspirante: si vive lejos, con tiempo para llegar (15-dic-2026). */
async function citaPropuestaPara(p: ProcesoAgenda, ajustes: { clave: string; valor: unknown }[], ahora: Date = new Date(), noAntes: string | null = null): Promise<{ fecha: string; hora: string }> {
  const llega = noCitarAntesDe(await datosDeLlegada(p, ajustes), hoy(ahora));
  return citaPropuesta(ahora, true, llega && noAntes ? (llega > noAntes ? llega : noAntes) : (llega ?? noAntes));
}

/**
 * ¿Es hora de escribirle por cuenta propia? Dentro del horario de los mensajes
 * automáticos o si acaba de escribir (15-dic-2026: la propuesta de cita salía a
 * las 12:30 de la noche, cuando terminaban los antecedentes).
 */
async function esHoraDeEscribirle(p: ProcesoAgenda, ahora: Date): Promise<boolean> {
  if (p.origen === "chat_prueba") return true;
  const { leerConfigSeguimiento } = await import("@/lib/comunicaciones/seguimiento-ejecutar");
  const { config } = await leerConfigSeguimiento();
  if (enHorario(ahora, config.horaDesde, config.horaHasta)) return true;
  const { data } = await createAdminClient().from("wa_conversaciones").select("ultimo_entrante_at").eq("proceso_id", p.id).order("ultimo_entrante_at", { ascending: false, nullsFirst: false }).limit(1).maybeSingle();
  const ultimo = Date.parse((data?.ultimo_entrante_at as string | null) ?? "");
  return Number.isFinite(ultimo) && ahora.getTime() - ultimo < 30 * 60_000;
}

interface ConversacionAgenda {
  id: string;
  telefono: string;
  ultimoEntranteAt: string | null;
}

/**
 * Conversación de WhatsApp del proceso: la enlazada o, si el proceso se creó a
 * mano, la del celular (crea el contacto y la conversación si no existen).
 * null si es un candidato del chat de prueba o no tiene celular.
 */
export async function conversacionDeProceso(p: Pick<ProcesoAgenda, "id" | "celular" | "origen" | "nombre">): Promise<ConversacionAgenda | null> {
  if (p.origen === "chat_prueba") return null;
  const db = createAdminClient();
  const { data: enlazada } = await db
    .from("wa_conversaciones")
    .select("id, ultimo_entrante_at, wa_contactos(telefono)")
    .eq("proceso_id", p.id)
    .order("ultimo_mensaje_at", { ascending: false, nullsFirst: false })
    .limit(1)
    .maybeSingle();
  const tel = (c: unknown) => ((Array.isArray(c) ? c[0] : c) as { telefono?: string } | null)?.telefono ?? null;
  if (enlazada && tel(enlazada.wa_contactos)) {
    return { id: enlazada.id as string, telefono: tel(enlazada.wa_contactos)!, ultimoEntranteAt: (enlazada.ultimo_entrante_at as string | null) ?? null };
  }
  const d = (p.celular ?? "").replace(/\D/g, "");
  if (d.length < 10) return null;
  const telefono = d.length === 10 ? `57${d}` : d;
  const { data: contacto, error: eContacto } = await db
    .from("wa_contactos")
    .upsert({ telefono, updated_at: new Date().toISOString() }, { onConflict: "telefono" })
    .select("id")
    .single();
  if (eContacto || !contacto) return null;
  const { data: conv, error: eConv } = await db
    .from("wa_conversaciones")
    .upsert({ contacto_id: contacto.id }, { onConflict: "contacto_id" })
    .select("id, ultimo_entrante_at, proceso_id")
    .single();
  if (eConv || !conv) return null;
  if (!conv.proceso_id) await db.from("wa_conversaciones").update({ proceso_id: p.id }).eq("id", conv.id);
  return { id: conv.id as string, telefono, ultimoEntranteAt: (conv.ultimo_entrante_at as string | null) ?? null };
}

/** Variables de los mensajes de cita para ese proceso, fecha y hora. */
async function valoresDeCita(p: ProcesoAgenda, fecha: string, hora: string): Promise<Record<string, string>> {
  const ajustes = await leerAjustes();
  const nombre = nombreDePila(p.nombre, p.licencia_runt?.nombreNoCoincide ? null : p.licencia_runt?.nombre);
  const laboratorio = await laboratorioEnTexto(p.id);
  return { ...valoresFijos(ajustes), ...(laboratorio ? { laboratorio } : {}), nombre, fecha: fechaEnTexto(fecha), hora: horaEnTexto(hora) };
}

/**
 * «{laboratorio}» del aspirante: nombre y dirección de su laboratorio, o del
 * predeterminado (21-nov-2026). null sin laboratorios (vale el ajuste de
 * siempre, laboratorio_nombre). Consulta directa para no importar
 * laboratorios-servidor, que importa este archivo.
 */
async function laboratorioEnTexto(procesoId: string): Promise<string | null> {
  const db = createAdminClient();
  const { data: p, error } = await db.from("procesos_contratacion").select("laboratorio_id").eq("id", procesoId).maybeSingle();
  if (error) return null;
  const consulta = db.from("seleccion_laboratorios").select("nombre, direccion");
  const { data: lab } = p?.laboratorio_id
    ? await consulta.eq("id", p.laboratorio_id).maybeSingle()
    : await consulta.eq("predeterminado", true).eq("activo", true).maybeSingle();
  if (!lab) return null;
  return [lab.nombre, lab.direccion].filter(Boolean).join(", ");
}

export interface VistaCitacion {
  texto: string;
  /** Cómo saldría: texto libre, plantilla de Meta, solo en el chat de prueba, o no se puede enviar. */
  canal: "texto" | "plantilla" | "prueba" | "no_sale";
  aviso: string | null;
}

/** Lo que saldría al citar: el texto y por dónde, o por qué no se puede enviar. */
export async function vistaCitacion(procesoId: string, cuando: { fecha: string; hora: string }, clave: ClaveCita = "citacion"): Promise<VistaCitacion | null> {
  const p = await leerProceso(procesoId);
  const { m } = await mensajeDeCita(clave);
  if (!p || !m) return null;
  const valores = await valoresDeCita(p, cuando.fecha, cuando.hora);
  const nota = clave === "citacion" ? notaDeCitacion(p, await leerAjustes()) : clave === "consulta_cita" ? notaDeTraslado(p, await leerAjustes()) : null;
  const { texto, aprobada, parametros } = prepararMensaje(m, valores, nota);
  const sinDireccion = !valores.direccion?.trim() ? "Falta la dirección de la sede (Candidatos › Selección › Datos de los mensajes): el mensaje sale sin ella." : null;
  if (p.origen === "chat_prueba") return { texto, canal: "prueba", aviso: sinDireccion };
  const conv = await conversacionDeProceso(p);
  if (!conv) return { texto, canal: "no_sale", aviso: "El proceso no tiene celular ni conversación de WhatsApp: la cita se crea, pero hay que avisarle por otro medio." };
  if (ventanaAbierta(conv.ultimoEntranteAt, new Date())) return { texto, canal: "texto", aviso: sinDireccion };
  if (aprobada && parametros) return { texto, canal: "plantilla", aviso: "Han pasado más de 24 horas desde su último mensaje: sale por la plantilla aprobada de WhatsApp." };
  return {
    texto,
    canal: "no_sale",
    aviso: !aprobada
      ? "Han pasado más de 24 horas desde su último mensaje y este mensaje no tiene plantilla aprobada: queda como borrador en la bandeja."
      : "Han pasado más de 24 horas y falta la dirección de la sede para la plantilla: queda como borrador en la bandeja.",
  };
}

/** Envía un mensaje de cita (o lo devuelve para el chat de prueba). */
async function avisar(
  p: ProcesoAgenda,
  clave: string,
  cuando: { fecha: string; hora: string },
  opciones: {
    directo: boolean;
    nota?: string | null;
    firma?: string | null;
    extra?: Record<string, string>;
    /** El texto que la persona ajustó en el diálogo para este aspirante (N4). */
    textoPropio?: string | null;
    /**
     * Nadie vio el mensaje antes (lo envía Gestivo solo, por ejemplo la cita automática):
     * si el mensaje está en «revisar antes de enviar», queda como borrador (N2, 25-nov-2026).
     */
    respetarRevisar?: boolean;
    /** No enviar: dejarlo como borrador para una persona. */
    soloBorrador?: boolean;
  }
): Promise<{ envio: EnvioAgenda; texto: string }> {
  const { m } = await mensajeDeCita(clave);
  if (!m) return { envio: "sin_catalogo", texto: "" };
  const valores = { ...(await valoresDeCita(p, cuando.fecha, cuando.hora)), ...(opciones.extra ?? {}) };
  const texto = textoPropioValido(opciones.textoPropio) ?? prepararMensaje(m, valores, opciones.nota).texto;
  if (p.origen === "chat_prueba") {
    anotarMensajePrueba({ clave, texto, procesoId: p.id });
    return { envio: "prueba", texto };
  }
  const conv = await conversacionDeProceso(p);
  if (!conv) return { envio: "sin_conversacion", texto };
  if (opciones.directo || opciones.soloBorrador) {
    const soloBorrador = opciones.soloBorrador === true || (opciones.respetarRevisar === true && m.modo === "revisar");
    const r = await enviarMensajeDirecto({
      conversacionId: conv.id,
      telefono: conv.telefono,
      ultimoEntranteAt: conv.ultimoEntranteAt,
      mensaje: m,
      valores,
      nota: opciones.nota,
      firma: opciones.firma,
      borradorSiNoSale: true,
      textoPropio: opciones.textoPropio,
      soloBorrador,
    });
    return { envio: r.resultado, texto: r.texto };
  }
  // A un mensaje automático le falta un dato (por ejemplo, el laboratorio sin
  // configurar): no sale a medias; queda como borrador para que una persona lo complete.
  const faltan = (m.variables ?? []).filter((v) => !valores[v]?.trim());
  if (faltan.length > 0) {
    const r = await enviarMensajeDirecto({ conversacionId: conv.id, telefono: conv.telefono, ultimoEntranteAt: conv.ultimoEntranteAt, mensaje: m, valores, soloBorrador: true });
    return { envio: r.resultado, texto: r.texto };
  }
  const resultado = await enviarMensajeSeleccion({ conversacionId: conv.id, telefono: conv.telefono, ultimoEntranteAt: conv.ultimoEntranteAt, mensaje: m, valores });
  return { envio: resultado, texto };
}

/** Mensaje del catálogo para un proceso (exámenes, escuela…), con las mismas reglas de envío. */
export async function avisarProceso(
  procesoId: string,
  clave: string,
  cuando: { fecha: string; hora: string },
  opciones: { directo: boolean; firma?: string | null; extra?: Record<string, string>; soloBorrador?: boolean } = { directo: false }
): Promise<{ envio: EnvioAgenda; texto: string }> {
  const p = await leerProceso(procesoId);
  if (!p) return { envio: "sin_conversacion", texto: "" };
  return avisar(p, clave, cuando, opciones);
}

function validarCuando(c: { fecha: string; hora: string }): string | null {
  if (!FECHA_RE.test(c.fecha ?? "") || !fechaCreible(c.fecha)) return "La fecha de la cita no es válida: revise el año.";
  if (!HORA_RE.test(hhmm(c.hora))) return "La hora de la cita no es válida.";
  return null;
}

/** Citas del proceso, de la más reciente a la más vieja (vacío si falta la migración). */
export async function citasDeProceso(procesoId: string): Promise<Cita[]> {
  const { data, error } = await createAdminClient().from("seleccion_citas").select("*").eq("proceso_id", procesoId).order("created_at", { ascending: false });
  if (error) return [];
  return (data ?? []) as Cita[];
}

/** La cita de prueba de manejo que sigue en pie, si la hay. */
export async function citaVigenteDeProceso(procesoId: string): Promise<Cita | null> {
  return (await citasDeProceso(procesoId)).find((c) => c.tipo === "prueba_manejo" && citaVigente(c)) ?? null;
}

/**
 * La cita de prueba de manejo sobre la que conversa el asistente: la que sigue
 * en pie o, si no hay, la última si quedó en «No asistió» (para ofrecerle
 * reprogramar). `citas` viene de la más reciente a la más vieja.
 */
function citaQueAtiendeElAsistente(citas: Cita[]): Cita | null {
  // Prueba de manejo y salida de reconocimiento de ruta: la que sigue en pie más próxima.
  const conSeguimiento = citas.filter((c) => c.tipo === "prueba_manejo" || c.tipo === "reconocimiento");
  const vigente = conSeguimiento.filter((c) => citaVigente(c)).sort((x, y) => `${x.fecha} ${x.hora}`.localeCompare(`${y.fecha} ${y.hora}`))[0];
  if (vigente) return vigente;
  const ultima = conSeguimiento.find((c) => c.estado !== "reprogramada" && c.estado !== "cancelada");
  return ultima?.estado === "no_asistio" ? ultima : null;
}

/**
 * El único día al que el asistente puede mover la cita (pedido de GH del
 * 22-nov-2026, para que el proceso no se alargue): el siguiente día hábil con
 * cita desde mañana, sin el de la cita actual. Prueba de manejo: un día con
 * prueba, a su hora. Reconocimiento: un día en que el profesor puede, a la
 * hora del reconocimiento. null si no hay en 30 días.
 *
 * Si Gestivo ya le ofreció otra fecha (28-dic-2026, ./otra-fecha) y sigue en pie,
 * es esa; si dijo que esa tampoco puede, la que siga después.
 */
async function siguienteDiaParaMover(cita: Pick<Cita, "tipo" | "fecha"> & Partial<Pick<Cita, "id" | "proceso_id" | "oferta_fecha">>): Promise<{ fecha: string; hora: string } | null> {
  const ahora = new Date();
  const [a, ex] = await Promise.all([leerAjustesAgenda(), excepcionesProximas(ahora)]);
  let d = hoy(ahora);
  const oferta = cita.oferta_fecha ?? null;
  if (oferta && cita.proceso_id) {
    if (await rechazoLaOferta(cita.proceso_id, oferta)) d = oferta > d ? oferta : d;
    else {
      const horaOferta = horaDelDia(oferta, a, ex);
      if (ofertaSigueEnPie({ fecha: oferta, horaDelDia: horaOferta, hoy: d, hora: horaBogota(ahora), limiteMismoDia: a.citaLimiteMismoDia })) return { fecha: oferta, hora: horaOferta! };
    }
  }
  for (let i = 0; i < 30; i++) {
    d = enDias(d, 1);
    if (d === cita.fecha) continue;
    if (cita.tipo === "reconocimiento") {
      if (esDiaHabilRecobro(d) && !ex.some((e) => e.fecha === d && !e.disponible)) return { fecha: d, hora: a.reconocimientoHora };
      continue;
    }
    const hora = horaDelDia(d, a, ex);
    if (hora) return { fecha: d, hora };
  }
  return null;
}

/** ¿Dijo que no puede en la fecha que Gestivo le ofreció? */
async function rechazoLaOferta(procesoId: string, fecha: string): Promise<boolean> {
  const { data } = await createAdminClient().from("procesos_contratacion_eventos").select("id").eq("proceso_id", procesoId).eq("detalle->>accion", "otra_fecha_no_puede").eq("detalle->>fecha", fecha).limit(1);
  return !!data?.length;
}

/**
 * La fecha que Gestivo le ofrece a quien no asistió o pidió otra (28-dic-2026):
 * desde mañana, después de la que no podía, y con tiempo para llegar si vive lejos.
 */
export async function fechaParaOfrecer(cita: Pick<Cita, "proceso_id" | "estado" | "fecha">, ahora: Date = new Date()): Promise<{ fecha: string; hora: string } | null> {
  const [p, ajustes] = await Promise.all([leerProceso(cita.proceso_id), leerAjustes()]);
  if (!p) return null;
  return citaPropuestaPara(p, ajustes, ahora, cita.estado === "pide_otra_fecha" ? enDias(cita.fecha, 1) : null);
}

/**
 * Dijo que sí a la fecha ofrecida: la cita se mueve a ese día, ya confirmada, y le
 * llega «Listo, te esperamos…». null si la fecha ya no sirve (sigue el asistente).
 */
export async function aceptarOferta(cita: Cita, actor: ActorProceso, ahora: Date = new Date()): Promise<ResultadoAgenda | null> {
  if (!cita.oferta_fecha) return null;
  const [a, ex] = await Promise.all([leerAjustesAgenda(), excepcionesProximas(ahora)]);
  const hora = horaDelDia(cita.oferta_fecha, a, ex);
  if (!ofertaSigueEnPie({ fecha: cita.oferta_fecha, horaDelDia: hora, hoy: hoy(ahora), hora: horaBogota(ahora), limiteMismoDia: a.citaLimiteMismoDia })) return null;
  const r = await reprogramarCita(cita.id, { fecha: cita.oferta_fecha, hora: hora! }, "aspirante", actor);
  if (r.ok && r.citaId) await confirmarCita(r.citaId, actor);
  return r;
}

/**
 * El asistente mueve la cita al día que aceptó la persona. Solo al siguiente
 * día disponible (el único que se le ofrece) y solo si no ha gastado las
 * reprogramaciones. No envía el aviso de reprogramación: el asistente ya se lo
 * dice en su respuesta.
 */
export async function reprogramarPorAsistente(procesoId: string, fecha: string, actor: ActorProceso): Promise<ResultadoAgenda> {
  const todas = await citasDeProceso(procesoId);
  const cita = citaQueAtiendeElAsistente(todas);
  if (!cita) {
    // Cita propuesta sin confirmar (1-dic-2026): la marca la guarda, en la fecha propuesta
    // (si no ha pasado) o en el siguiente día disponible, el único que se le ofrece.
    const prop = await propuestaPendiente(procesoId);
    if (!prop) return { ok: false, error: "No tiene una cita que mover." };
    // La citación (si se le preguntó con «consulta_cita») sale después de la respuesta del asistente.
    if (fecha === prop.fecha && !propuestaVencida(prop)) return confirmarPropuesta(procesoId, prop, actor, { sinAviso: true });
    const dia = await siguienteDiaParaMover({ tipo: "prueba_manejo", fecha: prop.fecha });
    if (!dia || dia.fecha !== fecha) return { ok: false, error: "Solo se puede citar en la fecha propuesta o en el siguiente día disponible." };
    return confirmarPropuesta(procesoId, { ...dia, clave: prop.clave }, actor, { sinAviso: true });
  }
  // Ya está en ese día (por ejemplo, «Sí, voy» guardó la propuesta mientras el asistente respondía con la marca).
  if (citaVigente(cita) && cita.fecha === fecha) return { ok: true, citaId: cita.id };
  const a = await leerAjustesAgenda();
  if (reprogramacionesDe(todas, cita.tipo) >= a.reprogramacionesMax) return { ok: false, error: "Ya gastó las reprogramaciones permitidas." };
  const dia = await siguienteDiaParaMover(cita);
  if (!dia || dia.fecha !== fecha) return { ok: false, error: "Solo se puede mover al siguiente día disponible." };
  const r = await reprogramarCita(cita.id, dia, "aspirante", actor, { avisar: false });
  // Aceptó ese día en el chat («Sí, claro») y el asistente le dijo que quedaba: ya está confirmada. Sin esto,
  // a las 11 salía la alerta de «no confirmó» de alguien que sí había confirmado (15-dic-2026).
  if (r.ok && r.citaId) await confirmarCita(r.citaId, actor);
  return r;
}

/** La cita en pie del proceso, en palabras, para que el asistente responda cuándo y dónde es. */
export async function citaParaAsistente(procesoId: string | null | undefined): Promise<CitaAsistente | null> {
  if (!procesoId) return null;
  const todas = await citasDeProceso(procesoId);
  const cita = citaQueAtiendeElAsistente(todas);
  if (!cita) {
    const prop = await propuestaPendiente(procesoId);
    if (!prop) return null;
    const siguiente = await siguienteDiaParaMover({ tipo: "prueba_manejo", fecha: prop.fecha });
    return {
      tipo: "prueba_manejo",
      propuesta: true,
      propuestaVencida: propuestaVencida(prop),
      citacionAparte: prop.clave === "consulta_cita",
      fechaIso: prop.fecha,
      noAsistio: false,
      opciones: siguiente ? [{ fecha: siguiente.fecha, texto: fechaEnTexto(siguiente.fecha), hora: horaEnTexto(siguiente.hora) }] : [],
      puedeReprogramar: true,
      fecha: fechaEnTexto(prop.fecha),
      hora: horaEnTexto(prop.hora),
      direccion: valoresFijos(await leerAjustes()).direccion.trim(),
      confirmada: false,
      pideOtraFecha: prop.otraFecha,
      trasladoPorSuCuenta: await trasladoPorSuCuenta(procesoId),
    };
  }
  const ajustes = await leerAjustes();
  const a = ajustesAgenda(ajustes);
  const siguiente = await siguienteDiaParaMover(cita);
  return {
    trasladoPorSuCuenta: cita.tipo === "prueba_manejo" ? await trasladoPorSuCuenta(procesoId) : false,
    tipo: cita.tipo === "reconocimiento" ? "reconocimiento" : "prueba_manejo",
    cuando: cuandoEs(cita, hoy(new Date()), horaBogota(new Date())),
    noAsistio: cita.estado === "no_asistio",
    opciones: siguiente ? [{ fecha: siguiente.fecha, texto: fechaEnTexto(siguiente.fecha), hora: horaEnTexto(siguiente.hora) }] : [],
    puedeReprogramar: reprogramacionesDe(todas, cita.tipo) < a.reprogramacionesMax,
    fecha: fechaEnTexto(cita.fecha),
    hora: horaEnTexto(cita.hora),
    direccion: valoresFijos(ajustes).direccion.trim(),
    confirmada: cita.estado === "confirmada",
    pideOtraFecha: cita.estado === "pide_otra_fecha",
  };
}

/**
 * La cita de exámenes médicos en pie (fase 1 o 2, de hoy en adelante), en
 * palabras, para el asistente (27-nov-2026). null si no tiene.
 */
export async function examenParaAsistente(procesoId: string | null | undefined, ahora: Date = new Date()): Promise<ExamenAsistente | null> {
  if (!procesoId) return null;
  const h = hoy(ahora);
  const [citas, { data: hechos }] = await Promise.all([
    citasDeProceso(procesoId),
    createAdminClient().from("seleccion_examenes").select("fase").eq("proceso_id", procesoId).in("resultado", ["apto", "no_apto"]),
  ]);
  // La fase que ya tiene resultado no se le anuncia, aunque la cita siga en pie (16-dic-2026).
  const hecha = new Set((hechos ?? []).map((e) => `examen_f${e.fase}`));
  const cita = citas
    .filter((c) => (c.tipo === "examen_f1" || c.tipo === "examen_f2") && !hecha.has(c.tipo) && (c.estado === "programada" || c.estado === "confirmada") && c.fecha >= h)
    .sort((x, y) => `${x.fecha} ${x.hora}`.localeCompare(`${y.fecha} ${y.hora}`))[0];
  if (!cita) return null;
  return {
    fase: cita.tipo === "examen_f2" ? 2 : 1,
    fecha: fechaEnTexto(cita.fecha),
    hora: horaEnTexto(cita.hora),
    lugar: await laboratorioEnTexto(procesoId).catch(() => null),
    cuando: cuandoEs(cita, h, horaBogota(ahora)),
  };
}

/** Lo mismo, a partir de la conversación de WhatsApp. */
export async function examenDeConversacion(conversacionId: string): Promise<ExamenAsistente | null> {
  const { data } = await createAdminClient().from("wa_conversaciones").select("proceso_id").eq("id", conversacionId).maybeSingle();
  return examenParaAsistente((data?.proceso_id as string | null) ?? null);
}

/** Lo mismo, a partir de la conversación de WhatsApp. */
export async function citaDeConversacion(conversacionId: string): Promise<CitaAsistente | null> {
  const { data } = await createAdminClient().from("wa_conversaciones").select("proceso_id").eq("id", conversacionId).maybeSingle();
  return citaParaAsistente((data?.proceso_id as string | null) ?? null);
}

async function crearCita(procesoId: string, tipo: Cita["tipo"], cuando: { fecha: string; hora: string }, actor: ActorProceso): Promise<string | null> {
  const { data, error } = await createAdminClient()
    .from("seleccion_citas")
    .insert({ proceso_id: procesoId, tipo, fecha: cuando.fecha, hora: hhmm(cuando.hora), creada_por: actor.userEmail })
    .select("id")
    .single();
  if (error) {
    console.error("[agenda] no se pudo crear la cita:", error.message);
    return null;
  }
  return data.id as string;
}

/** Cita de otro tipo (laboratorio…) sin mensaje: la crea quien registra el paso anterior. */
export async function crearCitaSimple(procesoId: string, tipo: Cita["tipo"], cuando: { fecha: string; hora: string }, actor: ActorProceso): Promise<string | null> {
  return crearCita(procesoId, tipo, cuando, actor);
}

/**
 * Cita al aspirante a la siguiente salida de reconocimiento de ruta (21-nov-2026):
 * el siguiente día hábil en que el profesor puede, a la hora del ajuste
 * `reconocimiento_hora`, y le avisa con `clave` («reconocimiento_ruta» la
 * primera vez, al pasar la fase 2; «reconocimiento_siguiente» después de cada
 * salida que no completa las rutas). Si ya tiene una salida en pie, no crea otra.
 */
export async function citarReconocimiento(
  procesoId: string,
  clave: "reconocimiento_ruta" | "reconocimiento_siguiente",
  actor: ActorProceso,
  extra: Record<string, string> = {}
): Promise<ResultadoAgenda> {
  const p = await leerProceso(procesoId);
  if (!p) return { ok: false, error: "El proceso no existe." };
  if (p.estado === "contratado" || p.estado === "cierre") return { ok: false, error: "El proceso ya está cerrado o contratado." };
  const deRuta = (await citasDeProceso(procesoId)).filter((c) => c.tipo === "reconocimiento");
  const enPie = deRuta.find((c) => citaVigente(c));
  if (enPie) return { ok: true, citaId: enPie.id };
  // Desde hoy o, si la última salida citada es posterior (se registró antes de tiempo), desde esa: nunca dos el mismo día.
  const hoy = fechaBogota(new Date().toISOString());
  const ultima = deRuta.filter((c) => c.estado !== "cancelada" && c.estado !== "reprogramada").map((c) => c.fecha).sort().pop();
  const desde = ultima && ultima > hoy ? ultima : hoy;
  const [a, excepciones] = await Promise.all([leerAjustesAgenda(), leerDisponibilidad(desde, sumarDiasTexto(desde, 70))]);
  const cuando = { fecha: proximaFechaReconocimiento(desde, excepciones), hora: a.reconocimientoHora };
  const citaId = await crearCita(procesoId, "reconocimiento", cuando, actor);
  if (!citaId) return { ok: false, error: "No se pudo crear la cita del reconocimiento de ruta." };
  const { envio, texto } = await avisar(p, clave, cuando, { directo: false, extra });
  await registrarEvento(procesoId, { tipo: "cita", detalle: { accion: "citado", tipo: "reconocimiento", fecha: cuando.fecha, hora: cuando.hora, envio } }, actor);
  return { ok: true, citaId, envio, texto };
}

/**
 * El encargado del reconocimiento cita al aspirante en el día y la hora que
 * elige (24-nov-2026): si ya tiene una salida en pie, se mueve (por la
 * empresa, sin contarle reprogramación); si no, se crea y se le avisa con
 * «reconocimiento_ruta» (la primera) o «reconocimiento_siguiente».
 */
export async function citarReconocimientoEn(
  procesoId: string,
  cuando: { fecha: string; hora: string },
  actor: ActorProceso,
  extra: Record<string, string> = {}
): Promise<ResultadoAgenda> {
  if (!FECHA_RE.test(cuando.fecha ?? "") || !HORA_RE.test(hhmm(cuando.hora ?? ""))) return { ok: false, error: "Elija el día y la hora." };
  if (cuando.fecha < fechaBogota(new Date().toISOString())) return { ok: false, error: "Ese día ya pasó." };
  const p = await leerProceso(procesoId);
  if (!p) return { ok: false, error: "El proceso no existe." };
  if (p.estado === "contratado" || p.estado === "cierre") return { ok: false, error: "El proceso ya está cerrado o contratado." };
  const deRuta = (await citasDeProceso(procesoId)).filter((c) => c.tipo === "reconocimiento");
  const enPie = deRuta.find((c) => citaVigente(c));
  if (enPie) return reprogramarCita(enPie.id, { fecha: cuando.fecha, hora: hhmm(cuando.hora) }, "empresa", actor);
  const yaFue = deRuta.some((c) => c.estado === "asistio");
  const clave = yaFue ? "reconocimiento_siguiente" : "reconocimiento_ruta";
  const citaId = await crearCita(procesoId, "reconocimiento", { fecha: cuando.fecha, hora: hhmm(cuando.hora) }, actor);
  if (!citaId) return { ok: false, error: "No se pudo crear la cita del reconocimiento de ruta." };
  const { envio, texto } = await avisar(p, clave, cuando, { directo: false, extra });
  await registrarEvento(procesoId, { tipo: "cita", detalle: { accion: "citado", tipo: "reconocimiento", fecha: cuando.fecha, hora: hhmm(cuando.hora), envio } }, actor);
  return { ok: true, citaId, envio, texto };
}

/** Cancela las salidas de reconocimiento en pie (completó las rutas o no continúa). */
export async function cancelarReconocimientos(procesoId: string, actor: ActorProceso, motivo: string): Promise<number> {
  const { data } = await createAdminClient()
    .from("seleccion_citas")
    .update({ estado: "cancelada" })
    .eq("proceso_id", procesoId)
    .eq("tipo", "reconocimiento")
    .in("estado", ["programada", "confirmada", "pide_otra_fecha"])
    .select("id, fecha, hora");
  for (const c of data ?? []) {
    await registrarEvento(procesoId, { tipo: "cita", detalle: { accion: "cancelada", tipo: "reconocimiento", motivo, fecha: c.fecha, hora: hhmm(String(c.hora)) } }, actor);
  }
  return data?.length ?? 0;
}

/** La salida de reconocimiento en pie de hoy, si la hay (al registrar una salida, queda «llegó»). */
export async function reconocimientoDeHoy(procesoId: string): Promise<Cita | null> {
  const hoy = fechaBogota(new Date().toISOString());
  return (await citasDeProceso(procesoId)).find((c) => c.tipo === "reconocimiento" && c.fecha === hoy && citaVigente(c)) ?? null;
}

const sumarDiasTexto = (fecha: string, dias: number) => {
  const d = new Date(`${fecha}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + dias);
  return d.toISOString().slice(0, 10);
};

/**
 * Cita al aspirante a la prueba de manejo: crea la cita, pasa el proceso a
 * «Citado», llena la fecha de citación y envía la citación de una vez (la
 * persona que cita ya vio el mensaje). Si ya tiene una cita en pie, la reprograma.
 * Desde el 4-dic-2026 una persona cita así solo si ya lo acordó con el
 * aspirante; si no, se le pregunta primero (proponerCita).
 */
export async function citarProceso(
  procesoId: string,
  cuando: { fecha: string; hora: string },
  actor: ActorProceso,
  /**
   * `textoPropio`: el mensaje ajustado en el diálogo. `automatica`: la cita Gestivo solo, sin que nadie vea el mensaje.
   * `confirmada`: el aspirante aceptó una propuesta que ya era la citación completa (queda confirmada y no se le reenvía).
   * `yaCitado`: Gestión Humana ya lo citó por otro medio (llamada, en persona; 10-dic-2026): se guarda la
   * cita confirmada y pasa a «Citado» sin enviarle nada, para seguir el proceso desde la ficha.
   */
  opciones: { textoPropio?: string | null; automatica?: boolean; confirmada?: boolean; yaCitado?: boolean } = {}
): Promise<ResultadoAgenda> {
  const mal = validarCuando(cuando);
  if (mal) return { ok: false, error: mal };
  const p = await leerProceso(procesoId);
  if (!p) return { ok: false, error: "El proceso no existe." };
  if (p.estado === "contratado" || p.estado === "cierre") return { ok: false, error: "El proceso ya está cerrado o contratado." };

  const vigente = await citaVigenteDeProceso(procesoId);
  if (vigente) return reprogramarCita(vigente.id, cuando, "empresa", actor, { textoPropio: opciones.textoPropio });
  // Quien ya presentó la prueba (escuela, exámenes…) no vuelve a «Citado».
  if (!["pendiente", "antecedentes", "citado"].includes(p.estado)) return { ok: false, error: "Este aspirante ya pasó por la prueba de manejo: no se cita de nuevo desde aquí." };

  const ajustes = await leerAjustes();
  // Las fases en orden (4-dic-2026): no se cita hasta que lo anterior esté listo.
  const faltan = await faltaParaCitar(procesoId);
  if (faltan.length) return { ok: false, error: errorFaltaParaCitar(faltan), faltan };

  const citaId = await crearCita(procesoId, "prueba_manejo", cuando, actor);
  if (!citaId) return { ok: false, error: "No se pudo crear la cita (¿falta aplicar la migración de la entrega 2?)." };
  const db = createAdminClient();
  if (opciones.yaCitado) {
    await db.from("seleccion_citas").update({ estado: "confirmada", confirmada_at: new Date().toISOString() }).eq("id", citaId);
    await cambiarEstadoProceso(procesoId, "citado", { actor, detalle: { motivo: "Citado a la prueba de manejo por otro medio (registrado en la ficha, sin enviar mensaje)." } });
    await db.from("procesos_contratacion").update({ fecha_citacion: cuando.fecha }).eq("id", procesoId);
    await registrarEvento(procesoId, { tipo: "cita", detalle: { accion: "citado", a_mano: true, fecha: cuando.fecha, hora: hhmm(cuando.hora) } }, actor);
    return { ok: true, citaId, yaCitado: true };
  }
  if (opciones.confirmada) await db.from("seleccion_citas").update({ estado: "confirmada", confirmada_at: new Date().toISOString() }).eq("id", citaId);
  await cambiarEstadoProceso(procesoId, "citado", {
    actor,
    detalle: {
      motivo: opciones.confirmada ? "Confirmó la cita propuesta a la prueba de manejo." : "Citado a la prueba de manejo.",
    },
  });
  await db.from("procesos_contratacion").update({ fecha_citacion: cuando.fecha }).eq("id", procesoId);
  if (opciones.confirmada) {
    await registrarEvento(procesoId, { tipo: "cita", detalle: { accion: "citado", confirmo: true, fecha: cuando.fecha, hora: hhmm(cuando.hora) } }, actor);
    return { ok: true, citaId };
  }
  const { envio, texto } = await avisar(p, "citacion", cuando, {
    directo: true,
    nota: notaDeCitacion(p, ajustes),
    firma: actor.userEmail,
    textoPropio: opciones.textoPropio,
    respetarRevisar: opciones.automatica === true,
  });
  await registrarEvento(procesoId, { tipo: "cita", detalle: { accion: "citado", fecha: cuando.fecha, hora: hhmm(cuando.hora), envio } }, actor);
  return { ok: true, citaId, texto, envio, clave: "citacion" };
}

/**
 * El aspirante dijo que sí a la pregunta antes de citar (doble confirmación,
 * 5-dic-2026): todavía NO se guarda la cita ni cambia la etapa. Le sale la
 * citación completa (lugar, qué traer), que le pide confirmar que viene, y esa
 * citación queda como la propuesta en espera: la cita se guarda cuando la
 * confirme (confirmarPropuesta). Con `sinAviso`, la citación la envía quien
 * llamó después de su propia respuesta (enviarCitacionPendiente).
 */
async function aceptarPregunta(procesoId: string, cuando: { fecha: string; hora: string }, actor: ActorProceso, opciones: { sinAviso?: boolean } = {}): Promise<ResultadoAgenda> {
  const mal = validarCuando(cuando);
  if (mal) return { ok: false, error: mal };
  const p = await leerProceso(procesoId);
  if (!p) return { ok: false, error: "El proceso no existe." };
  if (!["pendiente", "antecedentes"].includes(p.estado)) return { ok: false, error: "Solo se propone cita a quien todavía no está citado." };
  const dia = { fecha: cuando.fecha, hora: hhmm(cuando.hora) };
  if (opciones.sinAviso) {
    await registrarEvento(procesoId, { tipo: "cita", detalle: { accion: "propuesta", tipo: "prueba_manejo", clave: "citacion", acepto: true, ...dia, envio: null } }, actor);
    return { ok: true, citacionPendiente: true, clave: "citacion", preguntada: true };
  }
  // Directa aunque la citación esté en «revisar antes de enviar»: la fecha ya la aceptó
  // el aspirante y el resto del mensaje es fijo (lugar, qué traer).
  const { envio, texto } = await avisar(p, "citacion", dia, { directo: true, nota: notaDeCitacion(p, await leerAjustes()), firma: actor.userEmail });
  await registrarEvento(procesoId, { tipo: "cita", detalle: { accion: "propuesta", tipo: "prueba_manejo", clave: "citacion", acepto: true, ...dia, envio } }, actor);
  return { ok: true, texto, envio, clave: "citacion", preguntada: true };
}

/**
 * La citación de quien aceptó la fecha con el asistente (4-dic-2026): sale
 * después de la respuesta del asistente, no antes. Desde el 5-dic-2026 la cita
 * todavía no está guardada: la citación es la propuesta que espera su
 * confirmación. No hace nada si no hay una fecha aceptada en espera.
 */
export async function enviarCitacionPendiente(procesoId: string, actor: ActorProceso = ACTOR_SISTEMA): Promise<{ envio: EnvioAgenda; texto: string } | null> {
  const p = await leerProceso(procesoId);
  const prop = p ? await propuestaPendiente(procesoId) : null;
  if (!p || !prop || !prop.acepto) return null;
  const cuando = { fecha: prop.fecha, hora: hhmm(prop.hora) };
  const r = await avisar(p, "citacion", cuando, { directo: true, nota: notaDeCitacion(p, await leerAjustes()), firma: actor.userEmail });
  await registrarEvento(procesoId, { tipo: "cita", detalle: { accion: "citacion_enviada", ...cuando, envio: r.envio } }, actor);
  return r;
}

/**
 * Cita propuesta (pedido de GH del 1-dic-2026): Gestivo le envía la citación
 * con la fecha y la hora, pero la cita no se guarda ni el proceso pasa a
 * «Citado» hasta que el aspirante confirme («Sí, voy» o lo que le diga al
 * asistente). Antes se guardaba de una vez y quedaban citados aspirantes que
 * no podían ir (por ejemplo, porque viven en otra ciudad). La propuesta queda
 * como evento del proceso: no hace falta migración.
 */
export interface PropuestaCita {
  fecha: string;
  hora: string;
  /** Cuándo se propuso. */
  at: string;
  /** Dijo que no puede o pidió otra fecha. */
  otraFecha: boolean;
  /** El cron ya dejó el chat para que una persona lo llame. */
  avisada: boolean;
  /**
   * Con qué se le preguntó: «consulta_cita» (solo la pregunta, 4-dic-2026: al
   * aceptar sale la citación) o «citacion» (la citación completa, como antes).
   */
  clave: "consulta_cita" | "citacion";
  /** Cómo salió el mensaje: «enviado», «borrador» (en la bandeja de Comunicaciones), «sin_conversacion»… */
  envio: string | null;
  /** Ya dijo que sí a la pregunta y se le envió la citación: falta que la confirme (5-dic-2026). */
  acepto: boolean;
}

const ACCIONES_PROPUESTA = ["propuesta", "propuesta_otra_fecha", "propuesta_sin_respuesta", "citado", "citacion_enviada"];

/** La propuesta de cita que espera la confirmación del aspirante, o null. */
export async function propuestaPendiente(procesoId: string): Promise<PropuestaCita | null> {
  return propuestaCon(procesoId, await eventosDePropuesta(procesoId));
}

/** Los eventos de la cita, del más reciente al más viejo; vacío si ya pasó de «Antecedentes». */
async function eventosDePropuesta(procesoId: string): Promise<EventoPropuesta[]> {
  const db = createAdminClient();
  const { data: p } = await db.from("procesos_contratacion").select("estado").eq("id", procesoId).maybeSingle();
  if (!p || !["pendiente", "antecedentes"].includes(p.estado as string)) return [];
  const { data: eventos } = await db
    .from("procesos_contratacion_eventos")
    .select("detalle, created_at")
    .eq("proceso_id", procesoId)
    .eq("tipo", "cita")
    .in("detalle->>accion", ACCIONES_PROPUESTA)
    .gte("created_at", await inicioVigenteProceso(procesoId))
    .order("created_at", { ascending: false })
    .limit(30);
  return (eventos ?? []) as EventoPropuesta[];
}

async function propuestaCon(procesoId: string, lista: EventoPropuesta[]): Promise<PropuestaCita | null> {
  return propuestaDeEventos(lista, lista.some((e) => e.detalle?.accion === "propuesta") ? await citasDeProceso(procesoId) : []);
}

/** Cada vez que se le propuso una cita, para el plan (./plan-propuesta). */
export function enviosDeEventos(eventos: readonly EventoPropuesta[]): EnvioPropuesta[] {
  const texto = (v: unknown) => (typeof v === "string" ? v : null);
  const salida: EnvioPropuesta[] = [];
  let aparte: string | null = null;
  // Del más reciente al más viejo: la citación de quien aceptó con el asistente sale en un evento aparte, después.
  for (const { detalle: d, created_at } of eventos) {
    if (d?.accion === "citacion_enviada") aparte ??= texto(d.envio);
    if (d?.accion !== "propuesta") continue;
    salida.push({ at: created_at, envio: texto(d.envio) ?? aparte, fecha: texto(d.fecha) });
    aparte = null;
  }
  return salida;
}

/**
 * Lo que Gestivo va a hacer con esa propuesta (./plan-propuesta). Los textos del
 * chat solo se leen si hacen falta: si ya le toca a una persona, no.
 */
export async function planDePropuesta(prop: PropuestaCita, envios: EnvioPropuesta[], conv: FilaChatPropuesta | null | undefined, ahora: Date = new Date()): Promise<PlanPropuesta> {
  const base = {
    prop,
    envios: envios.filter((e) => ahora.getTime() - Date.parse(e.at) < DIAS_PROPUESTAS * 86_400_000),
    chat: conv
      ? { pausado: !!conv.agente_pausado, cerrado: conv.estado === "cerrada", prefiltro: conv.prefiltro ?? null, ultimoEntranteAt: conv.ultimo_entrante_at ?? null, ultimoMensajeAt: conv.ultimo_mensaje_at ?? null }
      : null,
    hoy: hoy(ahora),
    hora: horaBogota(ahora),
    ahora,
  };
  const sinTextos = planPropuesta(base);
  return conv && sinTextos.que ? planPropuesta({ ...base, textos: await ultimosTextos(conv.id) }) : sinTextos;
}

/** Lo que el plan necesita del chat (wa_conversaciones). */
export interface FilaChatPropuesta {
  id: string;
  agente_pausado?: boolean | null;
  estado?: string | null;
  prefiltro?: Partial<DatosPrefiltro> | null;
  ultimo_entrante_at?: string | null;
  ultimo_mensaje_at?: string | null;
}
export const COLUMNAS_CHAT_PROPUESTA = "id, proceso_id, agente_pausado, estado, prefiltro, ultimo_entrante_at, ultimo_mensaje_at";

/** Lo mismo para un proceso; null si no espera la respuesta de una propuesta. */
export async function propuestaConPlan(procesoId: string, ahora: Date = new Date()): Promise<{ prop: PropuestaCita; plan: PlanPropuesta } | null> {
  const eventos = await eventosDePropuesta(procesoId);
  const prop = eventos.length ? await propuestaCon(procesoId, eventos) : null;
  if (!prop) return null;
  const { data: conv } = await createAdminClient()
    .from("wa_conversaciones")
    .select(COLUMNAS_CHAT_PROPUESTA)
    .eq("proceso_id", procesoId)
    .order("ultimo_mensaje_at", { ascending: false, nullsFirst: false })
    .limit(1)
    .maybeSingle();
  return { prop, plan: await planDePropuesta(prop, enviosDeEventos(eventos), conv as FilaChatPropuesta | null, ahora) };
}

export interface EventoPropuesta {
  detalle: Record<string, unknown> | null;
  created_at: string;
}

/** La propuesta en pie con lo ya leído: `eventos`, los de la cita del más reciente al más viejo. */
export function propuestaDeEventos(eventos: readonly EventoPropuesta[], citas: readonly Cita[]): PropuestaCita | null {
  let otraFecha = false;
  let avisada = false;
  let aparte: string | null = null;
  for (const e of eventos) {
    const d = e.detalle ?? {};
    // La citación que salió después de la respuesta del asistente (enviarCitacionPendiente).
    if (d.accion === "citacion_enviada" && typeof d.envio === "string") aparte ??= d.envio;
    // Una cita guardada después (la confirmó o una persona lo citó): ya no hay propuesta.
    if (d.accion === "citado") return null;
    if (d.accion === "propuesta_otra_fecha") otraFecha = true;
    if (d.accion === "propuesta_sin_respuesta") avisada = true;
    if (d.accion === "propuesta" && typeof d.fecha === "string" && typeof d.hora === "string") {
      const despues = citas.some((c) => c.tipo === "prueba_manejo" && c.created_at > e.created_at);
      return despues ? null : { fecha: d.fecha, hora: hhmm(d.hora), at: e.created_at, otraFecha, avisada, clave: d.clave === "consulta_cita" ? "consulta_cita" : "citacion", envio: typeof d.envio === "string" ? d.envio : aparte, acepto: d.acepto === true };
    }
  }
  return null;
}

/** ¿Ya pasó la fecha y hora propuestas? */
export function propuestaVencida(prop: Pick<PropuestaCita, "fecha" | "hora">, ahora: Date = new Date()): boolean {
  const h = hoy(ahora);
  return prop.fecha < h || (prop.fecha === h && hhmm(prop.hora) <= horaBogota(ahora));
}

/**
 * Con qué mensaje se le pregunta si puede venir: «consulta_cita» si existe y
 * puede salir (ventana de 24 h abierta o plantilla aprobada en Meta); si no,
 * la citación completa, como antes del 4-dic-2026.
 */
async function claveParaPreguntar(p: ProcesoAgenda): Promise<"consulta_cita" | "citacion"> {
  const m = await leerMensaje("consulta_cita");
  if (!m) return "citacion";
  if (p.origen === "chat_prueba") return "consulta_cita";
  const conv = await conversacionDeProceso(p);
  if (!conv || ventanaAbierta(conv.ultimoEntranteAt, new Date())) return "consulta_cita";
  return m.plantilla_nombre && m.plantilla_estado === "APPROVED" ? "consulta_cita" : "citacion";
}

/** Lo que saldría al preguntarle si puede venir (el diálogo de Citar). */
export async function vistaPregunta(procesoId: string, cuando: { fecha: string; hora: string }): Promise<VistaCitacion | null> {
  const p = await leerProceso(procesoId);
  if (!p) return null;
  const clave = await claveParaPreguntar(p);
  const v = await vistaCitacion(procesoId, cuando, clave);
  if (!v || clave === "consulta_cita") return v;
  const porque = (await leerMensaje("consulta_cita"))
    ? "La plantilla de la pregunta todavía no está aprobada en Meta"
    : "Falta la migración del mensaje «Pregunta antes de citar»";
  return { ...v, aviso: [`${porque}: se le pregunta con la citación completa. La cita igual se guarda solo cuando diga que sí.`, v.aviso].filter(Boolean).join(" ") };
}

/**
 * Le pregunta si puede venir en esa fecha y hora (4-dic-2026; antes, la
 * citación completa): no crea la cita ni cambia el estado del proceso. Si dice
 * que sí, sale la citación, y la cita se guarda cuando la confirme (responderPropuesta).
 * `automatica`: la envía Gestivo solo (respeta «revisar antes de enviar»).
 */
export async function proponerCita(
  procesoId: string,
  cuando: { fecha: string; hora: string },
  actor: ActorProceso,
  opciones: { automatica?: boolean; textoPropio?: string | null } = {}
): Promise<ResultadoAgenda> {
  const mal = validarCuando(cuando);
  if (mal) return { ok: false, error: mal };
  const p = await leerProceso(procesoId);
  if (!p) return { ok: false, error: "El proceso no existe." };
  if (!["pendiente", "antecedentes"].includes(p.estado)) return { ok: false, error: "Solo se propone cita a quien todavía no está citado." };
  if (await citaVigenteDeProceso(procesoId)) return { ok: false, error: "Ya tiene una cita en pie." };
  const ajustes = await leerAjustes();
  const faltan = await faltaParaCitar(procesoId);
  if (faltan.length) return { ok: false, error: errorFaltaParaCitar(faltan), faltan };
  const clave = await claveParaPreguntar(p);
  const automatica = opciones.automatica !== false;
  // Si nadie vio el mensaje y está en «revisar antes de enviar», queda como borrador.
  const { envio, texto } = await avisar(p, clave, cuando, {
    directo: true,
    nota: clave === "consulta_cita" ? notaDeTraslado(p, ajustes) : notaDeCitacion(p, ajustes),
    firma: actor.userEmail,
    respetarRevisar: automatica,
    textoPropio: automatica ? null : opciones.textoPropio,
  });
  await registrarEvento(procesoId, { tipo: "cita", detalle: { accion: "propuesta", tipo: "prueba_manejo", clave, fecha: cuando.fecha, hora: hhmm(cuando.hora), envio } }, actor);
  return { ok: true, texto, envio, clave, preguntada: true };
}

/** Lo que muestra el diálogo de Citar sobre la pregunta: si se puede preguntar y la que espera respuesta. */
export async function preguntaDeProceso(procesoId: string): Promise<{ puedePreguntar: boolean; pendiente: PropuestaCita | null }> {
  const p = await leerProceso(procesoId);
  const puede = !!p && ["pendiente", "antecedentes"].includes(p.estado) && !(await citaVigenteDeProceso(procesoId));
  return { puedePreguntar: puede, pendiente: puede ? await propuestaPendiente(procesoId) : null };
}

/**
 * El aspirante dijo que sí a lo último que se le envió. Si era la pregunta
 * («consulta_cita»), sale la citación (o, con `sinAviso`, la envía quien llamó)
 * y la cita todavía no se guarda. Si era la citación completa, se guarda la
 * cita ya confirmada y el proceso pasa a «Citado» (doble confirmación, 5-dic-2026).
 */
export async function confirmarPropuesta(
  procesoId: string,
  cuando: { fecha: string; hora: string; clave?: PropuestaCita["clave"] },
  actor: ActorProceso,
  opciones: { sinAviso?: boolean } = {}
): Promise<ResultadoAgenda> {
  if (propuestaVencida(cuando)) return { ok: false, error: "La fecha propuesta ya pasó." };
  const dia = { fecha: cuando.fecha, hora: cuando.hora };
  if (cuando.clave !== "consulta_cita") return citarProceso(procesoId, dia, actor, { confirmada: true });
  return aceptarPregunta(procesoId, dia, actor, opciones);
}

/** «aceptada»: dijo que sí a la pregunta y le salió la citación (sin cita todavía). «confirmada»: confirmó la citación y la cita quedó guardada. */
export type RespuestaPropuesta = "aceptada" | "confirmada" | "vencida" | "otra_fecha" | "no_interesa" | null;

/**
 * Lo que hace la respuesta del aspirante con la propuesta (webhook y chat de
 * prueba): el «sí» a la pregunta envía la citación; el «Sí, voy» a la citación
 * guarda la cita confirmada; si la fecha ya pasó o pide otra,
 * queda marcado y el asistente le ofrece el siguiente día disponible.
 */
export async function responderPropuesta(procesoId: string, respuesta: "confirma" | "pide_otra_fecha" | "no_interesa" | null, actor: ActorProceso): Promise<RespuestaPropuesta> {
  return (await responderPropuestaConCitacion(procesoId, respuesta, actor)).hecho;
}

/**
 * Lo mismo, con la citación que salió al aceptar (4-dic-2026): si salió, ella
 * es la respuesta y el asistente no contesta encima.
 */
export async function responderPropuestaConCitacion(
  procesoId: string,
  respuesta: "confirma" | "pide_otra_fecha" | "no_interesa" | null,
  actor: ActorProceso
): Promise<{ hecho: RespuestaPropuesta; citacion: { envio?: EnvioAgenda; texto?: string } | null }> {
  if (!respuesta) return { hecho: null, citacion: null };
  const prop = await propuestaPendiente(procesoId);
  if (!prop) return { hecho: null, citacion: null };
  if (respuesta === "no_interesa") return { hecho: "no_interesa", citacion: null };
  // Ya dijo que no podía: un «sí» ahora responde al día que le ofreció el asistente
  // (lo guarda el asistente con su marca), no a la fecha propuesta.
  if (respuesta === "confirma" && prop.otraFecha) return { hecho: null, citacion: null };
  if (respuesta === "confirma") {
    const r = await confirmarPropuesta(procesoId, prop, actor);
    if (r.ok) return prop.clave === "consulta_cita" ? { hecho: "aceptada", citacion: { envio: r.envio, texto: r.texto } } : { hecho: "confirmada", citacion: null };
  }
  if (!prop.otraFecha) {
    await registrarEvento(procesoId, { tipo: "cita", detalle: { accion: "propuesta_otra_fecha", fecha: prop.fecha, hora: prop.hora } }, actor);
  }
  return { hecho: propuestaVencida(prop) ? "vencida" : "otra_fecha", citacion: null };
}

/**
 * Cita sola al aspirante que acaba de quedar «Listo para citar» (ajuste
 * `cita_automatica`, pedido de GH del 18-nov-2026): al siguiente cupo de la
 * prueba de manejo desde mañana (nunca el mismo día, 27-nov-2026), con la
 * misma citación que enviaría una persona. Desde el 1-dic-2026 solo la
 * propone (proponerCita): la cita se guarda cuando el aspirante confirme. Si no
 * puede, el asistente le ofrece el siguiente día disponible.
 * No cita (queda para una persona, como antes) si el ajuste está apagado, si
 * falta la respuesta del RNMC, si falta la dirección de la sede o si ya tiene
 * cita. Devuelve null cuando no citó.
 */
/**
 * Gestión Humana lo citó a mano (10-dic-2026): escribió la fecha de citación en la ficha y en la
 * agenda no hay ninguna cita del proceso. Sin esto, al pasar los antecedentes Gestivo le proponía
 * otra cita por WhatsApp a quien ya estaba citado.
 */
async function citadoAMano(procesoId: string): Promise<boolean> {
  const db = createAdminClient();
  const [{ data: p }, { count }] = await Promise.all([
    db.from("procesos_contratacion").select("fecha_citacion").eq("id", procesoId).maybeSingle(),
    db.from("seleccion_citas").select("id", { count: "exact", head: true }).eq("proceso_id", procesoId),
  ]);
  return !!p?.fecha_citacion && count === 0;
}

export async function citarAutomaticamente(procesoId: string, opciones: { faltaRnmc?: boolean } = {}): Promise<ResultadoAgenda | null> {
  const ajustes = await leerAjustes();
  if (valorAjuste<unknown>(ajustes, "cita_automatica", true) === false) return null;
  if (opciones.faltaRnmc) return null;
  const p = await leerProceso(procesoId);
  if (!p || !["pendiente", "antecedentes"].includes(p.estado)) return null;
  if (p.origen !== "chat_prueba" && !valoresFijos(ajustes).direccion.trim()) return null;
  if ((await citaVigenteDeProceso(procesoId)) || (await propuestaPendiente(procesoId))) return null;
  if (await citadoAMano(procesoId)) return null;
  // Gestión Humana puso una fecha para volver a contactarlo (28-dic-2026): hasta entonces no se le propone nada.
  if ((await (await import("./volver-a-contactar-servidor")).procesosEnEspera(new Date(), procesoId)).has(procesoId)) return null;
  // De noche no: la propone el cron apenas empiece el horario (proponerCitasPendientes en agenda-ejecutar).
  if (!(await esHoraDeEscribirle(p, new Date()))) return null;
  // Vive lejos y no se sabe qué día llega: primero se le pregunta (28-dic-2026).
  if (await esperaSuLlegada(p, ajustes, new Date())) return null;
  // Desde mañana (GH, 27-nov-2026): citado a las 8:15 para la 1:00 p. m. del mismo día no alcanzaba a organizarse.
  // La hora límite del mismo día sigue valiendo para la cita que propone el diálogo de una persona.
  // Solo se propone (GH, 1-dic-2026): la cita se guarda cuando el aspirante confirme.
  // Si la citación está en «revisar antes de enviar», el mensaje queda como borrador.
  const r = await proponerCita(procesoId, await citaPropuestaPara(p, ajustes), ACTOR_SISTEMA);
  if (!r.ok) {
    console.error("[agenda] no se pudo proponer la cita automáticamente:", r.error);
    return null;
  }
  // Ya tiene la propuesta: la confirmación la atiende el asistente; si no responde, el cron lo deja para llamar.
  if (r.envio === "enviado") await createAdminClient().from("wa_conversaciones").update({ requiere_humano: false }).eq("proceso_id", procesoId);
  return r;
}

/**
 * Cumple el plan de una propuesta sin confirmar (reglas en ./plan-propuesta):
 * la envía otra vez con su fecha, o propone la siguiente si ya pasó o no le
 * sirve. Si ya había dicho que sí a la pregunta, le recuerda la citación.
 */
export async function repetirPropuesta(procesoId: string, que: QueHaceGestivo, ahora: Date = new Date()): Promise<ResultadoAgenda | null> {
  const [p, prop] = await Promise.all([leerProceso(procesoId), propuestaPendiente(procesoId)]);
  if (!p || !prop || (await citaVigenteDeProceso(procesoId)) || (await citadoAMano(procesoId))) return null;
  const ajustes = await leerAjustes();
  const misma = que !== "nueva_fecha" && !propuestaVencida(prop, ahora) && (prop.fecha > hoy(ahora) || prop.acepto);
  let r: ResultadoAgenda;
  if (misma && prop.acepto) r = await aceptarPregunta(procesoId, { fecha: prop.fecha, hora: prop.hora }, ACTOR_SISTEMA);
  // Dijo que esa fecha no puede: la siguiente es después de esa.
  else r = await proponerCita(procesoId, misma ? { fecha: prop.fecha, hora: prop.hora } : await citaPropuestaPara(p, ajustes, ahora, prop.otraFecha ? enDias(prop.fecha, 1) : null), ACTOR_SISTEMA);
  // Ya salió: sobra el borrador con la fecha vieja.
  if (r.ok && r.envio === "enviado")
    await createAdminClient().from("wa_conversaciones").update({ borrador_sugerido: null }).eq("proceso_id", procesoId).in("borrador_sugerido->>clave", ["consulta_cita", "citacion"]);
  return r;
}

/**
 * Mueve la cita: la anterior queda «reprogramada» (por el aspirante o por la
 * empresa) y se crea la nueva. Avisa directo con la ventana de 24 h abierta:
 * «cita_reprogramada» si la pidió el aspirante (no tiene plantilla: con la
 * ventana cerrada queda como borrador) o «cita_movida_empresa» si la movió la
 * empresa (con la ventana cerrada sale por su plantilla, si Meta la aprobó).
 * Las de la empresa no cuentan contra el máximo del aspirante.
 */
export async function reprogramarCita(
  citaId: string,
  cuando: { fecha: string; hora: string },
  por: "aspirante" | "empresa",
  actor: ActorProceso,
  /** `avisar: false` cuando quien la mueve ya se lo dice a la persona (el asistente, en su respuesta). */
  opciones: { avisar?: boolean; textoPropio?: string | null } = {}
): Promise<ResultadoAgenda> {
  const mal = validarCuando(cuando);
  if (mal) return { ok: false, error: mal };
  const db = createAdminClient();
  const { data: cita } = await db.from("seleccion_citas").select("*").eq("id", citaId).maybeSingle();
  if (!cita) return { ok: false, error: "La cita no existe." };
  const c = cita as Cita;
  const p = await leerProceso(c.proceso_id);
  if (!p) return { ok: false, error: "El proceso no existe." };
  if (p.estado === "contratado" || p.estado === "cierre") return { ok: false, error: "El proceso ya está cerrado o contratado." };
  // Solo se mueve una cita en pie o una a la que no llegó: una ya reprogramada,
  // cancelada o cumplida no (dos clics seguidos dejarían dos citas en pie).
  if (!citaVigente(c) && c.estado !== "no_asistio") return { ok: false, error: "Esa cita ya no está en pie (se movió, se canceló o ya asistió)." };
  if (c.fecha === cuando.fecha && hhmm(c.hora) === hhmm(cuando.hora) && citaVigente(c)) return { ok: false, error: "La cita ya está para esa fecha y hora." };

  // Solo si sigue como estaba (dos clics seguidos no crean dos citas).
  const { data: tomada } = await db
    .from("seleccion_citas")
    .update({ estado: "reprogramada", reprogramada_por: por })
    .eq("id", citaId)
    .eq("estado", c.estado)
    .select("id");
  if (!tomada?.length) return { ok: false, error: "La cita cambió mientras tanto: vuelve a intentarlo." };

  const nuevaId = await crearCita(c.proceso_id, c.tipo, cuando, actor);
  if (!nuevaId) return { ok: false, error: "No se pudo crear la cita nueva." };
  if (c.tipo === "prueba_manejo") {
    if (p.estado !== "citado") await cambiarEstadoProceso(c.proceso_id, "citado", { actor, detalle: { motivo: "Cita reprogramada." } }).catch(() => null);
    await db.from("procesos_contratacion").update({ fecha_citacion: cuando.fecha }).eq("id", c.proceso_id);
  }
  // La ficha lleva el día de los exámenes: es el que cuenta en el reporte (16-dic-2026).
  if (c.tipo === "examen_f1" || c.tipo === "examen_f2")
    await db.from("procesos_contratacion").update({ [c.tipo === "examen_f1" ? "fecha_examenes" : "fecha_examenes_fase2"]: cuando.fecha }).eq("id", c.proceso_id);
  const clave = claveReprogramacion(por, c.tipo);
  const { envio, texto }: { envio: EnvioAgenda | undefined; texto: string } =
    opciones.avisar === false ? { envio: undefined, texto: "" } : await avisar(p, clave, cuando, { directo: true, firma: actor.userEmail, textoPropio: opciones.textoPropio });
  await registrarEvento(
    c.proceso_id,
    { tipo: "cita", detalle: { accion: "reprogramada", por, fecha: cuando.fecha, hora: hhmm(cuando.hora), antes: `${c.fecha} ${hhmm(c.hora)}`, envio } },
    actor
  );
  const a = await leerAjustesAgenda();
  const proponeCierre = por === "aspirante" && superaReprogramaciones(await citasDeProceso(c.proceso_id), a, c.tipo);
  return { ok: true, citaId: nuevaId, texto, envio, proponeCierre, clave: (await mensajeDeCita(clave)).clave as ClaveCita };
}

async function cambiarCita(
  citaId: string,
  desde: Cita["estado"][],
  patch: Record<string, unknown>,
  evento: Record<string, unknown>,
  actor: ActorProceso
): Promise<{ ok: boolean; error?: string; cita?: Cita }> {
  const db = createAdminClient();
  const { data } = await db.from("seleccion_citas").update(patch).eq("id", citaId).in("estado", desde).select("*");
  const c = (data?.[0] as Cita | undefined) ?? null;
  if (!c) return { ok: false, error: "La cita ya no está en ese estado (alguien la cambió antes)." };
  await registrarEvento(c.proceso_id, { tipo: "cita", detalle: { ...evento, fecha: c.fecha, hora: hhmm(c.hora) } }, actor);
  return { ok: true, cita: c };
}

/** El aspirante confirmó que viene. */
export async function confirmarCita(citaId: string, actor: ActorProceso): Promise<ResultadoAgenda> {
  const r = await cambiarCita(citaId, ["programada", "pide_otra_fecha"], { estado: "confirmada", confirmada_at: new Date().toISOString() }, { accion: "confirmada" }, actor);
  return { ok: r.ok, error: r.error, citaId };
}

/** El aspirante pidió otra fecha: queda marcada para que una persona la mueva. */
export async function pedirOtraFecha(citaId: string, actor: ActorProceso): Promise<ResultadoAgenda> {
  const r = await cambiarCita(citaId, ["programada", "confirmada"], { estado: "pide_otra_fecha" }, { accion: "pide_otra_fecha" }, actor);
  return { ok: r.ok, error: r.error, citaId };
}

/** El aspirante dijo que no sigue: la cita se libera (15-dic-2026). Cerrar el proceso lo decide una persona. */
export async function cancelarCita(citaId: string, motivo: string, actor: ActorProceso): Promise<ResultadoAgenda> {
  const r = await cambiarCita(citaId, ["programada", "confirmada", "pide_otra_fecha"], { estado: "cancelada" }, { accion: "cancelada", motivo }, actor);
  return { ok: r.ok, error: r.error, citaId };
}

/** Llegó a la prueba de manejo: la cita queda «asistió» y el proceso pasa a «Prueba de manejo». */
export async function marcarLlegada(citaId: string, actor: ActorProceso): Promise<ResultadoAgenda> {
  const r = await cambiarCita(
    citaId,
    ["programada", "confirmada", "pide_otra_fecha", "no_asistio"],
    { estado: "asistio", llego_at: new Date().toISOString() },
    { accion: "llego" },
    actor
  );
  if (!r.ok || !r.cita) return { ok: false, error: r.error };
  // Llegó antes del día de la cita (27-nov-2026): la cita pasa a hoy. Si no, la fecha
  // de la prueba quedaba en el futuro y los exámenes salían para ese mismo día.
  const h = hoy();
  if (r.cita.fecha > h) {
    await createAdminClient().from("seleccion_citas").update({ fecha: h }).eq("id", citaId);
    await registrarEvento(r.cita.proceso_id, { tipo: "cita", detalle: { accion: "adelantada", antes: r.cita.fecha, fecha: h, hora: hhmm(r.cita.hora) } }, actor);
    if (r.cita.tipo === "prueba_manejo") await createAdminClient().from("procesos_contratacion").update({ fecha_citacion: h }).eq("id", r.cita.proceso_id);
  }
  if (r.cita.tipo === "prueba_manejo") {
    const p = await leerProceso(r.cita.proceso_id);
    if (p && (p.estado === "citado" || p.estado === "antecedentes" || p.estado === "pendiente")) {
      await cambiarEstadoProceso(p.id, "prueba_manejo", { actor, detalle: { motivo: "Llegó a la prueba de manejo." } }).catch(() => null);
    }
  }
  return { ok: true, citaId };
}

/**
 * No asistió: lo marca una persona o el cron a la hora + tolerancia. Reversible.
 *
 * El aviso para reprogramar no sale aquí (15-dic-2026): con el mensaje en
 * «automático» lo envía el cron unas horas después, el mismo día
 * (avisarInasistencias), porque a veces sí llegó y se corrige más tarde. Con el
 * mensaje en «revisar», o si la cita era de otro día, queda como borrador.
 */
export async function marcarNoAsistio(citaId: string, actor: ActorProceso): Promise<ResultadoAgenda> {
  const r = await cambiarCita(
    citaId,
    ["programada", "confirmada", "pide_otra_fecha"],
    { estado: "no_asistio", inasistencia_at: new Date().toISOString() },
    { accion: "no_asistio" },
    actor
  );
  if (!r.ok || !r.cita) return { ok: false, error: r.error };
  const p = await leerProceso(r.cita.proceso_id);
  if (!p) return { ok: true, citaId };
  const clave = CLAVE_INASISTENCIA[r.cita.tipo] ?? "inasistencia";
  if (p.origen !== "chat_prueba" && r.cita.fecha === hoy() && (await avisoInasistenciaAutomatico(r.cita, clave))) {
    // Si se corrigió y se volvió a marcar, el aviso ya salió: no se repite.
    return { ok: true, citaId, envio: r.cita.aviso_inasistencia_at ? undefined : "programado" };
  }
  const { envio, texto } = await avisar(p, clave, { fecha: r.cita.fecha, hora: r.cita.hora }, { directo: false, soloBorrador: p.origen !== "chat_prueba" });
  return { ok: true, citaId, envio, texto };
}

/** ¿El aviso de inasistencia de esta cita lo envía solo el cron? Sin la migración de la columna, no. */
export async function avisoInasistenciaAutomatico(c: Cita, clave: string): Promise<boolean> {
  return c.aviso_inasistencia_at !== undefined && (await leerMensaje(clave))?.modo === "automatico";
}

/** Se marcó «no asistió» por error (llegó tarde o nadie registró la llegada): vuelve a estar en pie. */
export async function deshacerNoAsistio(citaId: string, actor: ActorProceso): Promise<ResultadoAgenda> {
  const db = createAdminClient();
  const { data: cita } = await db.from("seleccion_citas").select("confirmada_at").eq("id", citaId).maybeSingle();
  // inasistencia_at se conserva: así el cron no la vuelve a marcar sola.
  const r = await cambiarCita(citaId, ["no_asistio"], { estado: cita?.confirmada_at ? "confirmada" : "programada" }, { accion: "deshacer_no_asistio" }, actor);
  // Sí vino: el aviso de inasistencia que quedó como borrador en su chat ya no aplica (25-nov-2026).
  if (r.ok) {
    const { data: c } = await db.from("seleccion_citas").select("proceso_id").eq("id", citaId).maybeSingle();
    if (c?.proceso_id) {
      await db
        .from("wa_conversaciones")
        .update({ borrador_sugerido: null })
        .eq("proceso_id", c.proceso_id)
        .in("borrador_sugerido->>clave", Object.values(CLAVE_INASISTENCIA));
    }
  }
  return { ok: r.ok, error: r.error, citaId };
}

/** Cita con los datos del aspirante, para la agenda del día y la vista del profesor. */
export interface CitaDelDia extends Cita {
  nombre: string;
  cedula: string;
  celular: string | null;
  procesoEstado: string;
  origen: string | null;
  lentes: boolean;
  reprogramaciones: number;
  /** Ya gastó las reprogramaciones permitidas: se propone cerrar por desistimiento. */
  proponeCierre: boolean;
  /** No asistió y el aviso para reprogramar sale solo hoy a esta hora (HH:MM): hasta entonces se puede corregir. */
  avisoInasistenciaHora: string | null;
}

/**
 * Citas de un día, por hora: de prueba de manejo o, con `tipos`, también las
 * salidas de reconocimiento de ruta. `soloPrueba`: solo candidatos del chat de
 * prueba (para probar en Selección); si no, se excluyen.
 */
export async function citasDelDia(fecha: string, opciones: { soloPrueba?: boolean; tipos?: readonly TipoCita[] } = {}): Promise<CitaDelDia[]> {
  return citasEntre(fecha, fecha, opciones);
}

/** Lo mismo que citasDelDia, para varios días seguidos (la semana de la agenda), por fecha y hora. */
export async function citasEntre(desde: string, hasta: string, opciones: { soloPrueba?: boolean; tipos?: readonly TipoCita[] } = {}): Promise<CitaDelDia[]> {
  const db = createAdminClient();
  const { data, error } = await db
    .from("seleccion_citas")
    .select("*, procesos_contratacion!inner(nombre, cedula, celular, estado, origen, licencia_runt)")
    .gte("fecha", desde)
    .lte("fecha", hasta)
    .in("tipo", [...(opciones.tipos ?? ["prueba_manejo"])])
    .neq("estado", "reprogramada")
    .neq("estado", "cancelada")
    .order("fecha")
    .order("hora");
  if (error || !data?.length) return [];
  const a = await leerAjustesAgenda();
  const filas = data.filter((f) => {
    const p = (Array.isArray(f.procesos_contratacion) ? f.procesos_contratacion[0] : f.procesos_contratacion) as { origen?: string | null } | null;
    return opciones.soloPrueba ? p?.origen === "chat_prueba" : p?.origen !== "chat_prueba";
  });
  // La restricción de lentes leída de la foto de la licencia (entrega 4) también cuenta; va en una
  // consulta aparte para que, sin esa migración, la agenda no se quede vacía.
  const { data: leidas } = await createAdminClient().from("procesos_contratacion").select("id, licencia_restricciones").in("id", [...new Set(filas.map((f) => f.proceso_id as string))]);
  const restriccionLeida = new Map((leidas ?? []).map((x) => [x.id as string, (x.licencia_restricciones as string | null) ?? null]));
  // Hora del aviso a los que no asistieron hoy, si sale solo (15-dic-2026).
  const sinLlegar = filas.filter((f) => f.estado === "no_asistio" && f.fecha === hoy() && !f.aviso_inasistencia_at) as unknown as Cita[];
  const fin = sinLlegar.length && !opciones.soloPrueba ? (await (await import("@/lib/comunicaciones/seguimiento-ejecutar")).leerConfigSeguimiento()).config.horaHasta : null;
  const horaAviso = new Map<string, string>();
  for (const c of fin ? sinLlegar : []) {
    if (await avisoInasistenciaAutomatico(c, CLAVE_INASISTENCIA[c.tipo] ?? "inasistencia")) horaAviso.set(c.id, horaAvisoInasistencia(c.hora, a, fin!));
  }
  const out: CitaDelDia[] = [];
  for (const f of filas) {
    const p = (Array.isArray(f.procesos_contratacion) ? f.procesos_contratacion[0] : f.procesos_contratacion) as {
      nombre: string;
      cedula: string;
      celular: string | null;
      estado: string;
      origen: string | null;
      licencia_runt: ResumenRunt | null;
    };
    const todas = await citasDeProceso(f.proceso_id as string);
    const { procesos_contratacion: _p, ...cita } = f as Record<string, unknown>;
    void _p;
    out.push({
      ...(cita as unknown as Cita),
      nombre: p.nombre,
      cedula: p.cedula,
      celular: p.celular,
      procesoEstado: p.estado,
      origen: p.origen,
      lentes: Boolean(notaCitacion(p.licencia_runt, restriccionLeida.get(f.proceso_id as string))),
      reprogramaciones: reprogramacionesDe(todas, f.tipo as TipoCita),
      proponeCierre: superaReprogramaciones(todas, a, f.tipo as TipoCita),
      avisoInasistenciaHora: horaAviso.get(f.id as string) ?? null,
    });
  }
  return out;
}

// ── Disponibilidad del profesor ────────────────────────────────────────────

export interface ResultadoDisponibilidad {
  ok: boolean;
  error?: string;
  /** Citas de ese día que ya no caben (hay que reprogramarlas). */
  afectadas: { id: string; nombre: string; hora: string }[];
}

async function citasVigentesDe(fecha: string): Promise<(Cita & { nombre: string; origen: string | null })[]> {
  const { data, error } = await createAdminClient()
    .from("seleccion_citas")
    .select("*, procesos_contratacion!inner(nombre, origen)")
    .eq("fecha", fecha)
    .eq("tipo", "prueba_manejo")
    .in("estado", ["programada", "confirmada", "pide_otra_fecha"]);
  if (error) return [];
  return (data ?? []).map((f) => {
    const p = (Array.isArray(f.procesos_contratacion) ? f.procesos_contratacion[0] : f.procesos_contratacion) as { nombre: string; origen: string | null };
    return { ...(f as unknown as Cita), nombre: p.nombre, origen: p.origen };
  });
}

/**
 * Marca un día en que el profesor no puede (disponible = false) o puede a otra
 * hora (disponible = true y hora). Devuelve las citas de ese día que ya no caben.
 */
export async function guardarDisponibilidad(
  ex: { fecha: string; disponible: boolean; hora?: string | null; motivo?: string | null; nota?: string | null },
  actor: ActorProceso,
  /** El profesor (no Gestión Humana): las citas de hoy solo por un imprevisto y con tiempo para avisar (24-nov-2026). */
  opciones: { reglaMismoDia?: boolean } = {}
): Promise<ResultadoDisponibilidad> {
  if (!FECHA_RE.test(ex.fecha ?? "")) return { ok: false, error: "La fecha no es válida.", afectadas: [] };
  const hora = ex.disponible && ex.hora ? hhmm(ex.hora) : null;
  if (ex.disponible && !HORA_RE.test(hora ?? "")) return { ok: false, error: "Escribe la hora a la que puede ese día.", afectadas: [] };
  const motivos = ["enfermedad", "permiso", "otra_hora", "otro", "imprevisto"];
  const motivo = ex.disponible ? "otra_hora" : motivos.includes(ex.motivo ?? "") ? ex.motivo! : "otro";
  const vigentes = await citasVigentesDe(ex.fecha);
  const porMover = citasAfectadas(vigentes, { fecha: ex.fecha, disponible: ex.disponible, hora });
  if (opciones.reglaMismoDia) {
    const a = await leerAjustesAgenda();
    const rechazo = validarCambioMismoDia(
      { fecha: ex.fecha, hoy: hoy(), ahora: horaBogota(new Date()), disponible: ex.disponible, hora, motivo, nota: ex.nota, afectadas: porMover.map((c) => hhmm(c.hora)) },
      a.cambioMismoDiaMinutos
    );
    if (rechazo) return { ok: false, error: rechazo, afectadas: [] };
  }
  const fila = { fecha: ex.fecha, disponible: ex.disponible, hora, motivo, nota: (ex.nota ?? "").trim().slice(0, 300) || null, registrado_por: actor.userEmail };
  let { error } = await createAdminClient().from("seleccion_disponibilidad_profesor").upsert(fila, { onConflict: "fecha" });
  // Sin la migración 20261124201356: «imprevisto» no está permitido todavía; queda como «otro» (la nota lo explica).
  if (error && motivo === "imprevisto" && /check|motivo/i.test(error.message)) {
    ({ error } = await createAdminClient().from("seleccion_disponibilidad_profesor").upsert({ ...fila, motivo: "otro" }, { onConflict: "fecha" }));
  }
  if (error) return { ok: false, error: error.message, afectadas: [] };
  const afectadas = porMover;
  return { ok: true, afectadas: afectadas.map((c) => ({ id: c.id, nombre: c.nombre, hora: hhmm(c.hora) })) };
}

/** El día vuelve a ser normal. */
export async function quitarDisponibilidad(fecha: string): Promise<{ ok: boolean; error?: string }> {
  const { error } = await createAdminClient().from("seleccion_disponibilidad_profesor").delete().eq("fecha", fecha);
  return error ? { ok: false, error: error.message } : { ok: true };
}

export interface ResultadoReprogramarDia {
  ok: boolean;
  error?: string;
  movidas: { procesoId: string; nombre: string; fecha: string; hora: string; envio: EnvioAgenda | undefined; texto?: string }[];
}

/**
 * El profesor no puede ese día (o puede a otra hora): mueve cada cita afectada
 * al siguiente cupo (si el día sigue pero a otra hora, solo cambia la hora) y
 * avisa a cada aspirante. No le cuenta como reprogramación al aspirante.
 */
export async function reprogramarCitasDelDia(
  fecha: string,
  actor: ActorProceso,
  opciones: { soloPrueba?: boolean; reglaMismoDia?: boolean } = {}
): Promise<ResultadoReprogramarDia> {
  if (!FECHA_RE.test(fecha ?? "")) return { ok: false, error: "La fecha no es válida.", movidas: [] };
  const [a, excepciones] = await Promise.all([leerAjustesAgenda(), leerDisponibilidad(fecha, enDias(fecha, 62))]);
  const ex = excepciones.find((e) => e.fecha === fecha);
  if (!ex) return { ok: false, error: "Ese día no tiene marcada ninguna novedad del profesor.", movidas: [] };
  const afectadas = citasAfectadas(await citasVigentesDe(fecha), ex).filter((c) => (opciones.soloPrueba ? c.origen === "chat_prueba" : c.origen !== "chat_prueba"));
  // Hoy: se vuelve a mirar el plazo (entre guardar y reprogramar pudo pasar el tiempo).
  if (opciones.reglaMismoDia) {
    const rechazo = validarCambioMismoDia(
      { fecha, hoy: hoy(), ahora: horaBogota(new Date()), disponible: ex.disponible, hora: ex.hora, motivo: ex.motivo, nota: ex.nota ?? "imprevisto ya explicado", afectadas: afectadas.map((c) => hhmm(c.hora)) },
      a.cambioMismoDiaMinutos
    );
    if (rechazo) return { ok: false, error: rechazo, movidas: [] };
  }
  const mismoDia = horaDelDia(fecha, a, excepciones);
  // Desde el final de ese día: el siguiente con prueba (saltando los demás días sin profesor).
  const nueva = mismoDia ? { fecha, hora: mismoDia } : proximaCita(new Date(`${fecha}T23:00:00-05:00`), a, excepciones, true);
  const movidas: ResultadoReprogramarDia["movidas"] = [];
  for (const c of afectadas) {
    const r = await reprogramarCita(c.id, nueva, "empresa", actor);
    if (r.ok) movidas.push({ procesoId: c.proceso_id, nombre: c.nombre, fecha: nueva.fecha, hora: nueva.hora, envio: r.envio, texto: r.texto });
  }
  return { ok: true, movidas };
}
