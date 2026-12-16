import Link from "next/link";
import { redirect } from "next/navigation";
import { ArrowLeft, Stethoscope } from "lucide-react";
import { canAccess, getCurrentPermissions, puedeEditarEn } from "@/lib/permissions";
import { infoRegistroHistorico } from "@/lib/seleccion/estadisticas-examenes-servidor";
import { filasReporteExamenes } from "@/lib/seleccion/reporte-examenes-servidor";
import { leerLaboratorios } from "@/lib/seleccion/laboratorios-servidor";
import { ETIQUETA_ETAPA, ETIQUETA_SIN_PROCESO, SIN_PROCESO, conteoPorEstado, laboratorioCorto, resolverPeriodoReporte, resultadoEnTexto } from "@/lib/seleccion/reporte-examenes";
import { calcularEstadisticasExamenes, type ConteoFase, type FilaCausa } from "@/lib/seleccion/estadisticas-examenes";
import { ETIQUETA_DIFERENCIA, INICIO_COMPARACION, type DiferenciaExamen } from "@/lib/seleccion/diferencias-examenes";
import { PROCESO_ESTADOS } from "@/lib/contratacion/constants";
import { BarrasConPorcentaje } from "@/components/graficos/graficos-comunicaciones";
import { PestanasIndicadores, periodoDeLaUrl } from "../pestanas-indicadores";
import { CargarRegistro } from "./cargar-registro";
import { HerramientasIndicadores } from "@/components/indicadores/herramientas-indicadores";

export const dynamic = "force-dynamic";

const RUTA = "/candidatos/indicadores/examenes";
type Parametro = string | string[] | undefined;
const primero = (v: Parametro) => (Array.isArray(v) ? v[0] : v);
const fmt = (n: number) => n.toLocaleString("es-CO");
const pct = (n: number, de: number) => (de ? `${Math.round((n / de) * 100)} %` : "—");
const MES = new Intl.DateTimeFormat("es-CO", { timeZone: "UTC", month: "long" });
const nombreMes = (m: string) => (/^\d{4}-\d{2}$/.test(m) ? MES.format(new Date(`${m}-15T12:00:00Z`)).replace(/^./, (c) => c.toUpperCase()) : "Sin fecha");
const FECHA_HORA = new Intl.DateTimeFormat("es-CO", { timeZone: "America/Bogota", dateStyle: "medium", timeStyle: "short" });
const fechaCorta = (f: string | null | undefined) => (f ? f.split("-").reverse().join("/") : "—");
/** Filas de aspirantes que se muestran en pantalla (el Excel trae todas). */
const MAX_FILAS = 300;

/**
 * Candidatos › Indicadores › Exámenes médicos (27-nov-2026): las cifras del
 * registro de exámenes de ingreso de Salud Ocupacional (el Excel cargado más lo
 * registrado en Gestivo). Desde el 1-dic-2026 todo sale del filtro de la URL:
 * `desde`/`hasta` (por defecto, el año en curso hasta hoy), `laboratorio` y
 * `estado` (estado actual del candidato); «Buscar» recarga la pantalla y
 * «Descargar Excel» baja lo mismo.
 */
