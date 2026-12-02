"use client";

import { useCallback, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Download, Loader2, Search, Square } from "lucide-react";
import { TablaFiltrable, type ColumnaTabla } from "@/components/shared/tabla-filtrable";
import { confirmar } from "@/components/ui/confirmar";
import { EtiquetaSimitChip } from "@/components/conductores/etiqueta-simit";
import { RefrescoSimitPendiente } from "@/components/conductores/refresco-simit";
import { ETIQUETAS_SIMIT, type EtiquetaSimit } from "@/lib/conductores/simit";
import type { FilaReporteSimit } from "@/lib/conductores/simit-servidor";
import { consultarSimitAccion } from "../simit-actions";

const pesos = (n: number | null) => (n == null ? "—" : n.toLocaleString("es-CO", { style: "currency", currency: "COP", maximumFractionDigits: 0 }));
const fechaHora = (iso: string | null) =>
  iso ? new Intl.DateTimeFormat("es-CO", { timeZone: "America/Bogota", day: "2-digit", month: "short", year: "numeric", hour: "numeric", minute: "2-digit" }).format(new Date(iso)) : "—";

/** De a cuántos se consulta a la vez (Croma limita las llamadas seguidas). */
const EN_PARALELO = 2;

type Avance = { estado: "esperando" | "consultando" | "listo" | "error"; texto?: string };

