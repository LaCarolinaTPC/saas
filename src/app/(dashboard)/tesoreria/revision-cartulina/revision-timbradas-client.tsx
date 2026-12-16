"use client";

import { useMemo, useState, useTransition } from "react";
import { confirmar } from "@/components/ui/confirmar";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import {
  AlertTriangle, ChevronLeft, ChevronRight, FileSpreadsheet, Info, Loader2, Printer, Search, X,
} from "lucide-react";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import type { MarcaRevision, NovedadRevision, RevisionDia, SolicitudCamaras, VehiculoActivo } from "@/lib/tesoreria/revision-timbradas-data";
import { RESULTADO_CAMARAS_LABEL } from "@/lib/tesoreria/revision-timbradas-data";
import {
  ACCION_REQUERIDA, ESTADOS, ETIQUETAS, FECHA_CAMBIO_TABLA, TIPO_ACTUALIZACION_CONTEO,
  TIPO_BONO_NOCTURNO, UMBRAL_SB, conteoPorEstado, esAlerta, etiquetasDe, ordenarAlertas, ordenarFilas,
  requiereRevision, resumenPorPlaca, sbAlta, tablasDelDia, textoTramo, totalesSubidasBajadas,
  type ClaveEtiqueta, type EstadoTimbrada, type FilaRevision,
} from "@/lib/tesoreria/revision-timbradas-reglas";
import { sumarDias } from "@/lib/tesoreria/calendario-pago";
import { excesoDescuento, tarifaDelDia } from "@/lib/tesoreria/recobros";
import { cerrarDiaRevision, crearNovedadRevision, marcarViajeRevisado, marcarViajesRevisados, quitarRevisionViaje } from "./actions";
import {
  ETIQUETA_ESTADO_DIA, avanceDia, fotoDesdeResultado, puedeCerrarDia, type CierreDia,
} from "@/lib/tesoreria/revision-timbradas-consolidado";
import { TablaFiltrable, type ColumnaTabla } from "@/components/shared/tabla-filtrable";

const nf = new Intl.NumberFormat("es-CO");
const fmt = (n: number | null | undefined) => (n == null ? "" : nf.format(n));
const pesos = (n: number) => `$${nf.format(n)}`;
const conSigno = (n: number) => (n > 0 ? `+${nf.format(n)}` : nf.format(n));

/** Colores por estado (mismos tonos del informe de Tesorería). */
const ESTILO: Record<EstadoTimbrada, { fila: string; chip: string; corto: string }> = {
  "Diferencia Por Revisar": { fila: "bg-red-50", chip: "bg-red-100 text-red-800 border-red-200", corto: "Diferencia" },
  "Sin Recaudo - Con Timbradas": { fila: "bg-sky-50", chip: "bg-sky-100 text-sky-800 border-sky-200", corto: "Sin recaudo" },
  "Revisar - Cartulina Con PV": { fila: "bg-amber-50", chip: "bg-amber-100 text-amber-800 border-amber-200", corto: "Cartulina vs PV" },
  "Revisar - Sin Datos PV": { fila: "bg-slate-50", chip: "bg-slate-100 text-slate-700 border-slate-200", corto: "Sin datos PV" },
  "Revisar - Datos Incompletos": { fila: "bg-orange-50", chip: "bg-orange-100 text-orange-800 border-orange-200", corto: "Datos incompletos" },
  OK: { fila: "", chip: "bg-emerald-100 text-emerald-800 border-emerald-200", corto: "OK" },
  "N/A - No Despachado": { fila: "bg-slate-50/60 text-text-tertiary", chip: "bg-slate-200 text-slate-600 border-slate-300", corto: "No despachado" },
};

type Pestana = "revisar" | "alertas" | "todos" | "placa";

function fechaLarga(f: string) {
  const s = new Intl.DateTimeFormat("es-CO", { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: "UTC" })
    .format(new Date(`${f}T00:00:00Z`));
  return s.charAt(0).toUpperCase() + s.slice(1);
}

const escHtml = (s: unknown) =>
  s == null ? "" : String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

