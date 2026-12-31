"use client";

import { useEffect, useMemo, useState } from "react";
import dynamic from "next/dynamic";
import { toast } from "sonner";
import { ExternalLink, Loader2, Plus } from "lucide-react";
import { indexarLinea } from "@/lib/operativo/rutas-gps-reglas";
import type { Coord } from "@/lib/operativo/rutas-kml-reglas";
import { puntoEnAvance } from "@/lib/ruta/avance-reglas";
import type { AvisoGuia } from "@/lib/ruta/avisos-servidor";
import { sitiosDeSalida, type PracticaSalidas, type SitioSalida } from "@/lib/ruta/salidas-reglas";
import { streetViewEnAvance } from "@/lib/ruta/street-view";
import { caminosDeSalidas, practicasDeRuta } from "./actions";
import type { MarcaMapa, PuntoMapa, TramoMapa } from "./mapa-guia";

const MapaGuia = dynamic(() => import("./mapa-guia"), {
  ssr: false,
  loading: () => <div className="h-[620px] w-full animate-pulse rounded-xl bg-[#E2E8F0]" />,
});

const btnCls =
  "inline-flex items-center gap-1.5 rounded-lg border border-[#E2E8F0] bg-white px-2.5 py-1.5 text-xs font-medium text-gray-700 hover:bg-[#F8FAFC] disabled:opacity-50";
const ROJO = "#DC2626";
const NARANJA = "#EA580C";

