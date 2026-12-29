/**
 * «Inscribir a mano» (pedido de GH del 4-dic-2026): el mismo camino del asistente de
 * WhatsApp, paso a paso, para quien llega sin él. Datos y autorización → RUNT →
 * requisitos y SIMIT → antecedentes → cita a la prueba. Cada fuente se puede consultar
 * en Croma, escribir a mano («Lo revisé a mano», también en producción) o, en el
 * servidor de pruebas, simular con los valores escritos. En todos los casos decide la
 * misma lógica (reevaluarPreseleccion, reglas de antecedentes) y la persona acepta o
 * cierra. Las citas solo con la fase anterior lista (fases.ts). Solo servidor.
 */
import { normalizarTexto } from "./preseleccion";
import { createAdminClient } from "@/lib/supabase/admin";
import { asegurarCandidato, cambiarEstadoProceso, procesoAbiertoPorCedula, registrarEvento, vincularCandidatoVacante, type ActorProceso } from "@/lib/contratacion/servidor";
import { errorCelular } from "@/lib/contratacion/celular";
import { normalizarTelefono } from "@/lib/comunicaciones/registro";
import { enDesarrollo } from "@/lib/entorno-pruebas";
import { cromaPausado, siCromaActivo } from "@/lib/verificacion/pausa";
import { proveedorAntecedentes, proveedorRunt, type ResumenRunt } from "@/lib/verificacion/proveedores";
import {
  consultarAntecedentesProceso,
  consultarRuntProceso,
  consultarSimitProceso,
  nombreParaRunt,
  revalidarRnmcSinNombre,
  simularRespuestaCroma,
  type RespuestaCromaSimulada,
} from "@/lib/verificacion/servidor";
import { revisarFuenteManual, type FuenteRevision } from "@/lib/contratacion/revision-manual";
import { enlazarPrerregistro } from "@/lib/padrino/servidor";
import { FALTA_RECOMENDADO, type ResultadoPreseleccionGuardado } from "@/lib/contratacion/constants";
import { edadEfectiva } from "./extraccion";
import { NOMBRE_FUENTE, type FuenteAntecedentes } from "./antecedentes";
import { consultaVigente } from "./consultas-vigentes";
import { evaluarAntecedentesProceso, faltaParaCitar, leerReglas, marcarListoParaCitar, marcarRevisionAntecedentes, reevaluarPreseleccion, textoAutorizacion } from "./servidor";
import { aplicarVinculo } from "./vinculo-servidor";
import { citaVigenteDeProceso, citasDeProceso, preguntaDeProceso } from "./agenda-servidor";
import { pasoTrasCitar, soloFaltaReingreso, type PasoInscripcion } from "./fases";
import {
  enviarAExamenes,
  pendienteDeExamenes,
  planExamenes,
  registrarClase,
  registrarPrueba,
  registrarReconocimiento,
  registrarReconocimientos,
  rutasParaReconocimiento,
  type ExamenesElegidos,
  type PlanExamenes,
  type ResultadoClase,
  type ResultadoPrueba,
  type SiNoSinTomar,
} from "./profesor-servidor";
import { decidirNoApto, examenesDeProceso, registrarExamen } from "./examenes-servidor";
import type { ResultadoExamen } from "./examenes";
import { laboratorioDeProceso } from "./laboratorios-servidor";
import { confirmarAviso, descartarAviso } from "./laboratorio-lectura";
import { condicionesDeProceso, type CondicionesProceso } from "./contratacion-servidor";

const NOMBRE_POR_CONFIRMAR = "POR CONFIRMAR";
const hoyBogota = () => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Bogota" }).format(new Date());
const FECHA = /^\d{4}-\d{2}-\d{2}$/;
/** Cuánto se espera a Croma en la pantalla antes de dejarlo al cron (Vercel corta a los 300 s). */
const ESPERA_CROMA_MS = 60_000;

export type ModoFuente = "croma" | "manual" | "simular";

export interface VistaFuente {
  /** sin_consultar · pendiente (Croma en curso) · ok · error */
  estado: "sin_consultar" | "pendiente" | "ok" | "error";
  /** croma · manual · simulado */
  proveedor: string | null;
  error: string | null;
  cuando: string | null;
}

export interface VistaInscripcion {
  id: string;
  nombre: string;
  cedula: string;
  celular: string | null;
  estado: string;
  /** manual, whatsapp_agente (el asistente), chat_prueba…: se puede seguir aquí un proceso de cualquier origen. */
  origen: string | null;
  vacancyId: string | null;
  medio: string | null;
  autorizacion: string | null;
  /** Viene recomendado por alguien de la empresa (Plan Padrino); null sin respuesta. */
  recomendado: boolean | null;
  recomendadoPor: string | null;
  primerApellido: string | null;
  fechaNacimiento: string | null;
  edad: number | null;
  ciudad: string | null;
  traslado: boolean | null;
  experienciaMeses: number | null;
  hojaVida: boolean;
  fechaExpedicion: string | null;
  licencia: string | null;
  runt: ResumenRunt | null;
  simit: string | null;
  simitValor: number | null;
  preseleccion: ResultadoPreseleccionGuardado | null;
  causaCierre: string | null;
  reingreso: boolean;
  fuentes: Record<"runt" | "simit" | FuenteAntecedentes, VistaFuente>;
  antecedentes: {
    veredicto: string;
    permite: boolean;
    decision: string | null;
    fuentes: { fuente: FuenteAntecedentes; nombre: string; estado: string; detalle: string | null; motivo: string | null; accion: string | null }[];
  } | null;
  faltanParaCitar: string[];
  listoParaCitar: boolean;
  cita: { fecha: string; hora: string; estado: string } | null;
  pregunta: { fecha: string; hora: string; otraFecha: boolean; envio: string | null; acepto: boolean } | null;
  /** Lo de después de citar: prueba, exámenes, reconocimiento y contratación (null antes de citar). */
  despues: VistaDespues | null;
  /** El paso en el que va… */
  paso: PasoInscripcion;
  /** …y hasta cuál se puede abrir (el reconocimiento va a la par de la fase 2). */
  pasoMaximo: PasoInscripcion;
}

export interface EntornoInscripcion {
  desarrollo: boolean;
  croma: "activo" | "pausado" | "sin_configurar";
  textoAutorizacion: string | null;
  reglas: { edadMinima: number; edadMaxima: number; ciudades: string[]; licencias: string[]; simitTope: number; experienciaMeses: number; licenciaVigenciaMinimaMeses: number };
}

export async function entornoInscripcion(): Promise<EntornoInscripcion> {
  const [activo, pausado, texto, reglas] = await Promise.all([
    siCromaActivo(proveedorRunt()).then(Boolean),
    cromaPausado(),
    textoAutorizacion().catch(() => null),
    leerReglas(),
  ]);
  return { desarrollo: enDesarrollo(), croma: activo ? "activo" : pausado ? "pausado" : "sin_configurar", textoAutorizacion: texto, reglas };
}