export default async function IndicadoresExamenesPage({ searchParams }: { searchParams: Promise<Record<string, Parametro>> }) {
  const perms = await getCurrentPermissions();
  if (!canAccess(perms, "candidatos")) redirect("/");
  const sp = await searchParams;
  const hoy = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Bogota" }).format(new Date());
  const periodo = resolverPeriodoReporte(primero(sp.desde) ?? `${hoy.slice(0, 4)}-01-01`, primero(sp.hasta) ?? hoy, hoy);
  const laboratorio = (primero(sp.laboratorio) ?? "").trim() || null;
  const estado = (primero(sp.estado) ?? "").trim() || null;
  const [{ filas, historicoDisponible, diferencias, cargadoEl }, registro, labsGestivo] = await Promise.all([
    filasReporteExamenes(periodo, { laboratorio, estado }),
    infoRegistroHistorico().catch(() => null),
    leerLaboratorios().catch(() => []),
  ]);
  // Las cifras cuentan a quien hizo la fase 1 en el periodo (cada uno en el mes de su fase 1).
  const e = calcularEstadisticasExamenes(filas.filter((f) => f.enPeriodo !== "Fase 2"));
  const t = e.total;
  const porEstado = conteoPorEstado(filas);
  const laboratorios = [...new Set([...labsGestivo.map((l) => laboratorioCorto(l.nombre)), ...e.laboratorios.map((l) => laboratorioCorto(l.laboratorio)), laboratorioCorto(laboratorio)])]
    .filter((l): l is string => !!l && l !== "SIN")
    .sort();
  const filtrosUrl = (desde: string, hasta: string) => {
    const q = new URLSearchParams({ desde, hasta });
    if (laboratorio) q.set("laboratorio", laboratorio);
    if (estado) q.set("estado", estado);
    return `${RUTA}?${q.toString()}`;
  };
  const anioActual = Number(hoy.slice(0, 4));
  const atajos = [
    { etiqueta: "Este mes", desde: `${hoy.slice(0, 7)}-01`, hasta: hoy },
    ...(registro?.anios ?? [anioActual]).map((a) => ({ etiqueta: String(a), desde: `${a}-01-01`, hasta: a === anioActual ? hoy : `${a}-12-31` })),
  ];
  const textoPeriodo = `del ${fechaCorta(periodo.desde)} al ${fechaCorta(periodo.hasta)}`;

  return (
    <div className="mx-auto w-full max-w-6xl p-4 pb-20 sm:p-6 md:pb-6 lg:p-8">
      <Link href="/candidatos" className="mb-4 inline-flex items-center gap-1.5 text-xs text-text-tertiary hover:text-text-primary">
        <ArrowLeft className="h-3.5 w-3.5" /> Volver a Candidatos
      </Link>
      <div className="mb-4 flex flex-wrap items-start gap-3">
        <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-primary/10">
          <Stethoscope className="h-5 w-5 text-primary" />
        </div>
        <div className="min-w-0 flex-1 basis-60">
          <h1 className="text-xl font-bold tracking-tight text-text-primary sm:text-2xl">Exámenes médicos de ingreso</h1>
          <p className="mt-1 text-sm text-text-tertiary">
            Aspirantes con la fase 1 o la fase 2 {textoPeriodo}. Junta el registro de Salud Ocupacional cargado del Excel y lo registrado en Gestivo; quien esté en los dos se cuenta una vez. Cuenta el día del examen que dice la ficha, no el día en que se marcó el resultado. El estado es el actual del candidato en Gestivo.
          </p>
        </div>
        <CargarRegistro puedeEditar={puedeEditarEn(perms, "candidatos")} />
      </div>

      <PestanasIndicadores actual="examenes" periodo={periodoDeLaUrl(sp)} />
      <HerramientasIndicadores titulo="Exámenes médicos de ingreso" contexto={`Aspirantes ${textoPeriodo}${laboratorio ? ` · ${laboratorio}` : ""}`} />

      {/* 1-dic-2026 (GH): un solo filtro para la pantalla y el Excel; «Buscar» recarga con el periodo elegido. */}
      <form key={`${periodo.desde}|${periodo.hasta}|${laboratorio ?? ""}|${estado ?? ""}`} action={RUTA} method="get" className="mb-3 flex flex-wrap items-end gap-3 rounded-xl border border-border bg-white p-3 text-sm">
        <label className="flex flex-col gap-1 text-xs text-text-tertiary">
          Desde
          <input type="date" name="desde" defaultValue={periodo.desde} required className="rounded-lg border border-border px-2 py-1 text-sm text-text-primary" />
        </label>
        <label className="flex flex-col gap-1 text-xs text-text-tertiary">
          Hasta
          <input type="date" name="hasta" defaultValue={periodo.hasta} required className="rounded-lg border border-border px-2 py-1 text-sm text-text-primary" />
        </label>
        <label className="flex flex-col gap-1 text-xs text-text-tertiary">
          Laboratorio
          <select name="laboratorio" defaultValue={laboratorioCorto(laboratorio) ?? ""} className="rounded-lg border border-border px-2 py-1 text-sm text-text-primary">
            <option value="">Todos</option>
            {laboratorios.map((l) => (
              <option key={l} value={l}>
                {l}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1 text-xs text-text-tertiary">
          Estado del candidato
          <select name="estado" defaultValue={estado ?? ""} className="rounded-lg border border-border px-2 py-1 text-sm text-text-primary">
            <option value="">Todos</option>
            {PROCESO_ESTADOS.map((x) => (
              <option key={x.value} value={x.value}>
                {x.label}
              </option>
            ))}
            <option value={SIN_PROCESO}>{ETIQUETA_SIN_PROCESO}</option>
          </select>
        </label>
        <button type="submit" className="rounded-lg bg-primary px-3 py-1.5 text-sm font-medium text-white hover:opacity-90">
          Buscar
        </button>
        <button type="submit" formAction="/api/seleccion/examenes" className="rounded-lg border border-border bg-white px-3 py-1.5 text-sm font-medium text-text-secondary hover:bg-slate-50">
          Descargar Excel
        </button>
        {(laboratorio || estado) && (
          <Link href={`${RUTA}?desde=${periodo.desde}&hasta=${periodo.hasta}`} className="self-center text-xs text-text-tertiary underline hover:text-text-primary">
            Quitar filtros
          </Link>
        )}
        <p className="basis-full text-[11px] text-text-tertiary">
          El Excel trae cada aspirante con laboratorio, fechas, cuándo salió la orden, resultado de cada fase, hasta dónde llegó (en la fase 1, no apto por columna o por sustancias psicoactivas por separado) y el estado del candidato, con un resumen por laboratorio para la prefactura.
        </p>
      </form>

      <div className="mb-4 flex flex-wrap items-center gap-2 text-sm">
        <span className="text-text-tertiary">Atajos:</span>
        {atajos.map((a) => (
          <Link
            key={a.etiqueta}
            href={filtrosUrl(a.desde, a.hasta)}
            className={`rounded-lg px-3 py-1 ${a.desde === periodo.desde && a.hasta === periodo.hasta ? "bg-primary text-white" : "border border-border bg-white text-text-secondary hover:bg-slate-50"}`}
          >
            {a.etiqueta}
          </Link>
        ))}
        {registro && (
          <span className="ml-auto text-xs text-text-tertiary">
            Registro cargado: {fmt(registro.filas)} filas{registro.ultimaCarga ? ` · última carga ${FECHA_HORA.format(new Date(registro.ultimaCarga))}` : ""}
            {registro.archivo ? ` («${registro.archivo}»)` : ""}
          </span>
        )}
      </div>

      {!historicoDisponible && (
        <p className="mb-4 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800">Falta aplicar la migración 20261128035646 (registro histórico de exámenes): solo sale lo registrado en Gestivo.</p>
      )}

      {filas.length === 0 ? (
        <p className="rounded-xl border border-dashed border-border bg-white p-8 text-center text-sm text-text-tertiary">
          No hay aspirantes con exámenes {textoPeriodo}
          {laboratorio || estado ? " con esos filtros" : ""}. Si falta el histórico, cargue el Excel del registro de Salud Ocupacional.
        </p>
      ) : (
        <div id="indicadores-contenido" className="space-y-4">
          <section>
            <h2 className="sr-only">Resumen del periodo</h2>
            <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
            <Cifra etiqueta="Citados a la fase 1" valor={fmt(t.citados)} />
            <Cifra etiqueta="Aptos para contratar" valor={fmt(t.aptosContratar)} nota={`${pct(t.aptosContratar, t.citados)} de los citados`} />
            <Cifra etiqueta="No aptos" valor={fmt(t.fase1.no_apto + t.fase2.no_apto)} nota={`fase 1: ${fmt(t.fase1.no_apto)} · fase 2: ${fmt(t.fase2.no_apto)}`} />
            <Cifra etiqueta="Desistieron en la fase 1" valor={fmt(t.fase1.desistio)} nota={`${pct(t.fase1.desistio, t.citados)} de los citados`} alerta />
            <Cifra etiqueta="Desistieron en la fase 2" valor={fmt(t.fase2.desistio)} nota={`${pct(t.fase2.desistio, t.fase1.apto)} de los que pasaron la fase 1`} />
            </div>
          </section>

          <Seccion encabezado="Por mes" ayuda="Cada aspirante cuenta en el mes de su fase 1. La fase 2 solo la hacen los aptos de la fase 1.">
            <div className="overflow-x-auto">
              <table className="w-full min-w-[860px] text-sm">
                <thead className="text-xs text-text-tertiary">
                  <tr className="border-b border-border">
                    <th rowSpan={2} className="px-2 py-1.5 text-left font-medium">Mes</th>
                    <th rowSpan={2} className="px-2 py-1.5 text-right font-medium">Citados</th>
                    <th colSpan={4} className="border-l border-border px-2 py-1 text-center font-medium">Fase 1</th>
                    <th colSpan={4} className="border-l border-border px-2 py-1 text-center font-medium">Fase 2</th>
                    <th rowSpan={2} className="border-l border-border px-2 py-1.5 text-right font-medium">Aptos para contratar</th>
                  </tr>
                  <tr className="border-b border-border">
                    {["Apto", "No apto", "Desistió", "Pend./aplaz."].map((h) => (
                      <th key={`f1${h}`} className={`px-2 py-1 text-right font-medium ${h === "Apto" ? "border-l border-border" : ""}`}>
                        {h}
                      </th>
                    ))}
                    {["Apto", "No apto", "Desistió", "Pend./aplaz."].map((h) => (
                      <th key={`f2${h}`} className={`px-2 py-1 text-right font-medium ${h === "Apto" ? "border-l border-border" : ""}`}>
                        {h}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {e.meses.map((m) => (
                    <FilaMes key={m.mes} etiqueta={nombreMes(m.mes)} citados={m.citados} f1={m.fase1} f2={m.fase2} aptos={m.aptosContratar} />
                  ))}
                  <FilaMes etiqueta="Total" citados={t.citados} f1={t.fase1} f2={t.fase2} aptos={t.aptosContratar} total />
                </tbody>
              </table>
            </div>
          </Seccion>

          <div className="grid gap-4 lg:grid-cols-2">
            <Seccion encabezado="Por qué desistieron" ayuda="Causa anotada al desistir. «Sin explicación»: no contestó o no dijo por qué.">
              <p className="mb-1 text-xs font-medium text-text-secondary">Fase 1 ({fmt(t.fase1.desistio)})</p>
              <BarrasConPorcentaje filas={barras(e.causasDesistio.fase1)} total={t.fase1.desistio} unidad="aspirantes" anchoEtiqueta={170} />
              {t.fase2.desistio > 0 && (
                <>
                  <p className="mb-1 mt-3 text-xs font-medium text-text-secondary">Fase 2 ({fmt(t.fase2.desistio)})</p>
                  <BarrasConPorcentaje filas={barras(e.causasDesistio.fase2)} total={t.fase2.desistio} unidad="aspirantes" anchoEtiqueta={170} />
                </>
              )}
            </Seccion>
            <Seccion encabezado="Por qué no fueron aptos" ayuda="Causa médica anotada (una persona puede tener varias). Las dos fases juntas.">
              <BarrasConPorcentaje filas={barras(e.causasNoApto)} total={t.fase1.no_apto + t.fase2.no_apto} unidad="aspirantes" anchoEtiqueta={170} />
            </Seccion>
          </div>

          <Seccion encabezado="Por laboratorio">
            <table className="w-full text-sm">
              <thead className="text-xs text-text-tertiary">
                <tr className="border-b border-border">
                  <th className="px-2 py-1.5 text-left font-medium">Laboratorio</th>
                  <th className="px-2 py-1.5 text-right font-medium">Citados</th>
                  <th className="px-2 py-1.5 text-right font-medium">Aptos para contratar</th>
                  <th className="px-2 py-1.5 text-right font-medium">No aptos</th>
                  <th className="px-2 py-1.5 text-right font-medium">Desistieron</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {e.laboratorios.map((l) => (
                  <tr key={l.laboratorio}>
                    <td className="px-2 py-1.5">{l.laboratorio}</td>
                    <td className="px-2 py-1.5 text-right tabular-nums">{fmt(l.citados)}</td>
                    <td className="px-2 py-1.5 text-right tabular-nums">
                      {fmt(l.aptosContratar)} <span className="text-xs text-text-tertiary">{pct(l.aptosContratar, l.citados)}</span>
                    </td>
                    <td className="px-2 py-1.5 text-right tabular-nums">
                      {fmt(l.noApto)} <span className="text-xs text-text-tertiary">{pct(l.noApto, l.citados)}</span>
                    </td>
                    <td className="px-2 py-1.5 text-right tabular-nums">
                      {fmt(l.desistio)} <span className="text-xs text-text-tertiary">{pct(l.desistio, l.citados)}</span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Seccion>

          <Seccion encabezado="Estado actual de los candidatos" ayuda="Dónde está hoy cada aspirante del periodo en Gestivo (su proceso más reciente con esa cédula). «Sin proceso en Gestivo»: solo está en el registro de Salud Ocupacional.">
            <BarrasConPorcentaje filas={porEstado.map((x) => ({ clave: x.estado, etiqueta: x.etiqueta, n: x.n }))} total={filas.length} unidad="aspirantes" anchoEtiqueta={210} />
          </Seccion>

          {cargadoEl && periodo.hasta >= INICIO_COMPARACION && (
            <Seccion
              encabezado={`Diferencias con el Excel (${fmt(diferencias.length)})`}
              ayuda={`Compara lo de Gestivo con el Excel de Salud Ocupacional cargado el ${fechaCorta(cargadoEl)}, ${textoPeriodo}. ${periodo.desde < INICIO_COMPARACION ? `Se compara desde el ${fechaCorta(INICIO_COMPARACION)}, cuando los exámenes se empezaron a llevar en Gestivo. ` : ""}No usa los filtros de laboratorio ni de estado.`}
            >
              {periodo.hasta >= cargadoEl && cargadoEl < hoy && (
                <p className="mb-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-1.5 text-xs text-amber-800">
                  De lo hecho desde el {fechaCorta(cargadoEl)} no se puede saber: ese Excel es anterior. Cargue el actual con «Cargar el Excel del registro» para comparar todo el periodo.
                </p>
              )}
              <TablaDiferencias diferencias={diferencias} />
            </Seccion>
          )}

          <Seccion
            encabezado={`Aspirantes del periodo (${fmt(filas.length)})`}
            ayuda={`Quien hizo la fase 1 o la fase 2 ${textoPeriodo}.${filas.length > MAX_FILAS ? ` Se muestran los primeros ${MAX_FILAS}; el Excel trae todos.` : ""}`}
          >
            <div className="max-h-[560px] overflow-auto">
              <table className="w-full min-w-[980px] text-sm">
                <thead className="sticky top-0 bg-white text-xs text-text-tertiary">
                  <tr className="border-b border-border">
                    <th className="px-2 py-1.5 text-left font-medium">Aspirante</th>
                    <th className="px-2 py-1.5 text-left font-medium">Laboratorio</th>
                    <th className="px-2 py-1.5 text-left font-medium">En el periodo</th>
                    <th className="px-2 py-1.5 text-left font-medium">Fase 1</th>
                    <th className="px-2 py-1.5 text-left font-medium">Fase 2</th>
                    <th className="px-2 py-1.5 text-left font-medium">Hasta dónde llegó</th>
                    <th className="px-2 py-1.5 text-left font-medium">Estado del candidato</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {filas.slice(0, MAX_FILAS).map((f) => (
                    <tr key={`${f.cedula}|${f.fechaFase1 ?? f.fechaFase2 ?? ""}`}>
                      <td className="px-2 py-1.5">
                        <span className="block text-text-primary">{f.nombre ?? "—"}</span>
                        <span className="text-xs text-text-tertiary">CC {f.cedula}</span>
                      </td>
                      <td className="px-2 py-1.5">{f.laboratorio ?? "—"}</td>
                      <td className="px-2 py-1.5">{f.enPeriodo}</td>
                      <td className="px-2 py-1.5">
                        {fechaCorta(f.fechaFase1)} <span className="text-xs text-text-tertiary">· {resultadoEnTexto(f.resultadoFase1)}</span>
                      </td>
                      <td className="px-2 py-1.5">
                        {f.resultadoFase2 ? (
                          <>
                            {fechaCorta(f.fechaFase2)} <span className="text-xs text-text-tertiary">· {resultadoEnTexto(f.resultadoFase2)}</span>
                          </>
                        ) : (
                          <span className="text-text-tertiary">No llegó</span>
                        )}
                      </td>
                      <td className="px-2 py-1.5">
                        {ETIQUETA_ETAPA[f.etapa]}
                        {f.causa && <span className="block text-xs text-text-tertiary">{f.causa}</span>}
                        {f.deducido && <span className="block text-xs text-amber-700">Falta registrar el resultado en la ficha</span>}
                      </td>
                      <td className="px-2 py-1.5">{f.estadoCodigo ? f.estadoProceso : <span className="text-text-tertiary">{ETIQUETA_SIN_PROCESO}</span>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Seccion>
        </div>
      )}
    </div>
  );
}

const COLOR_DIFERENCIA: Record<DiferenciaExamen["tipo"], string> = {
  no_coincide: "bg-amber-50 text-amber-800",
  falta_en_gestivo: "bg-red-50 text-red-700",
  falta_en_excel: "bg-slate-100 text-text-secondary",
};

/** Una fila por persona: qué dice cada lado, qué hacer y el enlace para corregirlo. */
function TablaDiferencias({ diferencias }: { diferencias: DiferenciaExamen[] }) {
  if (!diferencias.length) return <p className="text-sm text-text-tertiary">Todo coincide en lo que se puede comparar.</p>;
  return (
    <div className="max-h-[480px] overflow-auto">
      <table className="w-full min-w-[980px] text-sm">
        <thead className="sticky top-0 bg-white text-xs text-text-tertiary">
          <tr className="border-b border-border">
            {["Aspirante", "Diferencia", "Dato", "En el Excel", "En Gestivo", "Qué hacer"].map((h) => (
              <th key={h} className="px-2 py-1.5 text-left font-medium">
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-border">
          {diferencias.slice(0, MAX_FILAS).map((d, i) => (
            <tr key={`${d.cedula}|${i}`} className="align-top">
              <td className="px-2 py-1.5">
                <span className="block text-text-primary">{d.nombre ?? "—"}</span>
                <span className="text-xs text-text-tertiary">CC {d.cedula}</span>
              </td>
              <td className="px-2 py-1.5">
                <span className={`whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium ${COLOR_DIFERENCIA[d.tipo]}`}>{ETIQUETA_DIFERENCIA[d.tipo]}</span>
              </td>
              {(["campo", "excel", "gestivo"] as const).map((k) => (
                <td key={k} className={`px-2 py-1.5 ${k === "campo" ? "whitespace-nowrap text-text-tertiary" : ""}`}>
                  {d.datos.map((x) => (
                    <span key={x.campo} className="block">
                      {x[k]}
                    </span>
                  ))}
                </td>
              ))}
              <td className="px-2 py-1.5 text-xs text-text-secondary">
                {d.queHacer.join(" ")}{" "}
                <Link href={`/candidatos?q=${encodeURIComponent(d.cedula)}`} className="whitespace-nowrap font-medium text-primary hover:underline">
                  {d.tipo === "falta_en_gestivo" ? "Buscarlo" : "Abrir la ficha"}
                </Link>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {diferencias.length > MAX_FILAS && <p className="mt-2 text-xs text-text-tertiary">Se muestran las primeras {MAX_FILAS}; el Excel trae todas.</p>}
    </div>
  );
}

const barras = (filas: FilaCausa[]) => filas.slice(0, 10).map((f) => ({ clave: f.causa, etiqueta: f.causa, n: f.n }));

function FilaMes({ etiqueta, citados, f1, f2, aptos, total = false }: { etiqueta: string; citados: number; f1: ConteoFase; f2: ConteoFase; aptos: number; total?: boolean }) {
  const celda = (n: number, de: number, extra = "") => (
    <td className={`px-2 py-1.5 text-right tabular-nums ${extra}`}>
      {fmt(n)}
      {n > 0 && de > 0 && <span className="ml-1 text-[11px] text-text-tertiary">{pct(n, de)}</span>}
    </td>
  );
  return (
    <tr className={total ? "bg-slate-50 font-semibold" : ""}>
      <td className="px-2 py-1.5">{etiqueta}</td>
      <td className="px-2 py-1.5 text-right tabular-nums">{fmt(citados)}</td>
      {celda(f1.apto, citados, "border-l border-border")}
      {celda(f1.no_apto, citados)}
      {celda(f1.desistio, citados, f1.desistio ? "text-red-700" : "")}
      <td className="px-2 py-1.5 text-right tabular-nums text-text-tertiary">{fmt(f1.pendiente + f1.aplazado)}</td>
      {celda(f2.apto, f1.apto, "border-l border-border")}
      {celda(f2.no_apto, f1.apto)}
      {celda(f2.desistio, f1.apto, f2.desistio ? "text-red-700" : "")}
      <td className="px-2 py-1.5 text-right tabular-nums text-text-tertiary">{fmt(f2.pendiente + f2.aplazado)}</td>
      {celda(aptos, citados, "border-l border-border")}
    </tr>
  );
}

function Seccion({ encabezado, ayuda, children }: { encabezado: string; ayuda?: string; children: React.ReactNode }) {
  return (
    <section className="rounded-xl border border-border bg-white p-4">
      <h2 className="text-sm font-semibold text-text-primary">{encabezado}</h2>
      {ayuda && <p className="mb-3 text-xs text-text-tertiary">{ayuda}</p>}
      {children}
    </section>
  );
}

function Cifra({ etiqueta, valor, nota, alerta = false }: { etiqueta: string; valor: string; nota?: string; alerta?: boolean }) {
  return (
    <div className={`rounded-xl border bg-white p-3 ${alerta ? "border-red-200" : "border-border"}`} data-cifra={etiqueta} data-valor={valor} data-nota={nota ?? ""}>
      <p className="text-xs text-text-tertiary">{etiqueta}</p>
      <p className={`mt-0.5 text-2xl font-bold tabular-nums ${alerta ? "text-red-700" : "text-text-primary"}`}>{valor}</p>
      {nota && <p className="text-[11px] text-text-tertiary">{nota}</p>}
    </div>
  );
}