export function RevisionTimbradasClient({
  fecha, hoy, revision, error, marcasIniciales, evidenciaDisponible, puedeRevisar, revisor, cierres: cierresIniciales, vehiculosActivos, soloPendientes, novedades, solicitudes,
}: {
  fecha: string;
  hoy: string;
  revision: RevisionDia | null;
  error: string | null;
  marcasIniciales: MarcaRevision[];
  evidenciaDisponible: boolean;
  puedeRevisar: boolean;
  revisor: string | null;
  /** Historial de cierres del día, el más reciente primero. */
  cierres: CierreDia[];
  /** Vehículos activos del maestro (estado = 1) para cruzar contra los que operaron. */
  vehiculosActivos: VehiculoActivo[];
  /** Llega desde el consolidado: abre la tabla filtrada en pendientes. */
  soloPendientes: boolean;
  /** Catálogo editable del campo "Revisión". */
  novedades: NovedadRevision[];
  /** Solicitudes a cámaras del día, por número de despacho. */
  solicitudes: SolicitudCamaras[];
}) {
  const router = useRouter();
  const [navegando, startNav] = useTransition();
  const [marcas, setMarcas] = useState(() => new Map(marcasIniciales.map((m) => [m.numero, m])));
  const [pestana, setPestana] = useState<Pestana>("revisar");
  const [estado, setEstado] = useState<EstadoTimbrada | "">("");
  const [etiquetas, setEtiquetas] = useState<Set<ClaveEtiqueta>>(new Set());
  const [enCurso, setEnCurso] = useState<Set<number>>(new Set());
  const [cierres, setCierres] = useState(cierresIniciales);
  const [cerrando, startCerrar] = useTransition();
  const [marcandoTodos, startMarcarTodos] = useTransition();
  const [q, setQ] = useState("");
  const [placa, setPlaca] = useState<string | null>(null);
  const [abierto, setAbierto] = useState<FilaRevision | null>(null);
  const [verSinOperar, setVerSinOperar] = useState(false);
  const [novedadesCat, setNovedadesCat] = useState(novedades);
  // Dos hilos por viaje: revisión (cámara o cartulina) y timbradas no cobradas en caja.
  // Un viaje puede tener además solicitudes anuladas: manda la vigente.
  const solicitudesPorNumero = useMemo(() => porNumeroVigente(solicitudes.filter((s) => s.tipo !== "caja")), [solicitudes]);
  const recobrosCajaPorNumero = useMemo(() => porNumeroVigente(solicitudes.filter((s) => s.tipo === "caja")), [solicitudes]);

  const ir = (f: string) => startNav(() => router.push(`/tesoreria/revision-cartulina?fecha=${f}`, { scroll: false }));

  const filas = useMemo(() => (revision ? ordenarFilas(revision.filas) : []), [revision]);
  const conteo = useMemo(() => conteoPorEstado(filas), [filas]);
  const porRevisar = useMemo(() => filas.filter(requiereRevision), [filas]);
  const alertas = useMemo(() => ordenarAlertas(filas.filter(esAlerta)), [filas]);
  const sb = useMemo(() => totalesSubidasBajadas(filas), [filas]);
  const placas = useMemo(() => resumenPorPlaca(filas), [filas]);
  // Flota: cruce por número de vehículo (código), no por placa. Trabajó = al
  // menos un viaje despachado; los «No Despachado» (programados que no salieron)
  // y los viajes sin código no cuentan como operados.
  const flota = useMemo(() => {
    const codigosTrabajaron = new Set(
      filas
        .filter((f) => f.estado !== "N/A - No Despachado")
        .map((f) => f.vehiculo)
        .filter((c): c is string => !!c),
    );
    // Lista completa del maestro con su estado del día: primero los que no operaron.
    const detalle = vehiculosActivos
      .map((v) => ({ ...v, opero: codigosTrabajaron.has(v.codigo) }))
      .sort((a, b) => Number(a.opero) - Number(b.opero) || a.codigo.localeCompare(b.codigo, "es", { numeric: true }));
    const activos = vehiculosActivos.length;
    const sinOperar = detalle.filter((v) => !v.opero);
    const operaron = activos - sinOperar.length;
    // Códigos que operaron pero no están activos en el maestro (distorsionan la dif.).
    const codigosActivos = new Set(vehiculosActivos.map((v) => v.codigo));
    const trabajaronNoActivos = [...codigosTrabajaron].filter((c) => !codigosActivos.has(c)).length;
    return { activos, operaron, sinOperar, detalle, diferencia: sinOperar.length, trabajaronNoActivos };
  }, [filas, vehiculosActivos]);
  const revisadosPendientes = porRevisar.filter((f) => marcas.has(f.numero)).length;
  const avance = useMemo(
    () => (revision
      ? avanceDia(fecha, fotoDesdeResultado(revision), [...marcas.values()].map((m) => ({ fecha, numero: m.numero, revisadoPorEmail: m.revisadoPorEmail, revisadoAt: m.revisadoAt })), cierres[0] ?? null)
      : null),
    [revision, marcas, cierres, fecha],
  );

  async function cerrarDia() {
    if (!await confirmar(`¿Cerrar la revisión del ${fecha}? Queda registrado con tu usuario y la hora.`)) return;
    startCerrar(async () => {
      const r = await cerrarDiaRevision(fecha);
      if (r.success && r.cierre) { const c = r.cierre; setCierres((prev) => [c, ...prev]); toast.success("Día cerrado."); }
      else toast.error(r.error ?? "No se pudo cerrar el día.");
    });
  }

  const base = pestana === "alertas" ? alertas : pestana === "revisar" ? porRevisar : filas;
  const visibles = useMemo(() => {
    const t = q.trim().toUpperCase();
    return base.filter((f) => {
      if (estado && f.estado !== estado) return false;
      if (placa && f.placa !== placa) return false;
      if (etiquetas.size) {
        const de = etiquetasDe(f);
        for (const e of etiquetas) if (!de.includes(e)) return false;
      }
      if (t && !`${f.placa} ${f.vehiculo ?? ""} ${f.conductor ?? ""} ${f.codConductor ?? ""} ${f.numero}`.toUpperCase().includes(t)) return false;
      return true;
    });
  }, [base, estado, placa, etiquetas, q]);

  const conteoEtiquetas = useMemo(() => {
    const c = {} as Record<ClaveEtiqueta, number>;
    for (const e of ETIQUETAS) c[e.clave] = 0;
    for (const f of base) for (const e of etiquetasDe(f)) c[e]++;
    return c;
  }, [base]);

  function elegirEstado(e: EstadoTimbrada) {
    setEstado((a) => (a === e ? "" : e));
    if (e === "OK" || e === "N/A - No Despachado") setPestana("todos");
    else if (pestana === "placa") setPestana("revisar");
  }
  function alternarEtiqueta(k: ClaveEtiqueta) {
    setEtiquetas((s) => {
      const n = new Set(s);
      if (n.has(k)) n.delete(k);
      else n.add(k);
      return n;
    });
  }
  const hayFiltros = !!(estado || placa || etiquetas.size || q);
  const limpiar = () => { setEstado(""); setPlaca(null); setEtiquetas(new Set()); setQ(""); };

  const puedeMarcar = puedeRevisar && evidenciaDisponible;

  /** Check simple de revisado: marca o desmarca el viaje sin abrir el detalle. */
  async function alternarCheck(f: FilaRevision) {
    if (!puedeMarcar || enCurso.has(f.numero)) return;
    const previa = marcas.get(f.numero);
    if (previa && (previa.resultado || previa.nota) && !await confirmar("Este viaje tiene resultado o nota de revisión. ¿Quitar la marca de revisado?")) return;
    setEnCurso((s) => new Set(s).add(f.numero));
    try {
      if (previa) {
        const r = await quitarRevisionViaje(fecha, f.numero);
        if (r.success) setMarcas((prev) => { const x = new Map(prev); x.delete(f.numero); return x; });
        else toast.error(r.error ?? "No se pudo quitar la marca.");
      } else {
        const r = await marcarViajeRevisado({ fecha, numero: f.numero, placa: f.placa, viaje: f.viaje, estadoCalculado: f.estado });
        if (r.success && r.marca) { const m = r.marca; setMarcas((prev) => new Map(prev).set(f.numero, m)); }
        else toast.error(r.error ?? "No se pudo marcar.");
      }
    } finally {
      setEnCurso((s) => { const x = new Set(s); x.delete(f.numero); return x; });
    }
  }

  /** Marca de una vez los viajes que la tabla muestra (con sus filtros) y aún no tienen check. */
  async function marcarTodos(lista: FilaRevision[]) {
    if (!puedeMarcar || marcandoTodos) return;
    const sinMarca = lista.filter((f) => !marcas.has(f.numero));
    if (!sinMarca.length) return;
    if (!await confirmar(`¿Marcar como revisados los ${sinMarca.length} viaje(s) que muestra la tabla? Queda registrado con tu usuario y la hora.`)) return;
    startMarcarTodos(async () => {
      const r = await marcarViajesRevisados(
        fecha,
        sinMarca.map((f) => ({ numero: f.numero, placa: f.placa, viaje: f.viaje, estadoCalculado: f.estado })),
      );
      if (r.success && r.marcas) {
        const nuevas = r.marcas;
        setMarcas((prev) => { const x = new Map(prev); for (const m of nuevas) x.set(m.numero, m); return x; });
        toast.success(`${nuevas.length} viaje(s) marcados como revisados.`);
      } else toast.error(r.error ?? "No se pudieron marcar los viajes.");
    });
  }

  function imprimirActa() {
    if (!revision) return;
    const revisadas = filas.filter((f) => marcas.has(f.numero));
    const filasHtml = revisadas.map((f) => {
      const m = marcas.get(f.numero)!;
      return `<tr><td>${escHtml(f.placa)}</td><td>${escHtml(f.vehiculo)}</td><td>${f.viaje}</td><td>${escHtml(f.horaSalida)}</td>` +
        `<td>${escHtml(f.conductor)}</td><td>${escHtml(f.estado)}</td><td>${escHtml(m.resultado ?? "Revisado")}</td><td>${escHtml(m.nota)}</td>` +
        `<td>${escHtml(m.revisadoPorEmail)}</td><td>${escHtml(new Date(m.revisadoAt).toLocaleString("es-CO"))}</td></tr>`;
    }).join("");
    const resumen = ESTADOS.map((e) => `<tr><td>${escHtml(e)}</td><td style="text-align:right">${conteo[e]}</td></tr>`).join("");
    const w = window.open("", "_blank");
    if (!w) { toast.error("El navegador bloqueó la ventana del acta."); return; }
    w.document.write(`<!doctype html><html lang="es"><head><meta charset="utf-8"><title>Acta revisión de timbradas ${fecha}</title>
<style>body{font:12px system-ui,sans-serif;margin:24px;color:#0f172a}h1{font-size:18px;margin:0 0 4px}table{border-collapse:collapse;width:100%;margin:12px 0}
th,td{border:1px solid #cbd5e1;padding:4px 6px;text-align:left;vertical-align:top}th{background:#f1f5f9}.firma{margin-top:48px;display:flex;gap:48px}
.firma div{border-top:1px solid #0f172a;padding-top:4px;min-width:240px}</style></head><body>
<h1>Acta de revisión de timbradas — ${escHtml(fechaLarga(fecha))}</h1>
<p>Generada en Gestivo el ${escHtml(new Date().toLocaleString("es-CO"))}. Viajes por revisar: ${porRevisar.length} · revisados: ${revisadosPendientes} · alertas: ${alertas.length}.</p>
<table><thead><tr><th>Estado</th><th>Viajes</th></tr></thead><tbody>${resumen}</tbody></table>
<h2 style="font-size:14px">Viajes revisados (${revisadas.length})</h2>
<table><thead><tr><th>Placa</th><th>Veh.</th><th>Viaje</th><th>Salida</th><th>Conductor</th><th>Estado</th><th>Resultado</th><th>Nota</th><th>Revisó</th><th>Fecha</th></tr></thead>
<tbody>${filasHtml || '<tr><td colspan="10">Sin viajes revisados.</td></tr>'}</tbody></table>
<div class="firma"><div>Revisó: ${escHtml(revisor ?? "")}</div><div>Aprobó</div></div>
<script>window.onload=()=>window.print()</script></body></html>`);
    w.document.close();
  }

  return (
    <div className="mx-auto max-w-[1600px] space-y-4 p-4 sm:p-6">
      {/* Fecha y acciones */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" onClick={() => ir(sumarDias(fecha, -1))} className="rounded-lg border border-border bg-white p-2 hover:bg-slate-50" aria-label="Día anterior">
            <ChevronLeft className="h-4 w-4" />
          </button>
          <input
            type="date"
            value={fecha}
            max={hoy}
            onChange={(e) => e.target.value && ir(e.target.value)}
            className="rounded-lg border border-border bg-white px-3 py-1.5 text-sm"
            aria-label="Fecha del viaje"
          />
          <button
            type="button" onClick={() => ir(sumarDias(fecha, 1))} disabled={fecha >= hoy}
            className="rounded-lg border border-border bg-white p-2 hover:bg-slate-50 disabled:opacity-40" aria-label="Día siguiente"
          >
            <ChevronRight className="h-4 w-4" />
          </button>
          <span className="text-sm text-text-secondary">{fechaLarga(fecha)}</span>
          {navegando && <Loader2 className="h-4 w-4 animate-spin text-primary" />}
        </div>
        {revision && (
          <div className="flex flex-wrap gap-2">
            <a
              href={`/api/tesoreria/revision-timbradas/export?fecha=${fecha}`}
              className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-white px-3 py-1.5 text-sm font-medium hover:bg-slate-50"
            >
              <FileSpreadsheet className="h-4 w-4 text-emerald-600" /> Excel
            </a>
            <button
              type="button" onClick={imprimirActa}
              className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-white px-3 py-1.5 text-sm font-medium hover:bg-slate-50"
            >
              <Printer className="h-4 w-4 text-slate-600" /> Acta
            </button>
          </div>
        )}
      </div>

      {error && (
        <Aviso tono="rojo">No se pudo calcular la revisión: {error}</Aviso>
      )}
      {!evidenciaDisponible && (
        <Aviso tono="ambar">
          La evidencia de revisión aún no está disponible (falta aplicar la migración). La revisión se calcula y se exporta igual,
          pero no se pueden marcar viajes.
        </Aviso>
      )}
      {revision?.cobertura.avisos.map((a) => <Aviso key={a} tono="ambar">{a}</Aviso>)}

      {revision && (
        <>
          {/* KPIs */}
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 xl:grid-cols-8">
            {ESTADOS.map((e) => (
              <button
                key={e} type="button" onClick={() => elegirEstado(e)}
                className={`rounded-xl border p-3 text-left transition ${ESTILO[e].chip} ${estado === e ? "ring-2 ring-primary" : "hover:brightness-95"}`}
                title={ACCION_REQUERIDA[e]}
              >
                <div className="text-2xl font-bold tabular-nums">{nf.format(conteo[e])}</div>
                <div className="text-xs font-medium leading-tight">{ESTILO[e].corto}</div>
                <div className="text-[11px] opacity-70">{filas.length ? ((100 * conteo[e]) / filas.length).toFixed(1) : "0"} %</div>
              </button>
            ))}
            <button
              type="button" onClick={() => { setEtiquetas(new Set(["sb"])); setPestana("todos"); setEstado(""); }}
              className="rounded-xl border border-violet-200 bg-violet-50 p-3 text-left text-violet-800 hover:brightness-95"
              title={`Subidas − bajadas del contador de puertas en los viajes con PV. Clic: viajes con |dif| > ${UMBRAL_SB}`}
            >
              <div className="text-2xl font-bold tabular-nums">{conSigno(sb.dif)}</div>
              <div className="text-xs font-medium leading-tight">Subidas − bajadas</div>
              <div className="text-[11px] opacity-70">{sb.viajesAltos} viajes &gt; {UMBRAL_SB}</div>
            </button>
            <button
              type="button" onClick={() => setVerSinOperar(true)} disabled={!flota.activos}
              className="rounded-xl border border-indigo-200 bg-indigo-50 p-3 text-left text-indigo-800 hover:brightness-95 disabled:cursor-default disabled:opacity-80"
              title="Maestro de vehículos activos (estado = 1) comparado con los que operaron este día (cruce por número de vehículo). Clic: ver el maestro activo con su estado del día."
            >
              <div className="text-2xl font-bold tabular-nums">{nf.format(flota.diferencia)}</div>
              <div className="text-xs font-medium leading-tight">Activos sin operar</div>
              <div className="text-[11px] opacity-70">{flota.operaron} de {flota.activos} activos operaron</div>
            </button>
          </div>

          {avance && (
            <BarraCierre
              avance={avance} cierres={cierres} puedeCerrar={puedeMarcar && fecha < hoy && puedeCerrarDia(avance)}
              cerrando={cerrando} onCerrar={cerrarDia} esHoy={fecha >= hoy}
            />
          )}

          <ResumenDia revision={revision} porRevisar={porRevisar.length} revisados={revisadosPendientes} alertas={alertas.length} />

          {/* Vehículos activos del maestro que no hicieron viajes el día */}
          {flota.activos > 0 && (
            <div className="rounded-xl border border-border bg-white p-4">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-sm font-semibold text-text-primary">
                  Activos sin operar el {fechaLarga(fecha)}
                  <span className="ml-2 rounded-full bg-indigo-100 px-2 py-0.5 text-xs font-medium text-indigo-800 tabular-nums">
                    {nf.format(flota.diferencia)}
                  </span>
                </h3>
                <span className="text-xs text-text-tertiary">{flota.operaron} de {flota.activos} activos operaron</span>
              </div>
              {flota.sinOperar.length ? (
                <div className="mt-3 flex flex-wrap gap-1.5">
                  {flota.sinOperar.map((v) => (
                    <span
                      key={v.codigo}
                      className="inline-flex items-center gap-1 rounded-md border border-red-200 bg-red-50 px-2 py-1 text-xs text-red-800"
                      title={v.placa ?? undefined}
                    >
                      <span className="font-medium tabular-nums">{v.codigo}</span>
                      {v.placa && <span className="text-red-600/80">{v.placa}</span>}
                    </span>
                  ))}
                </div>
              ) : (
                <p className="mt-3 text-sm text-text-secondary">Todos los vehículos activos del maestro hicieron viajes este día.</p>
              )}
              {flota.trabajaronNoActivos > 0 && (
                <p className="mt-3 text-xs text-amber-700">
                  Además, {flota.trabajaronNoActivos} vehículo(s) hicieron viajes sin estar activos (estado = 1) en el maestro.
                </p>
              )}
            </div>
          )}

          {/* Pestañas */}
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex overflow-hidden rounded-lg border border-border bg-white">
              {([
                ["revisar", `Por revisar (${porRevisar.length})`],
                ["alertas", `Alertas (${alertas.length})`],
                ["todos", `Todos (${filas.length})`],
                ["placa", `Por placa (${placas.length})`],
              ] as const).map(([k, l]) => (
                <button
                  key={k} type="button" onClick={() => setPestana(k)}
                  className={`px-3 py-1.5 text-sm font-medium ${pestana === k ? "bg-primary text-white" : "text-text-secondary hover:bg-slate-50"}`}
                >
                  {l}
                </button>
              ))}
            </div>
            {pestana !== "placa" && (
              <>
                <label className="relative">
                  <Search className="pointer-events-none absolute left-2 top-2 h-4 w-4 text-text-tertiary" />
                  <input
                    value={q} onChange={(e) => setQ(e.target.value)} placeholder="Placa, bus, conductor…"
                    className="w-52 rounded-lg border border-border bg-white py-1.5 pl-8 pr-2 text-sm"
                  />
                </label>
              </>
            )}
            {hayFiltros && pestana !== "placa" && (
              <button type="button" onClick={limpiar} className="inline-flex items-center gap-1 text-sm text-primary hover:underline">
                <X className="h-3.5 w-3.5" /> Quitar filtros
              </button>
            )}
          </div>

          {pestana !== "placa" && (
            <div className="flex flex-wrap gap-1.5">
              {estado && <Chip activo onClick={() => setEstado("")}>{ESTILO[estado].corto} ×</Chip>}
              {placa && <Chip activo onClick={() => setPlaca(null)}>Placa {placa} ×</Chip>}
              {ETIQUETAS.map((e) => (
                <Chip key={e.clave} activo={etiquetas.has(e.clave)} onClick={() => alternarEtiqueta(e.clave)} disabled={!conteoEtiquetas[e.clave] && !etiquetas.has(e.clave)}>
                  {e.etiqueta} · {conteoEtiquetas[e.clave]}
                </Chip>
              ))}
            </div>
          )}

          {pestana === "placa" ? (
            <TablaPlacas placas={placas} onElegir={(p) => { setPlaca(p); setPestana("todos"); setEstado(""); }} />
          ) : (
            <TablaViajes
              filas={visibles} politicaNueva={revision.politicaNueva} marcas={marcas} onAbrir={setAbierto}
              puedeMarcar={puedeMarcar} enCurso={enCurso} onCheck={alternarCheck}
              marcandoTodos={marcandoTodos} onCheckTodos={marcarTodos}
              filtrosIniciales={soloPendientes ? { revisado: "Pendiente" } : undefined}
            />
          )}
        </>
      )}

      <Sheet open={!!abierto} onOpenChange={(o) => { if (!o) setAbierto(null); }}>
        <SheetContent side="right" className="w-full overflow-y-auto sm:max-w-lg">
          {abierto && revision && (
            <DetalleViaje
              fila={abierto}
              fecha={fecha}
              marca={marcas.get(abierto.numero)}
              puedeRevisar={puedeMarcar}
              politicaNueva={revision.politicaNueva}
              novedades={novedadesCat}
              solicitud={solicitudesPorNumero.get(abierto.numero)}
              solicitudCaja={recobrosCajaPorNumero.get(abierto.numero)}
              onNovedadCreada={(n) => setNovedadesCat((prev) => [...prev, n].sort((a, b) => a.orden - b.orden))}
              onGuardado={(m) => setMarcas((prev) => new Map(prev).set(m.numero, m))}
              onQuitado={(n) => setMarcas((prev) => { const x = new Map(prev); x.delete(n); return x; })}
            />
          )}
        </SheetContent>
      </Sheet>

      <Sheet open={verSinOperar} onOpenChange={setVerSinOperar}>
        <SheetContent side="right" className="w-full overflow-y-auto sm:max-w-md">
          <SheetHeader>
            <SheetTitle>Maestro de vehículos activos · {nf.format(flota.activos)}</SheetTitle>
            <SheetDescription>
              Vehículos activos del maestro (estado = 1) y su estado operativo el {fechaLarga(fecha)}: {flota.operaron} operaron,{" "}
              {flota.diferencia} sin operar (cruce por número de vehículo).
              {flota.trabajaronNoActivos > 0 &&
                ` Además, ${flota.trabajaronNoActivos} vehículo(s) operaron sin estar activos en el maestro.`}
            </SheetDescription>
          </SheetHeader>
          <ul className="mt-4 divide-y divide-border rounded-lg border border-border">
            {flota.detalle.map((v) => (
              <li key={v.codigo} className="flex items-center justify-between px-3 py-2 text-sm">
                <span className="flex items-center gap-2">
                  <span className="font-medium tabular-nums">{v.codigo}</span>
                  <span className="text-text-secondary">{v.placa ?? "—"}</span>
                </span>
                <span
                  className={`rounded px-2 py-0.5 text-xs font-medium ${
                    v.opero ? "bg-emerald-100 text-emerald-800" : "bg-red-100 text-red-800"
                  }`}
                >
                  {v.opero ? "Operó" : "Sin operar"}
                </span>
              </li>
            ))}
            {!flota.detalle.length && (
              <li className="px-3 py-4 text-center text-sm text-text-secondary">No hay vehículos activos en el maestro.</li>
            )}
          </ul>
        </SheetContent>
      </Sheet>
    </div>
  );
}

const COLOR_ESTADO_DIA: Record<string, string> = {
  cerrado: "border-emerald-300 bg-emerald-50 text-emerald-900",
  completo: "border-emerald-200 bg-emerald-50 text-emerald-900",
  sin_pendientes: "border-emerald-200 bg-emerald-50 text-emerald-900",
  reabierto: "border-amber-300 bg-amber-50 text-amber-900",
  en_curso: "border-amber-200 bg-amber-50 text-amber-900",
  sin_revisar: "border-red-200 bg-red-50 text-red-900",
  sin_calculo: "border-slate-200 bg-slate-50 text-slate-700",
};

function BarraCierre({
  avance, cierres, puedeCerrar, cerrando, onCerrar, esHoy,
}: {
  avance: ReturnType<typeof avanceDia>;
  cierres: CierreDia[];
  puedeCerrar: boolean;
  cerrando: boolean;
  onCerrar: () => void;
  esHoy: boolean;
}) {
  const vigente = cierres[0];
  return (
    <div className={`flex flex-wrap items-center justify-between gap-3 rounded-xl border px-4 py-3 text-sm ${COLOR_ESTADO_DIA[avance.estadoDia]}`}>
      <div className="min-w-0 space-y-0.5">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <span className="font-semibold">{ETIQUETA_ESTADO_DIA[avance.estadoDia]}</span>
          <span className="tabular-nums">{avance.revisados} de {avance.porRevisar} revisados · {avance.avance} %</span>
          {avance.pendientes > 0 && <span className="tabular-nums">{avance.pendientes} pendientes</span>}
          {avance.nuevosTrasCierre > 0 && <span className="font-semibold">{avance.nuevosTrasCierre} nuevos tras el cierre</span>}
        </div>
        <div className="h-1.5 w-56 max-w-full overflow-hidden rounded-full bg-white/70">
          <div className="h-full rounded-full bg-emerald-500" style={{ width: `${avance.avance}%` }} />
        </div>
        {vigente && (
          <div className="text-xs opacity-80">
            Cerrado por {vigente.cerradoPorEmail ?? "—"} el {new Date(vigente.cerradoAt).toLocaleString("es-CO")}
            {cierres.length > 1 && ` · ${cierres.length} cierres en el historial`}
            {avance.estadoDia === "reabierto" && " · GEMA cambió datos o se quitó un check después del cierre: revisa los pendientes y vuelve a cerrar."}
          </div>
        )}
        {avance.resueltosPorGema > 0 && (
          <div className="text-xs opacity-80">{avance.resueltosPorGema} check(s) en viajes que GEMA ya resolvió: se conservan, pero no cuentan en el avance.</div>
        )}
      </div>
      {avance.estadoDia !== "cerrado" && (
        <button
          type="button" onClick={onCerrar} disabled={!puedeCerrar || cerrando}
          title={esHoy ? "El día de hoy no se cierra: todavía no está completo." : puedeCerrar ? "Registrar el cierre del día" : "Se habilita cuando todos los viajes por revisar tienen check"}
          className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-emerald-700 disabled:cursor-not-allowed disabled:bg-slate-300"
        >
          {cerrando && <Loader2 className="h-4 w-4 animate-spin" />} {vigente ? "Volver a cerrar día" : "Cerrar día"}
        </button>
      )}
    </div>
  );
}

function Aviso({ tono, children }: { tono: "ambar" | "rojo"; children: React.ReactNode }) {
  const cls = tono === "rojo" ? "border-red-200 bg-red-50 text-red-800" : "border-amber-200 bg-amber-50 text-amber-900";
  return (
    <div className={`flex items-start gap-2 rounded-lg border px-3 py-2 text-sm ${cls}`}>
      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
      <div>{children}</div>
    </div>
  );
}

function Chip({ activo, disabled, onClick, children }: { activo?: boolean; disabled?: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button" onClick={onClick} disabled={disabled}
      className={`rounded-full border px-2.5 py-0.5 text-xs font-medium ${activo ? "border-primary bg-primary text-white" : "border-border bg-white text-text-secondary hover:bg-slate-50"} disabled:opacity-40`}
    >
      {children}
    </button>
  );
}

function ResumenDia({ revision, porRevisar, revisados, alertas }: { revision: RevisionDia; porRevisar: number; revisados: number; alertas: number }) {
  const tablas = tablasDelDia(revision.fecha);
  return (
    <details className="rounded-xl border border-border bg-white">
      <summary className="flex cursor-pointer flex-wrap items-center gap-x-4 gap-y-1 px-4 py-2.5 text-sm">
        <span className="font-semibold text-text-primary">
          {revision.politicaNueva ? (revision.festivo ? "Plan domingo / festivo" : "Plan lunes a sábado") : "Política anterior al 13/08/2026"}
        </span>
        <span className="text-text-secondary">
          Revisados {revisados} de {porRevisar} · {alertas} alertas
        </span>
        <span className="text-text-tertiary">Tabla de descuentos y fuentes</span>
      </summary>
      <div className="grid gap-4 border-t border-border px-4 py-3 text-sm md:grid-cols-[auto_1fr]">
        <div className="flex flex-wrap gap-4">
          {tablas.map(({ titulo, tabla }) => (
            <table key={titulo} className="text-xs">
              <caption className="mb-1 text-left font-semibold text-text-primary">{titulo}</caption>
              <thead><tr className="text-text-tertiary"><th className="pr-4 text-left font-medium">Timbradas</th><th className="text-right font-medium">Desc.</th></tr></thead>
              <tbody>
                {tabla.map((t) => (
                  <tr key={t[0]}><td className="pr-4">{textoTramo(t)}</td><td className="text-right tabular-nums">{t[2]}</td></tr>
                ))}
              </tbody>
            </table>
          ))}
        </div>
        <ul className="space-y-1 text-xs text-text-secondary">
          <li>
            Se acepta como válido un descuento de 0, el de <b>{TIPO_ACTUALIZACION_CONTEO}</b>, el autorizado por la tabla, o ambos sumados.
            {revision.politicaNueva && <> Despacho desde las 18:00 con viaje DESPACHADO: además la timbrada de cortesía ({TIPO_BONO_NOCTURNO}).</>}
          </li>
          {!revision.politicaNueva && revision.placasSensorViejo.length > 0 && (
            <li>Placas con sensor viejo detectado: {revision.placasSensorViejo.join(", ")}.</li>
          )}
          <li>
            Fuentes del día: {nf.format(revision.cobertura.conteos.despacho)} viajes de despacho, {nf.format(revision.cobertura.conteos.eventos)} eventos
            de geocerca del terminal, {nf.format(revision.cobertura.conteos.recaudo)} viajes recaudados y {nf.format(revision.cobertura.conteos.descuentos)} timbradas descontadas.
          </li>
          {revision.cobertura.marcadorPv && <li>Puntos virtuales sincronizados hasta el {revision.cobertura.marcadorPv}.</li>}
          {revision.politicaNueva && <li>Política de descuentos vigente desde el {FECHA_CAMBIO_TABLA}.</li>}
        </ul>
      </div>
    </details>
  );
}

function TablaViajes({
  filas, politicaNueva, marcas, onAbrir, puedeMarcar, enCurso, onCheck, marcandoTodos, onCheckTodos, filtrosIniciales,
}: {
  filas: FilaRevision[];
  politicaNueva: boolean;
  marcas: Map<number, MarcaRevision>;
  onAbrir: (f: FilaRevision) => void;
  puedeMarcar: boolean;
  enCurso: Set<number>;
  onCheck: (f: FilaRevision) => void;
  marcandoTodos: boolean;
  onCheckTodos: (visibles: FilaRevision[]) => void;
  filtrosIniciales?: Record<string, string>;
}) {
  const pv = "whitespace-nowrap bg-slate-100/70 px-2 py-1.5 tabular-nums text-text-secondary";
  const columnas: ColumnaTabla<FilaRevision>[] = [
    {
      clave: "check", titulo: "✓", tipo: "lista", fija: true, ayuda: "Marca de revisado",
      valor: (f) => (marcas.has(f.numero) ? "Sí" : "No"),
      claseCelda: "px-2 py-1.5",
      renderTitulo: (visibles) => {
        const marcados = visibles.filter((f) => marcas.has(f.numero)).length;
        const todos = visibles.length > 0 && marcados === visibles.length;
        if (marcandoTodos) return <Loader2 className="h-4 w-4 animate-spin text-primary" />;
        return (
          <input
            type="checkbox"
            checked={todos}
            ref={(el) => { if (el) el.indeterminate = marcados > 0 && !todos; }}
            disabled={!puedeMarcar || !visibles.length || todos}
            onChange={() => onCheckTodos(visibles)}
            className="h-4 w-4 cursor-pointer accent-emerald-600 disabled:cursor-not-allowed"
            aria-label="Marcar todos los viajes visibles como revisados"
            title={todos ? "Todos los viajes visibles ya están revisados" : puedeMarcar ? `Marcar los ${visibles.length - marcados} viaje(s) visibles sin revisar` : "No disponible"}
          />
        );
      },
      render: (f) => {
        const m = marcas.get(f.numero);
        return (
          <input
            type="checkbox"
            checked={!!m}
            disabled={!puedeMarcar || enCurso.has(f.numero)}
            onClick={(e) => e.stopPropagation()}
            onChange={() => onCheck(f)}
            className="h-4 w-4 cursor-pointer accent-emerald-600 disabled:cursor-not-allowed"
            aria-label={`Revisado ${f.placa} viaje ${f.viaje}`}
            title={m ? `Revisado por ${m.revisadoPorEmail ?? "—"} el ${new Date(m.revisadoAt).toLocaleString("es-CO")}` : puedeMarcar ? "Marcar como revisado" : "No disponible"}
          />
        );
      },
    },
    {
      clave: "revisado", titulo: "Revisado", tipo: "lista",
      // El filtro lista cada concepto (resultado) además de «Sí» para el check simple.
      valor: (f) => {
        const m = marcas.get(f.numero);
        if (m) return m.resultado || "Sí";
        return requiereRevision(f) ? "Pendiente" : "No aplica";
      },
      render: (f) => {
        const m = marcas.get(f.numero);
        if (m) return <span className="text-emerald-700" title={m.nota ?? ""}>{m.resultado ? m.resultado.split(" ")[0] : "Sí"}</span>;
        return requiereRevision(f) ? <span className="text-text-tertiary">Pendiente</span> : null;
      },
    },
    { clave: "placa", titulo: "Placa", tipo: "texto", valor: (f) => f.placa, claseCelda: "whitespace-nowrap px-2 py-1.5 font-semibold" },
    { clave: "veh", titulo: "Veh.", tipo: "texto", valor: (f) => f.vehiculo },
    {
      clave: "conductor", titulo: "Conductor", tipo: "texto", valor: (f) => f.conductor,
      claseCelda: "max-w-[180px] truncate px-2 py-1.5", render: (f) => <span title={f.conductor ?? ""}>{f.conductor}</span>,
    },
    { clave: "cod", titulo: "Cód.", tipo: "texto", valor: (f) => f.codConductor },
    { clave: "ruta", titulo: "Ruta", tipo: "lista", valor: (f) => f.ruta, claseCelda: "max-w-[140px] truncate px-2 py-1.5" },
    { clave: "viaje", titulo: "Vj", tipo: "lista", valor: (f) => f.viaje },
    { clave: "sal", titulo: "Salida", tipo: "texto", valor: (f) => f.horaSalida, render: (f) => f.horaSalida.slice(0, 5) },
    {
      clave: "lle", titulo: "Llegada", tipo: "texto", valor: (f) => (f.horaLlegada === "00:00:00" ? null : f.horaLlegada),
      render: (f) => (f.horaLlegada === "00:00:00" ? "—" : f.horaLlegada.slice(0, 5)),
    },
    { clave: "acreg", titulo: "Ac.Reg", tipo: "numero", valor: (f) => f.acReg, ayuda: "Registradora llegada − salida", claseCelda: pv, claseTitulo: "bg-slate-100" },
    { clave: "acsub", titulo: "Ac.Sub", tipo: "numero", valor: (f) => f.acSub, ayuda: "Subidas llegada − salida", claseCelda: pv, claseTitulo: "bg-slate-100" },
    { clave: "acbaj", titulo: "Ac.Baj", tipo: "numero", valor: (f) => f.acBaj, ayuda: "Bajadas llegada − salida", claseCelda: pv, claseTitulo: "bg-slate-100" },
    {
      clave: "difsr", titulo: "Dif S-R", tipo: "numero", valor: (f) => f.difSR, claseTitulo: "bg-slate-100",
      claseCelda: (f) => `${pv} ${f.difSR != null && Math.abs(f.difSR) > 10 ? "font-bold text-red-700" : ""}`,
    },
    {
      clave: "difsb", titulo: "Dif S-B", tipo: "numero", valor: (f) => f.difSB, claseTitulo: "bg-slate-100",
      claseCelda: (f) => `${pv} ${sbAlta(f) ? "font-bold text-violet-700" : ""}`,
    },
    { clave: "timr", titulo: "Tim R", tipo: "numero", valor: (f) => f.timR, claseCelda: "whitespace-nowrap px-2 py-1.5 font-semibold tabular-nums" },
    { clave: "dcto", titulo: "Dcto VR", tipo: "numero", valor: (f) => f.dctoVr },
    { clave: "td", titulo: "TD Dcto", tipo: "numero", valor: (f) => f.tdDcto },
    { clave: "neto", titulo: "Tim Neto", tipo: "numero", valor: (f) => f.timNeto },
    ...(politicaNueva ? [] : [{ clave: "sensor", titulo: "Sensor", tipo: "lista" as const, valor: (f: FilaRevision) => f.sensor }]),
    { clave: "estdesp", titulo: "Est. desp.", tipo: "lista", valor: (f) => f.estadoDespacho },
    {
      clave: "estado", titulo: "Estado", tipo: "lista", valor: (f) => f.estado, claseCelda: "px-2 py-1.5",
      render: (f) => <span className={`inline-block whitespace-nowrap rounded-full border px-2 py-0.5 text-[11px] font-medium ${ESTILO[f.estado].chip}`}>{ESTILO[f.estado].corto}</span>,
    },
    {
      clave: "obs", titulo: "Observación", tipo: "texto", valor: (f) => f.observacion,
      claseCelda: "min-w-[220px] max-w-[360px] px-2 py-1.5 text-text-secondary",
      render: (f) => <span className="line-clamp-2" title={f.observacion ?? ""}>{f.observacion}</span>,
    },
  ];
  return (
    <TablaFiltrable
      id="timbradas-viajes"
      filas={filas} columnas={columnas} claveFila={(f) => f.numero} onFila={onAbrir}
      claseFila={(f) => (f.sensor === "VIEJO" ? "bg-orange-100" : ESTILO[f.estado].fila)}
      vacio="No hay viajes con estos filtros."
      filtrosIniciales={filtrosIniciales}
    />
  );
}

function TablaPlacas({ placas, onElegir }: { placas: ReturnType<typeof resumenPorPlaca>; onElegir: (p: string) => void }) {
  type P = (typeof placas)[number];
  const columnas: ColumnaTabla<P>[] = [
    { clave: "placa", titulo: "Placa", tipo: "texto", valor: (p) => p.placa, claseCelda: "whitespace-nowrap px-2 py-1.5 font-semibold" },
    { clave: "veh", titulo: "Veh.", tipo: "texto", valor: (p) => p.vehiculo },
    { clave: "viajes", titulo: "Viajes", tipo: "numero", valor: (p) => p.viajes },
    { clave: "revisar", titulo: "Por revisar", tipo: "numero", valor: (p) => p.porRevisar },
    {
      clave: "alertas", titulo: "Alertas", tipo: "numero", valor: (p) => p.alertas,
      claseCelda: (p) => `whitespace-nowrap px-2 py-1.5 tabular-nums ${p.alertas ? "font-bold text-red-700" : ""}`,
    },
    { clave: "sub", titulo: "Subidas", tipo: "numero", valor: (p) => p.subidas },
    { clave: "baj", titulo: "Bajadas", tipo: "numero", valor: (p) => p.bajadas },
    {
      clave: "difsb", titulo: "Dif. S-B", tipo: "numero", valor: (p) => p.difSB, render: (p) => conSigno(p.difSB),
      claseCelda: (p) => `whitespace-nowrap px-2 py-1.5 tabular-nums ${p.viajesSbAlta ? "font-bold text-violet-700" : ""}`,
    },
    { clave: "sbalta", titulo: `Viajes S-B > ${UMBRAL_SB}`, tipo: "numero", valor: (p) => p.viajesSbAlta },
  ];
  return <TablaFiltrable id="timbradas-placas" filas={placas} columnas={columnas} claveFila={(p) => p.placa} onFila={(p) => onElegir(p.placa)} />;
}

function Dato({ etiqueta, valor, gris }: { etiqueta: string; valor: React.ReactNode; gris?: boolean }) {
  return (
    <div className={`rounded-lg px-2.5 py-1.5 ${gris ? "bg-slate-100" : "bg-slate-50"}`}>
      <div className="text-[11px] text-text-tertiary">{etiqueta}</div>
      <div className="font-semibold tabular-nums text-text-primary">{valor ?? "—"}</div>
    </div>
  );
}

/** Una solicitud por viaje: la vigente si la hay; si no, la anulada más reciente. */
function porNumeroVigente(lista: SolicitudCamaras[]): Map<number, SolicitudCamaras> {
  const m = new Map<number, SolicitudCamaras>();
  for (const s of lista) {
    const ya = m.get(s.numero);
    const mejor = !ya
      || (ya.anuladaAt && !s.anuladaAt)
      || (!!ya.anuladaAt === !!s.anuladaAt && s.solicitadoAt > ya.solicitadoAt);
    if (mejor) m.set(s.numero, s);
  }
  return m;
}

function DetalleViaje({
  fila: f, fecha, marca, puedeRevisar, politicaNueva, novedades, solicitud, solicitudCaja, onNovedadCreada, onGuardado, onQuitado,
}: {
  fila: FilaRevision;
  fecha: string;
  marca: MarcaRevision | undefined;
  puedeRevisar: boolean;
  politicaNueva: boolean;
  novedades: NovedadRevision[];
  solicitud: SolicitudCamaras | undefined;
  /** Recobro por timbradas no cobradas en caja del viaje, si existe. */
  solicitudCaja: SolicitudCamaras | undefined;
  onNovedadCreada: (n: NovedadRevision) => void;
  onGuardado: (m: MarcaRevision) => void;
  onQuitado: (numero: number) => void;
}) {
  const router = useRouter();
  const [resultado, setResultado] = useState<string>(marca?.resultado ?? "");
  const [nota, setNota] = useState(marca?.nota ?? "");
  const [guardando, startGuardar] = useTransition();
  const [creandoNov, setCreandoNov] = useState(false);
  const [nuevaNov, setNuevaNov] = useState("");
  const [creando, startCrear] = useTransition();
  const td = Object.entries(f.tdPorTipo).sort((a, b) => b[1] - a[1]);
  const dctoReal = f.timR != null && f.timNeto != null ? f.timR - f.timNeto : null;
  const novSel = novedades.find((n) => n.nombre === resultado) ?? null;
  // Recobro por cartulina: la auxiliar digita la diferencia sin justificar;
  // se sugiere lo que el descuento real pasa del autorizado.
  const sugerida = excesoDescuento(f);
  const [diferencia, setDiferencia] = useState(sugerida != null ? String(sugerida) : "");
  const recobroCartulina = solicitud?.tipo === "cartulina" && !solicitud.anuladaAt ? solicitud : null;
  const pideDiferencia = !!novSel?.generaRecobro && !recobroCartulina;
  const difNum = diferencia.trim() === "" ? null : Number(diferencia);
  // Timbradas no cobradas en caja: tope en el descuento real del viaje.
  const recobroCaja = solicitudCaja && !solicitudCaja.anuladaAt ? solicitudCaja : null;
  const pideNoCobradas = !!novSel?.recobroCaja && !recobroCaja;
  const topeCaja = dctoReal;
  const [noCobradas, setNoCobradas] = useState(topeCaja != null && topeCaja > 0 ? String(topeCaja) : "");
  const noCobNum = noCobradas.trim() === "" ? null : Number(noCobradas);

  function guardar() {
    startGuardar(async () => {
      const r = await marcarViajeRevisado({
        fecha, numero: f.numero, placa: f.placa, viaje: f.viaje, resultado: resultado || null, nota, estadoCalculado: f.estado,
        vehiculoCodigo: f.vehiculo, conductorCedula: f.codConductor, conductorNombre: f.conductor, ruta: f.ruta,
        diferenciaRecobro: pideDiferencia ? difNum : null,
        timbradasNoCobradas: pideNoCobradas ? noCobNum : null,
      });
      if (r.success && r.marca) {
        onGuardado(r.marca);
        toast.success(
          r.recobro
            ? `Revisión guardada. Recobro${r.recobro.tipo === "caja" ? " por timbradas no cobradas en caja" : ""} de ${r.recobro.diferencia} timbradas por ${pesos(r.recobro.valor)} enviado a caja.`
            : novSel?.enviaACamaras ? "Revisión guardada y enviada a cámaras." : "Revisión guardada.",
        );
        if (r.recobro) router.refresh();
      } else toast.error(r.error ?? "No se pudo guardar.");
    });
  }

  function crearNovedad() {
    const nombre = nuevaNov.trim();
    if (nombre.length < 3) { toast.error("Escribe un nombre más largo."); return; }
    startCrear(async () => {
      const r = await crearNovedadRevision(nombre);
      if (r.success && r.novedad) {
        onNovedadCreada(r.novedad);
        setResultado(r.novedad.nombre);
        setNuevaNov("");
        setCreandoNov(false);
        toast.success("Novedad creada.");
      } else toast.error(r.error ?? "No se pudo crear la novedad.");
    });
  }
  function quitar() {
    startGuardar(async () => {
      const r = await quitarRevisionViaje(fecha, f.numero);
      if (r.success) { onQuitado(f.numero); setResultado(""); setNota(""); toast.success("Revisión quitada."); }
      else toast.error(r.error ?? "No se pudo quitar.");
    });
  }

  return (
    <>
      <SheetHeader>
        <SheetTitle>{f.placa} · bus {f.vehiculo ?? "—"} · viaje {f.viaje}</SheetTitle>
        <SheetDescription>
          {f.conductor ?? "Sin conductor"}{f.codConductor ? ` (${f.codConductor})` : ""} · {f.ruta ?? "Sin ruta"} · despacho n.º {f.numero}
        </SheetDescription>
      </SheetHeader>
      <div className="space-y-4 px-4 pb-6 text-sm">
        <div className={`rounded-lg border px-3 py-2 ${ESTILO[f.estado].chip}`}>
          <div className="font-semibold">{f.estado}</div>
          <div className="text-xs">{ACCION_REQUERIDA[f.estado]} · despacho en estado {f.estadoDespacho}</div>
        </div>

        <div className="grid grid-cols-3 gap-2">
          <Dato etiqueta="Salida" valor={f.horaSalida} />
          <Dato etiqueta="Llegada" valor={f.horaLlegada === "00:00:00" ? "Sin llegada" : f.horaLlegada} />
          {!politicaNueva && <Dato etiqueta="Sensor" valor={f.sensor} />}
        </div>

        <div>
          <h3 className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-text-tertiary">Puntos virtuales (terminal)</h3>
          <div className="grid grid-cols-3 gap-2">
            <Dato gris etiqueta="Reg. salida" valor={fmt(f.regSalida)} />
            <Dato gris etiqueta="Reg. llegada" valor={fmt(f.regLlegada)} />
            <Dato gris etiqueta="Ac. registradora" valor={fmt(f.acReg)} />
            <Dato gris etiqueta="Ac. subidas" valor={fmt(f.acSub)} />
            <Dato gris etiqueta="Ac. bajadas" valor={fmt(f.acBaj)} />
            <Dato gris etiqueta="Dif. subidas − bajadas" valor={f.difSB == null ? null : conSigno(f.difSB)} />
          </div>
          {sbAlta(f) && (
            <p className="mt-2 rounded-lg bg-violet-50 px-2.5 py-1.5 text-xs text-violet-800">
              Subidas y bajadas no cuadran por más de {UMBRAL_SB}: posible falla del sensor de puertas.
            </p>
          )}
          {f.acSub == null && f.estado !== "N/A - No Despachado" && f.estado !== "Revisar - Datos Incompletos" && (
            <p className="mt-2 text-xs text-text-tertiary">No se encontró el evento de salida o de llegada del terminal para esta placa.</p>
          )}
        </div>

        <div>
          <h3 className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-text-tertiary">
            {f.estado === "Sin Recaudo - Con Timbradas" ? "Timbradas del despacho (sin recaudo)" : "Recaudo"}
          </h3>
          <div className="grid grid-cols-4 gap-2">
            <Dato etiqueta="Tim R" valor={fmt(f.timR)} />
            <Dato etiqueta="Dcto VR" valor={fmt(f.dctoVr)} />
            <Dato etiqueta="TD Dcto" valor={fmt(f.tdDcto)} />
            <Dato etiqueta="Tim Neto" valor={fmt(f.timNeto)} />
          </div>
          {politicaNueva && f.autorizado != null && (
            <p className="mt-2 text-xs text-text-secondary">
              Descuento real {dctoReal ?? "—"} · autorizado por la tabla {f.autorizado} · actualización de conteo {f.tdDcto ?? 0}.
            </p>
          )}
        </div>

        <div>
          <h3 className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-text-tertiary">Timbradas descontadas del viaje</h3>
          {td.length ? (
            <ul className="divide-y divide-border rounded-lg border border-border">
              {td.map(([tipo, n]) => (
                <li key={tipo} className="flex justify-between px-2.5 py-1.5 text-xs">
                  <span>{tipo}</span><span className="font-semibold tabular-nums">{fmt(n)}</span>
                </li>
              ))}
            </ul>
          ) : <p className="text-xs text-text-tertiary">Sin descuentos registrados.</p>}
        </div>

        {f.observacion && (
          <div className="flex gap-2 rounded-lg bg-slate-50 px-3 py-2 text-xs text-text-secondary">
            <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            <ul className="space-y-1">{f.observacion.split("; ").map((o) => <li key={o}>{o}</li>)}</ul>
          </div>
        )}

        <div className="space-y-2 border-t border-border pt-3">
          <h3 className="text-xs font-semibold uppercase tracking-wide text-text-tertiary">Revisión</h3>
          {marca && (
            <p className="text-xs text-text-secondary">
              Revisado{marca.resultado ? ` · ${marca.resultado}` : ""} — {marca.revisadoPorEmail ?? "—"}, {new Date(marca.revisadoAt).toLocaleString("es-CO")}
              {marca.estadoCalculado && marca.estadoCalculado !== f.estado && (
                <span className="mt-1 block text-amber-700">
                  Al revisarlo el viaje estaba en «{marca.estadoCalculado}»; hoy el cálculo da «{f.estado}» (GEMA cambió los datos).
                </span>
              )}
            </p>
          )}
          {recobroCaja && (
            <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
              <span className="font-semibold">
                Timbradas no cobradas en caja · {recobroCaja.diferencia ?? "—"} timbradas
                {recobroCaja.valorRecobro != null ? ` · ${pesos(recobroCaja.valorRecobro)}` : ""}
              </span>
              <span className="mt-0.5 block opacity-80">
                {recobroCaja.resueltoPorEmail ?? "—"} · se cobra al conductor en caja. Para cambiarlo, pida una corrección.
              </span>
            </div>
          )}
          {/* Resultado de la revisión de cámaras, si ya la resolvieron. */}
          {recobroCartulina ? (
            <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
              <span className="font-semibold">
                Recobro por cartulina · {recobroCartulina.diferencia ?? "—"} timbradas
                {recobroCartulina.valorRecobro != null ? ` · ${pesos(recobroCartulina.valorRecobro)}` : ""}
              </span>
              <span className="mt-0.5 block opacity-80">
                {recobroCartulina.resueltoPorEmail ?? "—"} · lo gestiona caja. Para cambiarlo, pida una corrección.
              </span>
            </div>
          ) : solicitud && !solicitud.anuladaAt && (
            <div className={`rounded-lg border px-3 py-2 text-xs ${solicitud.estado === "resuelto" ? "border-emerald-200 bg-emerald-50 text-emerald-900" : "border-amber-200 bg-amber-50 text-amber-900"}`}>
              {solicitud.estado === "resuelto" ? (
                <>
                  <span className="font-semibold">Cámaras: {solicitud.resultado ? RESULTADO_CAMARAS_LABEL[solicitud.resultado] : "Resuelto"}</span>
                  {solicitud.notaCamaras ? ` · ${solicitud.notaCamaras}` : ""}
                  <span className="mt-0.5 block opacity-80">{solicitud.resueltoPorEmail ?? "—"}</span>
                </>
              ) : (
                <span className="font-semibold">Enviado a revisión de cámaras · pendiente</span>
              )}
            </div>
          )}
          {puedeRevisar ? (
            <>
              <select
                value={resultado} onChange={(e) => setResultado(e.target.value)}
                className="w-full rounded-lg border border-border bg-white px-2 py-1.5 text-sm" aria-label="Resultado de la revisión"
              >
                <option value="">Sin resultado (solo revisado)</option>
                {novedades.map((n) => <option key={n.clave} value={n.nombre}>{n.nombre}</option>)}
              </select>
              {novSel?.enviaACamaras && !solicitud && (
                <p className="text-xs text-amber-700">Al guardar se abrirá una solicitud en la revisión de cámaras.</p>
              )}
              {pideDiferencia && (
                <div className="space-y-1.5 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2">
                  <p className="rounded-md border border-amber-300 bg-white px-2 py-1.5 text-xs text-amber-900">
                    <span className="font-semibold">Ojo:</span> esta novedad es para la diferencia sin justificar (el descuento pasa de lo
                    autorizado). Si la cartulina física registra timbradas que la caja descontó y no cobró, use
                    {" "}<span className="font-semibold">«Timbradas no cobradas en caja»</span>.
                  </p>
                  <label className="flex items-center justify-between gap-2 text-xs font-medium text-amber-900">
                    Timbradas sin justificar
                    <input
                      type="number" inputMode="numeric" min={1} max={500} value={diferencia}
                      onChange={(e) => setDiferencia(e.target.value)}
                      className="w-24 rounded-lg border border-amber-300 bg-white px-2 py-1 text-right text-sm"
                    />
                  </label>
                  <p className="text-xs text-amber-800">
                    {sugerida != null ? `Sugerido: el descuento real pasa ${sugerida} del autorizado. ` : ""}
                    {difNum != null && Number.isInteger(difNum) && difNum > 0
                      ? `Valor aproximado ${pesos(difNum * tarifaDelDia(fecha))} (el definitivo sale con el pasaje del viaje en GEMA). `
                      : ""}
                    Al guardar se crea el recobro y pasa a caja; la observación es obligatoria.
                  </p>
                </div>
              )}
              {pideNoCobradas && (
                <div className="space-y-1.5 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2">
                  {topeCaja == null || topeCaja <= 0 ? (
                    <p className="text-xs text-amber-800">
                      {topeCaja == null
                        ? "El viaje aún no tiene recaudo en GEMA: no hay descuento de caja que cobrar."
                        : "La caja no descontó timbradas en este viaje: no hay nada no cobrado."}
                    </p>
                  ) : (
                    <>
                      <label className="flex items-center justify-between gap-2 text-xs font-medium text-amber-900">
                        Timbradas no cobradas (cartulina física)
                        <input
                          type="number" inputMode="numeric" min={1} max={topeCaja} value={noCobradas}
                          onChange={(e) => setNoCobradas(e.target.value)}
                          className="w-24 rounded-lg border border-amber-300 bg-white px-2 py-1 text-right text-sm"
                        />
                      </label>
                      <p className="text-xs text-amber-800">
                        Máximo {topeCaja}: el descuento que hizo la caja en el viaje.{" "}
                        {noCobNum != null && Number.isInteger(noCobNum) && noCobNum > 0 && noCobNum <= topeCaja
                          ? `Valor aproximado ${pesos(noCobNum * tarifaDelDia(fecha))} (el definitivo sale con el pasaje del viaje en GEMA). `
                          : ""}
                        Al guardar se crea el recobro al conductor y pasa a caja; la observación es obligatoria.
                      </p>
                    </>
                  )}
                </div>
              )}
              {creandoNov ? (
                <div className="flex gap-2">
                  <input
                    value={nuevaNov} onChange={(e) => setNuevaNov(e.target.value)} maxLength={80}
                    placeholder="Nombre de la nueva novedad" autoFocus
                    onKeyDown={(e) => { if (e.key === "Enter") crearNovedad(); }}
                    className="flex-1 rounded-lg border border-border bg-white px-2 py-1.5 text-sm"
                  />
                  <button type="button" onClick={crearNovedad} disabled={creando} className="rounded-lg bg-primary px-3 py-1.5 text-sm font-medium text-white disabled:opacity-50">
                    {creando ? <Loader2 className="h-4 w-4 animate-spin" /> : "Agregar"}
                  </button>
                  <button type="button" onClick={() => { setCreandoNov(false); setNuevaNov(""); }} className="rounded-lg border border-border px-2 py-1.5 text-sm">
                    <X className="h-4 w-4" />
                  </button>
                </div>
              ) : (
                <button type="button" onClick={() => setCreandoNov(true)} className="text-xs font-medium text-primary hover:underline">
                  + Nueva novedad
                </button>
              )}
              <textarea
                value={nota} onChange={(e) => setNota(e.target.value)} maxLength={500} rows={3} placeholder="Nota (soporte, a quién se escaló…)"
                className="w-full rounded-lg border border-border bg-white px-2 py-1.5 text-sm"
              />
              <div className="flex gap-2">
                <button
                  type="button" onClick={guardar} disabled={guardando}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-primary px-3 py-1.5 text-sm font-medium text-white hover:bg-primary/90 disabled:opacity-50"
                >
                  {guardando && <Loader2 className="h-4 w-4 animate-spin" />} {marca ? "Guardar cambios" : "Marcar revisado"}
                </button>
                {marca && (
                  <button type="button" onClick={quitar} disabled={guardando} className="rounded-lg border border-border px-3 py-1.5 text-sm hover:bg-slate-50 disabled:opacity-50">
                    Quitar revisión
                  </button>
                )}
              </div>
            </>
          ) : (
            !marca && <p className="text-xs text-text-tertiary">Tu usuario no puede registrar revisiones o la evidencia aún no está disponible.</p>
          )}
        </div>
      </div>
    </>
  );
}
