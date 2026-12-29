/**
 * El RUNT dijo que no tiene la licencia y la persona insiste en que sí
 * (28-dic-2026): el proceso no se cierra solo, queda para que una persona de
 * Gestión Humana la revise («Lo revisé a mano»). Ajuste `licencia_insiste_revision`.
 * Solo servidor.
 */
import { createAdminClient } from "@/lib/supabase/admin";
import { ACTOR_AGENTE, cambiarEstadoProceso } from "@/lib/contratacion/servidor";
import type { ResumenRunt } from "@/lib/verificacion/proveedores";
import { insisteEnLicencia } from "./insiste-licencia";
import { estadoLicenciaRunt } from "./preseleccion";
import { inicioVigenteProceso, leerAjustes, leerReglas, marcarRevisionRequisito, valorAjuste } from "./servidor";

const MOTIVO = "El RUNT no le muestra la licencia que se pide, pero insiste en que sí la tiene (puede estar recién sacada o renovada): revísela a mano.";

/** ¿Ya quedó marcado que insiste? */
export async function insistioEnLicencia(procesoId: string): Promise<boolean> {
  const { data } = await createAdminClient()
    .from("procesos_contratacion_eventos")
    .select("id")
    .eq("proceso_id", procesoId)
    .eq("detalle->>insiste_licencia", "true")
    .gte("created_at", await inicioVigenteProceso(procesoId))
    .limit(1)
    .maybeSingle();
  return !!data;
}

/**
 * Mira lo que escribió después de que el RUNT dijera que no y, si insiste (o mandó
 * la foto de la licencia), lo deja para revisión. Si el proceso ya se había cerrado
 * solo por la licencia, lo reabre. true si queda (o ya estaba) para revisión.
 * `texto`: lo último del chat, con los audios transcritos.
 */
export async function revisarSiInsiste(procesoId: string, texto: string | null = null): Promise<boolean> {
  const db = createAdminClient();
  const { data: p } = await db
    .from("procesos_contratacion")
    .select("estado, causa_no_contrato, licencia_runt, licencia_verificada_runt, renovara_licencia")
    .eq("id", procesoId)
    .maybeSingle();
  if (!p?.licencia_runt || (p.estado !== "pendiente" && p.estado !== "cierre")) return false;
  const e = estadoLicenciaRunt(p.licencia_runt as ResumenRunt, await leerReglas(), new Date(), (p.renovara_licencia as boolean | null) ?? null);
  if (e.tipo !== "no_cumple" || (e.razon !== "sin_licencia" && e.razon !== "inactiva")) return false;
  const activo = valorAjuste<unknown>(await leerAjustes(), "licencia_insiste_revision", true);
  if (activo === false || activo === "false") return false;
  if (p.estado === "cierre") {
    // Lo cerró una persona, o el sistema por otra cosa: no se toca.
    const { motivoRegreso } = await import("./proceso-desde-chat");
    if ((await motivoRegreso(procesoId)) !== "licencia") return false;
  } else if (await insistioEnLicencia(procesoId)) return true;

  // Desde cuándo dice que no: el último semáforo en rojo.
  const { data: rojo } = await db
    .from("procesos_contratacion_eventos")
    .select("created_at, detalle")
    .eq("proceso_id", procesoId)
    .eq("tipo", "preseleccion")
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if ((rojo?.detalle as { global?: string } | null)?.global !== "no_cumple") return false;
  const desde = rojo!.created_at as string;

  const { data: convs } = await db.from("wa_conversaciones").select("id").eq("proceso_id", procesoId);
  const ids = (convs ?? []).map((c) => c.id as string);
  let insiste = insisteEnLicencia(texto);
  if (!insiste && ids.length) {
    const [{ data: mensajes }, { data: foto }] = await Promise.all([
      db.from("wa_mensajes").select("contenido").in("conversacion_id", ids).eq("direccion", "entrante").gt("timestamp", desde).order("timestamp", { ascending: false }).limit(20),
      db.from("seleccion_lecturas").select("id").eq("proceso_id", procesoId).eq("clase", "licencia").eq("estado", "leido").gt("created_at", desde).limit(1).maybeSingle(),
    ]);
    insiste = !!foto || (mensajes ?? []).some((m) => insisteEnLicencia(m.contenido as string | null));
  }
  if (!insiste) return false;

  if (p.estado === "cierre") {
    const r = await cambiarEstadoProceso(procesoId, "pendiente", {
      actor: ACTOR_AGENTE,
      detalle: { reabierto: true, causa_anterior: p.causa_no_contrato, motivo: "Volvió a escribir y dice que sí tiene la licencia: queda para revisarla a mano." },
    }).catch((err) => {
      console.error("[seleccion] no se pudo reabrir a quien insiste en su licencia:", err);
      return null;
    });
    if (!r?.cambiado) return false;
  }
  await marcarRevisionRequisito(procesoId, "licencia", { motivo: MOTIVO, extra: { insiste_licencia: true } });
  return true;
}

/** Lo mismo, desde la conversación (antes de que responda el asistente). */
export async function revisarSiInsisteEnChat(conversacionId: string, texto: string | null): Promise<boolean> {
  const { data } = await createAdminClient().from("wa_conversaciones").select("proceso_id").eq("id", conversacionId).maybeSingle();
  const procesoId = (data?.proceso_id as string | null) ?? null;
  return procesoId ? revisarSiInsiste(procesoId, texto) : false;
}