const km = (m: number) => (m / 1000).toLocaleString("es-CO", { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const dia = (iso: string) => new Date(iso).toLocaleDateString("es-CO", { timeZone: "America/Bogota", day: "numeric", month: "short" });
const cuantas = (n: number, una: string, varias: string) => `${n} ${n === 1 ? una : varias}`;

/** El aviso encendido que ya ayuda en ese sitio: una cámara o un reductor no dicen por dónde es. */
const avisoAntes = (s: SitioSalida, avisos: AvisoGuia[]) =>
  avisos.find((a) => a.estado === "publicado" && (a.origen === "manual" || ["confuso", "giro", "carril", "glorieta"].includes(a.icono)) && a.anclas.some((x) => s.avanceM >= x.avance_m - 100 && s.avanceM <= Math.max(x.avance_m + 300, x.avance_fin_m ?? 0)));

/**
 * Dónde se sale la gente al practicar con la tableta. Donde se sale más de una
 * persona, casi siempre falta un aviso. No dice quiénes: para eso está cada
 * práctica en la ficha.
 */
export function SalidasPanel({ ruta, linea, puntos, avisos, puedeEditar, alAvisar }: {
  ruta: string;
  linea: Coord[];
  puntos: PuntoMapa[];
  avisos: AvisoGuia[];
  puedeEditar: boolean;
  /** Abre un aviso nuevo en ese avance. */
  alAvisar: (avanceM: number) => void;
}) {
  const [datos, setDatos] = useState<{ practicas: PracticaSalidas[]; error: string | null } | null>(null);
  const [sel, setSel] = useState<string | null>(null);
  const [caminos, setCaminos] = useState<Record<string, Coord[][]>>({});
  const idx = useMemo(() => indexarLinea(linea), [linea]);

  useEffect(() => {
    let cancelado = false;
    practicasDeRuta(ruta)
      .then((r) => !cancelado && setDatos({ practicas: r.success ? (r.data ?? []) : [], error: r.success ? null : r.error }))
      .catch((e: unknown) => !cancelado && setDatos({ practicas: [], error: e instanceof Error ? e.message : String(e) }));
    return () => {
      cancelado = true;
    };
  }, [ruta]);

  const { sitios, viejas } = useMemo(() => sitiosDeSalida(idx, datos?.practicas ?? []), [idx, datos]);
  const elegido = sitios.find((s) => s.id === sel) ?? null;

  const escoger = (id: string) => {
    const s = sitios.find((x) => x.id === id);
    if (!s || id === sel) return setSel(null);
    setSel(id);
    if (caminos[id] || !s.recorridos.length) return;
    caminosDeSalidas(ruta, s.recorridos)
      .then((r) => {
        if (r.success) setCaminos((c) => ({ ...c, [id]: r.data ?? [] }));
        else toast.error(r.error);
      })
      .catch((e: unknown) => toast.error(e instanceof Error ? e.message : String(e)));
  };

  const marcas: MarcaMapa[] = useMemo(
    () =>
      sitios.map((s) => ({
        id: s.id, pos: puntoEnAvance(idx, s.avanceM), simbolo: String(s.personas), color: s.personas > 1 ? ROJO : NARANJA,
        titulo: `km ${km(s.avanceM)}: ${cuantas(s.personas, "persona se salió", "personas se salieron")}`,
      })),
    [sitios, idx]
  );
  const tramos: TramoMapa[] = useMemo(
    () => (sel ? (caminos[sel] ?? []) : []).map((l, i) => ({ id: `camino-${i}`, linea: l, color: NARANJA, titulo: "Por aquí se fue" })),
    [sel, caminos]
  );

  const personas = new Set(datos?.practicas.map((p) => p.persona)).size;
  return (
    <div className="grid gap-4 xl:grid-cols-[440px_1fr]">
      <section className="self-start rounded-xl border border-[#E2E8F0] bg-white">
        <div className="space-y-2 border-b border-[#E2E8F0] p-3">
          <h3 className="text-sm font-semibold text-gray-900">Dónde se salen de la ruta</h3>
          <p className="text-xs text-gray-500">
            Junta las prácticas en la calle con la tableta. Donde se sale más de una persona, casi siempre falta un aviso o hay que explicarlo mejor.
          </p>
          {datos && datos.practicas.length > 0 && (
            <p className="text-xs text-gray-600">
              <b className="text-gray-900">{cuantas(datos.practicas.length, "práctica", "prácticas")}</b> de {cuantas(personas, "persona", "personas")}, desde el {dia(datos.practicas.at(-1)!.inicio)}.
            </p>
          )}
        </div>
        {!datos ? (
          <p className="flex items-center gap-2 p-4 text-sm text-gray-600"><Loader2 className="h-4 w-4 animate-spin" /> Buscando las prácticas…</p>
        ) : datos.error ? (
          <p className="p-4 text-sm text-red-700">No se pudieron leer las prácticas: {datos.error}</p>
        ) : !datos.practicas.length ? (
          <p className="p-4 text-sm text-gray-600">Todavía nadie ha practicado esta ruta en la calle con la tableta.</p>
        ) : !sitios.length ? (
          <p className="p-4 text-sm text-emerald-700">Nadie se ha salido de la ruta.</p>
        ) : (
          <ul className="divide-y divide-[#F1F5F9]">
            {sitios.map((s) => {
              const aviso = avisoAntes(s, avisos);
              return (
                <li key={s.id} className={s.id === sel ? "bg-[#F8FAFC]" : ""}>
                  <button type="button" onClick={() => escoger(s.id)} aria-expanded={s.id === sel} className="flex w-full items-start gap-2 px-3 py-2 text-left hover:bg-[#F8FAFC]">
                    <span className="min-w-0 flex-1">
                      <span className="block text-sm font-medium text-gray-900">km {km(s.avanceM)}</span>
                      <span className="block text-xs text-gray-500">
                        Se {s.personas === 1 ? "salió" : "salieron"} {s.personas} de {cuantas(s.pasaron, "persona que pasó", "personas que pasaron")}{s.veces > s.personas && `, ${s.veces} veces`}
                      </span>
                    </span>
                    <span className={`shrink-0 rounded-full px-2 py-0.5 text-[11px] font-medium ${aviso ? "bg-slate-100 text-slate-600" : "bg-amber-100 text-amber-800"}`}>{aviso ? "Con aviso" : "Sin aviso"}</span>
                  </button>
                  {s.id === sel && (
                    <div className="space-y-2 px-3 pb-3">
                      <p className="text-xs text-gray-600">
                        {s.vuelveM == null ? "Nadie volvió a la ruta." : `Vuelven unos ${s.vuelveM < 1000 ? `${Math.round(s.vuelveM / 10) * 10} m` : `${km(s.vuelveM)} km`} más adelante.`} La última vez, el {dia(s.ultima)}.
                        {aviso && ` Ya suena: «${aviso.texto}».`}
                        {!s.recorridos.length && " Los recorridos ya no están guardados."}
                      </p>
                      <div className="flex flex-wrap items-center gap-2">
                        {puedeEditar && (
                          <button type="button" className={btnCls} onClick={() => alAvisar(s.avanceM)}>
                            <Plus className="h-3.5 w-3.5" /> Poner un aviso aquí
                          </button>
                        )}
                        <a href={streetViewEnAvance(idx, s.avanceM)} target="_blank" rel="noopener noreferrer" className={btnCls} title="Google Maps a nivel de calle. Las imágenes pueden ser viejas.">
                          <ExternalLink className="h-3.5 w-3.5" /> Ver en Street View
                        </a>
                        {s.recorridos.length > 0 && !caminos[s.id] && <Loader2 className="h-4 w-4 animate-spin text-gray-400" aria-label="Buscando por dónde se fueron" />}
                      </div>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
        {viejas > 0 && (
          <p className="border-t border-[#F1F5F9] p-3 text-xs text-gray-500">{cuantas(viejas, "salida no se cuenta: fue", "salidas no se cuentan: fueron")} en un pedazo por donde la ruta ya no pasa.</p>
        )}
      </section>
      <div className="space-y-2 xl:sticky xl:top-28 xl:self-start">
        <MapaGuia
          linea={linea} puntos={puntos} seleccionado={null} redibujar={0} onSeleccionar={() => {}}
          marcas={marcas} tramos={tramos} marcaSel={elegido?.id ?? null} onMarca={escoger}
        />
        <p className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-gray-600">
          <span className="inline-flex items-center gap-1"><span className="h-3 w-3 rounded" style={{ background: ROJO }} /> Se salió más de una persona</span>
          <span className="inline-flex items-center gap-1"><span className="h-3 w-3 rounded" style={{ background: NARANJA }} /> Una sola</span>
          <span className="inline-flex items-center gap-1"><span className="h-1 w-4 rounded" style={{ background: NARANJA }} /> Por dónde se fueron, al escoger un sitio</span>
        </p>
      </div>
    </div>
  );
}
