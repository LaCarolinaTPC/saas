"use server";

import { revalidatePath } from "next/cache";
import { createAdminClient } from "@/lib/supabase/admin";
import { getCurrentPermissions } from "@/lib/permissions";
import {
  contarVariables,
  enviarPlantilla,
  enviarTexto,
  listarPlantillas,
  probarCredenciales,
  renderizarPlantilla,
  type Plantilla,
} from "./whatsapp";
import { cifrar } from "./cifrado";
import {
  mensajeDeError,
  normalizarTelefono,
  obtenerOCrearConversacion,
  registrarSaliente,
  telefonoDeConversacion,
} from "./registro";

async function permisoComunicaciones(): Promise<{ ok: true; email: string | null } | { ok: false; error: string }> {
  const perms = await getCurrentPermissions();
  if (!perms.isAdmin && !perms.modules.includes("comunicaciones")) {
    return { ok: false, error: "Sin permiso para el módulo Comunicaciones." };
  }
  return { ok: true, email: perms.userEmail ?? null };
}

/** Mensajes de la agenda (entrega 2) que una persona revisa y envía, pero cuya respuesta atiende el asistente. */
const CLAVES_DE_CITA = new Set(["consulta_cita", "citacion", "cita_reprogramada", "cita_movida_empresa", "recordatorio_cita", "recordatorio_cita_vispera", "inasistencia", "cita_otra_fecha", "volver_a_contactar"]);

/**
 * ¿El mensaje sugerido de esta conversación es de la agenda de citas? Al
 * enviarlo, la persona no «toma» el chat: el asistente sigue (o no) como
 * estaba, para que pueda atender el «Sí, reprogramar» o el «Sí, voy».
 */
async function borradorDeCita(conversacionId: string): Promise<boolean> {
  const { data } = await createAdminClient().from("wa_conversaciones").select("borrador_sugerido").eq("id", conversacionId).maybeSingle();
  const clave = (data?.borrador_sugerido as { clave?: string } | null)?.clave;
  return !!clave && CLAVES_DE_CITA.has(clave);
}

/** Tras enviar un mensaje de la agenda: se quita el sugerido y el chat deja de estar pendiente, sin pausar al asistente. */
async function cerrarBorradorDeCita(conversacionId: string): Promise<void> {
  await createAdminClient().from("wa_conversaciones").update({ borrador_sugerido: null, requiere_humano: false }).eq("id", conversacionId);
}

/**
 * Envía un texto a la conversación y lo registra. Devuelve un error legible
 * (p. ej. la ventana de 24h cerrada, código 131047 de Meta) sin lanzar.
 */
export async function enviarMensaje(
  conversacionId: string,
  texto: string
): Promise<{ ok: boolean; error?: string }> {
  const limpio = texto.trim();
  if (!limpio) return { ok: false, error: "Mensaje vacío." };
  if (limpio.length > 4096) return { ok: false, error: "Máximo 4096 caracteres." };

  const permiso = await permisoComunicaciones();
  if (!permiso.ok) return permiso;

  const telefono = await telefonoDeConversacion(conversacionId);
  if (!telefono) return { ok: false, error: "Conversación no encontrada." };

  const deCita = await borradorDeCita(conversacionId);
  const envio = await enviarTexto(telefono, limpio);
  await registrarSaliente(conversacionId, envio, { contenido: limpio }, permiso.email, { automatico: deCita });
  if (deCita && envio.ok) await cerrarBorradorDeCita(conversacionId);

  revalidatePath("/comunicaciones");
  if (!envio.ok) return { ok: false, error: mensajeDeError(envio) };
  return { ok: true };
}

/**
 * Envía el mensaje sugerido de la selección («revisar antes de enviar», N2)
 * como plantilla de Meta, para cuando la ventana de 24 h está cerrada. Con la
 * ventana abierta la bandeja lo pone en el cuadro de texto y se envía normal.
 */
export async function enviarBorradorComoPlantilla(conversacionId: string): Promise<{ ok: boolean; error?: string }> {
  const permiso = await permisoComunicaciones();
  if (!permiso.ok) return permiso;
  const db = createAdminClient();
  const { data } = await db.from("wa_conversaciones").select("borrador_sugerido").eq("id", conversacionId).maybeSingle();
  const b = data?.borrador_sugerido as { clave?: string; texto: string; plantilla: string | null; parametros: string[] | null } | null;
  if (!b) return { ok: false, error: "Esta conversación no tiene un mensaje sugerido." };
  if (!b.plantilla || !b.parametros) {
    return { ok: false, error: "La plantilla de este mensaje todavía no está aprobada por Meta: espere a que el aspirante escriba o envíe otra plantilla." };
  }
  const telefono = await telefonoDeConversacion(conversacionId);
  if (!telefono) return { ok: false, error: "Conversación no encontrada." };
  const envio = await enviarPlantilla(telefono, { nombre: b.plantilla, idioma: "es", encabezado: [], cuerpo: b.parametros });
  const deCita = !!b.clave && CLAVES_DE_CITA.has(b.clave);
  await registrarSaliente(conversacionId, envio, { contenido: b.texto, plantilla: b.plantilla }, permiso.email, { automatico: deCita });
  if (deCita && envio.ok) await cerrarBorradorDeCita(conversacionId);
  revalidatePath("/comunicaciones");
  return envio.ok ? { ok: true } : { ok: false, error: mensajeDeError(envio) };
}

