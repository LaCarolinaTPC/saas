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
import { PREFILTRO_VACIO, edadEfectiva, type DatosPrefiltro } from "@/lib/seleccion/extraccion";
import { evaluarPreseleccion, type ReglasPreseleccion } from "@/lib/seleccion/preseleccion";
import { leerReglas } from "@/lib/seleccion/servidor";
import { responderConAgente } from "./agente/responder";
import { mismoTelefono } from "./ficha";
import { decidirRetomar, type ClaveReactivacion } from "./retomar";

const uno = <T,>(v: unknown): T | null => ((Array.isArray(v) ? v[0] : v) as T | null) ?? null;

type ProcesoDelChat = {
  estado: string;
  nombre: string | null;
  hoja_vida_recibida_at: string | null;
  preseleccion: { global?: string; incumplido?: string | null } | null;
};

const NOMBRE_REQUISITO: Record<string, string> = { edad: "edad", residencia: "ciudad de residencia", licencia: "licencia", simit: "multas (SIMIT)" };

/**
 * El requisito de la preselección que no cumple, según su proceso o, si no
 * tiene, lo que dijo en el chat (como el recordatorio de seguimiento); null si
 * cumple o no se sabe.
 */
function requisitoIncumplido(proceso: ProcesoDelChat | null, prefiltro: Partial<DatosPrefiltro> | null, reglas: ReglasPreseleccion | null, ahora: Date): string | null {
  if (proceso?.preseleccion?.global === "no_cumple") return NOMBRE_REQUISITO[proceso.preseleccion.incumplido ?? ""] ?? "la preselección";
  if (proceso || !prefiltro || !reglas) return null;
  const d = { ...PREFILTRO_VACIO, ...prefiltro };
  const hoy = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Bogota" }).format(ahora);
  const r = evaluarPreseleccion(
    {
      edad: edadEfectiva(d, hoy),
      ciudad: d.ciudad,
      dispuestoTraslado: d.dispuesto_traslado,
      licencia: d.licencia,
      licenciaVerificada: false,
      licenciaRunt: null,
      licenciaRenovara: d.renovara_licencia,
      simitEstado: null,
      simitValor: null,
      simitVerificado: false,
      experienciaMeses: d.experiencia_meses,
    },
    reglas,
    ahora
  );
  return r.global === "no_cumple" ? (NOMBRE_REQUISITO[r.incumplido ?? ""] ?? "la preselección") : null;
}

/**
 * El proceso más reciente con ese celular y si el teléfono es de un conductor
 * activo, cruzando por los últimos dígitos como la ficha del contacto (ficha.ts).
 */
async function quienEsPorTelefono(telefono: string): Promise<{ proceso: ProcesoDelChat | null; conductorActivo: boolean }> {
  const cola = telefono.replace(/\D/g, "").slice(-7);
  if (cola.length < 7) return { proceso: null, conductorActivo: false };
  const patron = `%${cola}%`;
  const db = createAdminClient();
  const [procs, conds] = await Promise.all([
    db
      .from("procesos_contratacion")
      .select("estado, nombre, celular, hoja_vida_recibida_at, preseleccion")
      .ilike("celular", patron)
      .order("created_at", { ascending: false })
      .limit(10),
    db.from("conductores").select("estado, celular, telefono").or(`celular.ilike.${patron},telefono.ilike.${patron}`).limit(10),
  ]);
  const proceso = (procs.data ?? []).find((p) => mismoTelefono(p.celular as string | null, telefono)) ?? null;
  const conductorActivo = (conds.data ?? []).some(
    (c) => c.estado === "ACTIVO" && (mismoTelefono(c.celular as string | null, telefono) || mismoTelefono(c.telefono as string | null, telefono))
  );
  return {
    proceso: proceso
      ? {
          estado: proceso.estado as string,
          nombre: proceso.nombre as string | null,
          hoja_vida_recibida_at: proceso.hoja_vida_recibida_at as string | null,
          preseleccion: (proceso.preseleccion as ProcesoDelChat["preseleccion"]) ?? null,
        }
      : null,
    conductorActivo,
  };
}

export interface ResultadoRetomar {
  aviso: string;
  /** La respuesta de la IA tarda unos segundos: quien llama la corre después de contestarle a la pantalla. */
  tarea?: () => Promise<void>;
  /** true si la IA escribió o está por escribir (la respuesta, o la plantilla ya enviada). */
  actua?: boolean;
}

