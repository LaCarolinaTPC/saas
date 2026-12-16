/** Cuándo se le insistió a cada persona en los últimos días (reglas en ./insistencias.ts). Solo servidor. */
import { createAdminClient } from "@/lib/supabase/admin";
import { DIAS_INSISTENCIA, FIRMA_SEGUIMIENTO, PLANTILLA_REACTIVACION } from "./insistencias";

/** Conversaciones por consulta: con más, la dirección de la consulta queda demasiado larga. */
const POR_CONSULTA = 80;

/** Cuándo salió cada recordatorio o aviso de reactivación, por conversación. Lanza si la base no responde: sin saberlo no se escribe. */
export async function insistenciasRecientes(conversaciones: readonly string[], ahora: Date): Promise<Map<string, string[]>> {
  const r = new Map<string, string[]>();
  const desde = new Date(ahora.getTime() - DIAS_INSISTENCIA * 86_400_000).toISOString();
  const db = createAdminClient();
  for (let i = 0; i < conversaciones.length; i += POR_CONSULTA) {
    const { data, error } = await db
      .from("wa_mensajes")
      .select("conversacion_id, timestamp")
      .in("conversacion_id", conversaciones.slice(i, i + POR_CONSULTA))
      .eq("direccion", "saliente")
      .gte("timestamp", desde)
      .or("estado.is.null,estado.neq.failed")
      .or(`enviado_por.eq."${FIRMA_SEGUIMIENTO}",plantilla.like.${PLANTILLA_REACTIVACION}%`)
      .order("timestamp", { ascending: false })
      .limit(1000);
    if (error) throw new Error(`insistencias: ${error.message}`);
    for (const m of data ?? []) {
      const lista = r.get(m.conversacion_id as string);
      if (lista) lista.push(m.timestamp as string);
      else r.set(m.conversacion_id as string, [m.timestamp as string]);
    }
  }
  return r;
}
