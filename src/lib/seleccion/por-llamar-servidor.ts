/**
 * «Por llamar» (28-dic-2026), del lado del servidor: anotar a quién hay que
 * llamar, la lista, registrar la llamada y sacar lo que ya se resolvió. Las
 * reglas están en ./por-llamar (puras, con pruebas).
 *
 * Sin la migración 20261228231108 nada de esto falla: la lista sale vacía.
 */
import { createAdminClient } from "@/lib/supabase/admin";
import { registrarEvento, type ActorProceso } from "@/lib/contratacion/servidor";
import { conversacionesDeLaboratorio } from "./laboratorio-servidor";
import { cierraLlamada, esperaDemasiado, llamadaResuelta, type MotivoLlamada, type ResultadoLlamada } from "./por-llamar";

const uno = <T,>(v: unknown): T | null => ((Array.isArray(v) ? v[0] : v) as T | null) ?? null;
/** PostgREST corta las listas largas de la URL: de a cien. */
const POR_TANDA = 100;
async function porTandas<T>(ids: string[], leer: (tanda: string[]) => PromiseLike<{ data: unknown }>): Promise<T[]> {
  const salida: T[] = [];
  for (let i = 0; i < ids.length; i += POR_TANDA) salida.push(...(((await leer(ids.slice(i, i + POR_TANDA))).data ?? []) as T[]));
  return salida;
}

/**
 * Anota que hay que llamar a alguien. Si ya está pendiente, no hace nada. Nunca
 * lanza: no puede impedir el paso que la origina. Los del chat de prueba no entran.
 */
export async function crearLlamada(p: { procesoId?: string | null; conversacionId?: string | null; motivo: MotivoLlamada; detalle?: string | null }): Promise<void> {
  try {
    const db = createAdminClient();
    let { procesoId = null, conversacionId = null } = p;
    if (!procesoId && conversacionId) {
      const { data } = await db.from("wa_conversaciones").select("proceso_id").eq("id", conversacionId).maybeSingle();
      procesoId = (data?.proceso_id as string | null) ?? null;
    }
    if (procesoId) {
      const { data } = await db.from("procesos_contratacion").select("origen").eq("id", procesoId).maybeSingle();
      if (!data || data.origen === "chat_prueba") return;
      if (!conversacionId) {
        const { data: conv } = await db.from("wa_conversaciones").select("id").eq("proceso_id", procesoId).order("ultimo_mensaje_at", { ascending: false, nullsFirst: false }).limit(1).maybeSingle();
        conversacionId = (conv?.id as string | undefined) ?? null;
      }
    }
    if (!procesoId && !conversacionId) return;
    const fila = { proceso_id: procesoId, conversacion_id: conversacionId, motivo: p.motivo as string, detalle: p.detalle?.trim().slice(0, 500) || null };
    let { error } = await db.from("seleccion_llamadas").insert(fila);
    // 23514: falta la migración que agrega el motivo «llegada».
    if (error?.code === "23514" && p.motivo === "llegada") ({ error } = await db.from("seleccion_llamadas").insert({ ...fila, motivo: "propuesta" }));
    // 23505: ya tiene una pendiente. Sin la migración, la tabla no existe.
    if (error && error.code !== "23505" && !/seleccion_llamadas/.test(error.message)) console.error("[por llamar]", error.message);
  } catch (e) {
    console.error("[por llamar]", e);
  }
}

interface FilaLlamada {
  id: string;
  proceso_id: string | null;
  conversacion_id: string | null;
  motivo: MotivoLlamada;
  detalle: string | null;
  estado: "pendiente" | "hecha" | "resuelta";
  intentos: number;
  ultimo_intento_at: string | null;
  resultado: ResultadoLlamada | null;
  nota: string | null;
  cerrada_at: string | null;
  cerrada_por: string | null;
  created_at: string;
}

/** Último mensaje que una persona del equipo escribió en cada chat, desde esa fecha. */
async function ultimoDePersona(convs: string[], desde: string): Promise<Map<string, string>> {
  const filas = await porTandas<{ conversacion_id: string; timestamp: string }>(convs, (t) =>
    createAdminClient()
      .from("wa_mensajes")
      .select("conversacion_id, timestamp")
      .in("conversacion_id", t)
      .eq("direccion", "saliente")
      // Lo que firma una persona lleva su correo ; lo automático, no.
      .like("enviado_por", "%@%")
      .or("estado.is.null,estado.neq.failed")
      .gte("timestamp", desde)
      .order("timestamp", { ascending: false })
      .limit(1000)
  );
  const m = new Map<string, string>();
  for (const f of filas) if (!m.has(f.conversacion_id)) m.set(f.conversacion_id, f.timestamp);
  return m;
}

