"use client";

import { useEffect, useMemo, useState } from "react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { toast } from "sonner";
import { Bus, Check, ExternalLink, Loader2, Undo2 } from "lucide-react";
import { indexarLinea } from "@/lib/operativo/rutas-gps-reglas";
import type { Coord } from "@/lib/operativo/rutas-kml-reglas";
import { tramoDeLinea } from "@/lib/ruta/avance-reglas";
import type { CeldaPaso, DiferenciaGuia, PasosGuia } from "@/lib/ruta/pasos-reglas";
import { streetViewEnAvance } from "@/lib/ruta/street-view";
import { capaDePasos, marcarDiferencia, traerPasosDeGema } from "./actions";
import type { PuntoMapa, TramoMapa } from "./mapa-guia";

const MapaGuia = dynamic(() => import("./mapa-guia"), {
  ssr: false,
  loading: () => <div className="h-[620px] w-full animate-pulse rounded-xl bg-[#E2E8F0]" />,
});

const btnCls =
  "inline-flex items-center gap-1.5 rounded-lg border border-[#E2E8F0] bg-white px-2.5 py-1.5 text-xs font-medium text-gray-700 hover:bg-[#F8FAFC] disabled:opacity-50";
const btnPrimario =
  "inline-flex items-center gap-1.5 rounded-lg bg-[#4F46E5] px-3 py-2 text-sm font-medium text-white hover:bg-[#4338CA] disabled:opacity-50";

const km = (m: number) => (m / 1000).toLocaleString("es-CO", { minimumFractionDigits: 1, maximumFractionDigits: 1 });
/** «2026-12-09» es un día, no un instante: a mediodía no se corre de fecha. */
const dia = (f: string) => new Date(`${f}T12:00:00-05:00`).toLocaleDateString("es-CO", { timeZone: "America/Bogota", day: "numeric", month: "short" });
const llave = (d: DiferenciaGuia) => `${d.desde_m}-${d.hasta_m}`;

/**
 * Por dónde pasan de verdad los buses, sobre el trazado, y los tramos donde la
 * mayoría va por otra calle: ahí hay que corregir el trazado.
 */