/** El primer apellido que escribió quien lo inscribió (para el RUNT). */
async function primerApellidoGuardado(procesoId: string): Promise<string | null> {
  const { data } = await createAdminClient()
    .from("procesos_contratacion_eventos")
    .select("detalle")
    .eq("proceso_id", procesoId)
    .not("detalle->inscripcion_manual", "is", null)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  const v = (data?.detalle as { inscripcion_manual?: { primer_apellido?: string } } | null)?.inscripcion_manual?.primer_apellido;
  return typeof v === "string" && v.trim() ? v.trim().toUpperCase() : null;
}

async function fuentesDeProceso(procesoId: string): Promise<VistaInscripcion["fuentes"]> {
  const { data } = await createAdminClient()
    .from("verificaciones_externas")
    .select("fuente, estado, proveedor, error, created_at")
    .eq("proceso_id", procesoId)
    .neq("estado", "reiniciada")
    .order("created_at", { ascending: false });
  const vacia: VistaFuente = { estado: "sin_consultar", proveedor: null, error: null, cuando: null };
  const res = { runt: vacia, simit: vacia, policia: vacia, procuraduria: vacia, contraloria: vacia, rnmc: vacia } as VistaInscripcion["fuentes"];
  const filas = (data ?? []) as { fuente: keyof VistaInscripcion["fuentes"]; estado: string; proveedor: string | null; error: string | null; created_at: string }[];
  for (const fuente of Object.keys(res) as (keyof VistaInscripcion["fuentes"])[]) {
    // La última respuesta vale aunque un reintento posterior falle (7-dic-2026).
    const f = consultaVigente(filas.filter((x) => x.fuente === fuente));
    if (!f) continue;
    const estado = f.estado === "pendiente" ? "pendiente" : f.estado === "error" ? "error" : "ok";
    res[f.fuente] = { estado, proveedor: f.proveedor, error: f.error, cuando: f.created_at };
  }
  return res;
}

/** El paso en que va: el primero que falta, en el orden de las fases. */
function pasoActual(v: Omit<VistaInscripcion, "paso" | "pasoMaximo">, croma: EntornoInscripcion["croma"]): { paso: PasoInscripcion; maximo: PasoInscripcion } {
  // Citado sin cita (puesto a mano en «Citado»): falta la cita; con la cita en pie, la prueba; y así.
  if (!["pendiente", "antecedentes"].includes(v.estado)) {
    const fase = (f: 1 | 2) => v.despues?.examenes.find((e) => e.fase === f)?.resultado ?? null;
    return pasoTrasCitar({ estado: v.estado, tieneCita: Boolean(v.cita), fase1: fase(1), fase2: fase(2) });
  }
  const igual = (paso: PasoInscripcion) => ({ paso, maximo: paso });
  return igual(pasoAntesDeCitar(v, croma));
}

/** La etapa en que estaba el proceso cuando se cerró (el último cambio a «cierre»). */
async function etapaAntesDelCierre(procesoId: string): Promise<string | null> {
  const { data } = await createAdminClient()
    .from("procesos_contratacion_eventos")
    .select("estado_anterior")
    .eq("proceso_id", procesoId)
    .eq("estado_nuevo", "cierre")
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  const anterior = (data?.estado_anterior as string | null) ?? null;
  return anterior && anterior !== "cierre" ? anterior : null;
}

function pasoAntesDeCitar(v: Omit<VistaInscripcion, "paso" | "pasoMaximo">, croma: EntornoInscripcion["croma"]): PasoInscripcion {
  const runtHecho = Boolean(v.runt) || (croma !== "activo" && Boolean(v.licencia));
  // El primer apellido solo hace falta para consultar el RUNT: un proceso que empezó con el asistente
  // (o en la ficha) ya lo tiene consultado y no lo guardó aquí, y no por eso vuelve al paso 1.
  if (v.autorizacion !== "si" || !v.celular || !runtHecho) return "datos";
  const requisitos = (v.edad != null || !!v.fechaNacimiento) && (v.ciudad != null || v.traslado != null) && v.experienciaMeses != null && v.hojaVida;
  if (v.estado === "pendiente" || !requisitos) return "requisitos";
  // Si solo falta aprobar el reingreso, se decide en la cita (7-dic-2026).
  if (v.faltanParaCitar.length && !soloFaltaReingreso(v.faltanParaCitar)) return "antecedentes";
  return "cita";
}