/**
 * Pone la lista al día (cron): saca lo que ya no hace falta y agrega los chats
 * que llevan demasiado esperando a una persona.
 */
export async function ponerAlDiaPorLlamar(horas: number, ahora: Date = new Date()): Promise<{ resueltas: number; nuevas: number; omitida?: string }> {
  const db = createAdminClient();
  const { data, error } = await db.from("seleccion_llamadas").select("*").eq("estado", "pendiente").order("created_at").limit(1000);
  if (error) return { resueltas: 0, nuevas: 0, omitida: "falta la migración 20261228231108 (por llamar)" };
  const pendientes = (data ?? []) as FilaLlamada[];

  let resueltas = 0;
  if (pendientes.length) {
    const procesos = [...new Set(pendientes.map((l) => l.proceso_id).filter((x): x is string => !!x))];
    const convs = [...new Set(pendientes.map((l) => l.conversacion_id).filter((x): x is string => !!x))];
    const [ps, cs, citas, persona] = await Promise.all([
      porTandas<{ id: string; estado: string }>(procesos, (t) => db.from("procesos_contratacion").select("id, estado").in("id", t)),
      porTandas<{ id: string; requiere_humano: boolean | null; ultimo_entrante_at: string | null }>(convs, (t) => db.from("wa_conversaciones").select("id, requiere_humano, ultimo_entrante_at").in("id", t)),
      porTandas<{ proceso_id: string; tipo: string; estado: string; created_at: string }>(procesos, (t) => db.from("seleccion_citas").select("proceso_id, tipo, estado, created_at").in("proceso_id", t)),
      ultimoDePersona(convs, pendientes[0].created_at),
    ]);
    const estado = new Map(ps.map((p) => [p.id, p.estado]));
    const chat = new Map(cs.map((c) => [c.id, c]));
    for (const l of pendientes) {
      const c = l.conversacion_id ? chat.get(l.conversacion_id) : undefined;
      const suyas = citas.filter((x) => x.proceso_id === l.proceso_id && (x.tipo === "prueba_manejo" || x.tipo === "reconocimiento"));
      const nueva = suyas.some((x) => Date.parse(x.created_at) > Date.parse(l.created_at));
      const porque = llamadaResuelta({
        motivo: l.motivo,
        creadaAt: l.created_at,
        estadoProceso: l.proceso_id ? (estado.get(l.proceso_id) ?? null) : null,
        requiereHumano: c ? c.requiere_humano === true : null,
        humanoAt: l.conversacion_id ? (persona.get(l.conversacion_id) ?? null) : null,
        entranteAt: c?.ultimo_entrante_at ?? null,
        citaResuelta:
          l.motivo === "no_confirmo"
            ? nueva || !suyas.some((x) => x.estado === "programada")
            : l.motivo === "propuesta"
              ? nueva
              : l.motivo === "otra_fecha"
                ? nueva || !suyas.some((x) => x.estado === "no_asistio" || x.estado === "pide_otra_fecha")
                : false,
      });
      if (!porque) continue;
      const { data: hecha } = await db.from("seleccion_llamadas").update({ estado: "resuelta", nota: l.nota ?? porque, cerrada_at: ahora.toISOString(), cerrada_por: "Sistema" }).eq("id", l.id).eq("estado", "pendiente").select("id");
      if (hecha?.length) resueltas++;
    }
  }

  // Los que escribieron hace más de N horas, siguen marcados para una persona y nadie les contestó.
  const desde = new Date(ahora.getTime() - 14 * 86_400_000).toISOString();
  const { data: chats } = await db
    .from("wa_conversaciones")
    .select("id, estado, proceso_id, requiere_humano, ultimo_entrante_at, borrador_sugerido, prefiltro, procesos_contratacion(estado, origen)")
    .eq("requiere_humano", true)
    .gte("ultimo_entrante_at", desde)
    .lte("ultimo_entrante_at", new Date(ahora.getTime() - horas * 3_600_000).toISOString())
    .limit(500);
  const candidatos = ((chats ?? []) as unknown as { id: string; estado: string | null; proceso_id: string | null; requiere_humano: boolean; ultimo_entrante_at: string; borrador_sugerido: { clave?: string } | null; prefiltro: { busca_trabajo?: boolean } | null; procesos_contratacion: unknown }[]).filter((c) => {
    const p = uno<{ estado: string; origen: string | null }>(c.procesos_contratacion);
    if (p) return p.origen !== "chat_prueba" && p.estado !== "cierre" && p.estado !== "contratado";
    // Sin proceso: solo aspirantes (los demás se atienden en Comunicaciones).
    return !!c.prefiltro && c.prefiltro.busca_trabajo !== false;
  });
  if (!candidatos.length) return { resueltas, nuevas: 0 };
  const ids = candidatos.map((c) => c.id);
  const [labs, persona, cerradas, abiertas] = await Promise.all([
    conversacionesDeLaboratorio(ids),
    ultimoDePersona(ids, desde),
    db.from("seleccion_llamadas").select("conversacion_id, cerrada_at").neq("estado", "pendiente").gte("cerrada_at", desde).order("cerrada_at", { ascending: false }).limit(1000),
    db.from("seleccion_llamadas").select("conversacion_id, proceso_id").eq("estado", "pendiente").limit(1000),
  ]);
  const ultimaLlamada = new Map<string, string>();
  for (const l of (cerradas.data ?? []) as { conversacion_id: string | null; cerrada_at: string }[]) if (l.conversacion_id && !ultimaLlamada.has(l.conversacion_id)) ultimaLlamada.set(l.conversacion_id, l.cerrada_at);
  const ya = new Set((abiertas.data ?? []).flatMap((l) => [l.conversacion_id, l.proceso_id]).filter(Boolean) as string[]);
  let nuevas = 0;
  for (const c of candidatos) {
    if (labs.has(c.id) || ya.has(c.id) || (c.proceso_id && ya.has(c.proceso_id))) continue;
    const toca = esperaDemasiado(
      { requiereHumano: true, cerrado: c.estado === "cerrada", entranteAt: c.ultimo_entrante_at, humanoAt: persona.get(c.id) ?? null, claveBorrador: c.borrador_sugerido?.clave ?? null, ultimaLlamadaAt: ultimaLlamada.get(c.id) ?? null },
      ahora,
      horas
    );
    if (!toca) continue;
    await crearLlamada({ procesoId: c.proceso_id, conversacionId: c.id, motivo: "espera" });
    nuevas++;
  }
  return { resueltas, nuevas };
}