export function SimitConductoresClient({
  filas: iniciales,
  disponible,
  consultasMes,
  puedeConsultar,
  puedeExportar,
}: {
  filas: FilaReporteSimit[];
  disponible: boolean;
  consultasMes: number;
  puedeConsultar: boolean;
  puedeExportar: boolean;
}) {
  const router = useRouter();
  const [filas, setFilas] = useState(iniciales);
  const [marcadas, setMarcadas] = useState<Set<string>>(new Set());
  const [avance, setAvance] = useState<Record<string, Avance>>({});
  const [corriendo, setCorriendo] = useState(false);
  const detener = useRef(false);
  const [vista, setVista] = useState<FilaReporteSimit[]>(iniciales);
  const reportarVista = useCallback((v: FilaReporteSimit[]) => setVista(v), []);

  // Si el servidor trae datos nuevos (router.refresh), se toman.
  const [anteriores, setAnteriores] = useState(iniciales);
  if (anteriores !== iniciales) {
    setAnteriores(iniciales);
    setFilas(iniciales);
  }

  const alternar = (cedula: string) =>
    setMarcadas((m) => {
      const n = new Set(m);
      if (n.has(cedula)) n.delete(cedula);
      else n.add(cedula);
      return n;
    });

  const consultarMarcadas = async () => {
    const lista = filas.filter((f) => marcadas.has(f.cedula)).map((f) => f.cedula);
    if (!lista.length) return;
    const ok = await confirmar(
      `Se consultará el SIMIT de ${lista.length} ${lista.length === 1 ? "conductor" : "conductores"} en Croma: son ${lista.length} ${lista.length === 1 ? "consulta cobrada" : "consultas cobradas"}. Puede tardar hasta un minuto por conductor.`,
      { titulo: "Consultar el SIMIT", aceptar: `Consultar ${lista.length}` }
    );
    if (!ok) return;
    detener.current = false;
    setCorriendo(true);
    setAvance(Object.fromEntries(lista.map((c) => [c, { estado: "esperando" } as Avance])));
    const cola = [...lista];
    const trabajador = async () => {
      while (cola.length && !detener.current) {
        const cedula = cola.shift()!;
        setAvance((a) => ({ ...a, [cedula]: { estado: "consultando" } }));
        const r = await consultarSimitAccion(cedula).catch((e: unknown) => ({ ok: false as const, error: e instanceof Error ? e.message : String(e) }));
        if (!r.ok) {
          setAvance((a) => ({ ...a, [cedula]: { estado: "error", texto: r.error } }));
          continue;
        }
        setAvance((a) => ({
          ...a,
          [cedula]: { estado: r.estado === "error" ? "error" : "listo", texto: r.estado === "error" ? (r.error ?? "Croma no respondió") : ETIQUETAS_SIMIT[r.estado] },
        }));
        // La fila muestra el resultado enseguida; al terminar se recarga todo desde el servidor.
        setFilas((fs) =>
          fs.map((f) =>
            f.cedula !== cedula
              ? f
              : r.estado === "pendiente"
                ? { ...f, pendiente: true, etiqueta: f.etiqueta === "sin_consultar" ? "pendiente" : f.etiqueta }
                : { ...f, etiqueta: r.estado, total: r.total, nComparendos: r.nComparendos, nAcuerdos: r.nAcuerdos, consultadoAt: new Date().toISOString(), dias: 0, error: r.estado === "error" ? (r.error ?? null) : null }
          )
        );
      }
    };
    await Promise.all(Array.from({ length: EN_PARALELO }, trabajador));
    setCorriendo(false);
    setMarcadas(new Set());
    router.refresh();
  };

  const columnas = useMemo<ColumnaTabla<FilaReporteSimit>[]>(() => {
    const cols: ColumnaTabla<FilaReporteSimit>[] = [];
    if (puedeConsultar && disponible) {
      cols.push({
        clave: "marca",
        titulo: "",
        tipo: "texto",
        fija: true,
        valor: () => null,
        renderTitulo: (visibles) => {
          const todas = visibles.length > 0 && visibles.every((f) => marcadas.has(f.cedula));
          return (
            <input
              type="checkbox"
              aria-label="Marcar todos los filtrados"
              title="Marcar todos los filtrados"
              checked={todas}
              disabled={corriendo}
              onChange={() => setMarcadas((m) => (todas ? new Set([...m].filter((c) => !visibles.some((f) => f.cedula === c))) : new Set([...m, ...visibles.map((f) => f.cedula)])))}
            />
          );
        },
        render: (f) => <input type="checkbox" aria-label={`Marcar ${f.nombre}`} checked={marcadas.has(f.cedula)} disabled={corriendo} onChange={() => alternar(f.cedula)} />,
      });
    }
    cols.push(
      { clave: "nombre", titulo: "Conductor", tipo: "texto", valor: (f) => f.nombre, render: (f) => <Link href={`/conductores/${f.cedula}`} className="font-medium text-[#4F46E5] hover:underline">{f.nombre}</Link> },
      { clave: "cedula", titulo: "Cédula", tipo: "texto", valor: (f) => f.cedula, claseCelda: "tabular-nums" },
      { clave: "codigo", titulo: "Código", tipo: "texto", valor: (f) => f.codigo },
      {
        clave: "resultado",
        titulo: "Resultado",
        tipo: "lista",
        valor: (f) => ETIQUETAS_SIMIT[f.etiqueta],
        render: (f) => {
          const a = avance[f.cedula];
          return (
            <span className="inline-flex flex-wrap items-center gap-1">
              <EtiquetaSimitChip etiqueta={f.etiqueta as EtiquetaSimit} />
              {f.pendiente && f.etiqueta !== "pendiente" && <span className="text-[10px] text-amber-700">consultando de nuevo</span>}
              {a?.estado === "esperando" && <span className="text-[10px] text-gray-400">en cola</span>}
              {a?.estado === "consultando" && <Loader2 className="h-3 w-3 animate-spin text-[#4F46E5]" />}
              {a?.estado === "error" && <span className="text-[10px] text-red-700" title={a.texto}>falló</span>}
            </span>
          );
        },
      },
      { clave: "total", titulo: "Total adeudado", tipo: "numero", valor: (f) => f.total, render: (f) => <span className={`tabular-nums ${f.total ? "font-semibold text-[#991B1B]" : ""}`}>{pesos(f.total)}</span> },
      { clave: "comparendos", titulo: "Comparendos", tipo: "numero", valor: (f) => f.nComparendos, claseCelda: "tabular-nums" },
      { clave: "acuerdos", titulo: "Acuerdos", tipo: "numero", valor: (f) => f.nAcuerdos, claseCelda: "tabular-nums" },
      { clave: "consulta", titulo: "Última consulta", tipo: "texto", valor: (f) => f.consultadoAt, render: (f) => <span className="whitespace-nowrap">{fechaHora(f.consultadoAt)}</span> },
      { clave: "dias", titulo: "Días", tipo: "numero", valor: (f) => f.dias, ayuda: "Días desde la última consulta. Ej.: >30 para los que hace más de un mes; vacío para los nunca consultados.", claseCelda: "tabular-nums" },
      { clave: "error", titulo: "Error", tipo: "texto", valor: (f) => f.error, claseCelda: "max-w-[240px] truncate text-gray-500" }
    );
    return cols;
  }, [puedeConsultar, disponible, marcadas, corriendo, avance]);

  const resumen = useMemo(() => {
    const cuenta = (e: EtiquetaSimit) => filas.filter((f) => f.etiqueta === e).length;
    return { con: cuenta("hallazgo"), sin: cuenta("ok"), nunca: cuenta("sin_consultar"), total: filas.reduce((a, f) => a + (f.total ?? 0), 0) };
  }, [filas]);
  const hechos = Object.values(avance).filter((a) => a.estado === "listo" || a.estado === "error").length;
  // Consultas que Croma dejó en curso: la tabla se relee sola hasta que el cron las termine.
  // No durante una consulta masiva (el refresco borraría el avance que se va mostrando).
  const hayPendientes = filas.some((f) => f.pendiente || f.etiqueta === "pendiente");

  if (!disponible) return <p className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-800">Falta aplicar la migración 20261202180511 (SIMIT de conductores).</p>;

  return (
    <div className="space-y-3">
      <RefrescoSimitPendiente activo={hayPendientes && !corriendo} />
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
        {[
          ["Conductores activos", String(filas.length)],
          ["Con deudas", String(resumen.con)],
          ["Sin deudas", String(resumen.sin)],
          ["Sin consultar", String(resumen.nunca)],
          ["Total adeudado", pesos(resumen.total)],
        ].map(([k, v]) => (
          <div key={k} className="rounded-xl border border-[#E2E8F0] bg-white px-4 py-3">
            <p className="text-xs font-medium uppercase tracking-wide text-gray-400">{k}</p>
            <p className="mt-0.5 text-lg font-semibold text-gray-900">{v}</p>
          </div>
        ))}
      </div>

      <div className="flex flex-wrap items-center gap-2">
        {puedeConsultar && (
          corriendo ? (
            <button type="button" onClick={() => (detener.current = true)} className="inline-flex items-center gap-1.5 rounded-lg border border-red-300 bg-white px-3 py-1.5 text-sm font-medium text-red-700 hover:bg-red-50">
              <Square className="h-4 w-4" /> Detener ({hechos} de {Object.keys(avance).length})
            </button>
          ) : (
            <button
              type="button"
              onClick={consultarMarcadas}
              disabled={!marcadas.size}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#4F46E5] px-3 py-1.5 text-sm font-medium text-white hover:bg-[#4338CA] disabled:opacity-50"
            >
              <Search className="h-4 w-4" /> Consultar marcados ({marcadas.size})
            </button>
          )
        )}
        {corriendo && <span className="inline-flex items-center gap-1 text-sm text-gray-600"><Loader2 className="h-4 w-4 animate-spin" /> Consultando {hechos} de {Object.keys(avance).length}…</span>}
        {puedeExportar && (
          <form method="post" action="/api/conductores/simit" className="ml-auto">
            <input type="hidden" name="cedulas" value={vista.map((f) => f.cedula).join(",")} />
            <button type="submit" disabled={!vista.length} className="inline-flex items-center gap-1.5 rounded-lg border border-[#E2E8F0] bg-white px-3 py-1.5 text-sm font-medium text-gray-700 hover:bg-slate-50 disabled:opacity-50">
              <Download className="h-4 w-4" /> Descargar Excel ({vista.length})
            </button>
          </form>
        )}
        <span className="text-xs text-gray-500">Consultas este mes: {consultasMes}</span>
      </div>

      <TablaFiltrable
        id="conductores-simit"
        filas={filas}
        columnas={columnas}
        claveFila={(f) => f.cedula}
        reportarVista={reportarVista}
        porPagina={50}
        vacio="No hay conductores activos con esos filtros."
      />
      <p className="text-xs text-gray-500">
        El Excel trae lo que se ve en la tabla: el resumen por conductor, cada comparendo, los acuerdos de pago y los cursos. Para los nunca consultados, filtre «Resultado» = Sin consultar; para refrescar los viejos, «Días» &gt;30.
      </p>
    </div>
  );
}
