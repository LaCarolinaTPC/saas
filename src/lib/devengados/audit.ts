import { headers } from "next/headers";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

/**
 * Auditoría de Tesorería (tesoreria_audit_log): quién hizo qué y con qué
 * valores. Nunca debe tumbar la operación de negocio: si el insert falla
 * (p. ej. la migración 032/034 aún no está aplicada), solo se deja
 * constancia en el log del servidor.
 */

export type AccionAudit =
  | "entrega_registrada"
  | "segundo_pago_autorizado"
  | "entrega_extemporanea"
  // Otros devengados contra la nómina MGX (módulo "otros_devengados")
  | "otros_devengados_entrega"
  | "otros_devengados_anulacion"
  | "otros_devengados_novedad"
  | "otros_devengados_novedad_anulada"
  | "otros_devengados_casino"
  | "otros_devengados_plantilla"
  | "otros_devengados_nomina_excel"
  | "otros_devengados_traslado_saldo"
  | "otros_devengados_cierre"
  | "otros_devengados_reapertura"
  | "correccion_fecha"
  | "devolucion"
  | "bloqueo_conductor"
  | "desbloqueo_conductor"
  | "traslado_gema"
  | "base_diaria"
  | "fecha_operativa"
  | "login_exitoso"
  | "login_fallido"
  | "cierre_sesion"
  | "cambio_password"
  | "password_restablecido"
  | "password_recuperacion_solicitada"
  | "usuario_creado"
  | "usuario_editado"
  | "usuario_desactivado"
  | "usuario_activado"
  | "rol_creado"
  | "rol_editado"
  | "rol_eliminado"
  | "cambio_rol"
  | "cambio_permisos"
  // Permisos de UN usuario por encima de su rol (acción aparte de
  // "cambio_permisos", que es la matriz del rol, para poder filtrarlas).
  | "cambio_permisos_individuales"
  // Paso entre el sistema de permisos viejo y el nuevo (histórico: el viejo se retiró el 2026-11-10).
  | "cambio_sistema_permisos"
  // Revisión de una incidencia de permisos (tabla permisos_incidencias).
  | "revision_incidencia_permisos"
  | "reporte_generado"
  | "exportacion"
  | "sincronizacion_gema"
  | "sincronizacion_mgx"
  // Cambios de GEMA en cierres de días anteriores marcados como revisados.
  | "revision_cambios_gema"
  // A qué correos se avisa si falla una sincronización.
  | "sincronizacion_avisos_correos"
  // Matriz de ausentismo (módulo "ausentismo")
  | "incapacidad_registrada"
  | "incapacidad_editada"
  | "incapacidad_eliminada"
  | "incapacidad_restaurada"
  | "catalogo_ausentismo_creado"
  | "reincidencia_parametros"
  // Operativo · exceso de velocidad (módulo "operativo")
  | "velocidad_reportado_rrhh"
  | "velocidad_reporte_anulado"
  | "velocidad_parametros"
  // Riesgo predictivo de conductores (módulo "riesgo")
  | "riesgo_corrida_ejecutada"
  | "riesgo_consultado"
  // Recuperación de incapacidades (módulo "incapacidades")
  | "expediente_alta_manual"
  | "expediente_consultado"
  | "expediente_completado"
  | "expediente_homologado"
  | "ajuste_liquidacion"
  | "liquidacion_calculada"
  | "radicacion_registrada"
  | "radicacion_radicada"
  | "radicacion_devuelta"
  | "radicacion_anulada"
  | "recaudo_registrado"
  | "recaudo_anulado"
  | "recaudo_aplicado"
  | "aplicacion_anulada"
  | "ajuste_monetario"
  | "ajuste_monetario_anulado"
  | "expediente_cerrado"
  | "expediente_reabierto"
  | "adjunto_subido"
  | "adjunto_anulado"
  | "semanas_acreditadas"
  | "semanas_acreditacion_retirada"
  | "incapacidades_consultado"
  | "incapacidades_parametro_editado"
  | "incapacidades_catalogo_editado"
  // Liquidación de afiliados (Tesorería): soportes de descuentos
  | "soporte_afiliado_subido"
  | "soporte_afiliado_anulado"
  // Revisión de timbradas (Tesorería → Revisión cartulina)
  | "timbrada_revisada"
  | "timbrada_revision_quitada"
  | "timbrada_dia_cerrado"
  | "revision_novedad_creada"
  | "camaras_solicitud_resuelta"
  | "recobro_camaras_visto"
  | "recobro_camaras_cobro"
  | "recobro_camaras_gestion"
  | "recobro_camaras_incobrable"
  | "recobros_abonos_arranque"
  | "recobro_subgerencia"
  | "recobro_correccion"
  | "recobro_liquidacion"
  // Revisión preoperacional (Operativo)
  | "preoperacional_registrado"
  // Control de cámaras y sensores (Mantenimiento)
  | "camaras_revision_registrada"
  | "camaras_revision_eliminada"
  | "camaras_tipo_novedad_creado"
  // Causa y nota de retiro (módulo "conductores")
  | "retiro_causa_registrada"
  | "retiro_causa_editada";