export interface OpcionesRetomar {
  /**
   * Se llama solo cuando la IA sí va a escribir, justo antes de hacerlo; si
   * devuelve false no escribe. La usa la retoma automática (retomar-solo.ts)
   * para quitar la pausa solo entonces: si la IA no le va a escribir, el chat
   * sigue pausado y marcado para una persona.
   */
  antesDeActuar?: () => Promise<boolean>;
  /**
   * Solo contestar con la ventana de 24 h abierta (la IA lee la conversación); nunca la
   * plantilla de reactivación, que no sabe lo que se habló. Para la retoma automática.
   */
  soloConVentanaAbierta?: boolean;
}

/** Lo que devuelve si `antesDeActuar` dijo que no. */
export const AVISO_NO_TOMADA = "Otra persona o proceso tomó el chat mientras tanto.";

/** `motivoPausa`: por qué estaba pausada antes de reactivarla (agente_motivo_pausa). */
export async function retomarChat(
  conversacionId: string,
  motivoPausa: string | null,
  ahora: Date = new Date(),
  opciones: OpcionesRetomar = {}
): Promise<ResultadoRetomar> {
  const db = createAdminClient();
  const [{ data: conv, error }, { data: ultimo, error: eUltimo }, esLaboratorio, sinPresupuesto, reglas] = await Promise.all([
    db
      .from("wa_conversaciones")
      .select(
        "estado, ultimo_entrante_at, prefiltro, reactivacion_paso, reactivacion_ultimo_at, wa_contactos(telefono, nombre), procesos_contratacion(estado, nombre, hoja_vida_recibida_at, preseleccion)"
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
    leerReglas().catch(() => null),
  ]);
  if (error || eUltimo || !conv) return { aviso: "La IA queda activa, pero no se pudo leer el chat para escribirle ahora. Vuelva a intentarlo." };
  if (sinPresupuesto) return { aviso: "La IA queda activa, pero no escribe: se alcanzó el tope mensual de gasto. Se cambia en Selección › Tiempos y reglas." };

  const prefiltro = conv.prefiltro as Partial<DatosPrefiltro> | null;
  const contacto = uno<{ telefono: string; nombre: string | null }>(conv.wa_contactos);
  const enlazado = uno<ProcesoDelChat>(conv.procesos_contratacion);
  // 9-dic-2026 (caso Harold Molina): muchos chats no tienen el proceso enlazado aunque la
  // persona sí tenga uno (creado en Candidatos). Como en la ficha, se busca por el teléfono.
  const porTelefono = contacto?.telefono ? await quienEsPorTelefono(contacto.telefono) : { proceso: null, conductorActivo: false };
  const proceso = enlazado ?? porTelefono.proceso;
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
      conductorActivo: porTelefono.conductorActivo,
      noCumple: requisitoIncumplido(proceso, prefiltro, reglas, ahora),
    },
    ahora
  );

  if (accion.tipo === "nada") return { aviso: accion.aviso };
  if (opciones.soloConVentanaAbierta && accion.tipo === "plantilla") {
    return { aviso: "La ventana de 24 h está cerrada: la IA no le envía la plantilla por su cuenta; queda para una persona." };
  }
  if (accion.tipo === "responder" || accion.tipo === "retomar") {
    if (opciones.antesDeActuar && !(await opciones.antesDeActuar())) return { aviso: AVISO_NO_TOMADA };
    return {
      actua: true,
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
  if (opciones.antesDeActuar && !(await opciones.antesDeActuar())) return { aviso: AVISO_NO_TOMADA };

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
    return { actua: true, aviso: "La ventana de 24 h está cerrada: se le envió el mensaje de reactivación. Cuando conteste, la IA sigue la conversación." };
  }
  await db
    .from("wa_conversaciones")
    .update({ reactivacion_paso: paso, reactivacion_ultimo_at: anterior })
    .eq("id", conversacionId)
    .eq("reactivacion_ultimo_at", ahora.toISOString());
  return { aviso: `La IA queda activa, pero WhatsApp no aceptó el mensaje de reactivación (el motivo queda en el chat). ${usePlantilla}` };
}