export async function vistaInscripcion(procesoId: string): Promise<VistaInscripcion | null> {
  const db = createAdminClient();
  const { data: p } = await db.from("procesos_contratacion").select("*").eq("id", procesoId).maybeSingle();
  if (!p) return null;
  const [primerApellido, fuentes, faltan, cita, pregunta, croma, listo] = await Promise.all([
    primerApellidoGuardado(procesoId),
    fuentesDeProceso(procesoId),
    faltaParaCitar(procesoId),
    citaVigenteDeProceso(procesoId).catch(() => null),
    preguntaDeProceso(procesoId).catch(() => ({ puedePreguntar: false, pendiente: null })),
    entornoInscripcion().then((e) => e.croma),
    db.from("procesos_contratacion_eventos").select("id").eq("proceso_id", procesoId).eq("detalle->>listo_para_citar", "true").limit(1).maybeSingle(),
  ]);
  const ev = p.estado === "antecedentes" || fuentes.policia.estado !== "sin_consultar" ? await evaluarAntecedentesProceso(procesoId).catch(() => null) : null;
  const despues = await vistaDespues(procesoId, p.estado as string);
  const base: Omit<VistaInscripcion, "paso" | "pasoMaximo"> = {
    id: p.id as string,
    nombre: (p.nombre as string) ?? "",
    cedula: (p.cedula as string) ?? "",
    celular: (p.celular as string | null) ?? null,
    estado: p.estado as string,
    origen: (p.origen as string | null) ?? null,
    vacancyId: (p.vacancy_id as string | null) ?? null,
    medio: (p.medio_postulacion as string | null) ?? null,
    autorizacion: (p.autorizacion_datos as string | null) ?? null,
    recomendado: (p.recomendado as boolean | null | undefined) ?? null,
    recomendadoPor: (p.recomendado_por as string | null | undefined) ?? null,
    primerApellido,
    fechaNacimiento: (p.fecha_nacimiento as string | null) ?? null,
    edad: (p.edad as number | null) ?? null,
    ciudad: (p.ciudad_residencia as string | null) ?? null,
    traslado: (p.dispuesto_traslado as boolean | null) ?? null,
    experienciaMeses: (p.experiencia_meses as number | null) ?? null,
    hojaVida: Boolean(p.hoja_vida_recibida_at),
    fechaExpedicion: (p.cedula_fecha_expedicion as string | null) ?? null,
    licencia: (p.licencia_categoria as string | null) ?? null,
    runt: (p.licencia_runt as ResumenRunt | null) ?? null,
    simit: (p.simit as string | null) ?? null,
    simitValor: p.simit_valor == null ? null : Number(p.simit_valor),
    preseleccion: (p.preseleccion as ResultadoPreseleccionGuardado | null) ?? null,
    causaCierre: (p.causa_no_contrato as string | null) ?? null,
    reingreso: Boolean(p.reingreso),
    fuentes,
    antecedentes: ev
      ? {
          veredicto: ev.veredicto,
          permite: ev.permite,
          decision: ev.decision ?? null,
          fuentes: ev.fuentes.map((f) => ({ fuente: f.fuente, nombre: NOMBRE_FUENTE[f.fuente], estado: f.estado, detalle: f.detalle, motivo: f.motivo ?? null, accion: f.accion ?? null })),
        }
      : null,
    faltanParaCitar: faltan,
    listoParaCitar: Boolean(listo.data),
    cita: cita && cita.tipo === "prueba_manejo" ? { fecha: cita.fecha, hora: cita.hora, estado: cita.estado } : null,
    pregunta: pregunta.pendiente ? { fecha: pregunta.pendiente.fecha, hora: pregunta.pendiente.hora, otraFecha: pregunta.pendiente.otraFecha, envio: pregunta.pendiente.envio, acepto: pregunta.pendiente.acepto } : null,
    despues,
  };
  // Cerrado (4-dic-2026): los pasos hechos son los de antes del cierre, no todos (si no, uno cerrado
  // por el SIMIT salía con antecedentes, cita y exámenes en verde). Se mira la etapa en que estaba.
  const estadoParaPaso = p.estado === "cierre" ? ((await etapaAntesDelCierre(procesoId)) ?? "cierre") : base.estado;
  const { paso, maximo } = pasoActual({ ...base, estado: estadoParaPaso }, croma);
  return { ...base, paso, pasoMaximo: maximo };
}

/** Etapas abiertas: el proceso se puede seguir en el asistente. */
const ESTADOS_EN_CURSO = ["pendiente", "antecedentes", "citado", "prueba_manejo", "en_escuela", "en_examenes", "en_examenes_fase2", "reconocimiento_ruta", "listo_contratar"];

export interface ProcesoEnCurso {
  id: string;
  nombre: string;
  cedula: string;
  estado: string;
  actualizado: string;
  origen?: string | null;
}

/**
 * 4-dic-2026 (GH): buscar entre todos los procesos abiertos, de cualquier origen (también los del
 * asistente de WhatsApp), por cédula o por nombre (todas las palabras, en cualquier orden).
 * Los del chat de prueba no salen: son de las pruebas de Selección.
 */
export async function buscarProcesosEnCurso(q: string): Promise<ProcesoEnCurso[]> {
  const texto = q.trim();
  if (texto.length < 3) return [];
  // Se filtra aquí y no con ilike: así «cesar» encuentra a «CÉSAR» (los abiertos son unos cientos).
  const { data: filas } = await createAdminClient()
    .from("procesos_contratacion")
    .select("id, nombre, cedula, estado, origen, updated_at, created_at")
    .in("estado", ESTADOS_EN_CURSO)
    .order("updated_at", { ascending: false })
    .limit(3000);
  const digitos = texto.replace(/\D/g, "");
  const porCedula = digitos.length >= 3 && digitos.length >= texto.replace(/[\s.]/g, "").length;
  const palabras = normalizarTexto(texto).split(/\s+/).filter((w) => w.length >= 2);
  const data = (filas ?? [])
    .filter((p) => p.origen !== "chat_prueba")
    .filter((p) => (porCedula ? String(p.cedula ?? "").includes(digitos) : palabras.length > 0 && palabras.every((w) => normalizarTexto(String(p.nombre ?? "")).includes(w))))
    .slice(0, 20);
  return (data ?? []).map((p) => ({
    id: p.id as string,
    nombre: p.nombre as string,
    cedula: p.cedula as string,
    estado: p.estado as string,
    origen: (p.origen as string | null) ?? null,
    actualizado: ((p.updated_at ?? p.created_at) as string) ?? "",
  }));
}

/** Los inscritos a mano que van a mitad de camino (para seguir con ellos). */
export async function inscripcionesEnCurso(): Promise<ProcesoEnCurso[]> {
  const desde = new Date(Date.now() - 60 * 86_400_000).toISOString();
  const { data } = await createAdminClient()
    .from("procesos_contratacion")
    .select("id, nombre, cedula, estado, updated_at, created_at")
    .eq("origen", "manual")
    .in("estado", ESTADOS_EN_CURSO)
    .gte("created_at", desde)
    .order("created_at", { ascending: false })
    .limit(30);
  return (data ?? []).map((p) => ({ id: p.id as string, nombre: p.nombre as string, cedula: p.cedula as string, estado: p.estado as string, actualizado: ((p.updated_at ?? p.created_at) as string) ?? "" }));
}

export interface DatosPaso1 {
  procesoId?: string | null;
  cedula: string;
  primerApellido: string;
  nombre?: string | null;
  celular: string;
  vacancyId?: string | null;
  medio?: string | null;
  autorizacion: boolean;
  /** Viene recomendado (Plan Padrino). Obligatorio al crear; después solo se guarda si el proceso no tiene respuesta. */
  recomendado?: boolean | null;
  recomendadoPor?: string | null;
}

/** En qué procesos ya creados puede marcar «viene recomendado» quien guarda (la misma regla de la ficha). Al crear, cualquiera. */
export type AlcanceRecomendado = "todos" | "manuales" | "ninguno";

type Resultado<T extends object = object> = ({ ok: true } & T) | { ok: false; error: string; existenteId?: string };

