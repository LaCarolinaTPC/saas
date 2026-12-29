/**
 * Lee lo que necesita el resumen «En qué va» de la ficha (reglas en ./en-que-va).
 * Solo lectura: no consulta en Croma ni escribe mensajes. Solo servidor; quien
 * llama revisa los permisos. Cada etapa lee solo lo suyo (la base atiende de a
 * pocas consultas a la vez).
 */
import { createAdminClient } from "@/lib/supabase/admin";
import { horaBogota } from "@/lib/comunicaciones/seguimiento";
import type { ResultadoPreseleccionGuardado } from "@/lib/contratacion/constants";
import { fechaBogota } from "@/lib/tesoreria/recobros";
import type { Cita } from "./agenda";
import { COLUMNAS_CHAT_PROPUESTA, citasDeProceso, leerAjustesAgenda, propuestaConPlan } from "./agenda-servidor";
import { NOMBRE_FUENTE } from "./antecedentes";
import { condicionesDeProceso } from "./contratacion-servidor";
import { resumirEnQueVa, type DatosEnQueVa, type EnQueVa, type UltimaConsulta } from "./en-que-va";
import type { PropuestaCita } from "./agenda-servidor";
import { DIAS_PRIMERA_OFERTA, OFERTA_POR_LLAMAR } from "./otra-fecha";
import { sumarDias } from "@/lib/tesoreria/calendario-pago";
import { insistioEnLicencia } from "./insiste-licencia-servidor";
import type { PlanPropuesta } from "./plan-propuesta";
import { leerAjustes, revisarParaCitar, valorAjuste, type AjusteSeleccion, type EvaluacionProceso } from "./servidor";

export interface EnQueVaVista extends EnQueVa {
  /** La etapa en la base: la ficha abierta puede tener una anterior. */
  estado: string;
  /** Cuándo entró a la etapa; null si el historial no lo dice. */
  desde: string | null;
}

/** El asistente cierra solo a los que creó él, salvo los requisitos que van a revisión manual. */
export function seCierraSolo(origen: string | null, incumplido: string | null, ajustes: AjusteSeleccion[]): boolean {
  if (!incumplido || !["whatsapp_agente", "chat_prueba"].includes(origen ?? "")) return false;
  if (incumplido !== "simit" && incumplido !== "licencia") return true;
  return valorAjuste<unknown>(ajustes, incumplido === "simit" ? "ant_simit_accion" : "ant_licencia_accion", "descarta") !== "revision";
}

/** Lo que sale de la fila del proceso y de su chat; lo de cada etapa lo completa quien llama. */
export function partida(p: Record<string, unknown>, conv: { agente_pausado?: unknown; estado?: unknown } | null | undefined, ahora: Date): DatosEnQueVa {
  return {
    estado: p.estado as string,
    hoy: fechaBogota(ahora.toISOString()),
    hora: horaBogota(ahora),
    causaCierre: (p.causa_no_contrato as string | null) ?? null,
    // En el chat de prueba contesta el asistente aunque no haya conversación.
    asistente: p.origen === "chat_prueba" ? "activo" : !conv || conv.estado === "cerrada" ? "sin_chat" : conv.agente_pausado ? "pausado" : "activo",
    autorizacion: (p.autorizacion_datos as string | null) ?? null,
    preseleccion: (p.preseleccion as ResultadoPreseleccionGuardado | null) ?? null,
    cierraSolo: false,
    croma: "activo",
    runt: null,
    simit: null,
    faltan: [],
    antecedentes: null,
    pregunta: null,
    otraFecha: null,
    // Sin la migración 20261228231108 las columnas no vienen.
    volverEl: !p.volver_a_contactar_at && String(p.volver_a_contactar ?? "") >= fechaBogota(ahora.toISOString()) ? (p.volver_a_contactar as string) : null,
    citaPrueba: null,
    prueba: null,
    clases: { total: 0, listo: false },
    citaFase1: null,
    citaFase2: null,
    fase1: null,
    fase2: null,
    reconocimiento: (p.reconocimiento_estado as string | null) ?? null,
    faltaContratar: [],
    vistoBueno: !!p.aprobacion_contratacion_at,
  };
}