/** Descarta el mensaje sugerido sin enviarlo. */
export async function descartarBorrador(conversacionId: string): Promise<{ ok: boolean; error?: string }> {
  const permiso = await permisoComunicaciones();
  if (!permiso.ok) return permiso;
  await createAdminClient().from("wa_conversaciones").update({ borrador_sugerido: null }).eq("id", conversacionId);
  revalidatePath("/comunicaciones");
  return { ok: true };
}

/** Plantillas aprobadas del WABA, para el selector de la bandeja. */
export async function obtenerPlantillas(): Promise<
  { ok: true; plantillas: Plantilla[] } | { ok: false; error: string }
> {
  const permiso = await permisoComunicaciones();
  if (!permiso.ok) return permiso;
  try {
    return await listarPlantillas();
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "No se pudieron leer las plantillas." };
  }
}

/**
 * Envía una plantilla a una conversación existente o a un teléfono nuevo
 * (crea contacto y conversación). Es la única forma de escribir fuera de la
 * ventana de 24h; la ventana no se abre hasta que el contacto responda.
 */
export async function enviarMensajePlantilla(input: {
  conversacionId?: string;
  telefono?: string;
  nombreContacto?: string;
  plantilla: Plantilla;
  encabezado: string[];
  cuerpo: string[];
}): Promise<{ ok: boolean; error?: string; conversacionId?: string }> {
  const permiso = await permisoComunicaciones();
  if (!permiso.ok) return permiso;

  let conversacionId = input.conversacionId ?? null;
  let telefono: string | null = null;

  if (conversacionId) {
    telefono = await telefonoDeConversacion(conversacionId);
    if (!telefono) return { ok: false, error: "Conversación no encontrada." };
  } else {
    telefono = normalizarTelefono(input.telefono ?? "");
    if (!telefono) return { ok: false, error: "Teléfono inválido: usa el celular de 10 dígitos o el número internacional." };
    conversacionId = await obtenerOCrearConversacion(telefono, input.nombreContacto?.trim() || null);
    if (!conversacionId) return { ok: false, error: "No se pudo crear la conversación." };
  }

  const cabecera = input.plantilla.componentes.find((c) => c.type === "HEADER");
  const cuerpoComp = input.plantilla.componentes.find((c) => c.type === "BODY");
  if (cabecera && cabecera.format && cabecera.format !== "TEXT") {
    return { ok: false, error: "Esta plantilla lleva un encabezado con archivo; por ahora solo se envían plantillas de texto." };
  }
  const encabezado = input.encabezado.map((v) => v.trim()).slice(0, contarVariables(cabecera?.text));
  const cuerpo = input.cuerpo.map((v) => v.trim()).slice(0, contarVariables(cuerpoComp?.text));
  if (encabezado.some((v) => !v) || cuerpo.some((v) => !v)) {
    return { ok: false, error: "Completa todas las variables de la plantilla." };
  }

  const envio = await enviarPlantilla(telefono, {
    nombre: input.plantilla.nombre,
    idioma: input.plantilla.idioma,
    encabezado,
    cuerpo,
  });

  const textoCabecera = cabecera?.text ? renderizarPlantilla(cabecera.text, encabezado) : "";
  const textoCuerpo = cuerpoComp?.text ? renderizarPlantilla(cuerpoComp.text, cuerpo) : "";
  const contenido = [textoCabecera, textoCuerpo].filter(Boolean).join("\n\n") || `[Plantilla ${input.plantilla.nombre}]`;
  await registrarSaliente(
    conversacionId,
    envio,
    { contenido, plantilla: input.plantilla.nombre },
    permiso.email
  );

  revalidatePath("/comunicaciones");
  if (!envio.ok) return { ok: false, error: mensajeDeError(envio), conversacionId };
  return { ok: true, conversacionId };
}

/**
 * Guarda las credenciales del canal (solo administradores). Antes de guardar
 * valida el token contra Meta; si el token llega vacío se conserva el actual.
 */
