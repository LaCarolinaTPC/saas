"use client";

import { useMemo, useState, useTransition } from "react";
import { CalendarClock, Loader2, Lock, LockOpen, RefreshCw, RotateCcw, Save, Search } from "lucide-react";
import { useRouter } from "next/navigation";
import { PageHeader } from "@/components/layout/page-header";
import { Paginador, usePaginacion } from "@/components/shared/paginacion";
import {
  bloquearConductor,
  desbloquearConductor,
  guardarBaseDiaria,
  guardarFechaOperativa,
} from "@/lib/devengados/actions";
import { sincronizarGema, type CorridasGema, type EstadoSyncGema, type SincronizacionGema } from "@/lib/gema/actions";
import { CorridasGemaPanel } from "./corridas-gema";
import { CambiosGemaPanel } from "./cambios-gema";
import { AvisosSincronizacionPanel } from "./avisos-sincronizacion";
import type { AvisosSincronizacion } from "@/lib/sincronizacion/actions";
import type { CambiosCierres } from "@/lib/gema/cambios-cierres-datos";
import { RecargaIngresoTercero } from "./recarga-ingreso-tercero";
import { SincronizacionMgx } from "./sincronizacion-mgx";
import type { FilaMgxCorridas, FilaMgxTablas } from "@/lib/mgx/sync";
import { esBusquedaCodigo } from "@/lib/devengados/buscar";
import type { BloqueoRow, FechaOperativa } from "@/lib/devengados/data";

interface ConductorOption {
  cedula: string;
  nombre: string;
  codigo: string | null;
}

const cop = new Intl.NumberFormat("es-CO", {
  style: "currency",
  currency: "COP",
  maximumFractionDigits: 0,
});