/** Paso 1: crea el proceso (o completa el que va) con la autorización. No consulta nada todavía. */
export async function guardarDatos(d: DatosPaso1, actor: ActorProceso, alcance: AlcanceRecomendado = "ninguno"): Promise<Resultado<{ procesoId: string; cerrado: boolean }>> {
  const cedula = String(d.cedula ?? "").replace(/\D/g, "");
  if (cedula.length < 5 || cedula.length > 12) return { ok: false, error: "Escriba la cédula (solo números)." };
  const apellido = String(d.primerApellido ?? "").trim().toUpperCase();
  if (apellido.length < 2) return { ok: false, error: "Escriba el primer apellido: el RUNT se consulta con la cédula y el primer apellido." };
  const errCel = errorCelular(d.celular);
  if (errCel) return { ok: false, error: errCel };
  const celular = normalizarTelefono(d.celular)!;
  if (!d.autorizacion) return { ok: false, error: "Sin la autorización de tratamiento de datos no se puede seguir (ni consultar el RUNT)." };
  const nombre = String(d.nombre ?? "").trim().toUpperCase() || null;
  const db = createAdminClient();
  const texto = await textoAutorizacion().catch(() => null);
  // Sin chat, lo responde quien inscribe (29-dic-2026): así entra a «Apadrinados sin padrino» con la fecha de hoy.
  const marca =
    typeof d.recomendado === "boolean"
      ? { recomendado: d.recomendado, recomendado_at: new Date().toISOString(), recomendado_por: d.recomendado ? d.recomendadoPor?.trim().slice(0, 120) || null : null }
      : null;
  let marcado = false;
  let procesoId = d.procesoId ?? null;
  if (procesoId) {
    const { data: p } = await db.from("procesos_contratacion").select("id, cedula, estado, autorizacion_datos, nombre, origen, recomendado").eq("id", procesoId).maybeSingle();
    if (!p) return { ok: false, error: "El proceso no existe." };
    if (p.estado === "cierre" || p.estado === "contratado") return { ok: false, error: "El proceso ya está cerrado o contratado." };
    if (String(p.cedula) !== cedula) {
      const otro = await procesoAbiertoPorCedula(cedula, procesoId);
      if (otro) return { ok: false, error: `Ya hay otro proceso abierto con la cédula ${cedula}.`, existenteId: otro.id };
    }
    const cambios: Record<string, unknown> = { cedula, celular, vacancy_id: d.vacancyId || null, medio_postulacion: d.medio || null };
    if (nombre) cambios.nombre = nombre;
    // Una respuesta que ya está solo se corrige en la ficha, con el motivo.
    if (marca && p.recomendado == null && (alcance === "todos" || (alcance === "manuales" && (p.origen == null || p.origen === "manual")))) {
      Object.assign(cambios, marca);
      marcado = true;
    }
    if (p.autorizacion_datos !== "si") Object.assign(cambios, { autorizacion_datos: "si", autorizacion_datos_at: new Date().toISOString(), autorizacion_datos_texto: texto });
    // Si cambió la cédula, lo consultado con la anterior deja de valer.
    if (String(p.cedula) !== cedula) Object.assign(cambios, { licencia_runt: null, simit: null, simit_valor: 0, preseleccion: null });
    const { error } = await db.from("procesos_contratacion").update(cambios).eq("id", procesoId);
    if (error) return { ok: false, error: `No se pudo guardar (${error.message}).` };
    if (p.autorizacion_datos !== "si") await registrarEvento(procesoId, { tipo: "autorizacion", detalle: { respuesta: "si", origen: "inscripcion_manual" } }, actor);
  } else {
    const existente = await procesoAbiertoPorCedula(cedula);
    if (existente) return { ok: false, error: `Ya hay un proceso abierto con la cédula ${cedula}.`, existenteId: existente.id };
    if (!marca) return { ok: false, error: FALTA_RECOMENDADO };
    const fila = {
      fecha_creacion: hoyBogota(),
      nombre: nombre ?? NOMBRE_POR_CONFIRMAR,
      cedula,
      celular,
      reingreso: false,
      estado: "pendiente",
      medio_postulacion: d.medio || null,
      vacancy_id: d.vacancyId || null,
      origen: "manual",
      simit_valor: 0,
      autorizacion_datos: "si",
      autorizacion_datos_at: new Date().toISOString(),
      autorizacion_datos_texto: texto,
      created_by: actor.userId,
      ...marca,
    };
    marcado = true;
    const candidateId = await asegurarCandidato({ cedula, nombre: fila.nombre, celular, medio_postulacion: fila.medio_postulacion });
    const { data, error } = await db.from("procesos_contratacion").insert({ ...fila, candidate_id: candidateId }).select("id").single();
    if (error || !data) return { ok: false, error: `No se pudo crear el proceso (${error?.message ?? "sin respuesta"}).` };
    procesoId = data.id as string;
    await registrarEvento(procesoId, { tipo: "creado", estadoNuevo: "pendiente", detalle: { origen: "inscripcion_manual" } }, actor);
    await registrarEvento(procesoId, { tipo: "autorizacion", detalle: { respuesta: "si", origen: "inscripcion_manual" } }, actor);
    await vincularCandidatoVacante(candidateId, fila.vacancy_id, "pendiente");
    await enlazarPrerregistro(procesoId, actor);
  }
  if (marcado && marca) await registrarEvento(procesoId, { tipo: "recomendado", detalle: { anterior: null, nuevo: marca.recomendado, motivo: "Marcado al inscribir a mano.", origen: "creacion" } }, actor);
  await registrarEvento(procesoId, { tipo: "dato", detalle: { inscripcion_manual: { primer_apellido: apellido } } }, actor);
  // Como el asistente (GH, 18-nov-2026): lo primero, ¿ya trabaja o trabajó en la empresa?
  const vinculo = await aplicarVinculo(procesoId, cedula).catch(() => null);
  await reevaluarPreseleccion(procesoId);
  return { ok: true, procesoId, cerrado: vinculo === "cerrado" };
}

export interface DatosRunt {
  categorias: string;
  vence: string | null;
  activa?: boolean;
  restricciones?: string | null;
  noAparece?: boolean;
  nota?: string | null;
}

async function exigirProceso(procesoId: string, estados: string[] = ["pendiente", "antecedentes"]) {
  const { data: p } = await createAdminClient().from("procesos_contratacion").select("id, estado, autorizacion_datos, origen").eq("id", procesoId).maybeSingle();
  if (!p) return "El proceso no existe.";
  if (!estados.includes(p.estado as string)) return "En esta etapa ya no se cambia aquí: use la ficha del candidato.";
  if (p.autorizacion_datos !== "si") return "Falta la autorización de tratamiento de datos (paso 1).";
  return null;
}

