/**
 * Cierre de chats por inactividad (30-nov-2026): un chat sin mensajes (ni de la
 * persona ni nuestros) durante los días del ajuste `chat_cierre_inactividad_dias`
 * (30 por defecto; 0 = no cerrar) se cierra solo. Sale de la bandeja de
 * Comunicaciones y queda en «Cerrados»; si es de un candidato, su historial
 * sigue en la pestaña «Chat» de la ficha. No se borra nada, y el chat se
 * reabre si la persona escribe o si alguien del equipo le escribe.
 *
 * No se cierran los marcados como pendientes por alguien del equipo ni los que
 * van a mitad de la reactivación (avisos enviados, en espera de respuesta o
 * para llamar). Lo llama el cron de seguimiento. Sin la migración 20261130192127
 * usa 30 días.
 */
import { createAdminClient } from "@/lib/supabase/admin";

export const DIAS_CIERRE_POR_DEFECTO = 30;
/** Por vuelta del cron; la siguiente (15 min) sigue con el resto. */
const MAX_POR_VUELTA = 1000;

/** Los días del ajuste: entero entre 0 y 365; lo que no se entienda, el valor por defecto. PURO. */
export function diasDeCierre(valor: unknown): number {
  const n = Number(valor);
  return valor != null && valor !== "" && Number.isFinite(n) && n >= 0 ? Math.min(365, Math.floor(n)) : DIAS_CIERRE_POR_DEFECTO;
}

/** Los chats sin movimiento desde antes de esta fecha se cierran; null = no cerrar (0 días). PURO. */
export function limiteDeInactividad(ahora: Date, dias: number): string | null {
  return dias > 0 ? new Date(ahora.getTime() - dias * 24 * 3_600_000).toISOString() : null;
}

export async function cerrarChatsInactivos(ahora: Date = new Date()): Promise<{ dias: number; cerrados: number; omitido?: string }> {
  const db = createAdminClient();
  const { data: ajuste } = await db.from("seleccion_ajustes").select("valor").eq("clave", "chat_cierre_inactividad_dias").maybeSingle();
  const dias = diasDeCierre(ajuste?.valor);
  const limite = limiteDeInactividad(ahora, dias);
  if (!limite) return { dias, cerrados: 0, omitido: "apagado (0 días)" };

  const { data: viejos, error } = await db
    .from("wa_conversaciones")
    .select("id, reactivacion_paso, pendiente_at")
    .neq("estado", "cerrada")
    .lt("ultimo_mensaje_at", limite)
    .order("ultimo_mensaje_at", { ascending: true })
    .limit(MAX_POR_VUELTA);
  if (error) return { dias, cerrados: 0, omitido: error.message };
  const ids = (viejos ?? [])
    .filter((c) => !c.pendiente_at && !(Number(c.reactivacion_paso ?? 0) >= 1 && Number(c.reactivacion_paso ?? 0) <= 3))
    .map((c) => c.id as string);

  let cerrados = 0;
  for (let i = 0; i < ids.length; i += 200) {
    const { data, error: e } = await db
      .from("wa_conversaciones")
      .update({ estado: "cerrada", no_leidos: 0, requiere_humano: false })
      .in("id", ids.slice(i, i + 200))
      // Por si escribió mientras tanto.
      .lt("ultimo_mensaje_at", limite)
      .select("id");
    if (e) return { dias, cerrados, omitido: e.message };
    cerrados += data?.length ?? 0;
  }
  return { dias, cerrados };
}