/** En el chat de prueba no hay plan: los mensajes automáticos los mueve el simulador. */
export function preguntaConPlan(prop: PropuestaCita, plan: PlanPropuesta, origen: unknown): DatosEnQueVa["pregunta"] {
  return { ...prop, plan: origen === "chat_prueba" ? null : plan };
}

/** Cuándo entró a la etapa: su último cambio o, si sigue en la primera, cuando se creó. null si el historial no lo dice. */
export function entradaAEtapa(p: Record<string, unknown>, cambio: { estado_nuevo?: unknown; created_at?: unknown } | null | undefined): string | null {
  if (cambio) return cambio.estado_nuevo === p.estado ? ((cambio.created_at as string | undefined) ?? null) : null;
  return p.estado === "pendiente" ? ((p.created_at as string | null) ?? null) : null;
}

export function antecedentesDeEvaluacion(ev: Pick<EvaluacionProceso, "veredicto" | "decision" | "fuentes" | "faltan">): NonNullable<DatosEnQueVa["antecedentes"]> {
  return {
    veredicto: ev.veredicto,
    decision: ev.decision,
    fuentes: ev.fuentes.map((f) => ({ nombre: NOMBRE_FUENTE[f.fuente], estado: f.estado, accion: f.accion, motivo: f.motivo ?? f.detalle })),
    sinRespuesta: (ev.faltan ?? []).map((f) => NOMBRE_FUENTE[f]),
  };
}

/** Exámenes, con lo ya leído. `condiciones`: las de contratar (fase 2 en adelante). */
export function datosDeExamenes(
  citas: Cita[],
  examenes: readonly { fase: number; resultado: string }[],
  condiciones: Awaited<ReturnType<typeof condicionesDeProceso>> | null
): Pick<DatosEnQueVa, "citaFase1" | "citaFase2" | "fase1" | "fase2" | "faltaContratar"> {
  const f1 = ultimaCita(citas, "examen_f1");
  const f2 = ultimaCita(citas, "examen_f2");
  const resultado = (fase: number) => (examenes.find((e) => e.fase === fase)?.resultado as DatosEnQueVa["fase1"]) ?? null;
  return {
    citaFase1: f1 ? { fecha: f1.fecha, ordenEnviada: !!(f1 as Cita & { orden_laboratorio_at?: string | null }).orden_laboratorio_at } : null,
    citaFase2: f2 ? { fecha: f2.fecha } : null,
    fase1: resultado(1),
    fase2: resultado(2),
    faltaContratar: condiciones?.exigir ? condiciones.condiciones.filter((c) => !c.cumple && c.id !== "aprobacion").map((c) => ({ id: c.id, nombre: c.nombre, detalle: c.detalle })) : [],
  };
}

