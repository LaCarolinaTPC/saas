"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import dynamic from "next/dynamic";
import { toast } from "sonner";
import { ExternalLink, Loader2, Plus, Trash2, Undo2, X } from "lucide-react";
import { confirmar } from "@/components/ui/confirmar";
import { indexarLinea } from "@/lib/operativo/rutas-gps-reglas";
import type { Coord } from "@/lib/operativo/rutas-kml-reglas";
import { tramoDeLinea } from "@/lib/ruta/avance-reglas";
import { pasadasEnClic } from "@/lib/ruta/avisos-reglas";
import { MANIOBRAS, type Maniobra } from "@/lib/ruta/giros-reglas";
import { LIMITES_KPH, type GiroGuia, type LimiteGuia } from "@/lib/ruta/propuesta-reglas";
import { streetViewEnAvance } from "@/lib/ruta/street-view";
import { eliminarGiro, guardarGiro, guardarLimite, nuevoGiro } from "./actions";
import type { MarcaMapa, PuntoMapa, TramoMapa } from "./mapa-guia";

const MapaGuia = dynamic(() => import("./mapa-guia"), {
  ssr: false,
  loading: () => <div className="h-[620px] w-full animate-pulse rounded-xl bg-[#E2E8F0]" />,
});

const inputCls =
  "h-9 rounded-lg border border-[#E2E8F0] bg-white px-2 text-sm text-gray-800 outline-none focus:border-[#4F46E5] disabled:bg-[#F8FAFC]";
const btnCls =
  "inline-flex items-center gap-1.5 rounded-lg border border-[#E2E8F0] bg-white px-2.5 py-1.5 text-xs font-medium text-gray-700 hover:bg-[#F8FAFC] disabled:opacity-50";
const btnPrimario =
  "inline-flex items-center gap-1.5 rounded-lg bg-[#4F46E5] px-3 py-2 text-sm font-medium text-white hover:bg-[#4338CA] disabled:opacity-50";