/** El RUNT: Croma, revisado a mano (categoría y vencimiento) o simulado con esos valores. */
export async function resultadoRunt(procesoId: string, modo: ModoFuente, d: DatosRunt | null, actor: ActorProceso): Promise<Resultado<{ mensaje?: string }>> {
  const mal = await exigirProceso(procesoId);
  if (mal) return { ok: false, error: mal };
  if (modo === "croma") {
    const apellido = await primerApellidoGuardado(procesoId);
    const nombre = await nombreParaRunt(procesoId, null, apellido).catch(() => ({ nombre: null, apellido: null, origen: null }));
    const r = await consultarRuntProceso(procesoId, actor, { nombreRegistro: nombre.nombre, apellido: nombre.apellido, seguirMs: ESPERA_CROMA_MS, forzar: true });
    if (r.modo === "error" || r.modo === "manual") return { ok: false, error: r.mensaje };
    await reevaluarPreseleccion(procesoId);
    return { ok: true, mensaje: r.modo === "pendiente" ? r.mensaje : undefined };
  }
  if (!d) return { ok: false, error: "Escriba lo que dice el RUNT." };
  if (modo === "simular") {
    if (!d.noAparece && !d.categorias.trim()) return { ok: false, error: "Escriba la categoría de la licencia (o marque que no aparece / no tiene)." };
    if (d.vence && !FECHA.test(d.vence)) return { ok: false, error: "La fecha de vencimiento no es válida." };
    const r = await simularRespuestaCroma(procesoId, { runt: { categorias: d.categorias, vence: d.vence || null, activa: d.activa !== false, noAparece: d.noAparece, restricciones: d.restricciones } }, actor);
    if (!r.ok) return { ok: false, error: r.error ?? "No se pudo simular." };
    await reevaluarPreseleccion(procesoId);
    return { ok: true };
  }
  const r = await revisarFuenteManual(procesoId, "runt", { hallazgo: false, nota: d.nota, licencia: { categoria: d.categorias, vence: d.vence || null, restricciones: d.restricciones ?? null } }, actor);
  return r.ok ? { ok: true } : { ok: false, error: r.error ?? "No se pudo guardar." };
}

export interface DatosRequisitos {
  fechaNacimiento: string | null;
  edad: number | null;
  ciudad: string | null;
  traslado: boolean | null;
  experienciaMeses: number | null;
  hojaVida: boolean;
}

/** Paso 2: los requisitos que pregunta el asistente. Se guardan aunque falte alguno. */
export async function guardarRequisitos(procesoId: string, d: DatosRequisitos, actor: ActorProceso): Promise<Resultado> {
  const mal = await exigirProceso(procesoId);
  if (mal) return { ok: false, error: mal };
  if (d.fechaNacimiento && !FECHA.test(d.fechaNacimiento)) return { ok: false, error: "La fecha de nacimiento no es válida." };
  const edad = edadEfectiva({ edad: d.edad ?? null, fecha_nacimiento: d.fechaNacimiento || null }, hoyBogota());
  if (d.fechaNacimiento && edad == null) return { ok: false, error: "Revise la fecha de nacimiento: la edad no da." };
  const meses = d.experienciaMeses == null || !Number.isFinite(Number(d.experienciaMeses)) ? null : Math.max(0, Math.round(Number(d.experienciaMeses)));
  const db = createAdminClient();
  const { data: antes } = await db.from("procesos_contratacion").select("hoja_vida_recibida_at").eq("id", procesoId).maybeSingle();
  const cambios = {
    edad,
    fecha_nacimiento: d.fechaNacimiento || null,
    ciudad_residencia: d.ciudad?.trim() || null,
    dispuesto_traslado: d.traslado,
    experiencia_meses: meses,
    hoja_vida_recibida_at: d.hojaVida ? ((antes?.hoja_vida_recibida_at as string | null) ?? new Date().toISOString()) : null,
  };
  const { error } = await db.from("procesos_contratacion").update(cambios).eq("id", procesoId);
  if (error) return { ok: false, error: `No se pudo guardar (${error.message}).` };
  await registrarEvento(procesoId, { tipo: "dato", detalle: { campos: Object.keys(cambios), origen: "inscripcion_manual" } }, actor);
  // Quien guarda aquí los requisitos lo está haciendo seguir, aunque lo hubieran dejado en «Pendiente».
  await reevaluarPreseleccion(procesoId, { retomar: true });
  return { ok: true };
}

/** El SIMIT: Croma, revisado a mano (el valor) o simulado con ese valor. */
export async function resultadoSimit(procesoId: string, modo: ModoFuente, valor: number | null, nota: string | null, actor: ActorProceso): Promise<Resultado<{ mensaje?: string }>> {
  const mal = await exigirProceso(procesoId);
  if (mal) return { ok: false, error: mal };
  if (modo === "croma") {
    const r = await consultarSimitProceso(procesoId, actor, { seguirMs: ESPERA_CROMA_MS, forzar: true });
    if (r.modo === "error" || r.modo === "manual") return { ok: false, error: r.mensaje ?? "No se pudo consultar el SIMIT." };
    await reevaluarPreseleccion(procesoId);
    return { ok: true, mensaje: r.modo === "pendiente" ? r.mensaje : undefined };
  }
  const v = valor == null || !Number.isFinite(Number(valor)) ? null : Math.max(0, Math.round(Number(valor)));
  if (v == null) return { ok: false, error: "Escriba el valor del SIMIT en pesos (0 si no tiene multas)." };
  if (modo === "simular") {
    const r = await simularRespuestaCroma(procesoId, { simit: { valor: v } }, actor);
    if (!r.ok) return { ok: false, error: r.error ?? "No se pudo simular." };
    return { ok: true };
  }
  const r = await revisarFuenteManual(procesoId, "simit", { hallazgo: v > 0, valor: v, nota }, actor);
  return r.ok ? { ok: true } : { ok: false, error: r.error ?? "No se pudo guardar." };
}

/** Paso 3: la fecha de expedición (la pide el RNMC). */
export async function guardarExpedicion(procesoId: string, fecha: string, actor: ActorProceso): Promise<Resultado> {
  const mal = await exigirProceso(procesoId);
  if (mal) return { ok: false, error: mal };
  if (!FECHA.test(fecha ?? "") || fecha > hoyBogota()) return { ok: false, error: "Escriba la fecha de expedición de la cédula." };
  const { error } = await createAdminClient().from("procesos_contratacion").update({ cedula_fecha_expedicion: fecha }).eq("id", procesoId);
  if (error) return { ok: false, error: `No se pudo guardar (${error.message}).` };
  await registrarEvento(procesoId, { tipo: "dato", detalle: { campos: ["cedula_fecha_expedicion"], origen: "inscripcion_manual" } }, actor);
  return { ok: true };
}

export type ResultadoFuenteManual = { hallazgo: boolean; nota: string | null };

/**
 * Antecedentes: Croma (las que falten), revisados a mano (cada fuente con o sin
 * anotación) o simulados. Después, como en el asistente: listo para citar y la
 * revisión de antecedentes si hace falta.
 */