export function PasosPanel({ ruta, linea, kmlId, puntos, pasos, puedeEditar, alCambiar }: {
  ruta: string;
  linea: Coord[];
  /** Trazado vigente. */
  kmlId: number;
  puntos: PuntoMapa[];
  pasos: PasosGuia | null;
  puedeEditar: boolean;
  alCambiar: () => void;
}) {
  const [sel, setSel] = useState<string | null>(null);
  const [trayendo, setTrayendo] = useState(false);
  const [ocupado, setOcupado] = useState(false);
  const [capa, setCapa] = useState<{ de: string; celdas: CeldaPaso[] } | null>(null);
  const idx = useMemo(() => indexarLinea(linea), [linea]);
  const consultado = pasos?.consultado_at ?? null;

  useEffect(() => {
    if (!consultado) return;
    let cancelado = false;
    capaDePasos(ruta)
      .then((r) => {
        if (cancelado) return;
        if (r.success) setCapa({ de: consultado, celdas: r.data ?? [] });
        else toast.error(r.error);
      })
      .catch((e) => {
        if (!cancelado) toast.error(e instanceof Error ? e.message : String(e));
      });
    return () => {
      cancelado = true;
    };
  }, [ruta, consultado]);

  const tramos: TramoMapa[] = useMemo(
    () =>
      (pasos?.kml_id === kmlId ? pasos.diferencias : []).map((d) => ({
        id: llave(d),
        linea: tramoDeLinea(idx, d.desde_m, d.hasta_m),
        color: d.revisada ? "#64748B" : "#DC2626",
        titulo: `Trazado, km ${km(d.desde_m)} a ${km(d.hasta_m)}: ${d.viajes} de ${d.de} viajes van por otra calle`,
      })),
    [pasos, kmlId, idx]
  );

  const traer = async () => {
    setTrayendo(true);
    try {
      const r = await traerPasosDeGema(ruta);
      if (!r.success) toast.error(r.error);
      else {
        setSel(null);
        toast.success(`${r.data!.viajes} viajes comparados: ${r.data!.diferencias ? `${r.data!.diferencias} tramos no coinciden` : "el trazado coincide"}`);
      }
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    } finally {
      setTrayendo(false);
    }
  };

  const revisar = async (d: DiferenciaGuia) => {
    setOcupado(true);
    try {
      const r = await marcarDiferencia(ruta, d.desde_m, d.hasta_m, !d.revisada);
      if (!r.success) {
        toast.error(r.error);
        alCambiar();
      }
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    } finally {
      setOcupado(false);
    }
  };

  const vieja = pasos != null && pasos.kml_id !== kmlId;

  return (
    <div className="grid gap-4 xl:grid-cols-[440px_1fr]">
      <section className="self-start rounded-xl border border-[#E2E8F0] bg-white">
        <div className="space-y-2 border-b border-[#E2E8F0] p-3">
          <h3 className="text-sm font-semibold text-gray-900">Por dónde pasan los buses</h3>
          <p className="text-xs text-gray-500">
            Compara el trazado con el recorrido GPS de viajes reales. Donde la mayoría va por otra calle hay que corregir el trazado antes de enseñarlo.
          </p>
          {pasos && (
            <p className="text-xs text-gray-600">
              <b className="text-gray-900">{pasos.viajes} viajes</b> de {pasos.buses} buses, del {dia(pasos.desde)} al {dia(pasos.hasta)}.
            </p>
          )}
          {puedeEditar && (
            <button type="button" className={btnPrimario} onClick={traer} disabled={trayendo || ocupado} title="Consulta GEMA en vivo, un viaje a la vez. Mejor fuera de las horas pico.">
              {trayendo ? <Loader2 className="h-4 w-4 animate-spin" /> : <Bus className="h-4 w-4" />}
              {trayendo ? "Trayendo viajes… (hasta un minuto)" : pasos ? "Traer viajes de nuevo" : "Traer viajes de GEMA"}
            </button>
          )}
        </div>
        {!pasos ? (
          <p className="p-4 text-sm text-gray-600">Todavía no se ha comparado esta ruta con los buses.</p>
        ) : vieja ? (
          <p className="p-4 text-sm text-amber-700">El trazado cambió después de esta comparación. {puedeEditar ? "Use «Traer viajes de nuevo»" : "Hay que traer los viajes de nuevo"} para ver si ya coincide.</p>
        ) : !pasos.diferencias.length ? (
          <p className="flex items-center gap-1.5 p-4 text-sm text-emerald-700"><Check className="h-4 w-4" /> El trazado coincide con los buses en toda la ruta.</p>
        ) : (
          <ul className="divide-y divide-[#F1F5F9]">
            {pasos.diferencias.map((d) => {
              const id = llave(d);
              return (
                <li key={id} className={id === sel ? "bg-[#F8FAFC]" : ""}>
                  <button type="button" onClick={() => setSel(id === sel ? null : id)} aria-expanded={id === sel} className="flex w-full items-start gap-2 px-3 py-2 text-left hover:bg-[#F8FAFC]">
                    <span className="min-w-0 flex-1">
                      <span className="block text-sm font-medium text-gray-900">km {km(d.desde_m)} a {km(d.hasta_m)}</span>
                      <span className="block text-xs text-gray-500">{d.viajes} de {d.de} viajes van por otra calle, hasta a {d.distancia_m} m</span>
                    </span>
                    <span className={`shrink-0 rounded-full px-2 py-0.5 text-[11px] font-medium ${d.revisada ? "bg-slate-100 text-slate-600" : "bg-red-100 text-red-800"}`}>
                      {d.revisada ? "Revisada" : "Por corregir"}
                    </span>
                  </button>
                  {id === sel && (
                    <div className="space-y-2 px-3 pb-3">
                      <p className="text-xs text-gray-600">
                        {d.revisada
                          ? `Se dejó el trazado como está${d.revisada_por ? ` (${d.revisada_por})` : ""}.`
                          : "Si los puntos naranja son el recorrido correcto, corrija el trazado en My Maps y cárguelo en Operativo › Rutas. Si es un desvío pasajero, márquela como revisada."}
                      </p>
                      <div className="flex flex-wrap items-center gap-2">
                        <Link href="/operativo/rutas" className={btnCls}>Ir a Operativo › Rutas</Link>
                        <a href={streetViewEnAvance(idx, d.desde_m)} target="_blank" rel="noopener noreferrer" className={btnCls} title="Google Maps a nivel de calle donde empieza la diferencia. Las imágenes pueden ser viejas.">
                          <ExternalLink className="h-3.5 w-3.5" /> Ver en Street View
                        </a>
                        {puedeEditar && (
                          <button type="button" className={btnCls} disabled={ocupado || trayendo} onClick={() => revisar(d)}>
                            {ocupado ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : d.revisada ? <Undo2 className="h-3.5 w-3.5" /> : <Check className="h-3.5 w-3.5" />}
                            {d.revisada ? "Quitar la revisión" : "Revisada: el trazado está bien"}
                          </button>
                        )}
                      </div>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </section>
      <div className="space-y-2 xl:sticky xl:top-28 xl:self-start">
        <MapaGuia
          linea={linea} puntos={puntos} seleccionado={null} redibujar={0} onSeleccionar={() => {}}
          tramos={tramos} marcaSel={sel} onMarca={setSel}
          pasos={capa && capa.de === consultado ? capa.celdas : undefined}
        />
        {pasos && (
          <p className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-gray-600">
            <span className="inline-flex items-center gap-1"><span className="h-1 w-4 rounded" style={{ background: "#4F46E5" }} /> Trazado</span>
            <span className="inline-flex items-center gap-1"><span className="h-1 w-4 rounded" style={{ background: "#DC2626" }} /> Trazado por donde no pasan</span>
            <span className="inline-flex items-center gap-1"><span className="h-2.5 w-2.5 rounded-full" style={{ background: "#0891B2" }} /> Buses sobre el trazado</span>
            <span className="inline-flex items-center gap-1"><span className="h-2.5 w-2.5 rounded-full" style={{ background: "#EA580C" }} /> Buses por otra calle (más fuerte: más viajes)</span>
          </p>
        )}
      </div>
    </div>
  );
}