/** Una llamada de la lista, con lo que se necesita para marcar. */
export interface LlamadaVista {
  id: string;
  motivo: MotivoLlamada;
  detalle: string | null;
  estado: FilaLlamada["estado"];
  intentos: number;
  ultimoIntentoAt: string | null;
  resultado: ResultadoLlamada | null;
  nota: string | null;
  creadaAt: string;
  cerradaAt: string | null;
  cerradaPor: string | null;
  procesoId: string | null;
  conversacionId: string | null;
  nombre: string;
  cedula: string | null;
  celular: string | null;
  etapa: string | null;
  /** Lo último que escribió. */
  dijo: string | null;
}

const DIAS_HECHAS = 7;

async function aVista(filas: FilaLlamada[], conTexto: boolean): Promise<LlamadaVista[]> {
  const db = createAdminClient();
  const procesos = [...new Set(filas.map((l) => l.proceso_id).filter((x): x is string => !!x))];
  const convs = [...new Set(filas.map((l) => l.conversacion_id).filter((x): x is string => !!x))];
  const [ps, cs, ms] = await Promise.all([
    porTandas<{ id: string; nombre: string | null; cedula: string | null; celular: string | null; estado: string }>(procesos, (t) => db.from("procesos_contratacion").select("id, nombre, cedula, celular, estado").in("id", t)),
    porTandas<{ id: string; prefiltro: { nombre?: string | null } | null; wa_contactos: unknown }>(convs, (t) => db.from("wa_conversaciones").select("id, prefiltro, wa_contactos(telefono, nombre)").in("id", t)),
    conTexto
      ? porTandas<{ conversacion_id: string; contenido: string | null }>(convs, (t) =>
          db.from("wa_mensajes").select("conversacion_id, contenido").in("conversacion_id", t).eq("direccion", "entrante").neq("contenido", "").gte("timestamp", new Date(Date.now() - 21 * 86_400_000).toISOString()).order("timestamp", { ascending: false }).limit(1000)
        )
      : Promise.resolve([]),
  ]);
  const p = new Map(ps.map((x) => [x.id, x]));
  const c = new Map(cs.map((x) => [x.id, x]));
  const dijo = new Map<string, string>();
  for (const m of ms) if (m.contenido && !dijo.has(m.conversacion_id)) dijo.set(m.conversacion_id, m.contenido.replace(/\s+/g, " ").trim().slice(0, 200));
  return filas.map((l) => {
    const pr = l.proceso_id ? p.get(l.proceso_id) : undefined;
    const co = l.conversacion_id ? c.get(l.conversacion_id) : undefined;
    const contacto = uno<{ telefono?: string; nombre?: string | null }>(co?.wa_contactos);
    return {
      id: l.id,
      motivo: l.motivo,
      detalle: l.detalle,
      estado: l.estado,
      intentos: l.intentos,
      ultimoIntentoAt: l.ultimo_intento_at,
      resultado: l.resultado,
      nota: l.nota,
      creadaAt: l.created_at,
      cerradaAt: l.cerrada_at,
      cerradaPor: l.cerrada_por,
      procesoId: l.proceso_id,
      conversacionId: l.conversacion_id,
      nombre: pr?.nombre?.trim() || co?.prefiltro?.nombre?.trim() || contacto?.nombre?.trim() || "Sin nombre",
      cedula: pr?.cedula ?? null,
      celular: contacto?.telefono?.replace(/^57(?=\d{10}$)/, "") ?? pr?.celular ?? null,
      etapa: pr?.estado ?? null,
      dijo: (l.conversacion_id && dijo.get(l.conversacion_id)) || null,
    };
  });
}

