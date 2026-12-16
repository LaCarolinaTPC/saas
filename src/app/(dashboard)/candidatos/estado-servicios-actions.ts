"use server";

/** Estado de los servicios externos para Selección › Tiempos y reglas (24-nov-2026). Leer exige entrar a Candidatos. */
import { canAccess, getCurrentPermissions, mensajeSinPermiso, puedeEditarEn } from "@/lib/permissions";
import { leerEstadoServicios, olvidarEstadoServicios, type EstadoServicio } from "@/lib/estado-servicios";
import { enviarAlertaDePrueba } from "@/lib/alerta-servicios";
import type { DiagnosticoCorreo } from "@/lib/correo/diagnostico";

export async function estadoServiciosAccion(actualizar = false): Promise<EstadoServicio[] | { error: string }> {
  const perms = await getCurrentPermissions();
  if (!canAccess(perms, "candidatos")) return { error: mensajeSinPermiso(perms, "No tienes permiso para ver los candidatos.") };
  if (actualizar) olvidarEstadoServicios();
  return leerEstadoServicios();
}

/**
 * «Probar el correo» (30-nov-2026): el diagnóstico paso a paso del correo de
 * salida y, con `para`, un envío real. Muestra la configuración SMTP (sin la
 * clave), así que exige editar la configuración de Selección.
 */
export async function diagnosticoCorreoAccion(para?: string): Promise<DiagnosticoCorreo | { error: string }> {
  const perms = await getCurrentPermissions();
  if (!canAccess(perms, "candidatos") || !puedeEditarEn(perms, "candidatos.seleccion_config")) return { error: mensajeSinPermiso(perms, "No tienes permiso para cambiar la configuración de Selección.") };
  const { diagnosticarCorreo } = await import("@/lib/correo/diagnostico");
  const r = await diagnosticarCorreo({ para: para?.trim() || null });
  olvidarEstadoServicios();
  return r;
}

/** Correo para el envío de prueba: el de quien abre la pantalla. */
export async function miCorreoAccion(): Promise<string | null> {
  return (await getCurrentPermissions()).userEmail ?? null;
}

/** Envía un correo de prueba de la alerta a los destinatarios configurados. Exige editar la configuración de Selección. */
export async function alertaDePruebaAccion(): Promise<{ ok: boolean; error?: string; para?: string[]; copia?: string[] }> {
  const perms = await getCurrentPermissions();
  if (!canAccess(perms, "candidatos") || !puedeEditarEn(perms, "candidatos.seleccion_config")) return { ok: false, error: mensajeSinPermiso(perms, "No tienes permiso para cambiar la configuración de Selección.") };
  return enviarAlertaDePrueba();
}
