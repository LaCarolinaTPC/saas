/**
 * Recordatorio diario a Gestión Humana de los procesos que esperan a una
 * persona (reglas en ./detenidos) y marca de las licencias que el RUNT no
 * encuentra y ya llegaron en foto. Lo llama el cron de seguimiento. Solo
 * servidor (15-dic-2026).
 */
import { createAdminClient } from "@/lib/supabase/admin";
import { enHorario } from "@/lib/comunicaciones/seguimiento";
import { leerConfigSeguimiento } from "@/lib/comunicaciones/seguimiento-ejecutar";
import { CAUSAS_PRESELECCION, type ResultadoPreseleccionGuardado } from "@/lib/contratacion/constants";
import type { ResumenRunt } from "@/lib/verificacion/proveedores";
import { pendientesDeGh, type PendienteDeGh, type ProcesoDetenido } from "./detenidos";
import type { VeredictoAntecedentes } from "./antecedentes";
import { diaBogota, enlaceProceso, notificar, notificarLista, urlApp } from "./notificaciones-servidor";
import { marcarListoParaCitar, reevaluarPreseleccion } from "./servidor";

interface Fila {
  id: string;
  nombre: string | null;
  cedula: string | null;
  estado: string;
  antecedentes_resultado: VeredictoAntecedentes | null;
  antecedentes_decision: string | null;
  reingreso: boolean | null;
  hoja_vida_recibida_at: string | null;
  preseleccion: ResultadoPreseleccionGuardado | null;
  licencia_runt: ResumenRunt | null;
  licencia_verificada_runt: boolean | null;
  created_at: string;
}

const COLUMNAS =
  "id, nombre, cedula, estado, antecedentes_resultado, antecedentes_decision, reingreso, hoja_vida_recibida_at, preseleccion, licencia_runt, licencia_verificada_runt, created_at";

/** Los que el RUNT no encuentra (preselección) y ya mandaron la foto de la licencia. */
async function licenciasPorRevisar(): Promise<{ proceso: Fila; desde: string; conversacionId: string | null }[]> {
  const db = createAdminClient();
  const { data } = await db
    .from("procesos_contratacion")
    .select(COLUMNAS)
    .eq("estado", "pendiente")
    .eq("origen", "whatsapp_agente")
    .eq("licencia_runt->>registrado", "false")
    .limit(200);
  // Con la identidad comprobada, el RUNT ya respondió: esa persona no tiene licencia.
  const filas = ((data ?? []) as Fila[]).filter((p) => !p.licencia_verificada_runt && !p.licencia_runt?.identidadVerificada);
  if (!filas.length) return [];
  const { data: fotos } = await db
    .from("seleccion_lecturas")
    .select("proceso_id, conversacion_id, created_at")
    .in("proceso_id", filas.map((p) => p.id))
    .eq("clase", "licencia")
    .eq("estado", "leido")
    .order("created_at", { ascending: true });
  return filas.flatMap((proceso) => {
    const foto = (fotos ?? []).find((f) => f.proceso_id === proceso.id);
    return foto ? [{ proceso, desde: foto.created_at as string, conversacionId: (foto.conversacion_id as string | null) ?? null }] : [];
  });
}

/** Los que insisten en que sí tienen la licencia que el RUNT no muestra (28-dic-2026). El aviso ya salió al marcarlos. */
async function insistenEnLicencia(): Promise<{ proceso: Fila; desde: string }[]> {
  const db = createAdminClient();
  const { data } = await db.from("procesos_contratacion").select(COLUMNAS).eq("estado", "pendiente").eq("origen", "whatsapp_agente").eq("requisito_incumplido", CAUSAS_PRESELECCION.licencia).limit(200);
  const filas = ((data ?? []) as Fila[]).filter((p) => !p.licencia_verificada_runt || p.preseleccion?.global === "no_cumple");
  if (!filas.length) return [];
  const { data: marcas } = await db
    .from("procesos_contratacion_eventos")
    .select("proceso_id, created_at")
    .in("proceso_id", filas.map((p) => p.id))
    .eq("detalle->>insiste_licencia", "true")
    .order("created_at", { ascending: false });
  return filas.flatMap((proceso) => {
    const m = (marcas ?? []).find((e) => e.proceso_id === proceso.id);
    return m ? [{ proceso, desde: m.created_at as string }] : [];
  });
}

