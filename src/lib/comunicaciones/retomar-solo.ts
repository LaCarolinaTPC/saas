/**
 * La IA retoma sola los chats que pasó a una persona cuando nadie le contesta
 * a quien volvió a escribir (9-dic-2026; reglas puras en ./retomar.ts).
 *
 * Como «Reactivar IA» en la bandeja, quita la pausa y la marca «requiere
 * humano» y la IA contesta leyendo la conversación (retomar-servidor.ts), pero
 * solo con la ventana de 24 h abierta: la plantilla de reactivación no sale
 * sola, porque no sabe lo que se habló (a quien no cumplía le llegaba
 * «todavía tenemos vacantes»). Si la IA no le va a escribir, el chat sigue
 * pausado y marcado para una persona.
 * Lo llama el cron de seguimiento cada 15 minutos. Sin la migración
 * 20261209200321 usa 20 horas; con el ajuste en 0 no hace nada.
 */
import { createAdminClient } from "@/lib/supabase/admin";
import { topeAlcanzado } from "@/lib/seleccion/consumos-servidor";
import { getAgenteConfig } from "./agente/config";
import { debeRetomarSolo, horasRetomarSolo, primeroSinRespuesta } from "./retomar";
import { retomarChat } from "./retomar-servidor";
import { enHorario } from "./seguimiento";
import { leerConfigSeguimiento } from "./seguimiento-ejecutar";

/** Cada uno puede llevar una respuesta de la IA (segundos): el resto sigue en la próxima vuelta. */
const MAX_POR_VUELTA = 5;
/** Mensajes que se leen para saber desde cuándo espera respuesta. */
const MENSAJES_A_LEER = 40;
/**
 * Chats que se revisan por vuelta, los de mensaje más reciente primero (con la ventana
 * abierta todavía se les puede contestar). Los que la IA no puede retomar (p. ej. proceso
 * avanzado y ventana cerrada) siguen para una persona y no deben frenar al resto.
 */
const MAX_REVISADOS = 25;

export interface ResultadoRetomarSolo {
  horas: number;
  retomados: { id: string; aviso: string }[];
  /** Se intentó y no salió nada: siguen pausados y marcados para una persona. */
  fallidos: { id: string; aviso: string }[];
  omitido?: string;
}

/** `soloIds`: para las pruebas, revisa solo esos chats (en desarrollo hay chats copiados de producción). */
export async function retomarChatsSinAtender(ahora: Date = new Date(), soloIds?: string[]): Promise<ResultadoRetomarSolo> {
  const db = createAdminClient();
  const { data: ajuste } = await db.from("seleccion_ajustes").select("valor").eq("clave", "chat_retomar_ia_horas").maybeSingle();
  const horas = horasRetomarSolo(ajuste?.valor);
  const r: ResultadoRetomarSolo = { horas, retomados: [], fallidos: [] };
  if (horas <= 0) return { ...r, omitido: "apagado (0 horas)" };
  if (!(await getAgenteConfig()).activo) return { ...r, omitido: "el agente está apagado" };
  if (await topeAlcanzado()) return { ...r, omitido: "tope mensual del gasto alcanzado" };
  // 15-dic-2026: contestaba a las 3:15 y a las 4:30 de la mañana. Espera al horario de los mensajes automáticos.
  if (!soloIds) {
    const { config } = await leerConfigSeguimiento();
    if (!enHorario(ahora, config.horaDesde, config.horaHasta)) return { ...r, omitido: "fuera del horario de los mensajes" };
  }

  let consulta = db
    .from("wa_conversaciones")
    .select("id, estado, agente_motivo_pausa, agente_pausado_at, ultimo_entrante_at")
    .eq("agente_pausado", true)
    .in("agente_motivo_pausa", ["agente", "solicitud"])
    .neq("estado", "cerrada")
    .order("ultimo_entrante_at", { ascending: false, nullsFirst: false })
    .limit(1000);
  if (soloIds) consulta = consulta.in("id", soloIds);
  const { data: pausados, error } = await consulta;
  if (error) return { ...r, omitido: error.message };

  let revisados = 0;
  for (const c of pausados ?? []) {
    if (r.retomados.length + r.fallidos.length >= MAX_POR_VUELTA) break;
    // Atajo: si no escribió después de la pausa, no hay nada que contestar.
    const entrante = c.ultimo_entrante_at ? Date.parse(c.ultimo_entrante_at as string) : 0;
    if (c.agente_pausado_at && entrante <= Date.parse(c.agente_pausado_at as string)) continue;
    if (++revisados > MAX_REVISADOS) break;

    const { data: mensajes } = await db
      .from("wa_mensajes")
      .select("direccion, timestamp, estado")
      .eq("conversacion_id", c.id)
      .order("timestamp", { ascending: false })
      .limit(MENSAJES_A_LEER);
    const esperandoDesde = primeroSinRespuesta(
      (mensajes ?? [])
        .reverse()
        .map((m) => ({ direccion: m.direccion as "entrante" | "saliente", at: m.timestamp as string, fallido: m.estado === "failed" }))
    );
    const chat = {
      motivoPausa: c.agente_motivo_pausa as string | null,
      pausadoAt: c.agente_pausado_at as string | null,
      cerrada: c.estado === "cerrada",
      esperandoDesde,
    };
    if (!debeRetomarSolo(chat, ahora, horas)) continue;

    // La pausa se quita solo si la IA va a escribir (si no, sigue marcado para una persona),
    // y con reserva: si alguien la tocó mientras tanto (o la tomó otra vuelta), no se sigue.
    let tomada = false;
    const antesDeActuar = async () => {
      let reserva = db
        .from("wa_conversaciones")
        .update({ agente_pausado: false, agente_motivo_pausa: null, agente_pausado_at: null, requiere_humano: false })
        .eq("id", c.id)
        .eq("agente_pausado", true);
      reserva = c.agente_pausado_at ? reserva.eq("agente_pausado_at", c.agente_pausado_at) : reserva.is("agente_pausado_at", null);
      const { data } = await reserva.select("id");
      tomada = !!data?.length;
      return tomada;
    };

    const { aviso, tarea, actua } = await retomarChat(c.id as string, chat.motivoPausa, ahora, { antesDeActuar, soloConVentanaAbierta: true });
    if (!tomada) continue;
    if (!actua) {
      // Se quitó la pausa pero no salió nada: vuelve a quedar para una persona. La pausa toma la hora
      // de ahora, para no reintentarlo cada 15 minutos: se intenta otra vez si la persona vuelve a escribir.
      await db
        .from("wa_conversaciones")
        .update({ agente_pausado: true, agente_motivo_pausa: chat.motivoPausa, agente_pausado_at: ahora.toISOString(), requiere_humano: true })
        .eq("id", c.id)
        .eq("agente_pausado", false);
      r.fallidos.push({ id: c.id as string, aviso });
      continue;
    }
    if (tarea) await tarea().catch((e) => console.error("[retomar-solo] la IA no pudo responder:", e));
    r.retomados.push({ id: c.id as string, aviso });
  }
  return r;
}
