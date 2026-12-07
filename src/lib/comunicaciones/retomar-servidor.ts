/**
 * La IA retoma un chat que una persona le devolvió (reglas en ./retomar.ts).
 * Lo llama `alternarAgenteConversacion`. Solo servidor.
 */
import { createAdminClient } from "@/lib/supabase/admin";
import { PROCESO_ESTADOS } from "@/lib/contratacion/constants";
import { enviarMensajeDirecto, prepararMensaje } from "@/lib/seleccion/envio";
import { primerNombre } from "@/lib/seleccion/mensajes";
import { leerAjustes, leerMensajes, valoresFijos } from "@/lib/seleccion/servidor";
import { topeAlcanzado } from "@/lib/seleccion/consumos-servidor";
import { esConversacionDeLaboratorio } from "@/lib/seleccion/laboratorio-servidor";
import type { DatosPrefiltro } from "@/lib/seleccion/extraccion";
import { responderConAgente } from "./agente/responder";
import { decidirRetomar, type ClaveReactivacion } from "./retomar";

const uno = <T,>(v: unknown): T | null => ((Array.isArray(v) ? v[0] : v) as T | null) ?? null;

export interface ResultadoRetomar {
  aviso: string;
  /** La respuesta de la IA tarda unos segundos: quien llama la corre después de contestarle a la pantalla. */
  tarea?: () => Promise<void>;
}

/** `motivoPausa`: por qué estaba pausada antes de reactivarla (agente_motivo_pausa). */
export async function retomarChat(conversacionId: string, motivoPausa: string | null, ahora: Date = new Date()): Promise<ResultadoRetomar> {
  const db = createAdminClient();
  const [{ data: conv, error }, { data: ultimo, error: eUltimo }, esLaboratorio, sinPresupuesto] = await Promise.all([
    db
      .from("wa_conversaciones")
      .select(
        "estado, ultimo_entrante_at, prefiltro, reactivacion_paso, reactivacion_ultimo_at, wa_contactos(telefono, nombre), procesos_contratacion(estado, nombre, hoja_vida_recibida_at)"
      )
      .eq("id", conversacionId)
      .maybeSingle(),
    db
      .from("wa_mensajes")
      .select("id, direccion, timestamp, estado")
      .eq("conversacion_id", conversacionId)
      .order("timestamp", { ascending: false })
      .limit(1)
      .maybeSingle(),
    esConversacionDeLaboratorio(conversacionId),
    topeAlcanzado(),
  ]);
  if (error || eUltimo || !conv) return { aviso: "La IA queda activa, pero no se pudo leer el chat para escribirle ahora. Vuelva a intentarlo." };
  if (sinPresupuesto) return { aviso: "La IA queda activa, pero no escribe: se alcanzó el tope mensual de gasto. Se cambia en Selección › Tiempos y reglas." };

  const prefiltro = conv.prefiltro as Partial<DatosPrefiltro> | null;
  const proceso = uno<{ estado: string; nombre: string | null; hoja_vida_recibida_at: string | null }>(conv.procesos_contratacion);
  const contacto = uno<{ telefono: string; nombre: string | null }>(conv.wa_contactos);
  const paso = Number(conv.reactivacion_paso ?? 0);
  const accion = decidirRetomar(
    {
      ultimo: ultimo ? { direccion: ultimo.direccion as "entrante" | "saliente", at: ultimo.timestamp as string, fallido: ultimo.estado === "failed" } : null,
      ultimoEntranteAt: conv.ultimo_entrante_at as string | null,
      cerrada: conv.estado === "cerrada",
      esLaboratorio,
      desistio: prefiltro?.desiste === true,
      buscaTrabajo: prefiltro?.busca_trabajo !== false,
      proceso: proceso ? { estado: proceso.estado, nombre: PROCESO_ESTADOS.find((e) => e.value === proceso.estado)?.label ?? proceso.estado } : null,
      hojaVidaRecibida: Boolean(prefiltro?.hoja_vida) || Boolean(proceso?.hoja_vida_recibida_at),
      paso,
      pausadaPorLaIa: motivoPausa === "agente" || motivoPausa === "solicitud",
    },
    ahora
  );

  if (accion.tipo === "nada") return { aviso: accion.aviso };
  if (accion.tipo === "responder" || accion.tipo === "retomar") {
    return {
      aviso:
        accion.tipo === "responder"
          ? "La IA está leyendo la conversación y responde en unos segundos…"
          : "La IA está leyendo la conversación y la retoma en unos segundos…",
      tarea: () => responderConAgente(conversacionId, ultimo!.id as string, { esperar: false, retomar: true }),
    };
  }

  // ── Ventana cerrada: la plantilla de reactivación.
  const usePlantilla = "Use «Plantilla» para escribirle; cuando conteste, la IA sigue.";
  if (!contacto?.telefono) return { aviso: "La IA queda activa, pero el contacto no tiene teléfono para escribirle." };
  const [mensajes, ajustes] = await Promise.all([leerMensajes(), leerAjustes()]);
  const valores = { ...valoresFijos(ajustes), nombre: primerNombre(prefiltro?.nombre ?? proceso?.nombre ?? contacto.nombre) };
  const elegido = accion.claves
    .map((clave) => ({ clave, mensaje: mensajes.find((m) => m.clave === clave) }))
    .find((x): x is { clave: ClaveReactivacion; mensaje: NonNullable<typeof x.mensaje> } => !!x.mensaje && !!prepararMensaje(x.mensaje, valores).parametros);
  if (!elegido) {
    return { aviso: `La IA queda activa, pero no le escribe: la ventana de 24 h está cerrada y el mensaje de reactivación no tiene una plantilla aprobada por Meta. ${usePlantilla}` };
  }

  // Se reserva antes de enviar (dos clics seguidos no lo repiten) y queda en la cuenta de la
  // reactivación automática, para que no le mande el mismo aviso otra vez.
  const anterior = conv.reactivacion_ultimo_at as string | null;
  let reserva = db
    .from("wa_conversaciones")
    .update({ reactivacion_paso: elegido.clave === "reactivacion_1" ? 1 : 2, reactivacion_ultimo_at: ahora.toISOString(), reactivacion_llamar_at: null })
    .eq("id", conversacionId)
    .eq("reactivacion_paso", paso);
  reserva = anterior ? reserva.eq("reactivacion_ultimo_at", anterior) : reserva.is("reactivacion_ultimo_at", null);
  const { data: tomada } = await reserva.select("id");
  if (!tomada?.length) return { aviso: "La IA ya le está enviando el mensaje de reactivación." };

  // Directo, aunque el catálogo lo tenga en «revisar antes de enviar»: lo pidió una persona desde el chat.
  const { resultado } = await enviarMensajeDirecto({
    conversacionId,
    telefono: contacto.telefono,
    ultimoEntranteAt: conv.ultimo_entrante_at as string | null,
    mensaje: elegido.mensaje,
    valores,
    ahora,
  });
  if (resultado === "enviado") {
    return { aviso: "La ventana de 24 h está cerrada: se le envió el mensaje de reactivación. Cuando conteste, la IA sigue la conversación." };
  }
  await db
    .from("wa_conversaciones")
    .update({ reactivacion_paso: paso, reactivacion_ultimo_at: anterior })
    .eq("id", conversacionId)
    .eq("reactivacion_ultimo_at", ahora.toISOString());
  return { aviso: `La IA queda activa, pero WhatsApp no aceptó el mensaje de reactivación (el motivo queda en el chat). ${usePlantilla}` };
}
