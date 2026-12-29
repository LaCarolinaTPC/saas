/**
 * «Volver a contactar el…» (28-dic-2026), del lado del servidor. Reglas en
 * ./volver-a-contactar. El día elegido, a la hora del ajuste, el cron le escribe;
 * si dice que sí y su proceso estaba cerrado antes de la cita, se reabre.
 * Sin la migración 20261228231108 no hace nada.
 */
import { createAdminClient } from "@/lib/supabase/admin";
import { ACTOR_SISTEMA, cambiarEstadoProceso, registrarEvento, type ActorProceso } from "@/lib/contratacion/servidor";
import { enHorario, horaBogota } from "@/lib/comunicaciones/seguimiento";
import { fechaBogota } from "@/lib/tesoreria/recobros";
import { sumarDias } from "@/lib/tesoreria/calendario-pago";
import { avisarProceso, leerAjustesAgenda } from "./agenda-servidor";
import { topeAlcanzado } from "./consumos-servidor";
import { crearLlamada } from "./por-llamar-servidor";
import { DIAS_DESPUES_DE_VOLVER, DIAS_PARA_CONTESTAR, ETAPAS_QUE_REABREN, errorFechaVolver, quiereVolver } from "./volver-a-contactar";

const hoyBogota = (ahora: Date = new Date()) => fechaBogota(ahora.toISOString());
const SIN_MIGRACION = "Falta aplicar la migración 20261228231108 (volver a contactar).";
/** Mensajes por corrida; el resto sale en la siguiente, 15 minutos después. */
const MAX_POR_CORRIDA = 20;

export interface FechaVolver {
  fecha: string | null;
  nota: string | null;
  por: string | null;
  /** Cuándo se atendió: null, todavía no llega el día. */
  atendidaAt: string | null;
}

/** null si falta la migración o no existe el proceso. */
export async function leerFechaVolver(procesoId: string): Promise<FechaVolver | null> {
  const { data, error } = await createAdminClient()
    .from("procesos_contratacion")
    .select("volver_a_contactar, volver_a_contactar_nota, volver_a_contactar_por, volver_a_contactar_at")
    .eq("id", procesoId)
    .maybeSingle();
  if (error || !data) return null;
  return { fecha: data.volver_a_contactar as string | null, nota: data.volver_a_contactar_nota as string | null, por: data.volver_a_contactar_por as string | null, atendidaAt: data.volver_a_contactar_at as string | null };
}

/** Pone, cambia o quita (fecha null) el día para volver a escribirle. */
export async function guardarFechaVolver(procesoId: string, fecha: string | null, nota: string | null, actor: ActorProceso): Promise<{ ok: boolean; error?: string }> {
  if (fecha) {
    const mal = errorFechaVolver(fecha, hoyBogota());
    if (mal) return { ok: false, error: mal };
  }
  const texto = nota?.trim().slice(0, 300) || null;
  const { data, error } = await createAdminClient()
    .from("procesos_contratacion")
    .update({ volver_a_contactar: fecha, volver_a_contactar_nota: fecha ? texto : null, volver_a_contactar_por: fecha ? actor.userEmail : null, volver_a_contactar_at: null })
    .eq("id", procesoId)
    .neq("estado", "contratado")
    .select("id");
  if (error) return { ok: false, error: /volver_a_contactar/.test(error.message) ? SIN_MIGRACION : error.message };
  if (!data?.length) return { ok: false, error: "El proceso no existe o ya está contratado." };
  await registrarEvento(procesoId, { tipo: "dato", detalle: { volver_a_contactar: fecha, nota: fecha ? texto : null } }, actor);
  return { ok: true };
}

/**
 * Procesos a los que no se les insiste: tienen fecha para volver a contactarlos,
 * todavía no llega o pasó hace pocos días. Todos, o solo los de la lista.
 */
export async function procesosEnEspera(ahora: Date = new Date(), procesoId?: string): Promise<Set<string>> {
  let q = createAdminClient().from("procesos_contratacion").select("id").gte("volver_a_contactar", sumarDias(hoyBogota(ahora), -DIAS_DESPUES_DE_VOLVER));
  if (procesoId) q = q.eq("id", procesoId);
  const { data, error } = await q.limit(1000);
  return new Set(error ? [] : (data ?? []).map((x) => x.id as string));
}

