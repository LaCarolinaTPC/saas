/**
 * Recuperación, por una sola vez, de los chats que el asistente atendió mal
 * (revisión del 15-dic-2026). La lista la escribe una persona en el ajuste
 * `chats_por_retomar`; el cron toma unos pocos por vuelta, en el horario de los
 * mensajes, y deja ahí mismo qué pasó con cada uno:
 *  - cerrado por el sistema porque el RUNT «no lo encontró»: se consulta otra
 *    vez (ahora sin tildes y comprobando el apellido con la Policía) y, si ya
 *    no hay motivo para rechazarlo, se reabre;
 *  - listo para la prueba de manejo: se le pregunta (otra vez) si puede venir,
 *    con una fecha que no haya pasado;
 *  - en «Antecedentes» y solo le falta la hoja de vida: se le pide;
 *  - en los demás: la IA retoma el chat (contesta si la ventana de 24 h está
 *    abierta; si no, sale el mensaje de reactivación).
 * Lo que cerró una persona, o espera la decisión de una persona, no se toca. Sin el ajuste no hace nada. Solo servidor.
 */
import { createAdminClient } from "@/lib/supabase/admin";
import { enHorario, ventanaAbierta } from "@/lib/comunicaciones/seguimiento";
import { leerConfigSeguimiento } from "@/lib/comunicaciones/seguimiento-ejecutar";
import { retomarChat } from "@/lib/comunicaciones/retomar-servidor";
import { ACTOR_SISTEMA, cambiarEstadoProceso } from "@/lib/contratacion/servidor";
import { consultarRuntProceso, consultarSimitProceso, datosNombreDeProceso, nombreParaRunt } from "@/lib/verificacion/servidor";
import type { ResumenRunt } from "@/lib/verificacion/proveedores";
import { motivoRegreso } from "./proceso-desde-chat";
import { evaluarAntecedentesProceso, faltaParaCitar, marcarListoParaCitar, reevaluarPreseleccion } from "./servidor";
import { citarAutomaticamente, esperandoLlegada, propuestaPendiente, repetirPropuesta } from "./agenda-servidor";
import { CLAVE_CHATS_POR_RETOMAR, anotar, disponibles, leerLista, type ListaRecuperar } from "./recuperar-lista";

/** Cada uno puede llevar dos consultas y una respuesta de la IA: el resto sigue en la próxima vuelta. */
const MAX_POR_VUELTA = 3;

export interface ResultadoRecuperar {
  omitido?: string;
  hechos: { id: string; resultado: string }[];
  quedan: number;
}

type Paso = { listo: true; resultado: string } | { listo: false; motivo: string };
const listo = (resultado: string): Paso => ({ listo: true, resultado });
const uno = <T,>(v: unknown): T | null => ((Array.isArray(v) ? v[0] : v) as T | null) ?? null;

/** Consulta el RUNT otra vez con lo que se sabe de la persona. Aparte para poder probar sin gastar en Croma. */
export async function consultarDeNuevo(procesoId: string, hasta?: number): Promise<"consultado" | "pendiente" | "error"> {
  const d = await datosNombreDeProceso(procesoId);
  const n = await nombreParaRunt(procesoId, d.foto, d.apellidoEscrito);
  if (!n.nombre) return "error";
  const r = await consultarRuntProceso(procesoId, ACTOR_SISTEMA, { nombreRegistro: n.nombre, apellido: n.apellido, hasta });
  return r.modo === "consultado" || r.modo === "pendiente" ? r.modo : "error";
}

const SIN_PAUSA = { agente_pausado: false, agente_motivo_pausa: null, agente_pausado_at: null, requiere_humano: false };
const HORAS_ENTRE_MENSAJES = 24;

/**
 * Está en «Antecedentes»: si ya no le falta nada para la prueba de manejo, se
 * le pregunta si puede venir. null si le falta algo o si escribió y todavía se
 * le puede contestar: de eso se encarga la IA con la conversación.
 */
