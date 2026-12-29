/**
 * Lo último que se habló en un chat: el último texto del aspirante y el último
 * nuestro de verdad (sin contar recordatorios ni mensajes que no salieron). Lo
 * usan los avisos automáticos para no insistirle a quien dijo que no sigue o a
 * quien ya se le dijo que no (ver seleccion/a-quien-escribir.ts). Solo servidor.
 */
import { createAdminClient } from "@/lib/supabase/admin";
import { FIRMA_SEGUIMIENTO } from "./insistencias";

/** Suficientes para pasar por encima de los recordatorios seguidos. */
const MENSAJES = 20;

export async function ultimosTextos(conversacionId: string): Promise<{ entrante: string | null; nuestro: string | null; /** Todos los nuestros leídos, del más reciente al más viejo. */ nuestros: string[] }> {
  const { data } = await createAdminClient()
    .from("wa_mensajes")
    .select("direccion, contenido, estado, enviado_por, plantilla")
    .eq("conversacion_id", conversacionId)
    .order("timestamp", { ascending: false })
    .limit(MENSAJES);
  const filas = (data ?? []).filter((m) => String(m.contenido ?? "").trim());
  const entrante = filas.find((m) => m.direccion === "entrante");
  const nuestros = filas.filter(
    (m) => m.direccion === "saliente" && m.estado !== "failed" && m.enviado_por !== FIRMA_SEGUIMIENTO && !String(m.plantilla ?? "").includes("reactivacion")
  );
  return {
    entrante: (entrante?.contenido as string | undefined) ?? null,
    nuestro: (nuestros[0]?.contenido as string | undefined) ?? null,
    nuestros: nuestros.map((m) => String(m.contenido)),
  };
}