export async function resultadoAntecedentes(
  procesoId: string,
  modo: ModoFuente,
  d: { manual?: Partial<Record<FuenteAntecedentes, ResultadoFuenteManual>>; simulado?: RespuestaCromaSimulada["antecedentes"] } | null,
  actor: ActorProceso
): Promise<Resultado<{ mensaje?: string }>> {
  const mal = await exigirProceso(procesoId, ["antecedentes"]);
  if (mal) return { ok: false, error: mal === "En esta etapa ya no se cambia aquí: use la ficha del candidato." ? "Primero la preselección: los 4 requisitos en verde (paso 2)." : mal };
  const { data: p } = await createAdminClient().from("procesos_contratacion").select("cedula_fecha_expedicion").eq("id", procesoId).maybeSingle();
  if (!p?.cedula_fecha_expedicion) return { ok: false, error: "Falta la fecha de expedición de la cédula (la pide el RNMC)." };
  let mensaje: string | undefined;
  if (modo === "croma") {
    if (!(await siCromaActivo(proveedorAntecedentes()))) return { ok: false, error: "Croma no está activo (pausado o sin configurar): revíselos a mano." };
    await consultarAntecedentesProceso(procesoId, actor, { esperarRnmcMs: ESPERA_CROMA_MS, seguirMs: ESPERA_CROMA_MS });
    const sigue = await createAdminClient().from("verificaciones_externas").select("id").eq("proceso_id", procesoId).eq("estado", "pendiente").limit(1).maybeSingle();
    if (sigue.data) mensaje = "Croma sigue consultando alguna fuente: el resultado llega solo en unos minutos (use «Actualizar»).";
  } else if (modo === "simular") {
    if (!d?.simulado) return { ok: false, error: "Elija lo que respondería cada fuente." };
    const r = await simularRespuestaCroma(procesoId, { antecedentes: d.simulado }, actor);
    if (!r.ok) return { ok: false, error: r.error ?? "No se pudo simular." };
  } else {
    const entradas = Object.entries(d?.manual ?? {}) as [FuenteAntecedentes, ResultadoFuenteManual][];
    if (!entradas.length) return { ok: false, error: "Marque el resultado de al menos una fuente." };
    for (const [fuente, r] of entradas) {
      const g = await revisarFuenteManual(procesoId, fuente as FuenteRevision, { hallazgo: r.hallazgo, nota: r.nota }, actor);
      if (!g.ok) return { ok: false, error: `${NOMBRE_FUENTE[fuente]}: ${g.error ?? "no se pudo guardar"}` };
    }
  }
  await revalidarRnmcSinNombre(procesoId, actor).catch(() => false);
  await evaluarAntecedentesProceso(procesoId).catch(() => null);
  await marcarListoParaCitar(procesoId).catch(() => false);
  await marcarRevisionAntecedentes(procesoId).catch(() => null);
  return { ok: true, mensaje };
}

/** No se acepta: cierra el proceso con la causa (la de la preselección o la que se escriba). */
export async function cerrarInscripcion(procesoId: string, causa: string, observacion: string | null, actor: ActorProceso): Promise<Resultado> {
  const c = String(causa ?? "").trim();
  if (!c) return { ok: false, error: "Elija la causa del cierre." };
  try {
    await cambiarEstadoProceso(procesoId, "cierre", { actor, causa: c, detalle: { motivo: observacion?.trim() || "No se acepta (inscripción a mano).", origen: "inscripcion_manual" } });
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "No se pudo cerrar." };
  }
}

// ── Después de citar (GH, 4-dic-2026: «coloca las demás fases, para que puedan colocarlas como
// revisiones manuales si es necesario»). Lo mismo que hacen el profesor, el laboratorio y el
// encargado del reconocimiento, con las mismas funciones y en el mismo orden: cada fase solo con
// la anterior lista. Los mensajes al aspirante salen como en el camino de siempre.

export interface VistaDespues {
  /** La última prueba de manejo registrada (del ciclo vigente) y la última clase de escuela. */
  prueba: { resultado: string; fecha: string; rutaEscrita: string | null; partesMotor: string | null; observacion: string | null } | null;
  clase: { resultado: string; fecha: string; observacion: string | null } | null;
  /** Guardó «aprobó» (o «listo» en escuela) y falta «Listo para exámenes». */
  pendienteExamenes: "prueba" | "escuela" | null;
  /** Dónde y cuándo quedaría la fase 1 (y si ya estaba apta). */
  plan: PlanExamenes | null;
  examenes: { fase: 1 | 2; resultado: string; observacion: string | null; fecha: string | null }[];
  citasExamen: { tipo: "examen_f1" | "examen_f2"; fecha: string; hora: string; estado: string }[];
  laboratorio: string | null;
  salidas: { ruta: string; resultado: string; fecha: string; observacion: string | null }[];
  rutas: string[];
  contratacion: CondicionesProceso | null;
  fechaContrato: string | null;
  /**
   * Lo que llegó del laboratorio para él (GH, 4-dic-2026: «que aparezca lo que reciba del
   * laboratorio»): sus mensajes con lo que leyó Gestivo, confirmados solos (frase acordada), por
   * una persona o pendientes; también los que traen su cédula y no se asignaron todavía.
   */
  respuestasLaboratorio: RespuestaLaboratorio[];
  /** Los archivos de exámenes en su carpeta (los manda el laboratorio o se suben a mano). */
  archivosExamen: { fase: 1 | 2; nombre: string; url: string | null; cuando: string }[];
  /** Las órdenes que se le enviaron al laboratorio con él. */
  ordenes: { cuando: string; canal: string; resultado: string; asunto: string | null }[];
}

export interface RespuestaLaboratorio {
  id: string;
  fase: 1 | 2 | null;
  texto: string | null;
  /** Lo que leyó Gestivo: apto, no_apto, aplazado o null (no lo dice). */
  resultado: string | null;
  estado: "pendiente" | "confirmado" | "descartado";
  /** Se registró solo (la frase acordada con el laboratorio). */
  porFrase: boolean;
  /** Tiene su cédula pero todavía no se asignó a nadie. */
  sinAsignar: boolean;
  cuando: string;
  resueltoPor: string | null;
  archivo: { nombre: string; url: string | null } | null;
}

const ESTADOS_DESPUES = ["citado", "prueba_manejo", "en_escuela", "en_examenes", "en_examenes_fase2", "reconocimiento_ruta", "listo_contratar", "contratado", "cierre"];

