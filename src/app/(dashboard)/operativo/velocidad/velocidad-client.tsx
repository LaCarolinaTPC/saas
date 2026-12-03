"use client";

import { useMemo, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import {
  ChevronDown, ChevronLeft, ChevronRight, ClipboardList, Download, FileSpreadsheet, Grid3x3, Loader2, MapPin,
  Rows3, Search, Send, Settings2, TriangleAlert, Undo2, X, Check,
} from "lucide-react";
import { toast } from "sonner";
import type { FormatoExport } from "@/lib/exportar/formatos";
import {
  FECHA_RE, NIVEL_VELOCIDAD_COLOR, NIVEL_VELOCIDAD_LABEL, agruparPorConductorSemana, consolidarPorConductor, ddmm,
  duracionMinutos, enlaceMapa, horaDe, limitesDelMes, mesCompleto, mesDe, mesLabel, mesVecino, nivelVelocidad, rangoLabel,
  reglaTexto, resumirSemanas, totalesConsolidado,
  type ConductorConsolidado, type ConductorSemana, type Incidencia, type ParametrosVelocidad, type ReporteRrhh, type Semana,
} from "@/lib/operativo/velocidad-reglas";
import { exportarInformeVelocidad, type VistaVelocidad } from "@/lib/operativo/velocidad-export";
import { actualizarParametrosVelocidad, anularReporteVelocidad, marcarReporteVelocidad } from "./actions";
import { Paginador, usePaginacion } from "@/components/shared/paginacion";
import { colores } from "@/lib/tema-color";

const inputCls =
  "h-9 rounded-lg border border-[#E2E8F0] bg-white px-2 text-sm text-gray-700 outline-none focus:border-[#4F46E5] disabled:bg-[#F8FAFC] disabled:text-gray-500";
const labelCls = "mb-1 block text-xs font-medium text-gray-600";

/** El buscador aplica a nombre, cédula, código o bus, en las dos vistas. */
function coincide(q: string, x: { nombre: string; cedula: string; codigo: string | null; vehiculos: string[] }): boolean {
  if (!q) return true;
  return (
    x.nombre.toLowerCase().includes(q) ||
    x.cedula.includes(q) ||
    (x.codigo ?? "").toLowerCase().includes(q) ||
    x.vehiculos.some((v) => v.toLowerCase().includes(q))
  );
}
const btnCls = "inline-flex h-9 items-center gap-1.5 rounded-lg border px-3 text-sm font-medium disabled:opacity-50";

export function VelocidadClient({
  hoy, desde, hasta, consulta, mesActual, semanas, avisoRango, parametros, incidencias, reportes, rangoDatos,
  soloReportablesInicial, queryInicial, semanaInicial, vistaInicial, puedeEditar, error,
}: {
  hoy: string;
  /** Periodo pedido (fechas inclusivas), ya validado por el servidor. */
  desde: string;
  hasta: string;
  /** Fechas realmente consultadas: semanas completas de lunes a domingo, sin pasar de hoy. */
  consulta: { desde: string; hasta: string };
  mesActual: string;
  semanas: Semana[];
  avisoRango: string | null;
  parametros: ParametrosVelocidad;
  incidencias: Incidencia[];
  reportes: ReporteRrhh[];
  rangoDatos: { desde: string | null; hasta: string | null };
  soloReportablesInicial: boolean;
  queryInicial: string;
  semanaInicial: number | null;
  vistaInicial: VistaVelocidad;
  puedeEditar: boolean;
  error: string | null;
}) {
  const router = useRouter();
  const [vista, setVista] = useState<VistaVelocidad>(vistaInicial);
  const [soloReportables, setSoloReportables] = useState(soloReportablesInicial);
  const [query, setQuery] = useState(queryInicial);
  const [semanaSel, setSemanaSel] = useState<number | null>(semanaInicial);
  const [verParametros, setVerParametros] = useState(false);
  const [verSinConductor, setVerSinConductor] = useState(false);
  const [exportando, setExportando] = useState<FormatoExport | null>(null);
  // Fechas que el usuario está editando; se aplican con el botón o con Enter.
  const [desdeEdit, setDesdeEdit] = useState(desde);
  const [hastaEdit, setHastaEdit] = useState(hasta);
  const mes = mesCompleto(desde, hasta, hoy);
  const mesNav = mesDe(hasta);
  const periodoTexto = mes ? mesLabel(mes) : rangoLabel(desde, hasta);
  const rangoEditado = desdeEdit !== desde || hastaEdit !== hasta;
  const rangoValido = FECHA_RE.test(desdeEdit) && FECHA_RE.test(hastaEdit) && desdeEdit <= hastaEdit;

  const grupos = useMemo(
    () => agruparPorConductorSemana(incidencias, semanas, reportes, parametros.minimoIncidencias),
    [incidencias, semanas, reportes, parametros.minimoIncidencias]
  );
  const resumen = useMemo(() => resumirSemanas(semanas, grupos, incidencias), [semanas, grupos, incidencias]);
  const sinConductor = useMemo(
    () => incidencias.filter((i) => !i.cedula).sort((a, b) => a.inicio.localeCompare(b.inicio)),
    [incidencias]
  );

  const q = query.trim().toLowerCase();
  const consolidado = useMemo(() => consolidarPorConductor(grupos), [grupos]);
  const consolidadoVisible = useMemo(
    () =>
      consolidado.filter((f) => {
        if (soloReportables && f.semanasReportables === 0) return false;
        return coincide(q, f);
      }),
    [consolidado, soloReportables, q]
  );
  const totales = useMemo(() => totalesConsolidado(consolidadoVisible, semanas), [consolidadoVisible, semanas]);
  const visibles = useMemo(
    () =>
      grupos.filter((g) => {
        if (soloReportables && !g.reportable) return false;
        if (semanaSel != null && g.semana.numero !== semanaSel) return false;
        return coincide(q, g);
      }),
    [grupos, soloReportables, semanaSel, q]
  );

  /** Cambia el periodo consultado; queda en la URL para compartirlo y para que el informe salga igual. */
  function irAPeriodo(d: string, h: string) {
    const sp = new URLSearchParams();
    sp.set("desde", d);
    sp.set("hasta", h);
    if (!soloReportables) sp.set("todos", "1");
    if (query.trim()) sp.set("q", query.trim());
    if (vista === "consolidado") sp.set("vista", "consolidado");
    router.push(`/operativo/velocidad?${sp.toString()}`);
  }

  /** Cambia la vista y la deja en la URL sin recargar los datos. */
  function cambiarVista(v: VistaVelocidad) {
    setVista(v);
    const sp = new URLSearchParams(window.location.search);
    if (v === "consolidado") sp.set("vista", "consolidado");
    else sp.delete("vista");
    window.history.replaceState(null, "", `/operativo/velocidad?${sp.toString()}`);
  }

  /** Desde una celda del consolidado al detalle de ese conductor en esa semana. */
  function irAlDetalle(cedula: string, semana: number) {
    setQuery(cedula);
    setSemanaSel(semana);
    setSoloReportables(false);
    cambiarVista("semanas");
  }

  function irAMes(m: string) {
    const l = limitesDelMes(m);
    irAPeriodo(l.desde, l.hasta > hoy ? hoy : l.hasta);
  }

  function aplicarRango() {
    if (!rangoValido) {
      toast.error("Revisa las fechas: la fecha final no puede ser anterior a la inicial.");
      return;
    }
    irAPeriodo(desdeEdit, hastaEdit > hoy ? hoy : hastaEdit);
  }

  async function exportar(formato: FormatoExport) {
    setExportando(formato);
    try {
      await exportarInformeVelocidad({
        formato, vista, desde, hasta, consulta, hoy, semanas, resumen, grupos: visibles, consolidado: consolidadoVisible,
        sinConductor, parametros, soloReportables, query: query.trim(),
      });
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "No se pudo generar el informe");
    } finally {
      setExportando(null);
    }
  }

  const totalReportables = grupos.filter((g) => g.reportable).length;
  const totalReportados = grupos.filter((g) => g.reportable && g.reporte).length;
  const datosParciales = rangoDatos.desde && rangoDatos.desde > consulta.desde;

  return (
    <div className="space-y-4 p-6">
      {/* Mes, filtros y exportación */}
      <div className="flex flex-wrap items-end gap-3 rounded-xl border border-[#E2E8F0] bg-white p-4">
        <div>
          <span className={labelCls}>Periodo · desde</span>
          <input
            type="date"
            value={desdeEdit}
            max={hastaEdit || hoy}
            onChange={(e) => setDesdeEdit(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && aplicarRango()}
            className={`${inputCls} w-40`}
          />
        </div>
        <div>
          <span className={labelCls}>hasta</span>
          <input
            type="date"
            value={hastaEdit}
            min={desdeEdit || undefined}
            max={hoy}
            onChange={(e) => setHastaEdit(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && aplicarRango()}
            className={`${inputCls} w-40`}
          />
        </div>
        <button
          onClick={aplicarRango}
          disabled={!rangoEditado}
          title="Consultar el periodo indicado; el informe sale con estas mismas fechas"
          className={`${btnCls} ${rangoEditado ? "border-transparent bg-[#4F46E5] text-white hover:bg-[#4338CA]" : "border-[#E2E8F0] bg-white text-gray-500"}`}
        >
          <Check className="h-4 w-4" /> Aplicar
        </button>
        <div>
          <span className={labelCls}>Mes completo</span>
          <div className="flex items-center gap-1">
            <button onClick={() => irAMes(mesVecino(mesNav, -1))} title="Mes anterior" className={`${btnCls} border-[#E2E8F0] px-2 text-gray-600 hover:bg-[#F8FAFC]`}>
              <ChevronLeft className="h-4 w-4" />
            </button>
            <input
              type="month"
              value={mes ?? mesNav}
              max={mesActual}
              onChange={(e) => e.target.value && irAMes(e.target.value)}
              title={mes ? "Mes consultado" : "El periodo actual no es un mes completo; elige uno para volver a la vista mensual"}
              className={`${inputCls} w-40 ${mes ? "" : "text-gray-400"}`}
            />
            <button
              onClick={() => irAMes(mesVecino(mesNav, 1))}
              disabled={mesNav >= mesActual}
              title="Mes siguiente"
              className={`${btnCls} border-[#E2E8F0] px-2 text-gray-600 hover:bg-[#F8FAFC]`}
            >
              <ChevronRight className="h-4 w-4" />
            </button>
          </div>
        </div>
        <div>
          <span className={labelCls}>Vista</span>
          <div className="inline-flex h-9 overflow-hidden rounded-lg border border-[#E2E8F0] bg-white text-sm">
            {(
              [
                { v: "semanas" as const, l: "Por semana", I: Rows3, t: "Una sección por semana con sus conductores; aquí se marca el reporte a RRHH" },
                { v: "consolidado" as const, l: "Consolidado", I: Grid3x3, t: "Una fila por conductor y una columna por semana" },
              ]
            ).map(({ v, l, I, t }) => (
              <button
                key={v}
                type="button"
                onClick={() => cambiarVista(v)}
                title={t}
                className={`inline-flex items-center gap-1.5 px-3 font-medium ${vista === v ? "bg-[#4F46E5] text-white" : "text-gray-700 hover:bg-[#F8FAFC]"}`}
              >
                <I className="h-4 w-4" /> {l}
              </button>
            ))}
          </div>
        </div>
        <label className="flex h-9 items-center gap-2 text-sm text-gray-700">
          <input type="checkbox" checked={soloReportables} onChange={(e) => setSoloReportables(e.target.checked)} />
          Solo reportables ({parametros.minimoIncidencias}+ incidencias en la semana)
        </label>
        <div>
          <span className={labelCls}>Conductor o vehículo</span>
          <div className="relative">
            <Search className="absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Nombre, cédula, código o bus"
              className={`${inputCls} w-56 pl-8`}
            />
          </div>
        </div>
        <div className="ml-auto flex items-center gap-2">
          <span className="text-xs font-medium text-gray-600">Informe</span>
          {(
            [
              { f: "pdf" as const, l: "PDF", I: Download },
              { f: "xlsx" as const, l: "Excel", I: FileSpreadsheet },
              { f: "csv" as const, l: "CSV", I: ClipboardList },
            ]
          ).map(({ f, l, I }) => (
            <button
              key={f}
              onClick={() => exportar(f)}
              disabled={exportando !== null || !!error}
              title={`Descargar el informe en ${l} del periodo consultado (${periodoTexto}) con lo que se ve en pantalla`}
              className={`${btnCls} border-[#E2E8F0] bg-white text-gray-700 hover:bg-[#F8FAFC]`}
            >
              {exportando === f ? <Loader2 className="h-4 w-4 animate-spin" /> : <I className="h-4 w-4" />}
              {l}
            </button>
          ))}
          <button
            onClick={() => setVerParametros((v) => !v)}
            title="Umbral, mínimo de incidencias y minutos de agrupación"
            className={`${btnCls} ${verParametros ? "border-[#4F46E5] bg-[#EEF2FF] text-[#4F46E5]" : "border-[#E2E8F0] bg-white text-gray-700 hover:bg-[#F8FAFC]"}`}
          >
            <Settings2 className="h-4 w-4" /> Parámetros
          </button>
        </div>
      </div>

      {verParametros && (
        <Parametros parametros={parametros} puedeEditar={puedeEditar} onDone={() => { setVerParametros(false); router.refresh(); }} />
      )}

      {error && (
        <p className="flex items-start gap-2 rounded-lg border border-[#FECACA] bg-[#FEF2F2] px-3 py-2 text-sm text-[#B91C1C]">
          <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" />
          No se pudieron calcular las incidencias. Si la migración de exceso de velocidad no se ha aplicado, ese es el motivo. Detalle: {error}
        </p>
      )}

      {avisoRango && (
        <p className="flex items-start gap-2 rounded-lg border border-[#FDE68A] bg-[#FFFBEB] px-3 py-2 text-xs text-[#92400E]">
          <TriangleAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          {avisoRango}
        </p>
      )}

      {!error && datosParciales && (
        <p className="flex items-start gap-2 rounded-lg border border-[#FDE68A] bg-[#FFFBEB] px-3 py-2 text-xs text-[#92400E]">
          <TriangleAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          Los eventos de velocidad de GEMA están disponibles desde el {rangoDatos.desde}. Los días anteriores del periodo salen vacíos por falta de datos, no porque no hubiera excesos.
        </p>
      )}

      {/* Semanas */}
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-5">
        {resumen.map((r) => {
          const activa = semanaSel === r.semana.numero;
          const grave = r.reportables - r.reportados > 0;
          return (
            <button
              key={r.semana.numero}
              type="button"
              onClick={() => setSemanaSel(activa ? null : r.semana.numero)}
              className={`rounded-xl border bg-white p-3 text-left transition hover:bg-[#F8FAFC] ${activa ? "border-[#4F46E5] ring-2 ring-[#4F46E5]" : "border-[#E2E8F0]"}`}
            >
              <p className="text-xs font-medium text-gray-500">{r.semana.label}</p>
              <p className="mt-1 text-2xl font-bold text-gray-900">
                {r.reportables}
                <span className="ml-1 text-xs font-normal text-gray-500">reportable{r.reportables === 1 ? "" : "s"}</span>
              </p>
              <p className="text-[11px] text-gray-500">
                {r.conductores} conductor{r.conductores === 1 ? "" : "es"} · {r.incidencias} incidencia{r.incidencias === 1 ? "" : "s"}
                {r.sinConductor > 0 ? ` · ${r.sinConductor} sin conductor` : ""}
              </p>
              <p className={`mt-1 text-[11px] font-medium ${grave ? "text-[#B91C1C]" : r.reportables > 0 ? "text-[#065F46]" : "text-gray-400"}`}>
                {r.reportables === 0
                  ? "Nadie alcanza el mínimo"
                  : grave
                    ? `${r.reportables - r.reportados} pendiente${r.reportables - r.reportados === 1 ? "" : "s"} de reportar a RRHH`
                    : "Todos reportados a RRHH"}
              </p>
            </button>
          );
        })}
      </div>

      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-gray-600">
        <span>Periodo: <strong>{periodoTexto}</strong></span>
        <span title="Las semanas son de lunes a domingo completas; por eso la consulta puede empezar antes o terminar después del periodo pedido">
          {semanas.length} semana{semanas.length === 1 ? "" : "s"} completa{semanas.length === 1 ? "" : "s"} del {ddmm(consulta.desde)} al {ddmm(consulta.hasta)}
        </span>
        <span><strong>{incidencias.length}</strong> incidencias en esas semanas</span>
        <span><strong>{grupos.length}</strong> conductor-semana con exceso</span>
        <span className={totalReportables - totalReportados > 0 ? "text-[#B91C1C]" : ""}>
          <strong>{totalReportables}</strong> reportables · <strong>{totalReportados}</strong> reportados
        </span>
        {semanaSel != null && (
          <button onClick={() => setSemanaSel(null)} className="inline-flex items-center gap-1 text-[#4F46E5] underline">
            <X className="h-3 w-3" /> quitar filtro de semana
          </button>
        )}
      </div>

      {vista === "consolidado" && (
        <TablaConsolidado
          filas={consolidadoVisible}
          semanas={semanas}
          totales={totales}
          semanaSel={semanaSel}
          minimo={parametros.minimoIncidencias}
          sinConductor={sinConductor.length}
          clave={`${soloReportables}|${q}`}
          vacio={
            error
              ? "Sin datos."
              : soloReportables
                ? `Ningún conductor alcanza ${parametros.minimoIncidencias} incidencias en alguna semana${q ? ` con "${query}"` : ""}. Quita "Solo reportables" para ver a todos los que tuvieron exceso.`
                : "Sin incidencias con esos filtros."
          }
          onCelda={irAlDetalle}
        />
      )}

      {vista === "semanas" && <TablaConductores
        filas={visibles}
        semanas={semanas}
        hoy={hoy}
        puedeEditar={puedeEditar}
        clave={`${soloReportables}|${semanaSel ?? ""}|${q}`}
        vacio={
          error
            ? "Sin datos."
            : soloReportables
              ? `Ningún conductor alcanza ${parametros.minimoIncidencias} incidencias${semanaSel != null ? " en esa semana" : ""}${q ? ` con "${query}"` : ""}. Quita "Solo reportables" para ver a todos los que tuvieron exceso.`
              : "Sin incidencias con esos filtros."
        }
        onCambio={() => router.refresh()}
      />}

      {/* Sin conductor */}
      {sinConductor.length > 0 && (
        <div className="rounded-xl border border-[#E2E8F0] bg-white">
          <button
            type="button"
            onClick={() => setVerSinConductor((v) => !v)}
            className="flex w-full items-center justify-between px-4 py-3 text-left"
          >
            <span className="text-sm font-semibold text-gray-900">
              Incidencias sin conductor asignado <span className="ml-1 rounded-full bg-[#F1F5F9] px-2 py-0.5 text-xs font-medium text-gray-600">{sinConductor.length}</span>
            </span>
            <span className="flex items-center gap-2 text-xs text-gray-500">
              Ningún viaje despachado cubre la hora: revisar por vehículo
              <ChevronDown className={`h-4 w-4 transition ${verSinConductor ? "rotate-180" : ""}`} />
            </span>
          </button>
          {verSinConductor && <ListaIncidencias incidencias={sinConductor} conConductor={false} />}
        </div>
      )}

      <div className="rounded-xl border border-[#E2E8F0] bg-white p-4 text-[11px] text-gray-500">
        <p className="mb-1 font-semibold text-gray-700">Reglas aplicadas</p>
        <ul className="list-disc space-y-0.5 pl-4">
          {reglaTexto(parametros).map((t) => <li key={t}>{t}</li>)}
        </ul>
      </div>
    </div>
  );
}

// ── Parámetros ───────────────────────────────────────────────────────────────

function Parametros({ parametros, puedeEditar, onDone }: {
  parametros: ParametrosVelocidad;
  puedeEditar: boolean;
  onDone: () => void;
}) {
  const [umbral, setUmbral] = useState(String(parametros.umbralKmh));
  const [minimo, setMinimo] = useState(String(parametros.minimoIncidencias));
  const [minutos, setMinutos] = useState(String(parametros.minutosAgrupacion));
  const [pending, start] = useTransition();

  function guardar() {
    start(async () => {
      const res = await actualizarParametrosVelocidad({
        umbralKmh: Number(umbral), minimoIncidencias: Number(minimo), minutosAgrupacion: Number(minutos),
      });
      if (res.success) {
        toast.success("Parámetros guardados. Las incidencias se recalculan con la nueva regla.");
        onDone();
      } else {
        toast.error(res.error ?? "No se pudieron guardar");
      }
    });
  }

  return (
    <div className="flex flex-wrap items-end gap-3 rounded-xl border border-[#C7D2FE] bg-[#EEF2FF]/50 p-4">
      <div>
        <label className={labelCls}>Umbral (km/h, igual o mayor)</label>
        <input type="number" min={50} max={150} step={1} value={umbral} disabled={!puedeEditar} onChange={(e) => setUmbral(e.target.value)} className={`${inputCls} w-28`} />
      </div>
      <div>
        <label className={labelCls}>Incidencias por semana para reportar</label>
        <input type="number" min={1} max={100} value={minimo} disabled={!puedeEditar} onChange={(e) => setMinimo(e.target.value)} className={`${inputCls} w-28`} />
      </div>
      <div>
        <label className={labelCls}>Minutos que separan dos incidencias</label>
        <input type="number" min={1} max={120} value={minutos} disabled={!puedeEditar} onChange={(e) => setMinutos(e.target.value)} className={`${inputCls} w-28`} />
      </div>
      {puedeEditar && (
        <button onClick={guardar} disabled={pending} className={`${btnCls} border-transparent bg-[#4F46E5] text-white hover:bg-[#4338CA]`}>
          {pending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" />} Guardar
        </button>
      )}
      <p className="basis-full text-[11px] text-gray-500">
        GEMA solo entrega eventos desde 50 km/h, así que el umbral no puede bajar de ahí. Cambiar los parámetros queda en la auditoría.
        {parametros.updatedByEmail ? ` Última modificación: ${parametros.updatedByEmail}.` : ""}
      </p>
    </div>
  );
}

// ── Consolidado: conductor × semana ──────────────────────────────────────────

function TablaConsolidado({ filas, semanas, totales, semanaSel, minimo, sinConductor, clave, vacio, onCelda }: {
  filas: ConductorConsolidado[];
  semanas: Semana[];
  totales: ReturnType<typeof totalesConsolidado>;
  semanaSel: number | null;
  minimo: number;
  sinConductor: number;
  /** Filtros vigentes: al cambiar, la tabla vuelve a la primera página. */
  clave: string;
  vacio: string;
  onCelda: (cedula: string, semana: number) => void;
}) {
  // Se paginan los conductores; los totales del pie siguen sobre la lista completa.
  const pagina = usePaginacion(filas, { reiniciar: clave });
  const ancla = useRef<HTMLDivElement>(null);
  const th = "px-2 py-2 text-[11px] font-medium uppercase tracking-wide text-gray-500";
  const td = "px-2 py-1.5 text-xs text-gray-600";
  const colSel = (n: number) => (semanaSel === n ? "bg-[#EEF2FF]" : "");
  const totalIncidencias = filas.reduce((a, f) => a + f.total, 0);
  return (
    <div ref={ancla} className="rounded-xl border border-[#E2E8F0] bg-white">
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-[#F1F5F9]">
              <th className={`${th} sticky left-0 z-10 min-w-[200px] bg-white text-left`}>Conductor</th>
              <th className={`${th} text-left`}>Cédula</th>
              <th className={`${th} text-left`}>Cód.</th>
              {semanas.map((s) => (
                <th key={s.numero} className={`${th} min-w-[92px] text-center ${colSel(s.numero)}`} title={s.label}>
                  <span className="block">S{s.numero}</span>
                  <span className="block font-normal normal-case tracking-normal">{ddmm(s.desde)}–{ddmm(s.hasta)}</span>
                </th>
              ))}
              <th className={`${th} text-right`}>Total</th>
              <th className={`${th} text-center`}>Vel. máx</th>
              <th className={`${th} text-center`} title={`Semanas con ${minimo} o más incidencias`}>Sem. report.</th>
              <th className={`${th} text-center`}>Reportadas RRHH</th>
              <th className={`${th} text-left`}>Vehículos</th>
            </tr>
          </thead>
          <tbody>
            {pagina.filas.map((f) => (
              <tr key={f.cedula} className="border-b border-[#F1F5F9] hover:bg-[#FAFAFF]">
                <td className={`${td} sticky left-0 z-10 bg-white font-medium text-gray-900`}>{f.nombre}</td>
                <td className={td}>{f.cedula}</td>
                <td className={td}>{f.codigo ?? "—"}</td>
                {semanas.map((s) => {
                  const c = f.semanas[s.numero];
                  if (!c) return <td key={s.numero} className={`${td} text-center text-gray-300 ${colSel(s.numero)}`}>·</td>;
                  const pendiente = c.reportable && !c.reporte;
                  const reportado = c.reportable && !!c.reporte;
                  const cls = pendiente
                    ? "bg-[#FEE2E2] text-[#991B1B] font-semibold"
                    : reportado
                      ? "bg-[#D1FAE5] text-[#065F46] font-semibold"
                      : "bg-[#F1F5F9] text-gray-700";
                  const titulo = pendiente
                    ? `${c.incidencias} incidencias · máx ${c.velocidadMax.toFixed(0)} km/h · PENDIENTE de reportar a RRHH`
                    : reportado
                      ? `${c.incidencias} incidencias · máx ${c.velocidadMax.toFixed(0)} km/h · reportado el ${c.reporte!.reportadoEn}`
                      : `${c.incidencias} incidencias · máx ${c.velocidadMax.toFixed(0)} km/h · bajo el mínimo`;
                  return (
                    <td key={s.numero} className={`px-1 py-1 text-center ${colSel(s.numero)}`}>
                      <button
                        type="button"
                        onClick={() => onCelda(f.cedula, s.numero)}
                        title={`${titulo}. Clic para ver el detalle en la vista por semana.`}
                        className={`inline-flex min-w-[52px] items-center justify-center gap-1 rounded-md px-2 py-1 text-xs ${cls} hover:ring-2 hover:ring-[#4F46E5]`}
                      >
                        {c.incidencias}
                        {pendiente && <TriangleAlert className="h-3 w-3" />}
                        {reportado && <Check className="h-3 w-3" />}
                      </button>
                    </td>
                  );
                })}
                <td className={`${td} text-right font-semibold text-gray-900`}>{f.total}</td>
                <td className={`${td} text-center`}><ChipVelocidad kmh={f.velocidadMax} /></td>
                <td className={`${td} text-center ${f.semanasReportables > 0 ? "font-semibold text-gray-900" : ""}`}>{f.semanasReportables || "—"}</td>
                <td className={`${td} text-center ${f.semanasReportables > f.semanasReportadas ? "font-semibold text-[#B91C1C]" : f.semanasReportables > 0 ? "text-[#065F46]" : ""}`}>
                  {f.semanasReportables > 0 ? `${f.semanasReportadas} de ${f.semanasReportables}` : "—"}
                </td>
                <td className={td}>{f.vehiculos.join(", ")}</td>
              </tr>
            ))}
            {filas.length === 0 && (
              <tr>
                <td colSpan={8 + semanas.length} className="px-4 py-8 text-center text-sm text-gray-500">{vacio}</td>
              </tr>
            )}
          </tbody>
          {filas.length > 0 && (
            <tfoot className="border-t-2 border-[#E2E8F0] bg-[#F8FAFC] text-xs">
              <tr>
                <td className="sticky left-0 z-10 bg-[#F8FAFC] px-2 py-1.5 font-semibold text-gray-700" colSpan={3}>Total incidencias</td>
                {semanas.map((s) => <td key={s.numero} className={`px-2 py-1.5 text-center font-semibold text-gray-900 ${colSel(s.numero)}`}>{totales[s.numero]?.incidencias ?? 0}</td>)}
                <td className="px-2 py-1.5 text-right font-semibold text-gray-900">{totalIncidencias}</td>
                <td colSpan={4} />
              </tr>
              <tr>
                <td className="sticky left-0 z-10 bg-[#F8FAFC] px-2 py-1.5 text-gray-600" colSpan={3}>Conductores con exceso</td>
                {semanas.map((s) => <td key={s.numero} className={`px-2 py-1.5 text-center text-gray-700 ${colSel(s.numero)}`}>{totales[s.numero]?.conductores ?? 0}</td>)}
                <td className="px-2 py-1.5 text-right text-gray-700">{filas.length}</td>
                <td colSpan={4} />
              </tr>
              <tr>
                <td className="sticky left-0 z-10 bg-[#F8FAFC] px-2 py-1.5 text-gray-600" colSpan={3}>Reportables · pendientes</td>
                {semanas.map((s) => {
                  const t = totales[s.numero];
                  return (
                    <td key={s.numero} className={`px-2 py-1.5 text-center ${t?.pendientes ? "font-semibold text-[#B91C1C]" : "text-gray-700"} ${colSel(s.numero)}`}>
                      {t?.reportables ?? 0} · {t?.pendientes ?? 0}
                    </td>
                  );
                })}
                <td colSpan={5} />
              </tr>
            </tfoot>
          )}
        </table>
      </div>
      <Paginador p={pagina} unidad="conductores" ancla={ancla} />
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-[#F1F5F9] px-3 py-2 text-[11px] text-gray-500">
        <span><span className="inline-block h-3 w-3 rounded-sm bg-[#FEE2E2] align-middle" /> {minimo}+ incidencias, pendiente de reportar</span>
        <span><span className="inline-block h-3 w-3 rounded-sm bg-[#D1FAE5] align-middle" /> reportado a RRHH</span>
        <span><span className="inline-block h-3 w-3 rounded-sm bg-[#F1F5F9] align-middle" /> bajo el mínimo</span>
        <span>· sin incidencias</span>
        {sinConductor > 0 && <span className="ml-auto">{sinConductor} incidencia{sinConductor === 1 ? "" : "s"} sin conductor no entran a la matriz; están en el bloque de abajo.</span>}
      </div>
    </div>
  );
}

// ── Tabla por semana y conductor ─────────────────────────────────────────────

function ChipVelocidad({ kmh }: { kmh: number }) {
  const n = nivelVelocidad(kmh);
  const c = NIVEL_VELOCIDAD_COLOR[n];
  return (
    <span
      className="inline-flex whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-semibold text-white"
      style={colores({ backgroundColor: c.fuerte })}
      title={NIVEL_VELOCIDAD_LABEL[n]}
    >
      {kmh.toFixed(0)} km/h
    </span>
  );
}

function TablaConductores({ filas, semanas, hoy, puedeEditar, clave, vacio, onCambio }: {
  filas: ConductorSemana[];
  semanas: Semana[];
  hoy: string;
  puedeEditar: boolean;
  /** Filtros vigentes: al cambiar, la tabla vuelve a la primera página. */
  clave: string;
  vacio: string;
  onCambio: () => void;
}) {
  const [abierta, setAbierta] = useState<string | null>(null);
  const [marcando, setMarcando] = useState<string | null>(null);
  const [anulando, setAnulando] = useState<string | null>(null);
  const th = "px-3 py-2 text-left text-[11px] font-medium uppercase tracking-wide text-gray-500";
  const td = "px-3 py-2 align-top text-xs text-gray-600";

  const porSemana = semanas
    .map((s) => ({ semana: s, filas: filas.filter((f) => f.semana.desde === s.desde) }))
    .filter((x) => x.filas.length > 0);
  // Se paginan las filas conductor-semana en el orden en que se pintan. Cada
  // semana conserva su cabecera con los contadores de la semana completa y
  // solo aparece en las páginas donde tiene filas.
  const ordenadas = porSemana.flatMap((x) => x.filas);
  const pagina = usePaginacion(ordenadas, { reiniciar: clave });
  const enPagina = new Set(pagina.filas);
  const ancla = useRef<HTMLDivElement>(null);

  return (
    <div ref={ancla} className="overflow-hidden rounded-xl border border-[#E2E8F0] bg-white">
      <table className="w-full table-fixed text-sm">
        <colgroup>
          <col className="w-[24%]" />
          <col className="w-[10%]" />
          <col className="w-[10%]" />
          <col className="w-[12%]" />
          <col className="w-[20%]" />
          <col className={puedeEditar ? "w-[14%]" : "w-[24%]"} />
          {puedeEditar && <col className="w-[10%]" />}
        </colgroup>
        <thead>
          <tr className="border-b border-[#F1F5F9]">
            <th className={th}>Conductor</th>
            <th className={`${th} text-right`}>Incidencias</th>
            <th className={`${th} text-center`}>Vel. máx</th>
            <th className={th}>Vehículos</th>
            <th className={th}>Rutas</th>
            <th className={th}>Reporte a RRHH</th>
            {puedeEditar && <th className={`${th} text-right`}>Acciones</th>}
          </tr>
        </thead>
        <tbody>
          {porSemana.filter(({ filas: fs }) => fs.some((f) => enPagina.has(f))).map(({ semana, filas: fs }) => (
            <SemanaFilas
              key={semana.numero}
              semana={semana}
              filas={fs}
              filasPagina={fs.filter((f) => enPagina.has(f))}
              td={td}
              hoy={hoy}
              puedeEditar={puedeEditar}
              abierta={abierta}
              marcando={marcando}
              anulando={anulando}
              setAbierta={setAbierta}
              setMarcando={setMarcando}
              setAnulando={setAnulando}
              onCambio={onCambio}
            />
          ))}
          {filas.length === 0 && (
            <tr>
              <td colSpan={puedeEditar ? 7 : 6} className="px-4 py-8 text-center text-sm text-gray-500">{vacio}</td>
            </tr>
          )}
        </tbody>
      </table>
      <Paginador p={pagina} unidad="conductor-semana" ancla={ancla} />
    </div>
  );
}

function SemanaFilas({
  semana, filas, filasPagina, td, hoy, puedeEditar, abierta, marcando, anulando, setAbierta, setMarcando, setAnulando, onCambio,
}: {
  semana: Semana;
  /** Todas las filas de la semana, para los contadores de la cabecera. */
  filas: ConductorSemana[];
  /** Las que caen en la página vigente. */
  filasPagina: ConductorSemana[];
  td: string;
  hoy: string;
  puedeEditar: boolean;
  abierta: string | null;
  marcando: string | null;
  anulando: string | null;
  setAbierta: (k: string | null) => void;
  setMarcando: (k: string | null) => void;
  setAnulando: (k: string | null) => void;
  onCambio: () => void;
}) {
  const cols = puedeEditar ? 7 : 6;
  const reportables = filas.filter((f) => f.reportable).length;
  return (
    <>
      <tr className="border-b border-[#F1F5F9] bg-[#F8FAFC]">
        <td colSpan={cols} className="px-3 py-1.5 text-xs font-semibold text-gray-700">
          {semana.label}
          <span className="ml-2 font-normal text-gray-500">
            {filas.length} conductor{filas.length === 1 ? "" : "es"} · {reportables} reportable{reportables === 1 ? "" : "s"}
          </span>
        </td>
      </tr>
      {filasPagina.map((g) => {
        const expandida = abierta === g.key;
        const pendiente = g.reportable && !g.reporte;
        return (
          <FilaConductor
            key={g.key}
            g={g}
            td={td}
            cols={cols}
            hoy={hoy}
            puedeEditar={puedeEditar}
            expandida={expandida}
            pendiente={pendiente}
            marcando={marcando === g.key}
            anulando={anulando === g.key}
            onToggle={() => setAbierta(expandida ? null : g.key)}
            onMarcar={() => { setAnulando(null); setMarcando(marcando === g.key ? null : g.key); }}
            onAnular={() => { setMarcando(null); setAnulando(anulando === g.key ? null : g.key); }}
            onCerrar={() => { setMarcando(null); setAnulando(null); }}
            onCambio={onCambio}
          />
        );
      })}
    </>
  );
}

function FilaConductor({
  g, td, cols, hoy, puedeEditar, expandida, pendiente, marcando, anulando, onToggle, onMarcar, onAnular, onCerrar, onCambio,
}: {
  g: ConductorSemana;
  td: string;
  cols: number;
  hoy: string;
  puedeEditar: boolean;
  expandida: boolean;
  pendiente: boolean;
  marcando: boolean;
  anulando: boolean;
  onToggle: () => void;
  onMarcar: () => void;
  onAnular: () => void;
  onCerrar: () => void;
  onCambio: () => void;
}) {
  const [fecha, setFecha] = useState(hoy);
  const [obs, setObs] = useState("");
  const [motivo, setMotivo] = useState("");
  const [pending, start] = useTransition();

  function marcar() {
    start(async () => {
      const res = await marcarReporteVelocidad({
        cedula: g.cedula, codigo: g.codigo, nombre: g.nombre,
        semanaDesde: g.semana.desde, semanaHasta: g.semana.hasta,
        incidencias: g.incidencias.length, velocidadMax: g.velocidadMax,
        reportadoEn: fecha, observaciones: obs,
      });
      if (res.success) {
        toast.success(res.existente ? "Ya estaba reportado; se conserva la marca anterior." : `Reporte a RRHH registrado: ${g.nombre}`);
        onCerrar();
        onCambio();
      } else {
        toast.error(res.error ?? "No se pudo registrar");
      }
    });
  }

  function anular() {
    if (!g.reporte) return;
    start(async () => {
      const res = await anularReporteVelocidad(g.reporte!.id, motivo);
      if (res.success) {
        toast.success("Reporte anulado (queda en la auditoría).");
        onCerrar();
        onCambio();
      } else {
        toast.error(res.error ?? "No se pudo anular");
      }
    });
  }

  const accion = "inline-flex h-7 items-center gap-1 whitespace-nowrap rounded-lg border px-2 text-xs font-medium disabled:opacity-50";
  return (
    <>
      <tr className={`border-b border-[#F1F5F9] ${pendiente ? "bg-[#FEF2F2]/40" : ""}`}>
        <td className={td}>
          <button type="button" onClick={onToggle} className="flex w-full items-start gap-1 text-left">
            <ChevronDown className={`mt-0.5 h-3.5 w-3.5 shrink-0 text-gray-400 transition ${expandida ? "rotate-180" : ""}`} />
            <span className="min-w-0">
              <span className="block truncate text-sm font-medium text-gray-900" title={g.nombre}>{g.nombre}</span>
              <span className="block text-[11px] text-gray-500">CC {g.cedula}{g.codigo ? ` · cód. ${g.codigo}` : ""}</span>
            </span>
          </button>
        </td>
        <td className={`${td} text-right`}>
          <span className={`text-sm font-bold ${g.reportable ? "text-[#B91C1C]" : "text-gray-800"}`}>{g.incidencias.length}</span>
          {g.reportable && <span className="block text-[10px] font-medium uppercase text-[#B91C1C]">reportable</span>}
        </td>
        <td className={`${td} text-center`}><ChipVelocidad kmh={g.velocidadMax} /></td>
        <td className={td}>{g.vehiculos.join(", ")}</td>
        <td className={`${td} truncate`} title={g.rutas.join(" · ")}>{g.rutas.join(" · ") || "—"}</td>
        <td className={td}>
          {g.reporte ? (
            <span
              className="inline-flex flex-col rounded-lg bg-[#D1FAE5] px-2 py-1 text-[11px] text-[#065F46]"
              title={`${g.reporte.createdByEmail ?? ""}${g.reporte.observaciones ? `\n${g.reporte.observaciones}` : ""}`}
            >
              <span className="font-semibold">Reportado el {ddmm(g.reporte.reportadoEn)}</span>
              {g.reporte.observaciones && <span className="truncate">{g.reporte.observaciones}</span>}
            </span>
          ) : g.reportable ? (
            <span className="inline-flex rounded-full bg-[#FEE2E2] px-2 py-0.5 text-[11px] font-semibold text-[#991B1B]">Pendiente</span>
          ) : (
            <span className="text-[11px] text-gray-400">Bajo el mínimo</span>
          )}
        </td>
        {puedeEditar && (
          <td className={`${td} text-right`}>
            {g.reporte ? (
              <button onClick={onAnular} title="Anular la marca de reporte con motivo" className={`${accion} border-[#E2E8F0] text-gray-600 hover:bg-[#F8FAFC]`}>
                <Undo2 className="h-3.5 w-3.5" /> Anular
              </button>
            ) : (
              <button
                onClick={onMarcar}
                title={g.reportable ? "Registrar que se reportó a Recursos Humanos" : "No alcanza el mínimo; se puede reportar de todos modos"}
                className={`${accion} ${g.reportable ? "border-[#FECACA] bg-white text-[#B91C1C] hover:bg-[#FEF2F2]" : "border-[#E2E8F0] text-gray-600 hover:bg-[#F8FAFC]"}`}
              >
                <Send className="h-3.5 w-3.5" /> Reportar
              </button>
            )}
          </td>
        )}
      </tr>

      {marcando && (
        <tr className="border-b border-[#F1F5F9] bg-[#FFFBEB]/60">
          <td colSpan={cols} className="px-4 py-3">
            <div className="flex flex-wrap items-end gap-3">
              <div>
                <label className={labelCls}>Fecha del reporte a RRHH</label>
                <input type="date" value={fecha} max={hoy} onChange={(e) => setFecha(e.target.value)} className={inputCls} />
              </div>
              <div className="min-w-64 flex-1">
                <label className={labelCls}>Observaciones (medio, acta, memorando…)</label>
                <input type="text" value={obs} maxLength={300} onChange={(e) => setObs(e.target.value)} placeholder="Opcional" className={`${inputCls} w-full`} />
              </div>
              <button onClick={marcar} disabled={pending || !fecha} className={`${btnCls} border-transparent bg-[#B91C1C] text-white hover:bg-[#991B1B]`}>
                {pending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />} Registrar reporte
              </button>
              <button onClick={onCerrar} className={`${btnCls} border-[#E2E8F0] bg-white text-gray-600`}>Cancelar</button>
              <p className="basis-full text-[11px] text-gray-500">
                {g.nombre} · {g.semana.label} · {g.incidencias.length} incidencias · máx {g.velocidadMax.toFixed(0)} km/h. La marca queda en la auditoría.
              </p>
            </div>
          </td>
        </tr>
      )}

      {anulando && g.reporte && (
        <tr className="border-b border-[#F1F5F9] bg-[#F8FAFC]">
          <td colSpan={cols} className="px-4 py-3">
            <div className="flex flex-wrap items-end gap-3">
              <div className="min-w-64 flex-1">
                <label className={labelCls}>Motivo de la anulación <span className="text-red-500">*</span></label>
                <input type="text" value={motivo} maxLength={200} autoFocus onChange={(e) => setMotivo(e.target.value)} placeholder="Ej. se marcó al conductor equivocado" className={`${inputCls} w-full`} />
              </div>
              <button onClick={anular} disabled={pending || motivo.trim().length < 5} className={`${btnCls} border-transparent bg-gray-900 text-white hover:bg-gray-800`}>
                {pending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Undo2 className="h-4 w-4" />} Anular reporte
              </button>
              <button onClick={onCerrar} className={`${btnCls} border-[#E2E8F0] bg-white text-gray-600`}>Cancelar</button>
            </div>
          </td>
        </tr>
      )}

      {expandida && (
        <tr className="border-b border-[#F1F5F9]">
          <td colSpan={cols} className="bg-[#F8FAFC] px-4 py-2">
            <ListaIncidencias incidencias={g.incidencias} conConductor />
          </td>
        </tr>
      )}
    </>
  );
}

/** Detalle de incidencias: una fila por episodio con hora, bus, ruta, eventos, velocidad y mapa. */
function ListaIncidencias({ incidencias, conConductor }: { incidencias: Incidencia[]; conConductor: boolean }) {
  const th = "px-2 py-1 text-left text-[10px] font-medium uppercase tracking-wide text-gray-500";
  const td = "px-2 py-1 align-top text-xs text-gray-600";
  const pagina = usePaginacion(incidencias);
  const ancla = useRef<HTMLDivElement>(null);
  return (
    <div ref={ancla}>
      <div className="overflow-x-auto">
        <table className="w-full text-xs">
          <thead>
            <tr className="border-b border-[#E2E8F0]">
              <th className={th}>Fecha</th>
              <th className={th}>Hora</th>
              <th className={`${th} text-right`}>Min</th>
              <th className={th}>Bus</th>
              {!conConductor && <th className={th}>Conductor</th>}
              <th className={th}>Ruta · viaje</th>
              <th className={`${th} text-right`}>Eventos</th>
              <th className={`${th} text-center`}>Vel. máx</th>
              <th className={`${th} text-right`}>Prom.</th>
              <th className={th}>Dirección</th>
              <th className={th}></th>
            </tr>
          </thead>
          <tbody>
            {pagina.filas.map((i) => {
              const mapa = enlaceMapa(i.latitud, i.longitud);
              return (
                <tr key={i.id} className="border-b border-[#F1F5F9]">
                  <td className={`${td} whitespace-nowrap`}>{ddmm(i.fecha)}</td>
                  <td className={`${td} whitespace-nowrap`}>{horaDe(i.inicio)}–{horaDe(i.fin)}</td>
                  <td className={`${td} text-right`}>{duracionMinutos(i)}</td>
                  <td className={`${td} font-medium text-gray-800`}>{i.vehiculo}</td>
                  {!conConductor && <td className={td}>{i.nombre ?? <span className="text-gray-400">Sin viaje despachado</span>}</td>}
                  <td className={td}>
                    {i.ruta ?? "—"}
                    {i.viaje != null && <span className="text-gray-400"> · viaje {i.viaje}{i.horaDespacho ? ` (${i.horaDespacho.slice(0, 5)})` : ""}</span>}
                  </td>
                  <td className={`${td} text-right`}>{i.eventos}</td>
                  <td className={`${td} text-center`}><ChipVelocidad kmh={i.velocidadMax} /></td>
                  <td className={`${td} text-right`}>{i.velocidadProm != null ? i.velocidadProm.toFixed(0) : "—"}</td>
                  <td className={`${td} max-w-64 truncate`} title={i.direccion ?? ""}>{i.direccion ?? "—"}</td>
                  <td className={td}>
                    {mapa && (
                      <a href={mapa} target="_blank" rel="noreferrer" title="Ver el punto de mayor velocidad en el mapa" className="inline-flex items-center gap-1 text-[#4F46E5] hover:underline">
                        <MapPin className="h-3.5 w-3.5" /> mapa
                      </a>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <Paginador p={pagina} unidad="incidencias" ancla={ancla} />
    </div>
  );
}