/** Avisa (una vez por proceso) que hay una licencia para revisar a mano y marca el chat. */
export async function marcarLicenciasPorRevisar(): Promise<number> {
  let nuevas = 0;
  for (const { proceso: p, conversacionId } of await licenciasPorRevisar()) {
    const r = await notificar("antecedentes", {
      clave: `licencia:${p.id}`,
      titulo: `${p.nombre?.trim() || `Aspirante CC ${p.cedula}`}: el RUNT no encuentra su cédula y mandó la foto de la licencia`,
      detalle: "Revise la foto (ficha › Documentos) y la licencia en la página del RUNT, y regístrela con «Lo revisé a mano». Mientras tanto el proceso no avanza.",
      enlace: enlaceProceso(p.cedula, p.id),
      procesoId: p.id,
      conversacionId,
    });
    if (r === "ya_avisado") continue;
    if (conversacionId) await createAdminClient().from("wa_conversaciones").update({ requiere_humano: true }).eq("id", conversacionId);
    nuevas++;
  }
  return nuevas;
}

/** Todo lo que espera hoy a una persona de Gestión Humana hace más de un día. */
export async function leerPendientesDeGh(ahora: Date = new Date()): Promise<PendienteDeGh[]> {
  const db = createAdminClient();
  const [{ data: enAntecedentes }, licencias, insisten] = await Promise.all([
    db.from("procesos_contratacion").select(COLUMNAS).eq("estado", "antecedentes").neq("origen", "chat_prueba").limit(300),
    licenciasPorRevisar(),
    insistenEnLicencia(),
  ]);
  const filas = (enAntecedentes ?? []) as Fila[];
  const eventos: { proceso_id: string; tipo: string; estado_nuevo: string | null; detalle: Record<string, unknown> | null; created_at: string }[] = [];
  for (let i = 0; i < filas.length; i += 80) {
    const { data } = await db
      .from("procesos_contratacion_eventos")
      .select("proceso_id, tipo, estado_nuevo, detalle, created_at")
      .in("proceso_id", filas.slice(i, i + 80).map((p) => p.id))
      .or("estado_nuevo.eq.antecedentes,detalle->>revision_antecedentes.eq.true,detalle->>listo_para_citar.eq.true,detalle->>reingreso_aprobado.eq.true,detalle->>accion.eq.propuesta")
      .order("created_at", { ascending: false })
      .limit(1000);
    eventos.push(...((data ?? []) as typeof eventos));
  }
  const ultimo = (id: string, cumple: (e: (typeof eventos)[number]) => boolean) => eventos.find((e) => e.proceso_id === id && cumple(e)) ?? null;
  const procesos: ProcesoDetenido[] = filas.map((p) => {
    const prop = ultimo(p.id, (e) => e.detalle?.accion === "propuesta");
    return {
      id: p.id,
      nombre: p.nombre,
      cedula: p.cedula,
      estado: p.estado,
      antecedentes: p.antecedentes_resultado,
      decision: p.antecedentes_decision,
      reingresoPorAprobar: p.reingreso === true && !ultimo(p.id, (e) => e.detalle?.reingreso_aprobado === true),
      hojaVida: !!p.hoja_vida_recibida_at,
      noCumple: p.preseleccion?.global === "no_cumple" && p.preseleccion.incumplido ? (p.preseleccion[p.preseleccion.incumplido]?.motivo ?? "un requisito") : null,
      licenciaPorRevisar: false,
      desde: ultimo(p.id, (e) => e.estado_nuevo === "antecedentes")?.created_at ?? p.created_at,
      revisionDesde: ultimo(p.id, (e) => e.detalle?.revision_antecedentes === true)?.created_at ?? null,
      listoDesde: ultimo(p.id, (e) => e.detalle?.listo_para_citar === true)?.created_at ?? null,
      propuesta: prop && typeof prop.detalle?.fecha === "string" ? { fecha: prop.detalle.fecha, at: prop.created_at } : null,
    };
  });
  for (const { proceso: p, desde } of insisten) {
    procesos.push({ id: p.id, nombre: p.nombre, cedula: p.cedula, estado: p.estado, antecedentes: null, decision: null, reingresoPorAprobar: false, hojaVida: !!p.hoja_vida_recibida_at, noCumple: null, licenciaPorRevisar: false, insisteLicencia: true, desde, revisionDesde: null, listoDesde: null, propuesta: null });
  }
  for (const { proceso: p, desde } of licencias) {
    procesos.push({ id: p.id, nombre: p.nombre, cedula: p.cedula, estado: p.estado, antecedentes: null, decision: null, reingresoPorAprobar: false, hojaVida: !!p.hoja_vida_recibida_at, noCumple: null, licenciaPorRevisar: true, desde, revisionDesde: null, listoDesde: null, propuesta: null });
  }
  return pendientesDeGh(procesos, ahora);
}