export async function enQueVaProceso(procesoId: string, ahora: Date = new Date()): Promise<EnQueVaVista | null> {
  const db = createAdminClient();
  const [{ data: p, error }, { data: conv }, { data: entrada }] = await Promise.all([
    // `*`: en una base sin las últimas migraciones, pedir una columna que no existe tumbaría el resumen.
    db.from("procesos_contratacion").select("*").eq("id", procesoId).maybeSingle(),
    db.from("wa_conversaciones").select(COLUMNAS_CHAT_PROPUESTA).eq("proceso_id", procesoId).order("ultimo_mensaje_at", { ascending: false, nullsFirst: false }).limit(1).maybeSingle(),
    db.from("procesos_contratacion_eventos").select("estado_nuevo, created_at").eq("proceso_id", procesoId).eq("tipo", "estado").order("created_at", { ascending: false }).limit(1).maybeSingle(),
  ]);
  if (error) throw new Error(error.message);
  if (!p) return null;
  const estado = p.estado as string;
  const d = partida(p, conv, ahora);
  const preseleccion = d.preseleccion;

  if (estado === "pendiente" || estado === "antecedentes") {
    const [rev, consultas, cierraSolo, propuesta] = await Promise.all([
      revisarParaCitar(procesoId),
      estado === "pendiente"
        ? db.from("verificaciones_externas").select("fuente, estado").eq("proceso_id", procesoId).in("fuente", ["runt", "simit"]).neq("estado", "reiniciada").order("created_at", { ascending: false })
        : Promise.resolve({ data: [] as { fuente: string; estado: string }[] }),
      estado === "pendiente" && preseleccion?.incumplido ? leerAjustes().then((a) => seCierraSolo((p.origen as string | null) ?? null, preseleccion.incumplido ?? null, a)) : Promise.resolve(false),
      estado === "antecedentes" ? propuestaConPlan(procesoId, ahora) : Promise.resolve(null),
    ]);
    const ultima = (fuente: string): UltimaConsulta => ((consultas.data ?? []).find((c) => c.fuente === fuente)?.estado as UltimaConsulta | undefined) ?? null;
    d.faltan = rev.faltan;
    d.croma = rev.croma;
    d.runt = ultima("runt");
    d.simit = ultima("simit");
    d.insisteLicencia = estado === "pendiente" && preseleccion?.incumplido === "licencia" && (await insistioEnLicencia(procesoId).catch(() => false));
    d.cierraSolo = cierraSolo && !d.insisteLicencia;
    d.pregunta = propuesta && preguntaConPlan(propuesta.prop, propuesta.plan, p.origen);
    if (rev.ev) d.antecedentes = antecedentesDeEvaluacion(rev.ev);
  } else if (estado === "citado") {
    const [citas, a] = await Promise.all([citasDeProceso(procesoId), leerAjustesAgenda()]);
    d.citaPrueba = ultimaCita(citas, "prueba_manejo");
    d.otraFecha = otraFechaDeCita(d.citaPrueba as Cita | null, a.otraFechaActiva, d.hoy);
  } else if (estado === "prueba_manejo" || estado === "en_escuela") {
    const [pruebas, clases] = await Promise.all([
      db.from("seleccion_pruebas_manejo").select("resultado").eq("proceso_id", procesoId).order("created_at", { ascending: false }).limit(1).maybeSingle(),
      estado === "en_escuela" ? db.from("seleccion_clases_escuela").select("resultado").eq("proceso_id", procesoId) : Promise.resolve({ data: [] as { resultado: string }[] }),
    ]);
    d.prueba = (pruebas.data?.resultado as DatosEnQueVa["prueba"]) ?? null;
    d.clases = { total: clases.data?.length ?? 0, listo: !!clases.data?.some((c) => c.resultado === "listo") };
  } else if (["en_examenes", "en_examenes_fase2", "reconocimiento_ruta"].includes(estado)) {
    const [citas, examenes, condiciones] = await Promise.all([
      estado === "reconocimiento_ruta" ? Promise.resolve([]) : citasDeProceso(procesoId),
      db.from("seleccion_examenes").select("fase, resultado").eq("proceso_id", procesoId),
      estado === "en_examenes" ? Promise.resolve(null) : condicionesDeProceso(procesoId),
    ]);
    Object.assign(d, datosDeExamenes(citas, (examenes.data ?? []) as { fase: number; resultado: string }[], condiciones));
  }
  return { ...resumirEnQueVa(d), estado, desde: entradaAEtapa(p, entrada) };
}

/** En qué va la oferta de otra fecha a quien faltó o pidió cambio (28-dic-2026); null si la acuerda una persona. */
export function otraFechaDeCita(c: Cita | null, activa: boolean, hoy: string): DatosEnQueVa["otraFecha"] {
  if (!c || (c.estado !== "no_asistio" && c.estado !== "pide_otra_fecha") || c.oferta_paso == null) return null;
  if (c.oferta_paso >= OFERTA_POR_LLAMAR) return { ofrecida: null, porLlamar: true };
  if (c.oferta_paso > 0 && c.oferta_fecha) return { ofrecida: c.oferta_fecha, porLlamar: false };
  return activa && c.estado === "no_asistio" && hoy <= sumarDias(c.fecha, DIAS_PRIMERA_OFERTA) ? { ofrecida: null, porLlamar: false } : null;
}

/** La última cita de ese tipo que no se movió ni se canceló. */
export function ultimaCita(citas: Cita[], tipo: Cita["tipo"]): Cita | null {
  return citas.filter((c) => c.tipo === tipo && c.estado !== "reprogramada" && c.estado !== "cancelada").sort((a, b) => b.created_at.localeCompare(a.created_at))[0] ?? null;
}
