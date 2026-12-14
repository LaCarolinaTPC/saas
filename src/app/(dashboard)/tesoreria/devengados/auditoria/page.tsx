import Link from "next/link";
import { AUDIT_PAGE_SIZE, getTesoreriaAudit, type AuditFiltros } from "@/lib/devengados/audit";
import { requireTesoreriaSub } from "@/lib/devengados/guard";
import { PageHeader } from "@/components/layout/page-header";
import { colores } from "@/lib/tema-color";

export const dynamic = "force-dynamic";

const cop = new Intl.NumberFormat("es-CO", {
  style: "currency",
  currency: "COP",
  maximumFractionDigits: 0,
});

const ACCION_LABELS: Record<string, { label: string; bg: string; color: string }> = {
  entrega_registrada: { label: "Pago registrado", bg: "#D1FAE5", color: "#059669" },
  segundo_pago_autorizado: { label: "Segundo pago autorizado", bg: "#EEF2FF", color: "#4F46E5" },
  entrega_extemporanea: { label: "Pago de día cerrado", bg: "#FEF3C7", color: "#B45309" },
  // Cambio de la fecha contable de una entrega ya registrada. La columna
  // "Valor ant. → nuevo" muestra de qué día a qué día se movió.
  correccion_fecha: { label: "Corrección de fecha contable", bg: "#F1F5F9", color: "#475569" },
  devolucion: { label: "Devolución", bg: "#FEE2E2", color: "#DC2626" },
  bloqueo_conductor: { label: "Bloqueo de conductor", bg: "#FEE2E2", color: "#B91C1C" },
  desbloqueo_conductor: { label: "Desbloqueo de conductor", bg: "#D1FAE5", color: "#047857" },
  traslado_gema: { label: "Traslado a GEMA", bg: "#DBEAFE", color: "#2563EB" },
  base_diaria: { label: "Cambio base diaria", bg: "#FEF3C7", color: "#D97706" },
  fecha_operativa: { label: "Cambio fecha operativa", bg: "#FEE2E2", color: "#DC2626" },
  login_exitoso: { label: "Inicio de sesión", bg: "#F1F5F9", color: "#475569" },
  login_fallido: { label: "Intento fallido de ingreso", bg: "#FEE2E2", color: "#DC2626" },
  cierre_sesion: { label: "Cierre de sesión", bg: "#F1F5F9", color: "#475569" },
  cambio_password: { label: "Cambio de contraseña", bg: "#FEF3C7", color: "#D97706" },
  usuario_creado: { label: "Usuario creado", bg: "#DBEAFE", color: "#2563EB" },
  usuario_editado: { label: "Usuario editado", bg: "#DBEAFE", color: "#2563EB" },
  cambio_rol: { label: "Cambio de rol", bg: "#FEF3C7", color: "#B45309" },
  cambio_permisos: { label: "Cambio de permisos del rol", bg: "#FEF3C7", color: "#B45309" },
  cambio_permisos_individuales: { label: "Permisos individuales de un usuario", bg: "#FEF3C7", color: "#B45309" },
  rol_creado: { label: "Rol creado", bg: "#FEF3C7", color: "#B45309" },
  rol_editado: { label: "Rol editado", bg: "#FEF3C7", color: "#B45309" },
  rol_eliminado: { label: "Rol eliminado", bg: "#FEE2E2", color: "#DC2626" },
  reporte_generado: { label: "Reporte generado", bg: "#F1F5F9", color: "#64748B" },
  exportacion: { label: "Exportación", bg: "#F1F5F9", color: "#64748B" },
  sincronizacion_gema: { label: "Sincronización GEMA", bg: "#DBEAFE", color: "#2563EB" },
  sincronizacion_mgx: { label: "Sincronización MGX", bg: "#DBEAFE", color: "#2563EB" },
  revision_cambios_gema: { label: "Cambios GEMA revisados", bg: "#FEF3C7", color: "#B45309" },
  sincronizacion_avisos_correos: { label: "Correos de avisos de sincronización", bg: "#DBEAFE", color: "#2563EB" },
  // Matriz de ausentismo (RRHH). "Conductor" muestra al empleado y "Valor" los días perdidos.
  incapacidad_registrada: { label: "Incapacidad registrada", bg: "#D1FAE5", color: "#059669" },
  incapacidad_editada: { label: "Incapacidad editada", bg: "#FEF3C7", color: "#B45309" },
  incapacidad_eliminada: { label: "Incapacidad eliminada", bg: "#FEE2E2", color: "#DC2626" },
  incapacidad_restaurada: { label: "Incapacidad restaurada", bg: "#EEF2FF", color: "#4F46E5" },
  catalogo_ausentismo_creado: { label: "Catálogo de ausentismo: valor creado", bg: "#F1F5F9", color: "#475569" },
  reincidencia_parametros: { label: "Reincidentes: días de descargos y terminación", bg: "#F3E8FF", color: "#5B21B6" },
  // Operativo · exceso de velocidad. "Valor" son las incidencias de la semana.
  velocidad_reportado_rrhh: { label: "Exceso de velocidad: reportado a RRHH", bg: "#FEE2E2", color: "#B91C1C" },
  velocidad_reporte_anulado: { label: "Exceso de velocidad: reporte anulado", bg: "#F1F5F9", color: "#475569" },
  velocidad_parametros: { label: "Exceso de velocidad: parámetros", bg: "#FEF3C7", color: "#B45309" },
  // "Valor" son los puntos que fallaron; el resultado va en "Cambio".
  preoperacional_registrado: { label: "Revisión preoperacional", bg: "#E0F2FE", color: "#0369A1" },
  camaras_revision_registrada: { label: "Revisión de cámara/sensor", bg: "#E0F2FE", color: "#0369A1" },
  camaras_revision_eliminada: { label: "Revisión de cámara eliminada", bg: "#FEE2E2", color: "#B91C1C" },
  // Revisión cartulina y Liquidación de afiliados (Tesorería).
  timbrada_revisada: { label: "Timbrada revisada", bg: "#D1FAE5", color: "#059669" },
  timbrada_revision_quitada: { label: "Revisión de timbrada quitada", bg: "#F1F5F9", color: "#475569" },
  timbrada_dia_cerrado: { label: "Revisión de timbradas: día cerrado", bg: "#DBEAFE", color: "#2563EB" },
  recobro_camaras_visto: { label: "Respuesta de cámaras vista", bg: "#F1F5F9", color: "#475569" },
  // "Valor" es lo cobrado; el estado del cobro va en "Cambio".
  recobro_camaras_cobro: { label: "Recobro de cámaras: cobro de caja", bg: "#FEF3C7", color: "#B45309" },
  recobro_camaras_gestion: { label: "Recobro de cámaras: gestión de seguimiento", bg: "#FFEDD5", color: "#C2410C" },
  recobro_camaras_incobrable: { label: "Recobro de cámaras: incobrable", bg: "#FEE2E2", color: "#B91C1C" },
  recobros_abonos_arranque: { label: "Recobros: solicitudes desde abonos de GEMA", bg: "#EDE9FE", color: "#6D28D9" },
  recobro_subgerencia: { label: "Recobro: decisión de subgerencia", bg: "#EDE9FE", color: "#6D28D9" },
  recobro_correccion: { label: "Recobro: corrección", bg: "#E0E7FF", color: "#4338CA" },
  recobro_liquidacion: { label: "Recobro: liquidación definitiva", bg: "#FAE8FF", color: "#A21CAF" },
  soporte_afiliado_subido: { label: "Soporte de afiliado subido", bg: "#D1FAE5", color: "#059669" },
  soporte_afiliado_anulado: { label: "Soporte de afiliado anulado", bg: "#FEE2E2", color: "#DC2626" },
};

