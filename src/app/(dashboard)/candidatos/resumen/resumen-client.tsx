"use client";

import { useCallback, useEffect, useMemo, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { ChevronDown, ChevronRight, FileSpreadsheet, FileText, Loader2, RefreshCw, Search } from "lucide-react";
import { toast } from "sonner";
import { ProcesoFormDialog, type VacanteOption } from "@/components/contratacion/procesos-client";
import { SiExporta } from "@/components/permisos/permisos-provider";
import { TONO_ANTECEDENTES, juntas, tonoDeQuien } from "@/components/seleccion/en-que-va";
import { useAvisosProcesos } from "@/hooks/use-avisos-procesos";
import { estadoInfo, type ProcesoContratacion } from "@/lib/contratacion/constants";
import { leerFicha } from "@/lib/lectura-ficha";
import { AYUDA_ETAPAS, DE_QUIEN, type DeQuien } from "@/lib/seleccion/en-que-va";
import { MES_TODOS, agruparPorEtapa, contar, diasEnEtapa, filtrar, terminado, type FilaResumen, type ResumenMes } from "@/lib/seleccion/resumen-mes";
import { descargarExcelResumen, descargarPdfResumen } from "@/lib/seleccion/resumen-mes-exportar";
import { colores } from "@/lib/tema-color";

/** Con la pantalla abierta, los cambios se traen solos, pero no más de una vez en este rato. */
const CADA_MS = 60_000;
const hora = (iso: string) => new Date(iso).toLocaleTimeString("es-CO", { timeZone: "America/Bogota", hour: "numeric", minute: "2-digit" });
const fmt = (n: number) => n.toLocaleString("es-CO");
const COLUMNAS = "md:grid-cols-[minmax(0,1.1fr)_minmax(0,2.4fr)_11.5rem_5.5rem]";

export function ResumenClient({ resumen, mes, meses, vacantes }: { resumen: ResumenMes | null; mes: string; meses: { valor: string; texto: string }[]; vacantes: VacanteOption[] }) {
  const router = useRouter();
  const [leyendo, iniciar] = useTransition();
  const [texto, setTexto] = useState("");
  const [estado, setEstado] = useState<string | null>(null);
  const [deQuien, setDeQuien] = useState<DeQuien | null>(null);
  /** Las etapas que la persona abrió o cerró; las demás, según `abiertaPorDefecto`. */
  const [tocadas, setTocadas] = useState<Record<string, boolean>>({});
  const [ficha, setFicha] = useState<ProcesoContratacion | null>(null);
  const [abriendo, setAbriendo] = useState<string | null>(null);
  const [exportando, setExportando] = useState<"excel" | "pdf" | null>(null);

  const releer = useCallback(() => iniciar(() => router.refresh()), [router]);

  // Cuando algo cambia en un proceso se vuelve a leer, salvo con una ficha abierta.
  const ultima = useRef(0);
  const espera = useRef<number | undefined>(undefined);
  const conFicha = useRef(false);
  useEffect(() => {
    ultima.current = Date.now();
  }, [resumen]);
  useEffect(() => {
    conFicha.current = ficha !== null;
  }, [ficha]);
  useEffect(() => () => window.clearTimeout(espera.current), []);
  useAvisosProcesos(
    useCallback(() => {
      if (espera.current) return;
      espera.current = window.setTimeout(
        () => {
          espera.current = undefined;
          if (!conFicha.current && document.visibilityState === "visible") releer();
        },
        Math.max(0, CADA_MS - (Date.now() - ultima.current))
      );
    }, [releer])
  );

  const filas = useMemo(() => resumen?.filas ?? [], [resumen]);
  const cantidades = useMemo(() => contar(filas), [filas]);
  const visibles = useMemo(() => filtrar(filas, { texto, estado, deQuien }), [filas, texto, estado, deQuien]);
  const grupos = useMemo(() => agruparPorEtapa(visibles), [visibles]);
  const conFiltro = !!(texto.trim() || estado || deQuien);
  const ahora = new Date(resumen?.leido ?? 0);
  const nombreMes = (meses.find((m) => m.valor === mes)?.texto ?? mes).replace("Este mes · ", "");

  function elegirMes(valor: string) {
    setTocadas({});
    iniciar(() => router.push(valor === meses[0].valor ? "/candidatos/resumen" : `/candidatos/resumen?mes=${valor}`));
  }

  function abrir(f: FilaResumen) {
    setAbriendo(f.id);
    leerFicha("procesoCompleto", f.id)
      .then((p) => (p ? setFicha(p) : toast.error("Ese proceso ya no existe.")))
      .catch((e: unknown) => toast.error(e instanceof Error ? e.message : "No se pudo abrir la ficha."))
      .finally(() => setAbriendo(null));
  }

  async function exportar(que: "excel" | "pdf") {
    setExportando(que);
    try {
      const filtros = [estado ? `Etapa: ${estadoInfo(estado)?.label}` : "", deQuien ? DE_QUIEN[deQuien] : "", texto.trim() ? `Búsqueda: ${texto.trim()}` : ""].filter(Boolean);
      await (que === "excel" ? descargarExcelResumen : descargarPdfResumen)({ mes, nombreMes, filas: visibles, filtros, leido: resumen!.leido });
    } catch (e) {
      console.error("[resumen] exportar:", e);
      toast.error("No se pudo generar el archivo. Inténtelo de nuevo.");
    } finally {
      setExportando(null);
    }
  }

  const selector = (
    <select
      value={mes}
      onChange={(e) => elegirMes(e.target.value)}
      disabled={leyendo}
      aria-label="Mes"
      title="Personas cuyo proceso se creó ese mes, en cualquier etapa"
      className="h-9 rounded-lg border border-border bg-white px-2 text-sm font-medium text-text-primary disabled:opacity-60"
    >
      {meses.map((m) => (
        <option key={m.valor} value={m.valor}>
          {m.texto}
        </option>
      ))}
    </select>
  );
  const boton = "inline-flex h-9 items-center gap-1.5 rounded-lg border border-border bg-white px-3 text-sm font-medium text-text-secondary hover:bg-slate-50 disabled:opacity-60";
  const actualizar = (
    <button type="button" className={boton} onClick={releer} disabled={leyendo}>
      <RefreshCw className={`h-4 w-4 ${leyendo ? "animate-spin" : ""}`} /> Actualizar
    </button>
  );

  if (!resumen) {
    return (
      <div className="space-y-3 rounded-xl border border-amber-200 bg-amber-50 p-6 text-sm text-amber-900">
        <p>No se pudo leer el resumen. Espere un momento e inténtelo de nuevo.</p>
        <div className="flex flex-wrap gap-2">
          {selector}
          {actualizar}
        </div>
      </div>
    );
  }

  return (
    <>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        {selector}
        <label className="relative min-w-0 flex-1 basis-56">
          <Search className="pointer-events-none absolute left-2.5 top-2.5 h-4 w-4 text-text-tertiary" />
          <input
            value={texto}
            onChange={(e) => setTexto(e.target.value)}
            placeholder="Buscar por nombre, cédula, celular o lo que falta"
            aria-label="Buscar"
            className="h-9 w-full rounded-lg border border-border bg-white pl-8 pr-3 text-sm text-text-primary"
          />
        </label>
        {actualizar}
        <SiExporta>
          <button type="button" className={boton} onClick={() => void exportar("excel")} disabled={!!exportando || !visibles.length}>
            {exportando === "excel" ? <Loader2 className="h-4 w-4 animate-spin" /> : <FileSpreadsheet className="h-4 w-4" />} Excel
          </button>
          <button type="button" className={boton} onClick={() => void exportar("pdf")} disabled={!!exportando || !visibles.length}>
            {exportando === "pdf" ? <Loader2 className="h-4 w-4 animate-spin" /> : <FileText className="h-4 w-4" />} PDF
          </button>
        </SiExporta>
      </div>

      <section aria-label="Cantidades" className={`mb-4 space-y-3 rounded-xl border border-border bg-white p-4 ${leyendo ? "opacity-60" : ""}`}>
        <div className="flex flex-wrap items-baseline gap-x-6 gap-y-1">
          <Cifra n={cantidades.enCurso} texto="en curso" destacada />
          {mes !== MES_TODOS && (
            <>
              <Cifra n={cantidades.contratados} texto={cantidades.contratados === 1 ? "contratado" : "contratados"} />
              <Cifra n={cantidades.cerrados} texto={cantidades.cerrados === 1 ? "cerrado" : "cerrados"} />
              <Cifra n={cantidades.total} texto="en total" />
            </>
          )}
          <span className="ml-auto text-xs text-text-tertiary">Leído a las {juntas(hora(resumen.leido))}</span>
        </div>

        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
          {cantidades.etapas
            .filter((e) => mes !== MES_TODOS || !terminado(e.estado))
            .map((e) => (
              <button
                key={e.estado}
                type="button"
                disabled={e.n === 0}
                aria-pressed={estado === e.estado}
                title={AYUDA_ETAPAS[e.estado].que}
                onClick={() => setEstado(estado === e.estado ? null : e.estado)}
                className={`flex items-center justify-between gap-2 rounded-lg border px-3 py-2 text-left transition ${estado === e.estado ? "border-primary ring-1 ring-primary/30" : "border-border"} ${e.n ? "hover:border-primary/50" : "opacity-50"}`}
              >
                <span className="min-w-0 text-xs font-medium leading-tight text-text-secondary">{e.etiqueta}</span>
                <span className="rounded-full px-2 py-0.5 text-sm font-bold tabular-nums" style={colores({ backgroundColor: e.bg, color: e.color })}>
                  {fmt(e.n)}
                </span>
              </button>
            ))}
        </div>

        {cantidades.deQuien.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="mr-1 text-xs text-text-tertiary">Los que siguen en curso:</span>
            {cantidades.deQuien.map((q) => (
              <button
                key={q.clave}
                type="button"
                aria-pressed={deQuien === q.clave}
                onClick={() => setDeQuien(deQuien === q.clave ? null : q.clave)}
                className={`rounded-full px-2.5 py-1 text-xs font-medium ${tonoDeQuien(q.clave).chip} ${deQuien === q.clave ? "ring-2 ring-primary" : "hover:opacity-80"}`}
              >
                {q.etiqueta}: <span className="font-bold tabular-nums">{fmt(q.n)}</span>
              </button>
            ))}
          </div>
        )}
      </section>

      {resumen.enCursoDeOtrosMeses > 0 && (
        <p className="mb-3 text-xs text-text-tertiary">
          {resumen.enCursoDeOtrosMeses === 1 ? "Hay 1 persona más en curso cuyo proceso se creó otro mes." : `Hay ${fmt(resumen.enCursoDeOtrosMeses)} personas más en curso cuyo proceso se creó otro mes.`}{" "}
          <button type="button" onClick={() => elegirMes(MES_TODOS)} className="font-medium text-primary underline">
            Ver todas las que siguen en curso
          </button>
        </p>
      )}

      {conFiltro && (
        <p className="mb-3 text-sm text-text-secondary">
          {visibles.length === 1 ? "1 persona" : `${fmt(visibles.length)} personas`} con ese filtro.{" "}
          <button
            type="button"
            onClick={() => {
              setTexto("");
              setEstado(null);
              setDeQuien(null);
            }}
            className="font-medium text-primary underline"
          >
            Quitar filtros
          </button>
        </p>
      )}

      {grupos.length === 0 && (
        <p className="rounded-xl border border-dashed border-border bg-white p-10 text-center text-sm text-text-tertiary">{conFiltro ? "Nadie coincide con esos filtros." : "No hay procesos creados en ese mes."}</p>
      )}

      <div className={`space-y-3 ${leyendo ? "opacity-60" : ""}`}>
        {grupos.map((g) => {
          // Los terminados van recogidos: lo que se busca es a quién le falta algo.
          const abierta = tocadas[g.estado] ?? (!terminado(g.estado) || conFiltro);
          return (
            <section key={g.estado} className="overflow-hidden rounded-xl border border-border bg-white">
              <h2>
                <button
                  type="button"
                  aria-expanded={abierta}
                  onClick={() => setTocadas((t) => ({ ...t, [g.estado]: !abierta }))}
                  className="flex w-full flex-wrap items-center gap-x-2 gap-y-1 px-4 py-2.5 text-left hover:bg-slate-50"
                >
                  {abierta ? <ChevronDown className="h-4 w-4 text-text-tertiary" /> : <ChevronRight className="h-4 w-4 text-text-tertiary" />}
                  <span className="rounded-full px-2.5 py-0.5 text-sm font-semibold" style={colores({ backgroundColor: g.bg, color: g.color })}>
                    {g.etiqueta}
                  </span>
                  <span className="text-sm font-bold tabular-nums text-text-primary">{fmt(g.filas.length)}</span>
                  <span className="hidden min-w-0 flex-1 truncate text-xs text-text-tertiary lg:block">{AYUDA_ETAPAS[g.estado].que}</span>
                </button>
              </h2>
              {abierta && (
                <>
                  <div className={`hidden border-y border-border bg-slate-50 px-4 py-1.5 text-xs font-medium text-text-tertiary md:grid md:gap-4 ${COLUMNAS}`}>
                    <span>Persona</span>
                    <span>En qué va</span>
                    <span>De quién depende</span>
                    <span>En la etapa</span>
                  </div>
                  <ul className="divide-y divide-border border-t border-border md:border-t-0">
                    {g.filas.map((f) => (
                      <Persona key={f.id} f={f} ahora={ahora} abriendo={abriendo === f.id} onAbrir={() => abrir(f)} />
                    ))}
                  </ul>
                </>
              )}
            </section>
          );
        })}
      </div>

      {ficha && (
        <ProcesoFormDialog
          proceso={ficha}
          vacancies={vacantes}
          onClose={() => {
            setFicha(null);
            releer();
          }}
        />
      )}
    </>
  );
}