export async function guardarCanal(input: {
  phoneNumberId: string;
  wabaId?: string;
  accessToken?: string;
  appSecret?: string;
  verifyToken: string;
}): Promise<{ ok: boolean; error?: string; numero?: string; nombre?: string }> {
  const perms = await getCurrentPermissions();
  if (!perms.isAdmin) return { ok: false, error: "Solo el administrador puede configurar el canal." };

  const phoneNumberId = input.phoneNumberId.trim();
  const verifyToken = input.verifyToken.trim();
  if (!phoneNumberId || !verifyToken) {
    return { ok: false, error: "Phone number ID y verify token son obligatorios." };
  }

  const db = createAdminClient();
  const { data: actual } = await db.from("wa_canal").select("access_token, app_secret").eq("id", 1).maybeSingle();

  const tokenNuevo = input.accessToken?.trim();
  if (!tokenNuevo && !actual?.access_token) {
    return { ok: false, error: "El access token es obligatorio la primera vez." };
  }

  // Validar contra Meta antes de guardar (con el token nuevo o el vigente).
  const { descifrar } = await import("./cifrado");
  const tokenParaProbar = tokenNuevo || descifrar(actual!.access_token as string);
  const prueba = await probarCredenciales(tokenParaProbar, phoneNumberId);
  if (!prueba.ok) {
    return { ok: false, error: `Meta rechazó las credenciales: ${prueba.error}` };
  }

  const { error } = await db.from("wa_canal").upsert({
    id: 1,
    phone_number_id: phoneNumberId,
    waba_id: input.wabaId?.trim() || null,
    ...(tokenNuevo ? { access_token: cifrar(tokenNuevo) } : {}),
    ...(input.appSecret?.trim() ? { app_secret: cifrar(input.appSecret.trim()) } : {}),
    verify_token: verifyToken,
    numero_mostrado: prueba.numero ?? null,
    actualizado_por: perms.userEmail ?? null,
    updated_at: new Date().toISOString(),
  });
  if (error) return { ok: false, error: error.message };

  revalidatePath("/candidatos/seleccion");
  revalidatePath("/comunicaciones");
  return { ok: true, numero: prueba.numero, nombre: prueba.nombre };
}

/**
 * Guarda en la conversación el proceso de contratación creado desde el panel
 * del contacto, para mostrar la etiqueta "Candidato" y enlazar a su ficha.
 */
export async function vincularProcesoAConversacion(
  conversacionId: string,
  procesoId: string
): Promise<{ ok: boolean; error?: string }> {
  const permiso = await permisoComunicaciones();
  if (!permiso.ok) return permiso;
  const db = createAdminClient();
  const { error } = await db
    .from("wa_conversaciones")
    .update({ proceso_id: procesoId })
    .eq("id", conversacionId);
  if (error) return { ok: false, error: `No se pudo vincular el candidato: ${error.message}` };
  revalidatePath("/comunicaciones");
  return { ok: true };
}

/**
 * Vuelve a marcar una conversación como no leída (para retomarla después).
 * Al abrirla se limpia de nuevo, así que el cliente cierra el hilo al hacerlo.
 */
export async function marcarNoLeida(conversacionId: string): Promise<{ ok: boolean; error?: string }> {
  const permiso = await permisoComunicaciones();
  if (!permiso.ok) return permiso;
  const db = createAdminClient();
  const { error } = await db
    .from("wa_conversaciones")
    .update({ no_leidos: 1 })
    .eq("id", conversacionId);
  if (error) return { ok: false, error: `No se pudo marcar: ${error.message}` };
  revalidatePath("/comunicaciones");
  return { ok: true };
}

/**
 * Pone o quita la marca «pendiente por responder». A diferencia de «no leída»,
 * no se borra al abrir el chat: se quita a mano o cuando alguien del equipo
 * responde (registrarSaliente). La ven todos los usuarios de Comunicaciones.
 */
export async function marcarPendiente(
  conversacionId: string,
  pendiente: boolean
): Promise<{ ok: boolean; error?: string }> {
  const permiso = await permisoComunicaciones();
  if (!permiso.ok) return permiso;
  const db = createAdminClient();
  const { error } = await db
    .from("wa_conversaciones")
    .update(
      pendiente
        ? { pendiente_at: new Date().toISOString(), pendiente_por: permiso.email }
        : { pendiente_at: null, pendiente_por: null }
    )
    .eq("id", conversacionId);
  if (error) {
    if (error.code === "42703") {
      return { ok: false, error: "Falta aplicar la migración de la marca de pendientes (20261110163848)." };
    }
    return { ok: false, error: `No se pudo marcar: ${error.message}` };
  }
  revalidatePath("/comunicaciones");
  return { ok: true };
}

/**
 * Cierra o reabre un chat a mano (30-nov-2026). Cerrado sale de la bandeja y
 * queda en «Cerrados» y en la ficha del candidato, si tiene proceso; no se
 * borra nada. Se reabre solo si la persona escribe o si alguien le escribe.
 */
export async function cerrarConversacion(conversacionId: string, cerrar: boolean): Promise<{ ok: boolean; error?: string }> {
  const permiso = await permisoComunicaciones();
  if (!permiso.ok) return permiso;
  const { error } = await createAdminClient()
    .from("wa_conversaciones")
    .update(cerrar ? { estado: "cerrada", no_leidos: 0, requiere_humano: false } : { estado: "abierta" })
    .eq("id", conversacionId);
  if (error) return { ok: false, error: `No se pudo ${cerrar ? "cerrar" : "reabrir"} el chat: ${error.message}` };
  // Sin la marca de pendiente: un chat cerrado no debe seguir saliendo como «pendiente» (si falta la columna, no pasa nada).
  if (cerrar) await createAdminClient().from("wa_conversaciones").update({ pendiente_at: null, pendiente_por: null }).eq("id", conversacionId);
  revalidatePath("/comunicaciones");
  return { ok: true };
}