async function proponerDeNuevo(conversacionId: string, procesoId: string, noCumplia: boolean, ultimoEntranteAt: string | null, ahora: Date): Promise<Paso | null> {
  const db = createAdminClient();
  if (noCumplia) {
    const re = await reevaluarPreseleccion(procesoId);
    if (!re) return { listo: false, motivo: "No se pudo recalcular la preselección." };
    if (re.resultado.global === "no_cumple") return listo(`No se le escribió: no cumple (${re.resultado.incumplido ?? "preselección"}). Lo decide una persona.`);
  }
  // Con las reglas de hoy: una que se agregó después (los decretos de la cuarentena) no reevalúa sola lo ya evaluado.
  await evaluarAntecedentesProceso(procesoId);
  const { data: ultimo } = await db
    .from("wa_mensajes")
    .select("direccion, timestamp, estado")
    .eq("conversacion_id", conversacionId)
    .order("timestamp", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (ultimo?.direccion === "entrante" && ventanaAbierta(ultimoEntranteAt, ahora)) return null;
  if ((await faltaParaCitar(procesoId)).length) return null;
  const antes = await propuestaPendiente(procesoId);
  // El cron de la agenda también repite las propuestas: que no le lleguen dos el mismo día. Sin propuesta, lo último
  // fue una respuesta («ya quedaste registrado, te escribimos con los siguientes pasos») y esta es la que le prometimos.
  if (antes && ultimo?.direccion === "saliente" && ultimo.estado !== "failed" && ahora.getTime() - Date.parse(ultimo.timestamp as string) < HORAS_ENTRE_MENSAJES * 3_600_000) {
    return listo("No se le escribió otra vez: ya le salió un mensaje en las últimas 24 horas.");
  }
  if (antes) await repetirPropuesta(procesoId, antes.otraFecha ? "nueva_fecha" : "recordar", ahora);
  // «Listo para citar» propone la cita; si ya estaba marcado, se propone aquí.
  else if (!(await marcarListoParaCitar(procesoId)) || !(await propuestaPendiente(procesoId))) await citarAutomaticamente(procesoId);
  const prop = await propuestaPendiente(procesoId);
  // Vive lejos y falta que diga cuándo llega (28-dic-2026): se le preguntó eso, no hay nada que revisar.
  if (!prop && (await esperandoLlegada(conversacionId, ahora))) {
    await db.from("wa_conversaciones").update(SIN_PAUSA).eq("id", conversacionId);
    return listo("Vive lejos: se le preguntó qué día llega, para proponerle la cita.");
  }
  if (!prop || prop.at === antes?.at) {
    await db.from("wa_conversaciones").update({ requiere_humano: true }).eq("id", conversacionId);
    return listo("No se pudo proponer la cita: revisarlo a mano.");
  }
  if (prop.envio !== "enviado") {
    await db.from("wa_conversaciones").update({ requiere_humano: true }).eq("id", conversacionId);
    return listo(`La pregunta para el ${prop.fecha} no salió (${prop.envio ?? "sin respuesta"}): revisarlo a mano.`);
  }
  // Cuando conteste, la IA tiene que poder responderle.
  await db.from("wa_conversaciones").update(SIN_PAUSA).eq("id", conversacionId);
  return listo(`Se le preguntó si puede venir a la prueba de manejo el ${prop.fecha} a las ${prop.hora}.`);
}

async function recuperar(id: string, ahora: Date, hasta: number | undefined, consultar: typeof consultarDeNuevo): Promise<Paso> {
  const db = createAdminClient();
  const { data: conv, error } = await db
    .from("wa_conversaciones")
    .select("id, estado, agente_pausado, agente_motivo_pausa, requiere_humano, ultimo_entrante_at, procesos_contratacion(id, estado, licencia_runt, preseleccion)")
    .eq("id", id)
    .maybeSingle();
  if (error) return { listo: false, motivo: error.message };
  if (!conv) return listo("El chat no existe.");
  const proceso = uno<{ id: string; estado: string; licencia_runt: ResumenRunt | null; preseleccion: { global?: string } | null }>(conv.procesos_contratacion);

  let reabierto = false;
  if (proceso?.estado === "cierre") {
    if ((await motivoRegreso(proceso.id)) !== "licencia") return listo("Sigue cerrado: no lo cerró el sistema por la licencia.");
    // Con `apellidos` ya se consultó con las reglas nuevas: no se paga otra vez.
    if (proceso.licencia_runt?.registrado === false && !proceso.licencia_runt.apellidos?.length) {
      const r = await consultar(proceso.id, hasta);
      if (r !== "consultado") return { listo: false, motivo: r === "pendiente" ? "El RUNT sigue en curso." : "El RUNT no respondió." };
    }
    const re = await reevaluarPreseleccion(proceso.id);
    if (!re) return { listo: false, motivo: "No se pudo recalcular la preselección." };
    if (re.resultado.global === "no_cumple") return listo(`Sigue cerrado: no cumple (${re.resultado.incumplido ?? "preselección"}).`);
    const c = await cambiarEstadoProceso(proceso.id, "pendiente", {
      actor: ACTOR_SISTEMA,
      detalle: { reabierto: true, motivo: "El RUNT no lo había encontrado por cómo se escribió el apellido o la cédula: se consultó de nuevo y se reabre." },
    });
    reabierto = c.cambiado;
  }

  if (proceso?.estado === "antecedentes") {
    const paso = await proponerDeNuevo(id, proceso.id, proceso.preseleccion?.global === "no_cumple", conv.ultimo_entrante_at as string | null, ahora);
    if (paso) return paso;
  }

  // El chat pudo cerrarse por inactividad: se abre para que la IA pueda escribirle; si no sale nada, queda como estaba.
  const antes = { estado: conv.estado, agente_pausado: conv.agente_pausado, agente_motivo_pausa: conv.agente_motivo_pausa, requiere_humano: conv.requiere_humano };
  if (conv.estado === "cerrada") await db.from("wa_conversaciones").update({ estado: "abierta" }).eq("id", id);
  const { aviso, tarea, actua } = await retomarChat(id, conv.agente_motivo_pausa as string | null, ahora, {
    antesDeActuar: async () => {
      const { data } = await db
        .from("wa_conversaciones")
        .update(SIN_PAUSA)
        .eq("id", id)
        .select("id");
      return !!data?.length;
    },
  });
  if (actua && tarea) await tarea();
  // Si no se le pudo escribir, alguien tiene que hacerlo: un proceso reabierto no puede quedar callado.
  if (!actua) await db.from("wa_conversaciones").update(reabierto ? { requiere_humano: true } : antes).eq("id", id);

  // Después del mensaje: con todo en verde pasa a «Antecedentes», y ahí ya no sale la reactivación.
  if (proceso && reabierto) {
    const re = await reevaluarPreseleccion(proceso.id);
    if (re?.consultarSimit) await consultarSimitProceso(proceso.id, ACTOR_SISTEMA, { sondeo: true });
  }
  return listo(`${reabierto ? "Proceso reabierto. " : ""}${aviso}`);
}

export async function recuperarChats(
  ahora: Date = new Date(),
  opciones: { hasta?: number; consultar?: typeof consultarDeNuevo } = {}
): Promise<ResultadoRecuperar> {
  const db = createAdminClient();
  const { data: fila, error } = await db.from("seleccion_ajustes").select("valor, updated_at").eq("clave", CLAVE_CHATS_POR_RETOMAR).maybeSingle();
  if (error || !fila) return { omitido: "sin lista", hechos: [], quedan: 0 };
  let lista = leerLista(fila.valor);
  if (!lista.pendientes.length) return { omitido: "la lista está terminada", hechos: [], quedan: 0 };
  const { config } = await leerConfigSeguimiento();
  if (!enHorario(ahora, config.horaDesde, config.horaHasta)) return { omitido: "fuera del horario de los mensajes", hechos: [], quedan: lista.pendientes.length };

  let version = fila.updated_at as string;
  /** Guarda solo si nadie más cambió la lista: dos vueltas a la vez no le escriben dos veces a la misma persona. */
  const guardar = async (nueva: ListaRecuperar): Promise<boolean> => {
    const updated_at = new Date().toISOString();
    const { data } = await db.from("seleccion_ajustes").update({ valor: nueva, updated_at }).eq("clave", CLAVE_CHATS_POR_RETOMAR).eq("updated_at", version).select("updated_at");
    if (!data?.length) return false;
    lista = nueva;
    version = data[0].updated_at as string;
    return true;
  };

  const hechos: ResultadoRecuperar["hechos"] = [];
  const dia = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Bogota" }).format(ahora);
  for (const id of disponibles(lista, dia).slice(0, MAX_POR_VUELTA)) {
    if (opciones.hasta && Date.now() > opciones.hasta) break;
    // Se saca de la lista antes de escribirle: si algo se corta a la mitad, no se le escribe dos veces.
    if (!(await guardar({ ...lista, pendientes: lista.pendientes.filter((x) => x !== id) }))) break;
    const paso = await recuperar(id, ahora, opciones.hasta, opciones.consultar ?? consultarDeNuevo).catch((e): Paso => {
      console.error("[recuperar-chats]", id, e);
      return listo(`Falló: ${e instanceof Error ? e.message : String(e)}. Revisarlo a mano.`);
    });
    const nueva = anotar(lista, id, paso.listo ? { resultado: paso.resultado } : { reintentar: paso.motivo }, ahora);
    await guardar(nueva);
    hechos.push({ id, resultado: paso.listo ? paso.resultado : `Se reintenta: ${paso.motivo}` });
  }
  return { hechos, quedan: lista.pendientes.length };
}