function Cifra({ n, texto, destacada = false }: { n: number; texto: string; destacada?: boolean }) {
  return (
    <span className="text-sm text-text-secondary">
      <span className={`mr-1 font-bold tabular-nums text-text-primary ${destacada ? "text-2xl" : "text-lg"}`}>{fmt(n)}</span>
      {texto}
    </span>
  );
}

function Persona({ f, ahora, abriendo, onAbrir }: { f: FilaResumen; ahora: Date; abriendo: boolean; onAbrir: () => void }) {
  const dias = diasEnEtapa(f.desde, ahora);
  return (
    <li>
      <button type="button" onClick={onAbrir} disabled={abriendo} aria-busy={abriendo} title="Abrir la ficha" className={`group grid w-full gap-x-4 gap-y-1 px-4 py-2.5 text-left hover:bg-[#EEF2FF]/60 ${COLUMNAS}`}>
        <span className="min-w-0">
          <span className="flex items-center gap-1.5 text-sm font-semibold text-text-primary group-hover:text-primary group-hover:underline">
            <span className="min-w-0 break-words">{f.nombre}</span>
            {abriendo && <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" />}
          </span>
          <span className="block text-xs text-text-tertiary">
            CC {f.cedula || "—"}
            {f.celular ? ` · ${f.celular}` : ""}
          </span>
          {f.reingreso && <span className="mt-0.5 inline-block rounded-full bg-amber-100 px-1.5 py-px text-[11px] font-medium text-amber-900">Reingreso</span>}
        </span>
        <span className="min-w-0 text-sm">
          <span className="font-medium text-text-primary">{juntas(f.titulo)}</span>
          {f.antecedentes && <span className={`ml-2 inline-block rounded-full px-2 py-px text-xs font-medium ${TONO_ANTECEDENTES[f.antecedentes.tono]}`}>{f.antecedentes.texto}</span>}
          {!terminado(f.estado) && <span className="block text-xs text-text-secondary">{juntas(f.detalle)}</span>}
        </span>
        <span>{f.deQuien !== "nadie" && <span className={`inline-block rounded-full px-2 py-0.5 text-xs font-medium ${tonoDeQuien(f.deQuien).chip}`}>{DE_QUIEN[f.deQuien]}</span>}</span>
        <span className="text-xs tabular-nums text-text-secondary">{dias == null ? <span className="hidden md:inline">—</span> : dias === 0 ? "Desde hoy" : dias === 1 ? "1 día" : `${fmt(dias)} días`}</span>
      </button>
    </li>
  );
}