/** IP y equipo (user-agent) de la petición actual, para la bitácora. */
export async function getRequestMeta(): Promise<{ ip: string | null; equipo: string | null }> {
  try {
    const h = await headers();
    const fwd = h.get("x-forwarded-for");
    return {
      ip: fwd ? fwd.split(",")[0].trim() : h.get("x-real-ip"),
      equipo: h.get("user-agent"),
    };
  } catch {
    return { ip: null, equipo: null };
  }
}

export async function logTesoreriaAudit(entry: {
  accion: AccionAudit;
  cedulaConductor?: string | null;
  conductorNombre?: string | null;
  valor?: number | null;
  detalle?: Record<string, unknown>;
  modulo?: string;
  resultado?: "exitoso" | "fallido";
  rol?: string | null;
  valorAnterior?: string | null;
  valorNuevo?: string | null;
  /** Para eventos sin sesión (p. ej. intento fallido de login). */
  userEmailOverride?: string | null;
}): Promise<void> {
  try {
    const supabase = await createClient();
    const { data: { user } } = await supabase.auth.getUser();
    const { ip, equipo } = await getRequestMeta();
    const admin = createAdminClient();
    const { error } = await admin.from("tesoreria_audit_log").insert({
      user_id: user?.id ?? null,
      user_email: user?.email ?? entry.userEmailOverride ?? null,
      accion: entry.accion,
      cedula_conductor: entry.cedulaConductor ?? null,
      conductor_nombre: entry.conductorNombre ?? null,
      valor: entry.valor ?? null,
      detalle: entry.detalle ?? {},
      ip,
      equipo,
      modulo: entry.modulo ?? "tesoreria",
      resultado: entry.resultado ?? "exitoso",
      rol: entry.rol ?? null,
      valor_anterior: entry.valorAnterior ?? null,
      valor_nuevo: entry.valorNuevo ?? null,
    });
    if (error) throw error;
  } catch (e) {
    console.error("[tesoreria_audit_log] no se pudo registrar la auditoría:", e);
  }
}

export interface AuditRow {
  id: string;
  user_id: string | null;
  user_email: string | null;
  accion: string;
  cedula_conductor: string | null;
  conductor_nombre: string | null;
  valor: number | null;
  detalle: Record<string, unknown>;
  ip: string | null;
  equipo: string | null;
  modulo: string | null;
  resultado: string | null;
  rol: string | null;
  valor_anterior: string | null;
  valor_nuevo: string | null;
  created_at: string;
}

export interface AuditFiltros {
  /** Fecha (YYYY-MM-DD) en hora Bogotá; inclusiva en ambos extremos. */
  desde?: string;
  hasta?: string;
  accion?: string;
  modulo?: string;
  resultado?: string;
  /** Coincidencia parcial sobre el correo del usuario. */
  usuario?: string;
  /** Coincidencia parcial sobre nombre o cédula del conductor. */
  conductor?: string;
}

export const AUDIT_PAGE_SIZE = 100;

/**
 * Movimientos de auditoría filtrados y paginados.
 *
 * Las fechas llegan como día calendario de Bogotá (UTC-05:00) y se convierten
 * al instante correspondiente, porque `created_at` es TIMESTAMPTZ en UTC: filtrar
 * con la fecha "pelada" dejaría por fuera los movimientos de la tarde/noche.
 */
export async function getTesoreriaAudit(
  filtros: AuditFiltros = {},
  page = 1,
  pageSize = AUDIT_PAGE_SIZE,
): Promise<{ rows: AuditRow[]; total: number }> {
  const admin = createAdminClient();
  let q = admin
    .from("tesoreria_audit_log")
    .select("*", { count: "exact" })
    .order("created_at", { ascending: false });

  if (filtros.desde) q = q.gte("created_at", `${filtros.desde}T00:00:00-05:00`);
  if (filtros.hasta) q = q.lte("created_at", `${filtros.hasta}T23:59:59.999-05:00`);
  if (filtros.accion) q = q.eq("accion", filtros.accion);
  if (filtros.modulo) q = q.eq("modulo", filtros.modulo);
  if (filtros.resultado) q = q.eq("resultado", filtros.resultado);
  if (filtros.usuario) q = q.ilike("user_email", `%${filtros.usuario}%`);
  if (filtros.conductor) {
    const t = filtros.conductor.replace(/[%,()]/g, "");
    q = q.or(`conductor_nombre.ilike.%${t}%,cedula_conductor.ilike.%${t}%`);
  }

  const desde = (Math.max(1, page) - 1) * pageSize;
  const { data, error, count } = await q.range(desde, desde + pageSize - 1);
  if (error) {
    console.error("[tesoreria_audit_log] no se pudo leer la auditoría:", error);
    return { rows: [], total: 0 };
  }
  return { rows: (data ?? []) as AuditRow[], total: count ?? 0 };
}