/**
 * Los que pasaron a «Antecedentes» y quedaron en «no cumple»: se recalcula antes de pedirle a Gestión
 * Humana que decida. La regla pudo cambiar (la vigencia desde la revisión, 15-dic-2026) y ya cumplen.
 */
async function recalcularNoCumplen(): Promise<void> {
  const { data } = await createAdminClient()
    .from("procesos_contratacion")
    .select("id")
    .eq("estado", "antecedentes")
    .neq("origen", "chat_prueba")
    .eq("preseleccion->>global", "no_cumple")
    .limit(50);
  for (const p of data ?? []) {
    const id = p.id as string;
    const r = await reevaluarPreseleccion(id).catch(() => null);
    if (r && r.resultado.global !== "no_cumple") await marcarListoParaCitar(id).catch((e) => console.error("[detenidos] listo para citar:", e));
  }
}

/** Un correo por día (la primera vuelta del cron dentro del horario) con lo que espera a Gestión Humana. */
export async function recordarPendientesDeGh(ahora: Date = new Date()): Promise<{ pendientes: number; resultado: string }> {
  const { config } = await leerConfigSeguimiento();
  if (!enHorario(ahora, config.horaDesde, config.horaHasta)) return { pendientes: 0, resultado: "fuera_de_horario" };
  const clave = `pendientes:${diaBogota(ahora).fecha}`;
  const { data: ya, error } = await createAdminClient().from("seleccion_notificaciones").select("id").eq("tipo", "antecedentes").eq("clave", clave).maybeSingle();
  // Sin la bitácora no se sabe si ya salió hoy: no se manda, para no repetirlo cada 15 minutos.
  if (error || ya) return { pendientes: 0, resultado: error ? "sin_bitacora" : "ya_avisado" };
  await recalcularNoCumplen();
  const lista = await leerPendientesDeGh(ahora);
  if (!lista.length) return { pendientes: 0, resultado: "nada" };
  const n = lista.length;
  const resultado = await notificarLista("antecedentes", {
    clave,
    titulo: `${n} ${n === 1 ? "aspirante espera" : "aspirantes esperan"} a Gestión Humana`,
    detalle: "No avanzan solos: cada uno necesita una decisión o una llamada. Este correo sale una vez al día mientras haya alguno.",
    enlace: `${urlApp()}/candidatos?estado=antecedentes`,
    items: lista.slice(0, 50).map((x) => ({ titulo: x.titulo, detalle: x.detalle, enlace: enlaceProceso(x.cedula, x.id) })),
  });
  return { pendientes: n, resultado };
}