/** Las pendientes (primero las que más esperan) y las registradas en la última semana. null si falta la migración. */
export async function leerPorLlamar(): Promise<{ pendientes: LlamadaVista[]; hechas: LlamadaVista[] } | null> {
  const db = createAdminClient();
  const [pen, hechas] = await Promise.all([
    db.from("seleccion_llamadas").select("*").eq("estado", "pendiente").order("created_at").limit(500),
    db.from("seleccion_llamadas").select("*").eq("estado", "hecha").gte("cerrada_at", new Date(Date.now() - DIAS_HECHAS * 86_400_000).toISOString()).order("cerrada_at", { ascending: false }).limit(200),
  ]);
  if (pen.error) return null;
  const [pendientes, registradas] = await Promise.all([aVista((pen.data ?? []) as FilaLlamada[], true), aVista((hechas.data ?? []) as FilaLlamada[], false)]);
  return { pendientes, hechas: registradas };
}

/** La llamada pendiente de un proceso, para la ficha. */
export async function llamadaDeProceso(procesoId: string): Promise<LlamadaVista | null> {
  const { data, error } = await createAdminClient().from("seleccion_llamadas").select("*").eq("proceso_id", procesoId).eq("estado", "pendiente").limit(1).maybeSingle();
  if (error || !data) return null;
  return (await aVista([data as FilaLlamada], false))[0];
}

/** Registra una llamada: «Contestó» y «El número no sirve» la sacan; «No contestó» la deja con el intento anotado. */
export async function registrarLlamada(id: string, resultado: ResultadoLlamada, nota: string | null, actor: ActorProceso): Promise<{ ok: boolean; error?: string; procesoId?: string | null }> {
  const db = createAdminClient();
  const { data: l, error } = await db.from("seleccion_llamadas").select("*").eq("id", id).maybeSingle();
  if (error) return { ok: false, error: "No se pudo leer la lista (¿falta la migración 20261228231108?)." };
  const fila = l as FilaLlamada | null;
  if (!fila || fila.estado !== "pendiente") return { ok: false, error: "Esa llamada ya no está pendiente: vuelva a leer la lista." };
  const ahora = new Date().toISOString();
  const texto = nota?.trim().slice(0, 500) || null;
  const cierra = cierraLlamada(resultado);
  const { data: hecha } = await db
    .from("seleccion_llamadas")
    .update({ intentos: fila.intentos + 1, ultimo_intento_at: ahora, resultado, nota: texto ?? fila.nota, ...(cierra ? { estado: "hecha", cerrada_at: ahora, cerrada_por: actor.userEmail } : {}) })
    .eq("id", id)
    .eq("estado", "pendiente")
    // Dos personas a la vez: solo cuenta una.
    .eq("intentos", fila.intentos)
    .select("id");
  if (!hecha?.length) return { ok: false, error: "Alguien registró esa llamada mientras tanto: vuelva a leer la lista." };
  // Ya habló con la persona: el chat deja de esperar, salvo que tenga un mensaje por revisar.
  if (resultado === "contesto" && fila.conversacion_id) await db.from("wa_conversaciones").update({ requiere_humano: false }).eq("id", fila.conversacion_id).is("borrador_sugerido", null);
  if (fila.proceso_id) await registrarEvento(fila.proceso_id, { tipo: "dato", detalle: { llamada: resultado, motivo: fila.motivo, nota: texto } }, actor);
  return { ok: true, procesoId: fila.proceso_id };
}