export async function vistaDespues(procesoId: string, estado: string): Promise<VistaDespues | null> {
  if (!ESTADOS_DESPUES.includes(estado)) return null;
  const db = createAdminClient();
  const [pr, cl, pendiente, plan, examenes, citas, lab, salidas, rutas, contratacion, proc, respuestas, archivos, ordenes] = await Promise.all([
    db.from("seleccion_pruebas_manejo").select("resultado, fecha, prueba_ruta_escrita, prueba_partes_motor, observacion").eq("proceso_id", procesoId).order("created_at", { ascending: false }).limit(1).maybeSingle(),
    db.from("seleccion_clases_escuela").select("resultado, fecha, observacion").eq("proceso_id", procesoId).order("created_at", { ascending: false }).limit(1).maybeSingle(),
    pendienteDeExamenes(procesoId, estado).catch(() => null),
    ["citado", "prueba_manejo", "en_escuela"].includes(estado) ? planExamenes(procesoId).catch(() => null) : Promise.resolve(null),
    examenesDeProceso(procesoId).catch(() => null),
    citasDeProceso(procesoId).catch(() => []),
    laboratorioDeProceso(procesoId).catch(() => null),
    db.from("seleccion_reconocimientos_ruta").select("ruta, resultado, fecha, observacion").eq("proceso_id", procesoId).order("created_at"),
    rutasParaReconocimiento().catch(() => []),
    ["en_examenes_fase2", "reconocimiento_ruta", "listo_contratar"].includes(estado) ? condicionesDeProceso(procesoId).catch(() => null) : Promise.resolve(null),
    db.from("procesos_contratacion").select("fecha_contrato").eq("id", procesoId).maybeSingle(),
    respuestasDelLaboratorio(procesoId),
    archivosDeExamenes(procesoId),
    db.from("seleccion_envios_laboratorio").select("created_at, canal, resultado, asunto").contains("proceso_ids", [procesoId]).order("created_at", { ascending: false }).limit(10),
  ]);
  const p = pr.data as Record<string, unknown> | null;
  const c = cl.data as Record<string, unknown> | null;
  return {
    prueba: p
      ? { resultado: String(p.resultado), fecha: String(p.fecha ?? ""), rutaEscrita: (p.prueba_ruta_escrita as string | null) ?? null, partesMotor: (p.prueba_partes_motor as string | null) ?? null, observacion: (p.observacion as string | null) ?? null }
      : null,
    clase: c ? { resultado: String(c.resultado), fecha: String(c.fecha ?? ""), observacion: (c.observacion as string | null) ?? null } : null,
    pendienteExamenes: pendiente,
    plan,
    examenes: (examenes ?? []).map((e) => ({ fase: e.fase, resultado: e.resultado, observacion: e.observacion ?? null, fecha: e.fecha })),
    citasExamen: citas
      .filter((x) => x.tipo === "examen_f1" || x.tipo === "examen_f2")
      .map((x) => ({ tipo: x.tipo as "examen_f1" | "examen_f2", fecha: x.fecha, hora: x.hora, estado: x.estado })),
    laboratorio: lab?.nombre ?? null,
    salidas: ((salidas.data ?? []) as { ruta: string; resultado: string; fecha: string; observacion: string | null }[]).map((s) => ({ ...s, observacion: s.observacion ?? null })),
    rutas,
    contratacion,
    fechaContrato: ((proc.data?.fecha_contrato as string | null) ?? null) || null,
    respuestasLaboratorio: respuestas,
    archivosExamen: archivos,
    ordenes: ((ordenes.data ?? []) as { created_at: string; canal: string; resultado: string; asunto: string | null }[]).map((o) => ({ cuando: o.created_at, canal: o.canal, resultado: o.resultado, asunto: o.asunto ?? null })),
  };
}

/** URLs firmadas (1 hora) de archivos de un bucket. */
async function urlsFirmadas(bucket: string, rutas: string[]): Promise<Map<string, string>> {
  const urls = new Map<string, string>();
  if (!rutas.length) return urls;
  const { data } = await createAdminClient().storage.from(bucket).createSignedUrls(rutas, 3600);
  for (const f of data ?? []) if (f.path && f.signedUrl) urls.set(f.path, f.signedUrl);
  return urls;
}

async function respuestasDelLaboratorio(procesoId: string): Promise<RespuestaLaboratorio[]> {
  const db = createAdminClient();
  const { data: p } = await db.from("procesos_contratacion").select("cedula").eq("id", procesoId).maybeSingle();
  const cedula = String(p?.cedula ?? "").replace(/\D/g, "");
  const cols = "id, proceso_id, fase, texto, resultado_propuesto, estado, por_frase, media_path, resuelto_por, created_at";
  const [suyas, porCedula] = await Promise.all([
    db.from("seleccion_avisos_laboratorio").select(cols).eq("proceso_id", procesoId).order("created_at", { ascending: false }).limit(20),
    cedula.length >= 5
      ? db.from("seleccion_avisos_laboratorio").select(cols).is("proceso_id", null).eq("estado", "pendiente").eq("cedula_leida", cedula).limit(10)
      : Promise.resolve({ data: [] as unknown[], error: null }),
  ]);
  if (suyas.error) return [];
  const filas = [...((porCedula.data ?? []) as Record<string, unknown>[]), ...((suyas.data ?? []) as Record<string, unknown>[])];
  const urls = await urlsFirmadas("whatsapp", filas.map((f) => f.media_path as string | null).filter((x): x is string => !!x));
  return filas.map((f) => {
    const ruta = (f.media_path as string | null) ?? null;
    return {
      id: f.id as string,
      fase: f.fase === 1 || f.fase === 2 ? (f.fase as 1 | 2) : null,
      texto: (f.texto as string | null) ?? null,
      resultado: (f.resultado_propuesto as string | null) ?? null,
      estado: (["pendiente", "confirmado", "descartado"].includes(String(f.estado)) ? f.estado : "pendiente") as RespuestaLaboratorio["estado"],
      porFrase: f.por_frase === true,
      sinAsignar: !f.proceso_id,
      cuando: f.created_at as string,
      resueltoPor: (f.resuelto_por as string | null) ?? null,
      archivo: ruta ? { nombre: ruta.split("/").pop() ?? "archivo", url: urls.get(ruta) ?? null } : null,
    };
  });
}

async function archivosDeExamenes(procesoId: string): Promise<VistaDespues["archivosExamen"]> {
  const { data, error } = await createAdminClient()
    .from("seleccion_adjuntos")
    .select("tipo, ruta, nombre, created_at")
    .eq("proceso_id", procesoId)
    .in("tipo", ["examen_f1", "examen_f2"])
    .is("anulado_at", null)
    .order("created_at", { ascending: false });
  if (error) return [];
  const filas = (data ?? []) as { tipo: string; ruta: string; nombre: string; created_at: string }[];
  const { BUCKET_SELECCION } = await import("./carpeta-servidor");
  const urls = await urlsFirmadas(BUCKET_SELECCION, filas.map((f) => f.ruta));
  return filas.map((f) => ({ fase: f.tipo === "examen_f2" ? 2 : 1, nombre: f.nombre, url: urls.get(f.ruta) ?? null, cuando: f.created_at }));
}

/**
 * Confirma lo que respondió el laboratorio desde «Inscribir a mano» (como en Candidatos ›
 * Laboratorios): registra el examen y el archivo pasa a la carpeta. La fase 1 se puede guardar
 * antes de la prueba (queda apta sin mover la etapa: el caso de soporte del 4-dic); la fase 2,
 * solo en la fase 2.
 */