const km = (m: number) => (m / 1000).toLocaleString("es-CO", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const largoTexto = (m: number) => (m < 1000 ? `${Math.round(m)} m` : `${km(m)} km`);

const MANIOBRA: Record<Maniobra, { texto: string; simbolo: string }> = {
  izquierda: { texto: "Gire a la izquierda", simbolo: "↰" },
  derecha: { texto: "Gire a la derecha", simbolo: "↱" },
  leve_izquierda: { texto: "Siga levemente a la izquierda", simbolo: "↖" },
  leve_derecha: { texto: "Siga levemente a la derecha", simbolo: "↗" },
  retorno: { texto: "Haga el retorno", simbolo: "↩" },
  glorieta: { texto: "Glorieta", simbolo: "⟳" },
};
const COLOR_GIRO = "#0F766E";
const COLOR_DIFICIL = "#DC2626";
const COLOR_APAGADO = "#64748B";
const colorGiro = (g: GiroGuia) => (g.apagado ? COLOR_APAGADO : g.dificil ? COLOR_DIFICIL : COLOR_GIRO);

/** Color de cada límite: de lento (rojo) a rápido (azul). */
const colorLimite = (kph: number) => (kph <= 20 ? "#B91C1C" : kph <= 30 ? "#EA580C" : kph <= 40 ? "#CA8A04" : kph <= 50 ? "#059669" : "#2563EB");
const FUENTE: Record<LimiteGuia["fuente"], string> = { osm: "Según el mapa", ley: "Según la ley", operativo: "Corregido por Operativo" };

type Accion = () => Promise<{ success: boolean; error?: string }>;

/** Corre una acción, avisa el resultado y vuelve a leer los datos. */
function useAccion(alCambiar: () => void) {
  const [ocupado, setOcupado] = useState(false);
  const hacer = async (accion: Accion, exito?: string) => {
    setOcupado(true);
    try {
      const r = await accion();
      if (!r.success) toast.error(r.error ?? "No se pudo guardar.");
      else if (exito) toast.success(exito);
      alCambiar();
      return r.success;
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
      return false;
    } finally {
      setOcupado(false);
    }
  };
  return { ocupado, hacer };
}

/** Se queda hasta que la pantalla muestra lo guardado. */
function Guardando({ si }: { si: boolean }) {
  return si ? (
    <span role="status" className="inline-flex shrink-0 items-center gap-1 text-xs text-gray-500">
      <Loader2 className="h-3.5 w-3.5 animate-spin" /> Guardando…
    </span>
  ) : null;
}

function StreetView({ url }: { url: string }) {
  return (
    <a href={url} target="_blank" rel="noopener noreferrer" className={btnCls} title="Abre Google Maps a nivel de calle, mirando hacia donde va la ruta. Las imágenes pueden ser viejas.">
      <ExternalLink className="h-3.5 w-3.5" /> Ver en Street View
    </a>
  );
}

/** Al escoger algo en el mapa, la lista baja hasta ahí. */
function useIrA(sel: string | null) {
  const lista = useRef<HTMLUListElement>(null);
  useEffect(() => {
    if (sel) lista.current?.querySelector(`[data-id="${CSS.escape(sel)}"]`)?.scrollIntoView({ block: "nearest" });
  }, [sel]);
  return lista;
}

const LISTA_CLS = "max-h-[560px] divide-y divide-[#F1F5F9] overflow-y-auto";

export function GirosPanel({ ruta, linea, puntos, giros, puedeEditar, refrescando, alCambiar }: {
  ruta: string;
  linea: Coord[];
  puntos: PuntoMapa[];
  giros: GiroGuia[];
  puedeEditar: boolean;
  /** Ya guardó y está volviendo a leer los datos. */
  refrescando: boolean;
  alCambiar: () => void;
}) {
  const [sel, setSel] = useState<string | null>(null);
  const [agregando, setAgregando] = useState(false);
  /** Donde se hizo clic la ruta pasa varias veces: hay que escoger. */
  const [pasadas, setPasadas] = useState<number[]>([]);
  const { ocupado: guardando, hacer } = useAccion(alCambiar);
  const ocupado = guardando || refrescando;
  const idx = useMemo(() => indexarLinea(linea), [linea]);
  const lista = useIrA(sel);

  const marcas: MarcaMapa[] = useMemo(
    () =>
      giros.map((g) => ({
        id: g.id,
        pos: [g.lon, g.lat],
        simbolo: MANIOBRA[g.maniobra].simbolo,
        color: colorGiro(g),
        titulo: `Km ${km(g.avance_m)}: ${MANIOBRA[g.maniobra].texto}${g.calle ? `, ${g.calle}` : ""}`,
      })),
    [giros]
  );

  const crear = async (avanceM: number) => {
    let id: string | undefined;
    const ok = await hacer(async () => {
      const r = await nuevoGiro(ruta, avanceM, "derecha", null);
      if (r.success) id = r.data;
      return r;
    }, "Giro agregado: escoja la maniobra y escriba la calle");
    if (!ok) return;
    setAgregando(false);
    setPasadas([]);
    if (id) setSel(id);
  };

  const clic = (lat: number, lon: number) => {
    const p = pasadasEnClic(idx, [lon, lat]);
    if (!p.length) toast.error("Haga clic sobre la línea de la ruta.");
    else if (p.length === 1) void crear(p[0]);
    else setPasadas(p);
  };

  const encendidos = giros.filter((g) => !g.apagado).length;

  return (
    <div className="grid gap-4 xl:grid-cols-[440px_1fr]">
      <section className="self-start rounded-xl border border-[#E2E8F0] bg-white">
        <div className="space-y-2 border-b border-[#E2E8F0] p-3">
          <div className="flex items-start justify-between gap-3">
            <div>
              <h3 className="text-sm font-semibold text-gray-900">Giros ({encendidos} encendidos de {giros.length})</h3>
              <p className="text-xs text-gray-500">
                Lo que la tableta anuncia en cada esquina. Apague los que sobren y marque los difíciles: salen en la hoja de ruta.
              </p>
            </div>
            {puedeEditar && (
              <button type="button" className={`${btnCls} shrink-0`} disabled={ocupado} onClick={() => { setAgregando(!agregando); setPasadas([]); }}>
                {agregando ? <X className="h-3.5 w-3.5" /> : <Plus className="h-3.5 w-3.5" />} {agregando ? "Cancelar" : "Agregar giro"}
              </button>
            )}
          </div>
          {agregando && !pasadas.length && (
            <p className="rounded-lg bg-[#EEF2FF] p-2 text-xs text-[#4338CA]">Haga clic en el mapa, sobre la línea de la ruta, en la esquina del giro.</p>
          )}
          {pasadas.length > 0 && (
            <div className="space-y-1 rounded-lg bg-[#EEF2FF] p-2 text-xs text-[#4338CA]">
              <p>La ruta pasa {pasadas.length} veces por ahí. ¿En cuál va el giro?</p>
              <div className="flex flex-wrap gap-1">
                {pasadas.map((m) => (
                  <button key={m} type="button" className={btnCls} disabled={ocupado} onClick={() => crear(m)}>Km {km(m)}</button>
                ))}
              </div>
            </div>
          )}
        </div>
        {!giros.length ? (
          <p className="p-4 text-sm text-gray-600">Todavía no hay giros.{puedeEditar && " Use «Calcular con el mapa»."}</p>
        ) : (
          <ul ref={lista} className={LISTA_CLS}>
            {giros.map((g) => (
              <li key={g.id} data-id={g.id} className={g.id === sel ? "bg-[#F8FAFC]" : ""}>
                <button type="button" onClick={() => setSel(g.id === sel ? null : g.id)} aria-expanded={g.id === sel} className="flex w-full items-center gap-2 px-3 py-2 text-left hover:bg-[#F8FAFC]">
                  {/* Los mismos colores del mapa, iguales en claro y en oscuro. */}
                  <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-base font-bold" style={{ background: colorGiro(g), color: "#fff" }}>
                    {MANIOBRA[g.maniobra].simbolo}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className={`block truncate text-sm font-medium ${g.apagado ? "text-gray-500 line-through" : "text-gray-900"}`}>{g.calle ?? "Sin nombre de calle"}</span>
                    <span className="block text-xs text-gray-500">
                      km {km(g.avance_m)} · {MANIOBRA[g.maniobra].texto}
                      {g.origen === "manual" ? " · agregado a mano" : g.corregido ? " · corregido" : ""}
                    </span>
                  </span>
                  {g.dificil && <span className="shrink-0 rounded-full bg-red-100 px-2 py-0.5 text-[11px] font-medium text-red-800">Difícil</span>}
                  {g.apagado && <span className="shrink-0 rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-600">Apagado</span>}
                </button>
                {g.id === sel && (
                  <div className="space-y-2 px-3 pb-3">
                    {puedeEditar && (
                      <FormGiro
                        key={`${g.id}-${g.maniobra}-${g.calle}`}
                        giro={g}
                        ocupado={ocupado}
                        guardar={(maniobra, calle) => hacer(() => guardarGiro(ruta, g.id, { maniobra, calle }), "Giro guardado")}
                      />
                    )}
                    <div className="flex flex-wrap items-center gap-2">
                      {puedeEditar && (
                        <>
                          <button type="button" className={btnCls} disabled={ocupado} onClick={() => hacer(() => guardarGiro(ruta, g.id, { apagado: !g.apagado }))}>
                            {g.apagado ? "Encender" : "Apagar"}
                          </button>
                          <button type="button" className={btnCls} disabled={ocupado} onClick={() => hacer(() => guardarGiro(ruta, g.id, { dificil: !g.dificil }))}>
                            {g.dificil ? "Quitar «difícil»" : "Marcar difícil"}
                          </button>
                        </>
                      )}
                      <StreetView url={streetViewEnAvance(idx, Math.max(0, g.avance_m - 25))} />
                      <Guardando si={ocupado} />
                      {puedeEditar && g.origen === "manual" && (
                        <button
                          type="button"
                          className={`${btnCls} text-red-700`}
                          disabled={ocupado}
                          onClick={async () => {
                            if (await confirmar("¿Quitar este giro agregado a mano?")) await hacer(() => eliminarGiro(ruta, g.id), "Giro quitado");
                          }}
                        >
                          <Trash2 className="h-3.5 w-3.5" /> Quitar
                        </button>
                      )}
                    </div>
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>
      <div className="xl:sticky xl:top-28 xl:self-start">
        <MapaGuia
          linea={linea} puntos={puntos} seleccionado={null} redibujar={0} onSeleccionar={() => {}}
          marcas={marcas} marcaSel={sel} onMarca={agregando ? undefined : setSel}
          onClicMapa={agregando && !ocupado ? clic : undefined}
        />
      </div>
    </div>
  );
}

function FormGiro({ giro, ocupado, guardar }: { giro: GiroGuia; ocupado: boolean; guardar: (m: Maniobra, calle: string | null) => void }) {
  const [maniobra, setManiobra] = useState(giro.maniobra);
  const [calle, setCalle] = useState(giro.calle ?? "");
  const cambio = maniobra !== giro.maniobra || calle.trim() !== (giro.calle ?? "");
  return (
    <div className="flex flex-wrap items-end gap-2">
      <label className="text-xs text-gray-600">
        Maniobra
        <select className={`${inputCls} mt-0.5 block`} value={maniobra} disabled={ocupado} onChange={(e) => setManiobra(e.target.value as Maniobra)}>
          {MANIOBRAS.map((m) => <option key={m} value={m}>{MANIOBRA[m].simbolo} {MANIOBRA[m].texto}</option>)}
        </select>
      </label>
      <label className="min-w-0 flex-1 text-xs text-gray-600">
        Calle a la que entra
        <input className={`${inputCls} mt-0.5 block w-full min-w-32`} maxLength={60} value={calle} disabled={ocupado} onChange={(e) => setCalle(e.target.value)} />
      </label>
      {cambio && <button type="button" className={btnPrimario} disabled={ocupado} onClick={() => guardar(maniobra, calle.trim() || null)}>Guardar</button>}
    </div>
  );
}

export function LimitesPanel({ ruta, linea, puntos, limites, puedeEditar, refrescando, alCambiar }: {
  ruta: string;
  linea: Coord[];
  puntos: PuntoMapa[];
  limites: LimiteGuia[];
  puedeEditar: boolean;
  /** Ya guardó y está volviendo a leer los datos. */
  refrescando: boolean;
  alCambiar: () => void;
}) {
  const [sel, setSel] = useState<string | null>(null);
  const { ocupado: guardando, hacer } = useAccion(alCambiar);
  const ocupado = guardando || refrescando;
  const idx = useMemo(() => indexarLinea(linea), [linea]);
  const lista = useIrA(sel);
  const llave = (l: LimiteGuia) => `${l.desde_m}-${l.hasta_m}`;
  const tramos: TramoMapa[] = useMemo(
    () =>
      limites.map((l) => ({
        id: `${l.desde_m}-${l.hasta_m}`,
        linea: tramoDeLinea(idx, l.desde_m, l.hasta_m),
        color: colorLimite(l.kph),
        titulo: `${l.kph} km/h · km ${km(l.desde_m)} a ${km(l.hasta_m)}`,
      })),
    [limites, idx]
  );
  const porKph = [...new Set(limites.map((l) => l.kph))]
    .sort((a, b) => a - b)
    .map((kph) => ({ kph, m: limites.filter((l) => l.kph === kph).reduce((s, l) => s + l.hasta_m - l.desde_m, 0) }));

  return (
    <div className="grid gap-4 xl:grid-cols-[440px_1fr]">
      <section className="self-start rounded-xl border border-[#E2E8F0] bg-white">
        <div className="space-y-2 border-b border-[#E2E8F0] p-3">
          <h3 className="text-sm font-semibold text-gray-900">Límites de velocidad</h3>
          <p className="text-xs text-gray-500">
            El menor entre lo que dice el mapa y la ley: 50 km/h en la ciudad, 30 en zonas escolares y residenciales. En la calle manda la señal.
          </p>
          <div className="flex flex-wrap gap-1.5">
            {porKph.map((x) => (
              <span key={x.kph} className="inline-flex items-center gap-1 rounded-full bg-[#F1F5F9] px-2 py-0.5 text-[11px] text-gray-700">
                <span className="h-2.5 w-2.5 rounded-full" style={{ background: colorLimite(x.kph) }} /> {x.kph} km/h: {km(x.m)} km
              </span>
            ))}
          </div>
        </div>
        {!limites.length ? (
          <p className="p-4 text-sm text-gray-600">Todavía no hay límites.{puedeEditar && " Use «Calcular con el mapa»."}</p>
        ) : (
          <ul ref={lista} className={LISTA_CLS}>
            {limites.map((l) => {
              const id = llave(l);
              return (
                <li key={id} data-id={id} className={id === sel ? "bg-[#F8FAFC]" : ""}>
                  <button type="button" onClick={() => setSel(id === sel ? null : id)} aria-expanded={id === sel} className="flex w-full items-center gap-2 px-3 py-2 text-left hover:bg-[#F8FAFC]">
                    <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border-[3px] text-xs font-bold text-gray-900" style={{ borderColor: colorLimite(l.kph) }}>{l.kph}</span>
                    <span className="min-w-0 flex-1">
                      <span className="block text-sm font-medium text-gray-900">km {km(l.desde_m)} a {km(l.hasta_m)}</span>
                      <span className="block text-xs text-gray-500">{largoTexto(l.hasta_m - l.desde_m)} · {FUENTE[l.fuente]}</span>
                    </span>
                  </button>
                  {id === sel && (
                    <div className="flex flex-wrap items-end gap-2 px-3 pb-3">
                      {puedeEditar && (
                        <label className="text-xs text-gray-600">
                          Límite (km/h)
                          <select
                            className={`${inputCls} mt-0.5 block w-24`}
                            value={l.kph}
                            disabled={ocupado}
                            onChange={(e) => { const v = Number(e.target.value); void hacer(() => guardarLimite(ruta, l.desde_m, l.hasta_m, v), "Límite guardado"); }}
                          >
                            {[...new Set([...LIMITES_KPH, l.kph])].sort((a, b) => a - b).map((k) => <option key={k} value={k}>{k}</option>)}
                          </select>
                        </label>
                      )}
                      {puedeEditar && l.fuente === "operativo" && l.propuesto && (
                        <button type="button" className={btnCls} disabled={ocupado} onClick={() => hacer(() => guardarLimite(ruta, l.desde_m, l.hasta_m, null), "Volvió al límite propuesto")}>
                          <Undo2 className="h-3.5 w-3.5" /> Volver a {l.propuesto.kph}
                        </button>
                      )}
                      <StreetView url={streetViewEnAvance(idx, l.desde_m + 5)} />
                      <Guardando si={ocupado} />
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </section>
      <div className="xl:sticky xl:top-28 xl:self-start">
        <MapaGuia
          linea={linea} puntos={puntos} seleccionado={null} redibujar={0} onSeleccionar={() => {}}
          tramos={tramos} marcaSel={sel} onMarca={setSel}
        />
      </div>
    </div>
  );
}
