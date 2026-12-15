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

interface MensajeChat {
  direccion: string;
  contenido: string | null;
  generado_por_ia: boolean | null;
}

/** «¡Gracias, Luis! Que tengas un excelente día 👍»: no dice nada del proceso ni pregunta. */
function esDeCortesia(texto: string | null): boolean {
  const t = texto ?? "";
  return t.length <= 160 && !t.includes("?") && /gracias|excelente|igualmente|con gusto|atent[oa]s?|pronto|en unos minutos/i.test(t) && !/licencia|requisito|cumpl|selecci|hoja de vida|\bcita|prueba|registrad|noticia/i.test(t);
}

/**
 * ¿Se le anunció el resultado y no se le contó? (del más nuevo al más viejo).
 * Mientras esperaba mandó un «👍» y la IA se despidió («¡Gracias! Que tengas un
 * excelente día»): el resultado ya no salió y la persona quedó sin saber qué
 * seguía (14-dic-2026). Se miran esas despedidas hasta encontrar el anuncio. PURO.
 */
export function quedoSinResultado(mensajes: MensajeChat[]): boolean {
  const ultimo = mensajes[0];
  if (!ultimo || ultimo.direccion !== "saliente" || !ultimo.generado_por_ia) return false;
  if (quedoEsperando(ultimo.contenido)) return true;
  // Dos mensajes nuestros seguidos: ya se le escribió por iniciativa propia, no se insiste.
  if (mensajes[1]?.direccion !== "entrante") return false;
  for (const m of mensajes) {
    if (m.direccion !== "saliente") continue;
    if (!m.generado_por_ia) return false;
    if (quedoEsperando(m.contenido)) return true;
    if (!esDeCortesia(m.contenido)) return false;
  }
  return false;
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
  const porChat = new Map<string, MensajeChat[]>();
  for (const m of mensajes ?? []) porChat.set(m.conversacion_id as string, [...(porChat.get(m.conversacion_id as string) ?? []), m as MensajeChat]);

  let avisados = 0;
  for (const c of convs) {
    if (avisados >= MAX_POR_VUELTA) break;
    if (!quedoSinResultado(porChat.get(c.id as string) ?? [])) continue;
    const id = c.id as string;
    const [licencia, fecha, demorada] = await Promise.all([licenciaVerificadaDeConversacion(id), fechaRechazadaDeConversacion(id), verificacionDemoradaDeConversacion(id)]);
    // Sin resultado todavía no hay nada que contarle.
    if (demorada || (!licencia && !fecha)) continue;
    await avisarResultadoRevision(c.proceso_id as string);
    avisados++;
  }
  return { avisados };
}