export async function confirmarRespuestaLaboratorio(procesoId: string, avisoId: string, fase: 1 | 2, resultado: "apto" | "no_apto" | "aplazado", actor: ActorProceso): Promise<Resultado<{ envio?: string }>> {
  const estado = await etapaDe(procesoId);
  if (!estado || estado === "cierre" || estado === "contratado") return { ok: false, error: "El proceso ya está cerrado o contratado." };
  if (fase === 2 && estado !== "en_examenes_fase2") return { ok: false, error: NO_ES_SU_ETAPA("la fase 2 se confirma con el aspirante en la fase 2") };
  const r = await confirmarAviso(avisoId, { procesoId, fase, resultado }, actor);
  return r.ok ? { ok: true, envio: r.envio } : { ok: false, error: r.error ?? "No se pudo confirmar." };
}

/** No es de él (o no es un resultado): el aviso queda descartado. */
export async function descartarRespuestaLaboratorio(avisoId: string, actor: ActorProceso): Promise<Resultado> {
  const r = await descartarAviso(avisoId, actor);
  return r.ok ? { ok: true } : { ok: false, error: r.error ?? "No se pudo descartar." };
}

async function etapaDe(procesoId: string): Promise<string | null> {
  const { data } = await createAdminClient().from("procesos_contratacion").select("estado").eq("id", procesoId).maybeSingle();
  return (data?.estado as string | undefined) ?? null;
}

const NO_ES_SU_ETAPA = (cual: string) => `Todavía no: ${cual}. Las fases van en orden.`;

/** Paso 5: el resultado de la prueba de manejo (lo que marcaría el profesor). Solo con la cita. */
export async function guardarPrueba(
  procesoId: string,
  d: { resultado: ResultadoPrueba; rutaEscrita?: SiNoSinTomar | null; partesMotor?: SiNoSinTomar | null; clasesSugeridas?: number | null; observacion?: string | null },
  actor: ActorProceso
): Promise<Resultado> {
  const estado = await etapaDe(procesoId);
  if (estado !== "prueba_manejo" && !(estado === "citado" && (await citaVigenteDeProceso(procesoId))?.tipo === "prueba_manejo")) {
    return { ok: false, error: estado === "en_escuela" ? "Está en escuela: registre la clase." : NO_ES_SU_ETAPA("primero la cita a la prueba de manejo (paso 4)") };
  }
  const r = await registrarPrueba(procesoId, d, actor);
  return r.ok ? { ok: true } : { ok: false, error: r.error ?? "No se pudo guardar la prueba." };
}

/** Paso 5, en escuela: la clase (sigue, listo para exámenes o no continúa). */
export async function guardarClase(procesoId: string, d: { resultado: ResultadoClase; observacion?: string | null }, actor: ActorProceso): Promise<Resultado> {
  if ((await etapaDe(procesoId)) !== "en_escuela") return { ok: false, error: "No está en escuela." };
  const r = await registrarClase(procesoId, d, actor);
  return r.ok ? { ok: true } : { ok: false, error: r.error ?? "No se pudo guardar la clase." };
}

/** «Listo para exámenes»: cita la fase 1 (o, si el laboratorio ya respondió apto, sigue a la fase 2). */
export async function pasarAExamenesManual(procesoId: string, elegidos: ExamenesElegidos | null, actor: ActorProceso): Promise<Resultado<{ envio?: string }>> {
  const r = await enviarAExamenes(procesoId, actor, elegidos);
  return r.ok ? { ok: true, envio: r.envio } : { ok: false, error: r.error ?? "No se pudo enviar a exámenes." };
}

/**
 * Pasos 6 y 7: lo que respondió el laboratorio. La fase 1 solo con el aspirante en «Exámenes fase 1»
 * (aprobó la prueba); la fase 2 solo en «Fase 2» con la fase 1 apta.
 */
export async function guardarExamen(
  procesoId: string,
  d: { fase: 1 | 2; resultado: ResultadoExamen; observacion?: string | null; causa?: string | null },
  actor: ActorProceso
): Promise<Resultado<{ envio?: string; proponeCierre?: boolean }>> {
  const estado = await etapaDe(procesoId);
  if (d.fase === 1 && estado !== "en_examenes") {
    return { ok: false, error: ["citado", "prueba_manejo", "en_escuela"].includes(String(estado)) ? NO_ES_SU_ETAPA("falta aprobar la prueba de manejo y «Listo para exámenes» (paso 5)") : "La fase 1 ya quedó registrada." };
  }
  if (d.fase === 2 && estado !== "en_examenes_fase2") {
    return { ok: false, error: estado === "en_examenes" ? NO_ES_SU_ETAPA("primero la fase 1 apta (paso 6)") : "La fase 2 no está pendiente." };
  }
  const r = await registrarExamen(procesoId, { fase: d.fase, resultado: d.resultado, observacion: d.observacion, causa: d.causa }, actor);
  return r.ok ? { ok: true, envio: r.envio, proponeCierre: r.proponeCierre } : { ok: false, error: r.error ?? "No se pudo guardar el examen." };
}

/** Revisión manual de un no apto: sigue (queda apto con la decisión) o no sigue (se cierra). */
export async function decidirNoAptoManual(procesoId: string, sigue: boolean, decision: string, actor: ActorProceso): Promise<Resultado<{ envio?: string }>> {
  const r = await decidirNoApto(procesoId, sigue, decision, actor);
  return r.ok ? { ok: true, envio: r.envio } : { ok: false, error: r.error ?? "No se pudo guardar la decisión." };
}

/** Paso 8: las rutas que salió a conocer (desde la fase 2, como en Candidatos › Reconocimiento). */
export async function guardarReconocimiento(
  procesoId: string,
  d: { salidas: { ruta: string; resultado: "aprendida" | "repetir" }[]; observacion?: string | null; noContinua?: { ruta: string; observacion: string } | null },
  actor: ActorProceso
): Promise<Resultado> {
  const estado = await etapaDe(procesoId);
  if (!["en_examenes_fase2", "reconocimiento_ruta", "listo_contratar"].includes(String(estado))) {
    return { ok: false, error: NO_ES_SU_ETAPA("el reconocimiento de ruta empieza con la fase 2 de exámenes") };
  }
  const r = d.noContinua
    ? await registrarReconocimiento(procesoId, { ruta: d.noContinua.ruta, resultado: "no_continua", observacion: d.noContinua.observacion }, actor)
    : await registrarReconocimientos(procesoId, { salidas: d.salidas, observacion: d.observacion }, actor);
  return r.ok ? { ok: true } : { ok: false, error: r.error ?? "No se pudo guardar el reconocimiento." };
}
