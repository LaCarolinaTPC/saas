/**
 * «En unos minutos te contamos» que se quedó sin contar (15-dic-2026). Si la
 * consulta de los datos termina de noche, o el segundo mensaje no salió, el
 * aspirante se quedaba con la espera. El cron busca los chats cuya última
 * palabra es ese aviso nuestro y, en el horario de los mensajes, el asistente
 * les escribe el resultado. No guarda estado: mira cómo quedó la conversación.
 */
import { createAdminClient } from "@/lib/supabase/admin";
import { leerConfigSeguimiento } from "../seguimiento-ejecutar";
import { enHorario } from "../seguimiento";
import { pareceAvisoDeRevision } from "./motor";
import { avisarResultadoRevision } from "./responder";
import { fechaRechazadaDeConversacion, licenciaVerificadaDeConversacion, verificacionDemoradaDeConversacion } from "@/lib/seleccion/servidor";

/** Cada uno lleva una respuesta de la IA: el resto sigue en la próxima vuelta. */
const MAX_POR_VUELTA = 4;
/** Antes de esto, el segundo mensaje normal todavía puede estar saliendo. */
const ESPERA_MS = 30 * 60_000;

/** ¿Nuestro último mensaje lo dejó esperando el resultado? PURO. */
export function quedoEsperando(texto: string | null | undefined): boolean {
  return pareceAvisoDeRevision(texto ?? "") || /(tardando|demorando)[^.!?\n]{0,80}|seguimos (revisando|consultando|verificando)|te (escribimos|avisamos|contamos) apenas/i.test(texto ?? "");
}

export async function avisarRevisionesPendientes(ahora: Date = new Date()): Promise<{ avisados: number }> {
  const { config } = await leerConfigSeguimiento();
  if (!enHorario(ahora, config.horaDesde, config.horaHasta)) return { avisados: 0 };
  const db = createAdminClient();
  const { data: convs } = await db
    .from("wa_conversaciones")
    .select("id, proceso_id")
    .eq("agente_pausado", false)
    .neq("estado", "cerrada")
    .not("proceso_id", "is", null)
    .gte("ultimo_entrante_at", new Date(ahora.getTime() - 23 * 3_600_000).toISOString())
    .lt("ultimo_mensaje_at", new Date(ahora.getTime() - ESPERA_MS).toISOString())
    .limit(200);
  if (!convs?.length) return { avisados: 0 };
  const { data: mensajes } = await db
    .from("wa_mensajes")
    .select("conversacion_id, direccion, contenido, generado_por_ia")
    .in("conversacion_id", convs.map((c) => c.id as string))
    .gte("timestamp", new Date(ahora.getTime() - 24 * 3_600_000).toISOString())
    .order("timestamp", { ascending: false })
    .limit(1000);
  const ultimo = new Map<string, { direccion: string; contenido: string | null; generado_por_ia: boolean | null }>();
  for (const m of mensajes ?? []) if (!ultimo.has(m.conversacion_id as string)) ultimo.set(m.conversacion_id as string, m as never);

  let avisados = 0;
  for (const c of convs) {
    if (avisados >= MAX_POR_VUELTA) break;
    const m = ultimo.get(c.id as string);
    if (!m || m.direccion !== "saliente" || !m.generado_por_ia || !quedoEsperando(m.contenido)) continue;
    const id = c.id as string;
    const [licencia, fecha, demorada] = await Promise.all([licenciaVerificadaDeConversacion(id), fechaRechazadaDeConversacion(id), verificacionDemoradaDeConversacion(id)]);
    // Sin resultado todavía no hay nada que contarle.
    if (demorada || (!licencia && !fecha)) continue;
    await avisarResultadoRevision(c.proceso_id as string);
    avisados++;
  }
  return { avisados };
}