export function ParametrosClient({
  baseDiaria,
  fechaOperativa,
  esAdmin,
  syncGema,
  corridasGema,
  cambiosGema,
  avisosSync,
  bloqueos,
  conductores,
  syncMgx,
  corridasMgx,
}: {
  baseDiaria: number;
  fechaOperativa: FechaOperativa;
  esAdmin: boolean;
  syncGema: EstadoSyncGema[];
  corridasGema: CorridasGema;
  cambiosGema: CambiosCierres;
  avisosSync: AvisosSincronizacion;
  bloqueos: BloqueoRow[];
  conductores: ConductorOption[];
  syncMgx: FilaMgxTablas[];
  corridasMgx: FilaMgxCorridas[];
}) {
  const router = useRouter();
  const [syncPending, setSyncPending] = useState(false);
  const [syncRes, setSyncRes] = useState<SincronizacionGema | null>(null);

  // Bloqueo de conductores (solo administradores, por decisión de validación
  // del 17-jul: no debe estar en la caja).
  const [bloqueoQuery, setBloqueoQuery] = useState("");
  const [bloqueoSel, setBloqueoSel] = useState<ConductorOption | null>(null);
  const [bloqueoMotivo, setBloqueoMotivo] = useState("");
  const [bloqueoMsg, setBloqueoMsg] = useState<{ ok: boolean; texto: string } | null>(null);
  const [bloqueoPending, startBloqueo] = useTransition();
  // Los bloqueos activos se acumulan con el tiempo: se paginan en pantalla.
  const paginaBloqueos = usePaginacion(bloqueos);

  const sugerenciasBloqueo = useMemo(() => {
    const q = bloqueoQuery.toLowerCase().trim();
    if (!q || bloqueoSel) return [];
    return conductores
      .filter((c) =>
        esBusquedaCodigo(q)
          ? c.codigo === q
          : c.nombre.toLowerCase().includes(q) ||
            c.cedula.includes(q) ||
            c.codigo?.toLowerCase().includes(q)
      )
      .slice(0, 8);
  }, [bloqueoQuery, conductores, bloqueoSel]);

  function bloquear() {
    if (!bloqueoSel) return;
    setBloqueoMsg(null);
    startBloqueo(async () => {
      const res = await bloquearConductor(bloqueoSel.cedula, bloqueoMotivo.trim());
      if (res.success) {
        setBloqueoMsg({ ok: true, texto: `${bloqueoSel.nombre} bloqueado para pagos.` });
        setBloqueoSel(null);
        setBloqueoQuery("");
        setBloqueoMotivo("");
        router.refresh();
      } else {
        setBloqueoMsg({ ok: false, texto: res.error ?? "No se pudo bloquear." });
      }
    });
  }

  function desbloquear(b: BloqueoRow) {
    setBloqueoMsg(null);
    startBloqueo(async () => {
      const res = await desbloquearConductor(b.cedula_conductor, null);
      setBloqueoMsg(
        res.success
          ? { ok: true, texto: `Bloqueo retirado a ${b.conductor_nombre ?? b.cedula_conductor}.` }
          : { ok: false, texto: res.error ?? "No se pudo retirar el bloqueo." }
      );
      router.refresh();
    });
  }

  async function sincronizar() {
    setSyncPending(true);
    setSyncRes(null);
    try {
      const res = await sincronizarGema();
      setSyncRes(res);
      router.refresh();
    } catch (e) {
      setSyncRes({ ok: false, error: e instanceof Error ? e.message : String(e) });
    } finally {
      setSyncPending(false);
    }
  }
  const [valor, setValor] = useState(String(baseDiaria));
  const [msg, setMsg] = useState<{ ok: boolean; texto: string } | null>(null);
  const [pending, startTransition] = useTransition();
  const [fecha, setFecha] = useState(fechaOperativa.fecha);
  const [msgFecha, setMsgFecha] = useState<{ ok: boolean; texto: string } | null>(null);
  const [pendingFecha, startTransitionFecha] = useTransition();

  function guardar() {
    setMsg(null);
    startTransition(async () => {
      const res = await guardarBaseDiaria(Number(valor));
      setMsg(
        res.success
          ? { ok: true, texto: "Base diaria actualizada. Se propaga a toda la simulación y al análisis." }
          : { ok: false, texto: res.error ?? "No se pudo guardar." }
      );
    });
  }

  function guardarFecha(nueva: string | null) {
    setMsgFecha(null);
    startTransitionFecha(async () => {
      const res = await guardarFechaOperativa(nueva);
      setMsgFecha(
        res.success
          ? {
              ok: true,
              texto: nueva
                ? `Fecha operativa fijada en ${nueva}. Todo el módulo (caja, entregas y análisis) queda parado en ese día.`
                : "Fecha operativa liberada: el módulo vuelve al día real de Bogotá.",
            }
          : { ok: false, texto: res.error ?? "No se pudo guardar." }
      );
      if (res.success && !nueva) setFecha(fechaOperativa.hoyReal);
    });
  }

  return (
    <div className="min-h-screen bg-[#F8FAFC]">
      <PageHeader titulo="Devengados · Parámetros" />

      <div className="mx-auto max-w-4xl p-6">
        <div className="rounded-xl border border-[#E2E8F0] bg-white p-6">
          <h2 className="text-sm font-semibold text-gray-900">Base diaria</h2>
          <p className="mt-1 text-sm text-gray-500">
            Valor fijo definido por la empresa (vigente: {cop.format(baseDiaria)}). No se
            calcula con el SMMLV ni el auxilio de transporte, y ninguna pantalla lo tiene
            escrito de forma fija: todo el módulo lo lee de aquí.
          </p>
          <div className="mt-4 flex items-end gap-3">
            <div>
              <label className="mb-1 block text-xs font-medium text-gray-600">
                Valor por día (COP)
              </label>
              <input
                type="number"
                min={0}
                step={1000}
                value={valor}
                onChange={(e) => setValor(e.target.value)}
                className="w-48 rounded-lg border border-[#E2E8F0] px-3 py-2 text-sm outline-none focus:border-[#4F46E5]"
              />
            </div>
            <button
              onClick={guardar}
              disabled={pending || Number(valor) <= 0}
              className="inline-flex items-center gap-2 rounded-lg bg-[#4F46E5] px-4 py-2 text-sm font-medium text-white disabled:opacity-40"
            >
              {pending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
              Guardar
            </button>
          </div>
          {msg && (
            <p className={`mt-3 text-sm ${msg.ok ? "text-emerald-700" : "text-red-600"}`}>
              {msg.texto}
            </p>
          )}
        </div>

        <div className="mt-6 rounded-xl border border-[#E2E8F0] bg-white p-6">
          <div className="flex items-center gap-2">
            <CalendarClock className="h-4 w-4 text-gray-400" />
            <h2 className="text-sm font-semibold text-gray-900">Fecha operativa (cierres)</h2>
            {fechaOperativa.esSimulada && (
              <span className="inline-flex items-center rounded-full bg-[#4F46E5] px-2.5 py-0.5 text-xs font-medium text-white">
                Fijada en {fechaOperativa.fecha}
              </span>
            )}
          </div>
          <p className="mt-1 text-sm text-gray-500">
            El módulo opera normalmente con el día real de Bogotá (hoy:{" "}
            {fechaOperativa.hoyReal}). Para cuadrar el cierre de un día anterior, el
            administrador puede parar todo el módulo —caja, entregas y análisis, incluido el
            registro de entregas— en esa fecha. Las entregas registradas quedan con
            esa fecha contable.
          </p>
          {esAdmin ? (
            <>
              <div className="mt-4 flex items-end gap-3">
                <div>
                  <label className="mb-1 block text-xs font-medium text-gray-600">
                    Fecha operativa
                  </label>
                  <input
                    type="date"
                    value={fecha}
                    max={fechaOperativa.hoyReal}
                    onChange={(e) => setFecha(e.target.value)}
                    className="w-48 rounded-lg border border-[#E2E8F0] px-3 py-2 text-sm outline-none focus:border-[#4F46E5]"
                  />
                </div>
                <button
                  onClick={() => guardarFecha(fecha)}
                  disabled={pendingFecha || !fecha}
                  className="inline-flex items-center gap-2 rounded-lg bg-[#4F46E5] px-4 py-2 text-sm font-medium text-white disabled:opacity-40"
                >
                  {pendingFecha ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Save className="h-4 w-4" />
                  )}
                  Fijar fecha
                </button>
                <button
                  onClick={() => guardarFecha(null)}
                  disabled={pendingFecha || !fechaOperativa.esSimulada}
                  className="inline-flex items-center gap-2 rounded-lg border border-[#E2E8F0] px-4 py-2 text-sm font-medium text-gray-700 disabled:opacity-40"
                >
                  <RotateCcw className="h-4 w-4" />
                  Volver al día real
                </button>
              </div>
              {msgFecha && (
                <p className={`mt-3 text-sm ${msgFecha.ok ? "text-emerald-700" : "text-red-600"}`}>
                  {msgFecha.texto}
                </p>
              )}
            </>
          ) : (
            <p className="mt-3 text-sm text-amber-700">
              Solo el administrador puede mover la fecha operativa.
            </p>
          )}
        </div>

        {/* Bloqueo de conductores (solo administradores) */}
        <div className="mt-6 rounded-xl border border-[#E2E8F0] bg-white p-6">
          <div className="flex items-center gap-2">
            <Lock className="h-4 w-4 text-gray-400" />
            <h2 className="text-sm font-semibold text-gray-900">Bloqueo de conductores</h2>
            {bloqueos.length > 0 && (
              <span className="inline-flex items-center rounded-full bg-red-100 px-2.5 py-0.5 text-xs font-medium text-red-700">
                {bloqueos.length} activo{bloqueos.length === 1 ? "" : "s"}
              </span>
            )}
          </div>
          <p className="mt-1 text-sm text-gray-500">
            Un conductor bloqueado no puede recibir pagos en la caja hasta que un administrador
            retire el bloqueo. El cajero ve el motivo al consultarlo.
          </p>

          {esAdmin ? (
            <>
              <div className="mt-4 flex flex-wrap items-end gap-3">
                <div className="relative w-72">
                  <label className="mb-1 block text-xs font-medium text-gray-600">Conductor</label>
                  <div className="relative">
                    <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
                    <input
                      type="text"
                      placeholder="Nombre, cédula o código..."
                      value={bloqueoQuery}
                      onChange={(e) => {
                        setBloqueoQuery(e.target.value);
                        setBloqueoSel(null);
                      }}
                      className="w-full rounded-lg border border-[#E2E8F0] py-2 pl-9 pr-3 text-sm outline-none focus:border-[#4F46E5]"
                    />
                  </div>
                  {sugerenciasBloqueo.length > 0 && (
                    <div className="absolute z-40 mt-1 w-full overflow-hidden rounded-lg border border-[#E2E8F0] bg-white shadow-lg">
                      {sugerenciasBloqueo.map((c) => (
                        <button
                          key={c.cedula}
                          onClick={() => {
                            setBloqueoSel(c);
                            setBloqueoQuery(c.nombre);
                          }}
                          className="flex w-full items-center justify-between px-3 py-2 text-left text-sm hover:bg-[#F8FAFC]"
                        >
                          <span className="font-medium text-gray-900">{c.nombre}</span>
                          <span className="text-xs text-gray-500">CC {c.cedula}</span>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
                <div className="flex-1">
                  <label className="mb-1 block text-xs font-medium text-gray-600">
                    Motivo (obligatorio)
                  </label>
                  <input
                    type="text"
                    value={bloqueoMotivo}
                    onChange={(e) => setBloqueoMotivo(e.target.value)}
                    className="w-full rounded-lg border border-[#E2E8F0] px-3 py-2 text-sm outline-none focus:border-[#4F46E5]"
                  />
                </div>
                <button
                  onClick={bloquear}
                  disabled={bloqueoPending || !bloqueoSel || !bloqueoMotivo.trim()}
                  className="inline-flex items-center gap-2 rounded-lg bg-red-600 px-4 py-2 text-sm font-medium text-white disabled:opacity-40"
                >
                  {bloqueoPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Lock className="h-4 w-4" />}
                  Bloquear
                </button>
              </div>
              {bloqueoMsg && (
                <p className={`mt-3 text-sm ${bloqueoMsg.ok ? "text-emerald-700" : "text-red-600"}`}>
                  {bloqueoMsg.texto}
                </p>
              )}
            </>
          ) : (
            <p className="mt-3 text-sm text-amber-700">
              Solo el administrador puede bloquear o desbloquear conductores.
            </p>
          )}

          {bloqueos.length > 0 && (
            <div className="mt-4 overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="border-b border-[#F1F5F9] text-left uppercase tracking-wide text-gray-500">
                    <th className="py-1.5 pr-3">Conductor</th>
                    <th className="py-1.5 pr-3">Motivo</th>
                    <th className="py-1.5 pr-3">Bloqueado por</th>
                    <th className="py-1.5 pr-3">Fecha</th>
                    {esAdmin && <th className="py-1.5"></th>}
                  </tr>
                </thead>
                <tbody>
                  {paginaBloqueos.filas.map((b) => (
                    <tr key={b.id} className="border-b border-[#F1F5F9]">
                      <td className="py-1.5 pr-3">
                        <span className="font-medium text-gray-800">{b.conductor_nombre ?? "—"}</span>
                        <span className="block text-gray-400">CC {b.cedula_conductor}</span>
                      </td>
                      <td className="py-1.5 pr-3 text-gray-600">{b.motivo}</td>
                      <td className="py-1.5 pr-3 text-gray-600">{b.bloqueado_por_email ?? "—"}</td>
                      <td className="py-1.5 pr-3 text-gray-600">
                        {new Date(b.created_at).toLocaleString("es-CO", {
                          timeZone: "America/Bogota",
                          dateStyle: "short",
                          timeStyle: "short",
                        })}
                      </td>
                      {esAdmin && (
                        <td className="py-1.5 text-right">
                          <button
                            onClick={() => desbloquear(b)}
                            disabled={bloqueoPending}
                            className="inline-flex items-center gap-1 rounded-lg border border-[#E2E8F0] px-2 py-1 font-medium text-gray-600 hover:bg-emerald-50 hover:text-emerald-700 disabled:opacity-50"
                          >
                            <LockOpen className="h-3.5 w-3.5" /> Retirar
                          </button>
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
              <Paginador p={paginaBloqueos} unidad="bloqueos" />
            </div>
          )}
        </div>

        {/* El estado de todas las sincronizaciones y a quién se avisa. */}
        <AvisosSincronizacionPanel datos={avisosSync} />

        {/* Sincronización manual con GEMA (mismo trabajo del cron diario) */}
        <div className="mt-6 rounded-xl border border-[#E2E8F0] bg-white p-6">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <RefreshCw className="h-4 w-4 text-gray-400" />
              <h2 className="text-sm font-semibold text-gray-900">Sincronización con GEMA</h2>
            </div>
            {esAdmin && (
              <button
                onClick={sincronizar}
                disabled={syncPending}
                className="inline-flex items-center gap-2 rounded-lg bg-[#4F46E5] px-4 py-2 text-sm font-medium text-white disabled:opacity-40"
              >
                {syncPending ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <RefreshCw className="h-4 w-4" />
                )}
                {syncPending ? "Sincronizando..." : "Sincronizar ahora"}
              </button>
            )}
          </div>
          <p className="mt-1 text-sm text-gray-500">
            Trae de GEMA los conductores, empleados, propietarios, cierres, viajes y recaudos
            (re-procesa la ventana reciente; los ajustes extemporáneos se actualizan solos).
            Corre automáticamente cada día; usa el botón cuando necesites los datos al momento.
            Puede tardar un par de minutos.
          </p>

          {syncRes && (
            <div
              className={`mt-3 rounded-lg border p-3 text-sm ${
                syncRes.ok
                  ? "border-emerald-200 bg-emerald-50 text-emerald-800"
                  : "border-red-200 bg-red-50 text-red-700"
              }`}
            >
              {syncRes.error ? (
                <>No se pudo sincronizar: {syncRes.error}</>
              ) : (
                <>
                  Sincronización {syncRes.ok ? "completa" : "con errores"} · rango{" "}
                  {syncRes.rango?.from} → {syncRes.rango?.to}
                  <ul className="mt-1 text-xs">
                    {syncRes.results?.map((r) => (
                      <li key={r.dataset}>
                        {r.dataset}: {r.rows.toLocaleString("es-CO")} filas
                        {r.error && <span className="text-red-600"> · {r.error}</span>}
                        {r.aviso && <span className="text-amber-700"> · {r.aviso}</span>}
                      </li>
                    ))}
                  </ul>
                </>
              )}
            </div>
          )}

          {syncGema.length > 0 && (
            <div className="mt-4 overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="border-b border-[#F1F5F9] text-left uppercase tracking-wide text-gray-500">
                    <th className="py-1.5 pr-3">Dataset</th>
                    <th className="py-1.5 pr-3">Sincronizado hasta</th>
                    <th className="py-1.5 pr-3">Última corrida</th>
                    <th className="py-1.5 pr-3 text-right">Filas</th>
                    <th className="py-1.5">Estado</th>
                  </tr>
                </thead>
                <tbody>
                  {syncGema.map((s) => (
                    <tr key={s.dataset} className="border-b border-[#F1F5F9]">
                      <td className="py-1.5 pr-3 font-medium text-gray-700">{s.dataset}</td>
                      <td className="py-1.5 pr-3 text-gray-600">
                        {/* Histórico del GPS: la fecha es desde cuándo hay datos y las filas, el total de la tabla. */}
                        {s.dataset.endsWith("_historico") && s.last_synced_date ? `desde ${s.last_synced_date}` : (s.last_synced_date ?? "—")}
                      </td>
                      <td className="py-1.5 pr-3 text-gray-600">
                        {s.last_run_at
                          ? new Date(s.last_run_at).toLocaleString("es-CO", {
                              timeZone: "America/Bogota",
                              dateStyle: "short",
                              timeStyle: "short",
                            })
                          : "—"}
                      </td>
                      <td className="py-1.5 pr-3 text-right text-gray-600">
                        {(s.rows_synced ?? 0).toLocaleString("es-CO")}
                      </td>
                      <td className="py-1.5">
                        <span
                          className={
                            s.status === "parcial"
                              ? "font-medium text-amber-700"
                              : s.error
                                ? "font-medium text-red-600"
                                : s.status === "ok" || s.status === "idle"
                                  ? "text-emerald-600"
                                  : "text-gray-600"
                          }
                          title={s.error ?? undefined}
                        >
                          {s.status === "parcial" ? "parcial" : s.error ? "error" : (s.status ?? "—")}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <CorridasGemaPanel datos={corridasGema} />
          <CambiosGemaPanel datos={cambiosGema} esAdmin={esAdmin} />
          {esAdmin && <RecargaIngresoTercero />}
          {!esAdmin && (
            <p className="mt-3 text-sm text-amber-700">
              Solo el administrador puede ejecutar la sincronización manual.
            </p>
          )}
        </div>

        {/* MGX: contabilidad, nómina e inventarios. Solo admin: escribe datos de las siete empresas. */}
        {esAdmin && <SincronizacionMgx estado={syncMgx} corridas={corridasMgx} />}
      </div>
    </div>
  );
}
