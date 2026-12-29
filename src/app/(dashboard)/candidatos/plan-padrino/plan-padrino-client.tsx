"use client";

import { useRef, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { CircleAlert, CircleCheck, CircleX, Plus, Search, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Paginador, usePaginacion } from "@/components/shared/paginacion";
import { formatDateBogota } from "@/lib/utils";
import { PROCESO_ESTADOS } from "@/lib/contratacion/constants";
import { totalesEsquema, LETRAS_ESQUEMA } from "@/lib/padrino/politica";
import { ESTADOS_REFERIDO, SEMAFORO_LABEL, esRegistroTardio, estadoReferido, resumenValidacion } from "@/lib/padrino/reglas";
import type { ParametrosPolitica } from "@/lib/padrino/politica";
import {
  buscarPadrinos, buscarProcesos, prerregistrarReferido, registrarReferido, type PadrinoOpcion, type ProcesoOpcion,
} from "@/lib/padrino/actions";
import type { ApadrinadoPendiente, ReferidoFila, ProcesoResumen } from "@/lib/padrino/datos";
import { Buscador, Elegido, inputCls, useBusqueda } from "./buscadores";
import { PoliticaBorrador, TarjetasEsquemas, VersionesPolitica, type VersionFila } from "./politica-borrador";
import { HistoricoPagos } from "./historico-pagos";
import type { getResumenHistorico } from "@/lib/padrino/datos";
import { colores } from "@/lib/tema-color";


type Fila = ReferidoFila & { proceso: ProcesoResumen | null };

const COP = new Intl.NumberFormat("es-CO", { style: "currency", currency: "COP", maximumFractionDigits: 0 });

export function EstadoBadge({ estado }: { estado: string }) {
  const e = estadoReferido(estado);
  return (
    <span className="inline-flex items-center whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-medium" style={colores({ backgroundColor: e?.bg ?? "#F1F5F9", color: e?.color ?? "#64748B" })}>
      {e?.label ?? estado}
    </span>
  );
}

export function SemaforoResumen({ validacion }: { validacion: Fila["validacion"] }) {
  const r = resumenValidacion(validacion);
  return (
    <span className="inline-flex items-center gap-2 text-xs tabular-nums">
      <span className="inline-flex items-center gap-0.5 text-emerald-600" title="Cumple"><CircleCheck className="h-3.5 w-3.5" />{r.cumple}</span>
      <span className="inline-flex items-center gap-0.5 text-amber-600" title={SEMAFORO_LABEL.revisar}><CircleAlert className="h-3.5 w-3.5" />{r.revisar}</span>
      <span className="inline-flex items-center gap-0.5 text-red-600" title="No cumple"><CircleX className="h-3.5 w-3.5" />{r.noCumple}</span>
    </span>
  );
}

export function PlanPadrinoClient({
  seccion,
  filas,
  error,
  filtros,
  puedeRegistrar,
  politica,
  borrador = null,
  puedeSimular = false,
  puedePublicar = false,
  hoy,
  versiones = [],
  catalogos = { areas: [], cargos: [] },
  historico = null,
  procesoInicial,
  pendientes = [],
}: {
  /** «politica»: esquemas, versiones, borrador e histórico, sin la lista. */
  seccion: "referidos" | "politica";
  /** Los referidos de todos los estados: el estado se filtra aquí, para que los conteos no cambien al filtrar. */
  filas: Fila[];
  error: string | null;
  filtros: { q: string; anulados: boolean };
  puedeRegistrar: boolean;
  politica: { version: string; vigenteDesde: string | null; parametros: ParametrosPolitica } | null;
  /** Versión en borrador: se muestra aparte y no rige hasta publicarla. */
  borrador?: { id: string; version: string; parametros: ParametrosPolitica } | null;
  puedeSimular?: boolean;
  puedePublicar?: boolean;
  hoy: string;
  /** Historial de versiones de la política. */
  versiones?: VersionFila[];
  /** Áreas y cargos para el editor de la política (solo administradores). */
  catalogos?: { areas: string[]; cargos: string[] };
  /** Pagos del plan antes de Gestivo (solo administradores). */
  historico?: Awaited<ReturnType<typeof getResumenHistorico>> | null;
  procesoInicial: ProcesoOpcion | null;
  /** Candidatos en curso que dijeron venir recomendados y todavía no tienen padrino. */
  pendientes?: ApadrinadoPendiente[];
}) {
  const router = useRouter();
  const pathname = usePathname();
  const [registrando, setRegistrando] = useState(Boolean(procesoInicial && puedeRegistrar));
  // Proceso con el que se abre el registro: el del enlace o el apadrinado elegido en la lista.
  const [procesoElegido, setProcesoElegido] = useState<ProcesoOpcion | null>(procesoInicial);
  const [q, setQ] = useState(filtros.q);
  const estado = useSearchParams().get("estado") ?? "todos";
  const visibles = estado === "todos" ? filas : filas.filter((f) => f.estado === estado);
  const pag = usePaginacion(visibles, { reiniciar: `${estado}|${filtros.q}|${filtros.anulados}` });
  const ancla = useRef<HTMLDivElement>(null);

  function direccion(f: typeof filtros & { estado: string }) {
    const p = new URLSearchParams();
    if (f.estado !== "todos") p.set("estado", f.estado);
    if (f.q) p.set("q", f.q);
    if (f.anulados) p.set("anulados", "1");
    return `${pathname}${p.size ? `?${p}` : ""}`;
  }
  const aplicar = (cambio: Partial<typeof filtros>) => router.push(direccion({ ...filtros, estado, ...cambio }));
  // El estado se filtra sin volver al servidor: solo cambia la dirección.
  const elegirEstado = (e: string) => window.history.pushState(null, "", direccion({ ...filtros, estado: e }));

  const conteo = new Map<string, number>();
  for (const f of filas) conteo.set(f.estado, (conteo.get(f.estado) ?? 0) + 1);

  if (seccion === "politica") {
    return (
      <div className="space-y-5 px-4 py-5 sm:px-6">
        {error && <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-600">{error}</p>}
        {politica && (
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            <TarjetasEsquemas parametros={politica.parametros} />
            <p className="text-xs text-gray-400 sm:col-span-2 lg:col-span-3">
              Política {politica.version}
              {politica.vigenteDesde ? `, vigente desde ${formatDateBogota(politica.vigenteDesde)}` : ""}. Montos brutos; el mes de permanencia se cuenta como mes calendario desde la fecha de ingreso.
            </p>
          </div>
        )}

        {borrador && (
          <PoliticaBorrador
            borrador={borrador}
            vigente={politica ? { version: politica.version, vigenteDesde: politica.vigenteDesde, parametros: politica.parametros } : null}
            referidos={filas.filter((f) => !f.anulado_at)}
            hoy={hoy}
            puedeSimular={puedeSimular}
            puedePublicar={puedePublicar}
            catalogos={catalogos}
          />
        )}
        {versiones.length > 0 && <VersionesPolitica versiones={versiones} hoy={hoy} puedeCrear={puedePublicar} />}
        {historico && <HistoricoPagos resumen={historico} />}
      </div>
    );
  }

  return (
    <div className="space-y-4 px-4 py-5 sm:px-6">
      <div className="flex flex-wrap items-center gap-3">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            aplicar({ q: q.trim() });
          }}
          className="relative w-full sm:w-96"
        >
          <Search className="pointer-events-none absolute left-2.5 top-2.5 h-4 w-4 text-gray-400" />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Cédula o nombre del referido o del padrino" className={`${inputCls} w-full pl-8 pr-8`} />
          {(q || filtros.q) && (
            <button
              type="button"
              onClick={() => {
                setQ("");
                if (filtros.q) aplicar({ q: "" });
              }}
              aria-label="Borrar la búsqueda"
              className="absolute right-2 top-2.5 text-gray-400 hover:text-gray-600"
            >
              <X className="h-4 w-4" />
            </button>
          )}
        </form>
        <div className="flex flex-wrap gap-1" role="group" aria-label="Filtrar por estado">
          {[{ value: "todos", label: "Todos", n: filas.length }, ...ESTADOS_REFERIDO.map((e) => ({ value: e.value as string, label: e.label as string, n: conteo.get(e.value) ?? 0 }))]
            .filter((e) => e.value === "todos" || e.n > 0 || e.value === estado)
            .map((e) => (
              <button
                key={e.value}
                type="button"
                onClick={() => elegirEstado(e.value)}
                aria-pressed={estado === e.value}
                className={`inline-flex h-8 items-center gap-1.5 whitespace-nowrap rounded-full border px-3 text-xs font-medium ${
                  estado === e.value ? "border-[#4F46E5] bg-[#EEF2FF] text-[#4338CA]" : "border-[#E2E8F0] bg-white text-gray-600 hover:border-[#4F46E5] hover:text-[#4F46E5]"
                }`}
              >
                {e.label} <span className="tabular-nums opacity-70">{e.n}</span>
              </button>
            ))}
        </div>
        <label className="flex h-9 items-center gap-2 text-xs text-gray-600">
          <input type="checkbox" checked={filtros.anulados} onChange={(e) => aplicar({ anulados: e.target.checked })} className="h-4 w-4 accent-[#4F46E5]" />
          Incluir anulados
        </label>
        {puedeRegistrar && (
          <Button
            onClick={() => {
              setProcesoElegido(null);
              setRegistrando(true);
            }}
            className="ml-auto bg-[#4F46E5] text-white hover:bg-[#4338CA]"
          >
            <Plus className="h-4 w-4" /> Registrar referido
          </Button>
        )}
      </div>

      {error && <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-600">{error}</p>}

      <div className={`grid items-start gap-5 ${pendientes.length ? "min-[1800px]:grid-cols-[minmax(0,1fr)_360px]" : ""}`}>
          {pendientes.length > 0 && (
            <section className="overflow-hidden rounded-xl border border-[#FBCFE8] bg-white min-[1800px]:order-last">
              <div className="border-b border-[#FCE7F3] bg-[#FDF2F8] px-4 py-3">
                <h2 className="text-sm font-semibold text-[#9D174D]">Apadrinados sin padrino ({pendientes.length})</h2>
                <p className="mt-0.5 text-xs text-[#9D174D]/80">
                  Vienen recomendados por alguien de la empresa. Asígneles el padrino: como fecha de registro cuenta el día en que lo dijeron o en que se marcó en Candidatos.
                </p>
              </div>
              <ul className="max-h-72 divide-y divide-[#F1F5F9] overflow-y-auto min-[1800px]:max-h-[calc(100vh-14rem)]">
                {pendientes.map((p) => (
                  <li key={p.procesoId} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 px-4 py-3 text-sm">
                    <div className="min-w-0">
                      <p className="font-medium text-gray-900">{p.nombre || "—"}</p>
                      <p className="text-xs text-gray-500">
                        {p.cedula} · {PROCESO_ESTADOS.find((e) => e.value === p.estado)?.label ?? p.estado}
                      </p>
                      <p className="text-xs text-gray-600">
                        {p.recomendadoPor ? <>Lo recomendó <span className="font-medium">{p.recomendadoPor}</span></> : "No dijo quién lo recomendó"}
                        {p.recomendadoEl ? ` · ${formatDateBogota(p.recomendadoEl)}` : ""}
                      </p>
                      {p.contratadoEl && p.recomendadoEl && p.recomendadoEl > p.contratadoEl && (
                        <p className="text-xs text-amber-700">Se marcó después de contratarlo ({formatDateBogota(p.contratadoEl)}): puede quedar como registro tardío.</p>
                      )}
                    </div>
                    {puedeRegistrar && (
                      <button
                        type="button"
                        onClick={() => {
                          setProcesoElegido({ id: p.procesoId, cedula: p.cedula, nombre: p.nombre, estado: p.estado, fecha_creacion: p.fechaCreacion, vacante: null });
                          setRegistrando(true);
                        }}
                        className="inline-flex h-8 items-center rounded-lg border border-[#E2E8F0] bg-white px-3 text-xs font-medium text-gray-700 hover:border-[#4F46E5] hover:text-[#4F46E5]"
                      >
                        Asignar padrino
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            </section>
          )}
        <div className="min-w-0 space-y-2">
      <section ref={ancla} className="min-w-0 overflow-hidden rounded-xl border border-[#E2E8F0] bg-white">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-[#F1F5F9] text-left text-xs font-medium uppercase tracking-wider text-gray-500">
                <th className="px-3 py-3">Referido</th>
                <th className="px-3 py-3">Padrino</th>
                <th className="px-3 py-3">Proceso</th>
                <th className="px-3 py-3">Esquema</th>
                <th className="px-3 py-3">Requisitos</th>
                <th className="px-3 py-3">Estado</th>
                <th className="px-3 py-3">Ingreso</th>
                <th className="px-3 py-3">Registro</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#F1F5F9]">
              {pag.filas.map((f) => {
                const proc = PROCESO_ESTADOS.find((e) => e.value === f.proceso?.estado);
                return (
                  <tr
                    key={f.id}
                    // Toda la fila abre la ficha (salvo si se está seleccionando texto); el nombre sigue siendo el enlace.
                    onClick={(e) => {
                      if ((e.target as HTMLElement).closest("a, button") || window.getSelection()?.toString()) return;
                      router.push(`/candidatos/plan-padrino/${f.id}`);
                    }}
                    className={`cursor-pointer hover:bg-[#F8FAFC] ${f.anulado_at ? "opacity-60" : ""}`}
                  >
                    <td className="px-3 py-3">
                      <Link href={`/candidatos/plan-padrino/${f.id}`} className="font-medium text-gray-900 hover:text-[#4F46E5]">
                        {f.nombre_referido ?? "—"}
                      </Link>
                      <div className="text-xs text-gray-400">{f.cedula_referido}</div>
                    </td>
                    <td className="px-3 py-3">
                      <div className="text-gray-700">{f.nombre_padrino ?? "—"}</div>
                      <div className="text-xs text-gray-400">
                        {f.cedula_padrino} · {f.padrino_tipo === "conductor" ? "Conductor" : "Empleado"}
                      </div>
                    </td>
                    <td className="px-3 py-3 text-xs text-gray-600">
                      {proc ? (
                        <span className="inline-flex rounded-full px-2 py-0.5 font-medium" style={colores({ backgroundColor: proc.bg, color: proc.color })}>
                          {proc.label}
                        </span>
                      ) : !f.proceso_id ? (
                        <span className="inline-flex rounded-full bg-[#FEF3C7] px-2 py-0.5 font-medium text-[#92400E]" title="Se enlaza solo cuando Selección cree el proceso de contratación con esta cédula">
                          Prerregistro
                        </span>
                      ) : (
                        "—"
                      )}
                      {f.proceso?.vacante && <div className="mt-0.5 text-gray-400">{f.proceso.vacante}</div>}
                      {esRegistroTardio(f.validacion) && <div className="mt-0.5 text-[11px] text-red-600">Registro tardío</div>}
                    </td>
                    <td className="px-3 py-3 text-gray-700">
                      {f.esquema}
                      {f.tipo_ingreso === "reintegro" && <span className="ml-1 text-[11px] text-gray-400">reintegro</span>}
                      {f.sin_bonificacion_motivo && <div className="text-[11px] text-red-600" title={f.sin_bonificacion_motivo}>Sin bonificación</div>}
                      {f.certificado_ruta && !f.certificado_validado_at && <div className="text-[11px] text-amber-600">Certificado por validar</div>}
                    </td>
                    <td className="px-3 py-3"><SemaforoResumen validacion={f.validacion} /></td>
                    <td className="px-3 py-3">
                      <EstadoBadge estado={f.estado} />
                      {f.anulado_at && <div className="mt-0.5 text-[11px] text-red-600">Anulado</div>}
                    </td>
                    <td className="whitespace-nowrap px-3 py-3 text-xs text-gray-600">{f.fecha_ingreso ? formatDateBogota(f.fecha_ingreso) : "—"}</td>
                    <td className="px-3 py-3 text-xs text-gray-500">
                      <div className="whitespace-nowrap">{formatDateBogota(f.created_at)}</div>
                      <div className="truncate" title={f.created_by_email ?? ""}>{f.created_by_email ?? ""}</div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        {visibles.length === 0 ? (
          <p className="py-12 text-center text-sm text-gray-400">
            {filtros.q || estado !== "todos" ? "Ningún referido con estos filtros." : "Todavía no hay referidos registrados."}
          </p>
        ) : (
          <Paginador p={pag} unidad="referidos" ancla={ancla} />
        )}
      </section>
          {politica && (
            <p className="text-xs text-gray-500">
              Política {politica.version}: {LETRAS_ESQUEMA.filter((k) => politica.parametros.esquemas[k]).map((k) => `${k} ${politica.parametros.esquemas[k]!.nombre.toLowerCase()} ${COP.format(totalesEsquema(politica.parametros.esquemas[k]).total)}`).join(" · ")}.
              {borrador && ` Hay un borrador (${borrador.version}) que aún no rige.`}{" "}
              <Link href="/candidatos/plan-padrino?seccion=politica" className="font-medium text-[#4F46E5] hover:underline">Ver la política</Link>
            </p>
          )}
        </div>
      </div>

      {registrando && (
        <RegistroDialog
          key={procesoElegido?.id ?? "nuevo"}
          procesoInicial={procesoElegido}
          pendientes={pendientes}
          onClose={() => setRegistrando(false)}
          onRegistrado={(id) => {
            setRegistrando(false);
            toast.success("Referido registrado. Revise el semáforo de requisitos.");
            router.push(`/candidatos/plan-padrino/${id}`);
          }}
        />
      )}
    </div>
  );
}

function RegistroDialog({
  procesoInicial,
  pendientes,
  onClose,
  onRegistrado,
}: {
  procesoInicial: ProcesoOpcion | null;
  pendientes: ApadrinadoPendiente[];
  onClose: () => void;
  onRegistrado: (id: string) => void;
}) {
  // Prerregistro (antes de la selección) es lo que pide la política v3; desde
  // un proceso existente queda para la transición (y sale como registro tardío).
  const [modo, setModo] = useState<"prerregistro" | "proceso">(procesoInicial ? "proceso" : "prerregistro");
  const [cedula, setCedula] = useState("");
  const [nombre, setNombre] = useState("");
  const [proceso, setProceso] = useState<ProcesoOpcion | null>(procesoInicial);
  const [padrino, setPadrino] = useState<PadrinoOpcion | null>(null);
  const [qProceso, setQProceso] = useState("");
  const [qPadrino, setQPadrino] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [guardando, setGuardando] = useState(false);
  const procesos = useBusqueda(buscarProcesos, qProceso);
  const padrinos = useBusqueda(buscarPadrinos, qPadrino);

  // El candidato elegido dijo que venía recomendado: se muestra a quién nombró.
  const apadrinado = proceso ? pendientes.find((p) => p.procesoId === proceso.id) ?? null : null;
  const listo = Boolean(padrino) && (modo === "proceso" ? Boolean(proceso) : cedula.replace(/\D/g, "").length >= 5 && nombre.trim().length >= 5);

  async function registrar() {
    if (!padrino || !listo) return;
    setGuardando(true);
    setError(null);
    const r =
      modo === "proceso"
        ? await registrarReferido({ procesoId: proceso!.id, cedulaPadrino: padrino.cedula })
        : await prerregistrarReferido({ cedula, nombre, cedulaPadrino: padrino.cedula });
    setGuardando(false);
    if (r.ok) onRegistrado(r.id);
    else setError(r.error);
  }

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/50 p-4 sm:p-8" onClick={() => !guardando && onClose()}>
      <div className="w-full max-w-xl rounded-xl bg-white p-6 shadow-xl" onClick={(e) => e.stopPropagation()}>
        <div className="mb-4 flex items-center justify-between">
          <h3 className="text-lg font-semibold text-gray-900">Registrar referido</h3>
          <button onClick={onClose} disabled={guardando} className="text-gray-400 hover:text-gray-600">
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="space-y-5">
          <div className="flex flex-wrap gap-4 text-sm">
            <label className="flex items-center gap-1.5 text-gray-700">
              <input type="radio" checked={modo === "prerregistro"} onChange={() => setModo("prerregistro")} className="accent-[#4F46E5]" />
              Antes de la selección (prerregistro)
            </label>
            <label className="flex items-center gap-1.5 text-gray-700">
              <input type="radio" checked={modo === "proceso"} onChange={() => setModo("proceso")} className="accent-[#4F46E5]" />
              Desde un proceso existente
            </label>
          </div>
          {modo === "prerregistro" ? (
          <div>
            <p className="mb-1 text-xs font-medium text-gray-600">1. Candidato (hoja de vida que entrega el padrino en el formato oficial)</p>
            <div className="grid gap-2 sm:grid-cols-[1fr_2fr]">
              <input value={cedula} onChange={(e) => setCedula(e.target.value)} inputMode="numeric" placeholder="Cédula" className={`${inputCls} w-full`} />
              <input value={nombre} onChange={(e) => setNombre(e.target.value)} placeholder="Nombre completo" className={`${inputCls} w-full`} />
            </div>
            <p className="mt-1 text-[11px] text-gray-400">Cuando Selección cree el proceso de contratación con esta cédula, el registro se enlaza solo y se validan los requisitos.</p>
          </div>
          ) : (
          <div>
            <p className="mb-1 text-xs font-medium text-gray-600">1. Referido (proceso de contratación)</p>
            {proceso ? (
              <Elegido
                titulo={proceso.nombre}
                detalle={`${proceso.cedula} · ${PROCESO_ESTADOS.find((e) => e.value === proceso.estado)?.label ?? proceso.estado}${proceso.vacante ? ` · ${proceso.vacante}` : ""} · creado ${formatDateBogota(proceso.fecha_creacion)}`}
                onCambiar={() => setProceso(null)}
              />
            ) : (
              <Buscador
                valor={qProceso}
                onValor={setQProceso}
                placeholder="Cédula o nombre del candidato"
                items={procesos}
                vacio="Ningún proceso de contratación con ese dato. Créelo primero en Candidatos → Procesos."
                render={(p) => ({ key: p.id, titulo: p.nombre, detalle: `${p.cedula} · ${PROCESO_ESTADOS.find((e) => e.value === p.estado)?.label ?? p.estado}${p.vacante ? ` · ${p.vacante}` : ""} · ${formatDateBogota(p.fecha_creacion)}` })}
                onElegir={setProceso}
              />
            )}
            {apadrinado ? (
              <p className="mt-1 text-[11px] text-[#9D174D]">
                Quedó marcado como recomendado{apadrinado.recomendadoPor ? ` por ${apadrinado.recomendadoPor}` : ""}
                {apadrinado.recomendadoEl ? ` el ${formatDateBogota(apadrinado.recomendadoEl)}` : ""}: ese día cuenta como fecha de registro (R13).
              </p>
            ) : (
              <p className="mt-1 text-[11px] text-amber-700">Si ya lo contrataron, puede quedar como registro tardío (R13): la fecha de registro es la de hoy.</p>
            )}
          </div>
          )}

          <div>
            <p className="mb-1 text-xs font-medium text-gray-600">2. Padrino</p>
            {padrino ? (
              <Elegido titulo={padrino.nombre} detalle={`${padrino.cedula} · ${padrino.tipo === "conductor" ? "Conductor" : "Empleado"}${padrino.detalle ? ` · ${padrino.detalle}` : ""}`} onCambiar={() => setPadrino(null)} />
            ) : (
              <Buscador
                valor={qPadrino}
                onValor={setQPadrino}
                placeholder="Cédula, nombre o código del conductor"
                items={padrinos}
                vacio="Ningún conductor activo ni empleado autorizado con ese dato."
                render={(p) => ({ key: `${p.tipo}-${p.cedula}`, titulo: p.nombre, detalle: `${p.cedula} · ${p.tipo === "conductor" ? "Conductor" : "Empleado"}${p.detalle ? ` · ${p.detalle}` : ""}` })}
                onElegir={setPadrino}
              />
            )}
          </div>

          <p className="rounded-lg bg-[#F8FAFC] px-3 py-2 text-xs text-gray-500">
            Al registrar, Gestivo valida los requisitos del padrino y del referido que pide la política vigente y guarda el resultado. El esquema arranca en B (o en C si es un reintegro que cumple las reglas); pasa a A cuando se adjunte el certificado de experiencia y la coordinadora lo valide. Al contratar se aplica la versión vigente en la fecha de ingreso.
          </p>
        </div>

        {error && <p className="mt-4 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-600">{error}</p>}

        <div className="mt-6 flex justify-end gap-2">
          <Button variant="outline" onClick={onClose} disabled={guardando}>Cancelar</Button>
          <Button onClick={registrar} disabled={guardando || !listo} className="bg-[#4F46E5] text-white hover:bg-[#4338CA]">
            {guardando ? "Validando…" : modo === "prerregistro" ? "Prerregistrar" : "Registrar y validar"}
          </Button>
        </div>
      </div>
    </div>
  );
}