function fechaBogota(iso: string): string {
  return new Date(iso).toLocaleString("es-CO", {
    timeZone: "America/Bogota",
    dateStyle: "short",
    timeStyle: "medium",
  });
}

const MODULOS = ["tesoreria", "liq_afiliados", "seguridad", "sincronizacion", "ausentismo", "operativo", "riesgo", "incapacidades"];

const inputCls =
  "h-9 w-full rounded-lg border border-[#E2E8F0] bg-white px-2 text-sm text-gray-900 outline-none focus:border-[#94A3B8]";
const labelCls = "mb-1 block text-[11px] font-medium uppercase tracking-wide text-gray-500";
/* Encabezado fijo mientras se recorre la tabla; el fondo es obligatorio o las filas
   se transparentan por debajo al hacer scroll. */
const thCls = "sticky top-0 z-10 border-b border-[#E2E8F0] bg-white px-4 py-2";

type Params = AuditFiltros & { page?: string };

export default async function AuditoriaTesoreriaPage({
  searchParams,
}: {
  searchParams: Promise<Params>;
}) {
  await requireTesoreriaSub("auditoria");
  const params = await searchParams;
  const page = Math.max(1, parseInt(params.page ?? "1", 10) || 1);

  const filtros: AuditFiltros = {
    desde: params.desde || undefined,
    hasta: params.hasta || undefined,
    accion: params.accion || undefined,
    modulo: params.modulo || undefined,
    resultado: params.resultado || undefined,
    usuario: params.usuario?.trim() || undefined,
    conductor: params.conductor?.trim() || undefined,
  };
  const hayFiltros = Object.values(filtros).some(Boolean);

  const { rows: filas, total } = await getTesoreriaAudit(filtros, page);
  const totalPaginas = Math.max(1, Math.ceil(total / AUDIT_PAGE_SIZE));

  // Enlace de paginación que conserva los filtros vigentes.
  const linkPagina = (p: number) => {
    const qs = new URLSearchParams();
    for (const [k, v] of Object.entries(filtros)) if (v) qs.set(k, String(v));
    if (p > 1) qs.set("page", String(p));
    const s = qs.toString();
    return s ? `?${s}` : "?";
  };

  return (
    <div className="min-h-screen bg-[#F8FAFC]">
      <PageHeader
        titulo="Tesorería · Auditoría"
        descripcion={
          "Registro inmutable de las transacciones y cambios de parámetros del módulo, de la " +
          "seguridad y de la matriz de ausentismo: quién, qué, cuándo y con qué valores."
        }
      />

      <div className="p-6">
        <form
          method="get"
          className="mb-4 rounded-xl border border-[#E2E8F0] bg-white p-4"
        >
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4 xl:grid-cols-7">
            <div>
              <label className={labelCls} htmlFor="desde">Desde</label>
              <input id="desde" type="date" name="desde" defaultValue={params.desde ?? ""} className={inputCls} />
            </div>
            <div>
              <label className={labelCls} htmlFor="hasta">Hasta</label>
              <input id="hasta" type="date" name="hasta" defaultValue={params.hasta ?? ""} className={inputCls} />
            </div>
            <div>
              <label className={labelCls} htmlFor="accion">Acción</label>
              <select id="accion" name="accion" defaultValue={params.accion ?? ""} className={inputCls}>
                <option value="">Todas</option>
                {Object.entries(ACCION_LABELS).map(([valor, { label }]) => (
                  <option key={valor} value={valor}>{label}</option>
                ))}
              </select>
            </div>
            <div>
              <label className={labelCls} htmlFor="modulo">Módulo</label>
              <select id="modulo" name="modulo" defaultValue={params.modulo ?? ""} className={inputCls}>
                <option value="">Todos</option>
                {MODULOS.map((m) => (
                  <option key={m} value={m}>{m}</option>
                ))}
              </select>
            </div>
            <div>
              <label className={labelCls} htmlFor="resultado">Resultado</label>
              <select id="resultado" name="resultado" defaultValue={params.resultado ?? ""} className={inputCls}>
                <option value="">Todos</option>
                <option value="exitoso">Exitoso</option>
                <option value="fallido">Fallido</option>
              </select>
            </div>
            <div>
              <label className={labelCls} htmlFor="usuario">Usuario</label>
              <input id="usuario" name="usuario" placeholder="correo" defaultValue={params.usuario ?? ""} className={inputCls} />
            </div>
            <div>
              <label className={labelCls} htmlFor="conductor">Conductor</label>
              <input id="conductor" name="conductor" placeholder="nombre o cédula" defaultValue={params.conductor ?? ""} className={inputCls} />
            </div>
          </div>

          <div className="mt-3 flex items-center gap-3">
            <button
              type="submit"
              className="h-9 rounded-lg bg-gray-900 px-4 text-sm font-medium text-white hover:bg-gray-800"
            >
              Filtrar
            </button>
            {hayFiltros && (
              <Link href="?" className="text-sm text-gray-500 underline hover:text-gray-700">
                Limpiar filtros
              </Link>
            )}
            <span className="ml-auto text-xs text-gray-500">
              {total} {total === 1 ? "movimiento" : "movimientos"}
              {totalPaginas > 1 && ` · página ${page} de ${totalPaginas}`}
            </span>
          </div>
        </form>

        <div className="overflow-hidden rounded-xl border border-[#E2E8F0] bg-white">
          {filas.length === 0 ? (
            <p className="p-6 text-sm text-gray-500">
              {hayFiltros
                ? "Ningún movimiento coincide con los filtros aplicados."
                : "Sin movimientos registrados todavía."}
            </p>
          ) : (
            /* El scroll vive en este contenedor (no al final de la página) para que
               la barra horizontal quede siempre a la vista con muchas filas. */
            <div className="max-h-[calc(100vh-19rem)] overflow-auto">
              <table className="w-full min-w-[72rem] text-sm">
                <thead>
                  <tr className="text-left text-xs uppercase tracking-wide text-gray-500">
                    <th className={thCls}>Fecha y hora</th>
                    <th className={thCls}>Usuario / Rol</th>
                    <th className={thCls}>Acción</th>
                    <th className={thCls}>Módulo</th>
                    <th className={thCls}>Resultado</th>
                    <th className={thCls}>Conductor</th>
                    <th className={`${thCls} text-right`}>Valor</th>
                    <th className={thCls}>Valor ant. → nuevo</th>
                    <th className={thCls}>IP / Equipo</th>
                    <th className={thCls}>Detalle</th>
                  </tr>
                </thead>
                <tbody>
                  {filas.map((f) => {
                    const acc = ACCION_LABELS[f.accion] ?? {
                      label: f.accion,
                      bg: "#F1F5F9",
                      color: "#64748B",
                    };
                    return (
                      <tr key={f.id} className="border-b border-[#F1F5F9] align-top">
                        <td className="whitespace-nowrap px-4 py-2 text-gray-600">
                          {fechaBogota(f.created_at)}
                        </td>
                        <td className="max-w-[14rem] truncate px-4 py-2 font-medium text-gray-900" title={f.user_email ?? undefined}>
                          {f.user_email ?? "—"}
                          {f.rol && (
                            <span className="block text-xs font-normal text-gray-400">{f.rol}</span>
                          )}
                        </td>
                        <td className="px-4 py-2">
                          <span
                            className="inline-flex whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium"
                            style={colores({ backgroundColor: acc.bg, color: acc.color })}
                          >
                            {acc.label}
                          </span>
                        </td>
                        <td className="px-4 py-2 text-xs text-gray-500">{f.modulo ?? "tesoreria"}</td>
                        <td className="px-4 py-2">
                          <span
                            className={`text-xs font-medium ${
                              (f.resultado ?? "exitoso") === "exitoso"
                                ? "text-emerald-600"
                                : "text-red-600"
                            }`}
                          >
                            {f.resultado ?? "exitoso"}
                          </span>
                        </td>
                        <td className="px-4 py-2">
                          {f.conductor_nombre ?? f.cedula_conductor ?? "—"}
                          {f.conductor_nombre && f.cedula_conductor && (
                            <span className="block text-xs text-gray-400">
                              CC {f.cedula_conductor}
                            </span>
                          )}
                        </td>
                        <td className="px-4 py-2 text-right font-medium">
                          {f.valor == null
                            ? "—"
                            : f.accion === "preoperacional_registrado"
                              ? `${f.valor} falla${f.valor === 1 ? "" : "s"}`
                            : f.modulo === "ausentismo"
                              ? `${f.valor} día${f.valor === 1 ? "" : "s"}`
                              : f.modulo === "operativo"
                                ? `${f.valor} incidencia${f.valor === 1 ? "" : "s"}`
                                : f.accion === "timbrada_dia_cerrado"
                                  ? `${f.valor} viaje${f.valor === 1 ? "" : "s"}`
                                  : cop.format(f.valor)}
                        </td>
                        <td className="px-4 py-2 text-xs text-gray-500">
                          {f.valor_anterior || f.valor_nuevo
                            ? `${f.valor_anterior ?? "—"} → ${f.valor_nuevo ?? "—"}`
                            : "—"}
                        </td>
                        <td className="px-4 py-2 text-xs text-gray-500">
                          <span className="whitespace-nowrap">{f.ip ?? "—"}</span>
                          {f.equipo && (
                            <span className="block max-w-[10rem] truncate" title={f.equipo}>
                              {f.equipo}
                            </span>
                          )}
                        </td>
                        <td className="px-4 py-2 text-xs text-gray-500">
                          <code
                            className="block max-w-[18rem] truncate"
                            title={JSON.stringify(f.detalle, null, 2)}
                          >
                            {JSON.stringify(f.detalle)}
                          </code>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>

        {totalPaginas > 1 && (
          <div className="mt-4 flex items-center justify-between text-sm">
            {page > 1 ? (
              <Link href={linkPagina(page - 1)} className="rounded-lg border border-[#E2E8F0] bg-white px-3 py-1.5 text-gray-700 hover:bg-gray-50">
                ← Anteriores
              </Link>
            ) : (
              <span />
            )}
            <span className="text-xs text-gray-500">
              Página {page} de {totalPaginas}
            </span>
            {page < totalPaginas ? (
              <Link href={linkPagina(page + 1)} className="rounded-lg border border-[#E2E8F0] bg-white px-3 py-1.5 text-gray-700 hover:bg-gray-50">
                Siguientes →
              </Link>
            ) : (
              <span />
            )}
          </div>
        )}
      </div>
    </div>
  );
}