/** Cron: a quien le llegó el día. */
export async function ejecutarVolverAContactar(ahora: Date = new Date(), opciones: { soloProcesos?: string[] } = {}): Promise<{ escritos: number; porLlamar: number; omitida?: string }> {
  const r = { escritos: 0, porLlamar: 0 };
  const { leerConfigSeguimiento } = await import("@/lib/comunicaciones/seguimiento-ejecutar");
  const [a, { config }] = await Promise.all([leerAjustesAgenda(), leerConfigSeguimiento()]);
  if (horaBogota(ahora) < a.volverAContactarHora || !enHorario(ahora, config.horaDesde, config.horaHasta)) return r;
  const db = createAdminClient();
  let q = db
    .from("procesos_contratacion")
    .select("id, cedula, estado, origen, volver_a_contactar, volver_a_contactar_nota")
    .lte("volver_a_contactar", hoyBogota(ahora))
    .is("volver_a_contactar_at", null)
    .neq("estado", "contratado");
  if (opciones.soloProcesos) q = q.in("id", opciones.soloProcesos);
  const { data, error } = await q.order("volver_a_contactar").limit(MAX_POR_CORRIDA);
  if (error) return { ...r, omitida: SIN_MIGRACION };
  if (!data?.length) return r;
  if (await topeAlcanzado()) return { ...r, omitida: "tope mensual del gasto alcanzado" };
  for (const p of data) {
    const id = p.id as string;
    // Se reserva antes de enviar: dos corridas a la vez no lo repiten.
    const { data: tomado } = await db.from("procesos_contratacion").update({ volver_a_contactar_at: ahora.toISOString() }).eq("id", id).is("volver_a_contactar_at", null).select("id");
    if (!tomado?.length) continue;
    // Ya volvió por su cuenta: tiene otro proceso abierto, o lo contrataron en otro.
    if (p.cedula) {
      const { data: otro } = await db.from("procesos_contratacion").select("id").eq("cedula", p.cedula).neq("id", id).neq("estado", "cierre").limit(1);
      if (otro?.length) continue;
    }
    const { envio } = await avisarProceso(id, "volver_a_contactar", { fecha: p.volver_a_contactar as string, hora: a.volverAContactarHora });
    await registrarEvento(id, { tipo: "dato", detalle: { volvio_a_contactar: envio } }, ACTOR_SISTEMA);
    if (envio === "enviado" || envio === "prueba" || envio === "borrador") {
      r.escritos++;
      continue;
    }
    // Sin plantilla aprobada, sin chat o WhatsApp lo rechazó: lo llama una persona ese mismo día.
    await crearLlamada({ procesoId: id, motivo: "volver", detalle: [(p.volver_a_contactar_nota as string | null) ?? null, "El mensaje de WhatsApp no salió."].filter(Boolean).join(" · ") });
    r.porLlamar++;
  }
  return r;
}

/**
 * Contestó al mensaje de «Volver a contactar» (webhook, antes del asistente). Si
 * dice que sí y su proceso se cerró antes de la cita, se reabre y el asistente
 * sigue con él; si iba más adelante o el chat está en pausa, queda «Por llamar».
 */
export async function procesarVolverAContactar(conversacionId: string, mensajeId: string, ahora: Date = new Date()): Promise<"reabierto" | "por_llamar" | null> {
  const db = createAdminClient();
  const { data: conv } = await db.from("wa_conversaciones").select("proceso_id, agente_pausado, prefiltro").eq("id", conversacionId).maybeSingle();
  const procesoId = (conv?.proceso_id as string | null) ?? null;
  if (!procesoId) return null;
  const { data: p, error } = await db.from("procesos_contratacion").select("estado, origen, autorizacion_datos, volver_a_contactar_at").eq("id", procesoId).maybeSingle();
  if (error || p?.estado !== "cierre" || !p.volver_a_contactar_at) return null;
  if (ahora.getTime() - Date.parse(p.volver_a_contactar_at as string) > DIAS_PARA_CONTESTAR * 86_400_000) return null;
  const { data: m } = await db.from("wa_mensajes").select("contenido, direccion").eq("id", mensajeId).maybeSingle();
  if (m?.direccion !== "entrante" || quiereVolver(m.contenido as string | null) !== true) return null;

  const { data: ev } = await db.from("procesos_contratacion_eventos").select("estado_anterior, estado_nuevo").eq("proceso_id", procesoId).eq("tipo", "estado").order("created_at", { ascending: false }).limit(1).maybeSingle();
  const antes = ev?.estado_nuevo === "cierre" ? (ev.estado_anterior as string | null) : null;
  if (conv?.agente_pausado || p.origen !== "whatsapp_agente" || !antes || !ETAPAS_QUE_REABREN.includes(antes)) {
    await crearLlamada({ procesoId, conversacionId, motivo: "volver", detalle: `Contestó que quiere continuar: «${String(m.contenido).replace(/\s+/g, " ").trim().slice(0, 200)}»` });
    await db.from("wa_conversaciones").update({ requiere_humano: true }).eq("id", conversacionId);
    return "por_llamar";
  }
  // «reiniciado»: lo que se le propuso antes del cierre ya no cuenta (inicioVigenteProceso).
  const r = await cambiarEstadoProceso(procesoId, "pendiente", { actor: ACTOR_SISTEMA, detalle: { volvio: true, reiniciado: true, motivo: "Volvimos a contactarlo y dijo que quiere continuar." } });
  if (!r.cambiado) return null;
  // Lo consultado es de hace semanas: se vuelve a consultar todo, como a quien empieza.
  await db.from("procesos_contratacion").update({ licencia_runt: null, licencia_verificada_runt: false, simit: null, simit_valor: 0, antecedentes_resultado: null, antecedentes_decision: null }).eq("id", procesoId);
  await db.from("verificaciones_externas").update({ estado: "reiniciada" }).eq("proceso_id", procesoId).neq("estado", "reiniciada");
  const prefiltro = conv?.prefiltro as Record<string, unknown> | null;
  await db.from("wa_conversaciones").update({ reactivacion_paso: 0, reactivacion_ultimo_at: null, ...(prefiltro?.desiste ? { prefiltro: { ...prefiltro, desiste: false, desiste_mensaje: null } } : {}) }).eq("id", conversacionId);
  return "reabierto";
}
