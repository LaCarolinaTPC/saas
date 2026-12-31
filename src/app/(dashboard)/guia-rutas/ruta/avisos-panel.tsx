"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import dynamic from "next/dynamic";
import { toast } from "sonner";
import { Camera, CloudRain, ExternalLink, Loader2, MapPin, Mic, Plus, Square, Trash2, TriangleAlert, Upload, Volume2, VolumeX, X } from "lucide-react";
import { confirmar } from "@/components/ui/confirmar";
import { indexarLinea } from "@/lib/operativo/rutas-gps-reglas";
import type { Coord } from "@/lib/operativo/rutas-kml-reglas";
import { longitudDe, puntoEnAvance, tramoDeLinea } from "@/lib/ruta/avance-reglas";
import {
  AUDIO_MAX_SEG, ETIQUETA_ICONO, ETIQUETA_TIPO, ETIQUETA_VOZ, ICONOS_AVISO, METROS_ANTES, REPETIR_CADA_M, TEXTO_MAX, TIPOS_AVISO, VOZ_MODOS,
  VOZ_TEXTO_MAX, finDeTramo, pasadasEnClic, textoDeVoz, validarAviso,
  type AnclaAviso, type EntradaAviso, type IconoAviso, type TipoAviso, type VozModo,
} from "@/lib/ruta/avisos-reglas";
import { grabar, leerEnVozAlta, prepararAudio, type AudioListo, type Grabacion } from "@/lib/ruta/audio-navegador";
import type { AvisoGuia } from "@/lib/ruta/avisos-servidor";
import { streetViewEnAvance } from "@/lib/ruta/street-view";
import { quitarAvisoDeRuta } from "./actions";
import { Fotos } from "./fotos";
import type { CambioRapido } from "./use-guia-rapida";
import type { AvisoMapa, PuntoMapa } from "./mapa-guia";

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

const TIPO_CLS: Record<TipoAviso, string> = {
  peligro: "bg-red-100 text-red-800",
  advertencia: "bg-amber-100 text-amber-800",
  recomendacion: "bg-blue-100 text-blue-800",
};

const km = (m: number) => (m / 1000).toLocaleString("es-CO", { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const FOTOS_AVISO_MAX = 3;
const seg = (s: number) => s.toLocaleString("es-CO", { minimumFractionDigits: 1, maximumFractionDigits: 1 });

type Filtro = "todos" | "propios" | "automaticos" | "apagados";
const FILTROS: Record<Filtro, { texto: string; pasa: (a: AvisoGuia) => boolean }> = {
  todos: { texto: "Todos", pasa: () => true },
  propios: { texto: "Propios", pasa: (a) => a.origen === "manual" },
  automaticos: { texto: "Del mapa", pasa: (a) => a.origen === "auto" },
  apagados: { texto: "Apagados", pasa: (a) => a.estado !== "publicado" },
};

interface Formulario {
  id: string | null;
  /** Sale del mapa: se apaga, no se elimina. */
  automatico: boolean;
  tipo: TipoAviso;
  icono: IconoAviso;
  texto: string;
  vozModo: VozModo;
  vozTexto: string;
  soloConLluvia: boolean;
  metrosAntes: string;
  repetirCadaM: string;
  encendido: boolean;
  /** Las veces que la ruta pasa por el sitio marcado, en metros de avance. */
  pasadas: number[];
  /** Cuál de las pasadas, o todas. */
  elegida: number | "todas";
  avanceFinM: number | null;
  /** La grabación que ya tiene guardada. */
  audioGuardado: { url: string | null; seg: number | null } | null;
}

const NUEVO: Formulario = {
  id: null, automatico: false, tipo: "advertencia", icono: "otro", texto: "", vozModo: "igual", vozTexto: "", soloConLluvia: false,
  metrosAntes: String(METROS_ANTES.porDefecto), repetirCadaM: "", encendido: true, pasadas: [], elegida: 0, avanceFinM: null, audioGuardado: null,
};

const deAviso = (a: AvisoGuia): Formulario => ({
  id: a.id,
  automatico: a.origen === "auto",
  tipo: a.tipo,
  icono: a.icono,
  texto: a.texto,
  vozModo: a.voz_modo,
  vozTexto: a.voz_texto ?? "",
  soloConLluvia: a.solo_con_lluvia,
  metrosAntes: String(a.metros_antes),
  repetirCadaM: a.repetir_cada_m == null ? "" : String(a.repetir_cada_m),
  encendido: a.estado === "publicado",
  pasadas: a.anclas.map((x) => x.avance_m),
  elegida: a.anclas.length > 1 ? "todas" : 0,
  avanceFinM: a.anclas.length === 1 ? a.anclas[0].avance_fin_m : null,
  audioGuardado: a.voz_modo === "grabada" ? { url: a.audioUrl, seg: a.voz_audio_seg } : null,
});

const anclasDe = (f: Formulario): AnclaAviso[] =>
  f.elegida === "todas"
    ? f.pasadas.map((m) => ({ avanceM: m, avanceFinM: null }))
    : f.pasadas[f.elegida] == null
      ? []
      : [{ avanceM: f.pasadas[f.elegida], avanceFinM: f.avanceFinM }];

/** Dónde suena, en palabras. */
function sitio(anclas: { avance_m: number; avance_fin_m: number | null }[]): string {
  if (!anclas.length) return "sin ubicar";
  if (anclas.length > 1) return `${anclas.length} pasadas: km ${anclas.map((a) => km(a.avance_m)).join(" y ")}`;
  const [a] = anclas;
  return a.avance_fin_m == null ? `km ${km(a.avance_m)}` : `tramo del km ${km(a.avance_m)} al ${km(a.avance_fin_m)}`;
}

/**
 * Avisos propios de la ruta: se marcan en el mapa, se escribe lo que muestra
 * la tableta y se escoge cómo suena (la voz lee, una grabación o nada). La
 * grabación se hace aquí con el micrófono o se sube como archivo.
 */
export function AvisosPanel({ ruta, linea, puntos, avisos, sol, error, puedeEditar, cambiar: cambiarRapido, alCambiar, nuevoEn = null }: {
  ruta: string;
  linea: Coord[];
  /** Puntos de marcación, para ubicarse en el mapa. */
  puntos: PuntoMapa[];
  avisos: AvisoGuia[];
  /** La tableta avisa si el sol da de frente. */
  sol: boolean;
  error: string | null;
  puedeEditar: boolean;
  cambiar: (c: CambioRapido) => void;
  alCambiar: () => void;
  /** Abre con un aviso nuevo en ese avance de la ruta. */
  nuevoEn?: number | null;
}) {
  const [form, setForm] = useState<Formulario | null>(nuevoEn == null ? null : { ...NUEVO, icono: "confuso", pasadas: [nuevoEn] });
  const [modoMapa, setModoMapa] = useState<"inicio" | "fin" | null>(null);
  const [audioNuevo, setAudioNuevo] = useState<(AudioListo & { url: string }) | null>(null);
  /** Segundos que lleva la grabación; null si no se está grabando. */
  const [grabando, setGrabando] = useState<number | null>(null);
  const [preparando, setPreparando] = useState(false);
  const [ocupado, setOcupado] = useState(false);
  const [filtro, setFiltro] = useState<Filtro>("todos");
  const grabacion = useRef<Grabacion | null>(null);
  const urlAudio = useRef<string | null>(null);
  const entradaAudio = useRef<HTMLInputElement>(null);

  const lineaIdx = useMemo(() => indexarLinea(linea), [linea]);
  const largo = longitudDe(lineaIdx);

  const avisosMapa: AvisoMapa[] = useMemo(
    () =>
      avisos.map((a) => ({
        id: a.id,
        tipo: a.tipo,
        texto: a.texto,
        puntos: a.anclas.map((x) => puntoEnAvance(lineaIdx, x.avance_m)),
        tramo: a.anclas[0]?.avance_fin_m != null ? tramoDeLinea(lineaIdx, a.anclas[0].avance_m, a.anclas[0].avance_fin_m) : null,
        apagado: a.estado !== "publicado",
      })),
    [avisos, lineaIdx]
  );

  const borrador = useMemo(() => {
    if (!form) return null;
    const anclas = anclasDe(form);
    if (!anclas.length) return null;
    return {
      tipo: form.tipo,
      texto: form.texto,
      puntos: anclas.map((a) => puntoEnAvance(lineaIdx, a.avanceM)),
      tramo: anclas[0].avanceFinM != null ? tramoDeLinea(lineaIdx, anclas[0].avanceM, anclas[0].avanceFinM) : null,
    };
  }, [form, lineaIdx]);

  const ponerAudio = (a: AudioListo | null) => {
    if (urlAudio.current) URL.revokeObjectURL(urlAudio.current);
    urlAudio.current = a ? URL.createObjectURL(a.blob) : null;
    setAudioNuevo(a ? { ...a, url: urlAudio.current! } : null);
  };

  // Al salir de la pestaña: se suelta el micrófono y la grabación sin guardar.
  useEffect(
    () => () => {
      grabacion.current?.detener();
      if (urlAudio.current) URL.revokeObjectURL(urlAudio.current);
      if (typeof speechSynthesis !== "undefined") speechSynthesis.cancel();
    },
    []
  );

  const cerrar = () => {
    grabacion.current?.detener();
    ponerAudio(null);
    setForm(null);
    setModoMapa(null);
  };

  const abrir = (a: AvisoGuia) => {
    grabacion.current?.detener();
    ponerAudio(null);
    setForm(deAviso(a));
    setModoMapa(null);
  };

  const nuevo = () => {
    ponerAudio(null);
    setForm(NUEVO);
    setModoMapa("inicio");
  };

  const cambiar = (c: Partial<Formulario>) => setForm((f) => (f ? { ...f, ...c } : f));

  const clicEnMapa = (lat: number, lon: number) => {
    if (!form) return;
    if (modoMapa === "inicio") {
      const pasadas = pasadasEnClic(lineaIdx, [lon, lat]);
      if (!pasadas.length) {
        toast.error("Haga clic sobre la línea de la ruta.");
        return;
      }
      cambiar({ pasadas, elegida: 0, avanceFinM: null });
      setModoMapa(null);
    } else if (modoMapa === "fin" && form.elegida !== "todas") {
      const elegida = form.elegida;
      const tramo = finDeTramo(lineaIdx, form.pasadas[elegida], [lon, lat]);
      if (!tramo) {
        toast.error("Haga clic sobre la línea de la ruta, en la misma pasada y a menos de 5 km de donde está el aviso.");
        return;
      }
      // Si marcó el otro extremo «atrás», el tramo empieza allí.
      cambiar({ pasadas: form.pasadas.map((m, i) => (i === elegida ? tramo.avanceM : m)), avanceFinM: tramo.avanceFinM });
      setModoMapa(null);
    }
  };

  const empezarAGrabar = async () => {
    try {
      const g = await grabar();
      grabacion.current = g;
      const t0 = performance.now();
      setGrabando(0);
      const reloj = setInterval(() => setGrabando((performance.now() - t0) / 1000), 200);
      try {
        ponerAudio(await g.resultado);
      } finally {
        clearInterval(reloj);
        grabacion.current = null;
        setGrabando(null);
      }
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    }
  };

  const subirArchivo = async (archivo: File) => {
    setPreparando(true);
    try {
      ponerAudio(await prepararAudio(archivo));
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    } finally {
      setPreparando(false);
      if (entradaAudio.current) entradaAudio.current.value = "";
    }
  };

  const guardar = async () => {
    if (!form) return;
    const entrada: EntradaAviso = {
      tipo: form.tipo,
      icono: form.icono,
      texto: form.texto,
      vozModo: form.vozModo,
      vozTexto: form.vozTexto,
      soloConLluvia: form.soloConLluvia,
      metrosAntes: Number(form.metrosAntes),
      repetirCadaM: form.repetirCadaM.trim() === "" ? null : Number(form.repetirCadaM),
      estado: form.encendido ? "publicado" : "apagado",
      anclas: anclasDe(form),
    };
    const v = validarAviso(entrada, largo, Boolean(audioNuevo || form.audioGuardado));
    if (!v.ok) {
      toast.error(v.error);
      return;
    }
    setOcupado(true);
    try {
      const datos = new FormData();
      datos.set("datos", JSON.stringify({ ruta, id: form.id, aviso: v.aviso }));
      if (form.vozModo === "grabada" && audioNuevo) {
        datos.set("audio", audioNuevo.blob, "voz");
        datos.set("audio_seg", String(audioNuevo.seg));
      }
      const res = await fetch("/api/guia-rutas/avisos", { method: "POST", body: datos });
      const json = (await res.json().catch(() => null)) as { ok: boolean; error?: string } | null;
      if (!res.ok || !json?.ok) throw new Error(json?.error ?? "No se pudo guardar el aviso.");
      toast.success("Aviso guardado");
      cerrar();
      alCambiar();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    } finally {
      setOcupado(false);
    }
  };

  /** Encender o apagar desde la lista, sin abrir el aviso. */
  const alternar = (a: AvisoGuia) => cambiarRapido({ que: "aviso", id: a.id, estado: a.estado === "publicado" ? "apagado" : "publicado" });

  const eliminar = async () => {
    if (!form?.id) return;
    if (!(await confirmar(`¿Eliminar el aviso «${form.texto}»?${form.audioGuardado ? " Su grabación también se borra." : ""}${avisos.find((a) => a.id === form.id)?.fotos.length ? " Sus fotos también se borran." : ""}`))) return;
    setOcupado(true);
    const r = await quitarAvisoDeRuta(form.id, ruta);
    setOcupado(false);
    if (!r.success) {
      toast.error(r.error);
      return;
    }
    toast.success("Aviso eliminado");
    cerrar();
    alCambiar();
  };

  if (error) {
    return (
      <div className="flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-800">
        <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" />
        <span className="min-w-0 break-words">
          No se pudieron leer los avisos: {error}. Si dice que falta una tabla, falta aplicar la migración
          20261228174949_gestivo_ruta_avisos_propios_con_voz.sql.
        </span>
      </div>
    );
  }

  const anclas = form ? anclasDe(form) : [];
  const esTramo = anclas.length === 1 && anclas[0].avanceFinM != null;
  const bloqueado = !puedeEditar || ocupado;
  const loQueLee = form ? textoDeVoz({ texto: form.texto.trim(), vozModo: form.vozModo, vozTexto: form.vozTexto.trim() }) : null;
  const audioVisible = audioNuevo ?? (form?.audioGuardado?.url ? { url: form.audioGuardado.url, seg: form.audioGuardado.seg } : null);

  return (
    <div className="grid gap-4 xl:grid-cols-[440px_1fr]">
      <div className="space-y-4">
        {!form ? (
          <section className="rounded-xl border border-[#E2E8F0] bg-white">
            <div className="flex items-start justify-between gap-3 border-b border-[#E2E8F0] p-3">
              <div>
                <h3 className="text-sm font-semibold text-gray-900">Avisos de la ruta</h3>
                <p className="text-xs text-gray-500">
                  Lo que la tableta muestra y dice al acercarse a un sitio: un arroyo, un giro que confunde, un colegio. La voz puede ser una grabación suya.
                </p>
              </div>
              {puedeEditar && (
                <button type="button" className={`${btnPrimario} shrink-0`} onClick={nuevo}>
                  <Plus className="h-4 w-4" /> Nuevo aviso
                </button>
              )}
            </div>
            <label className="flex items-start gap-2 border-b border-[#F1F5F9] px-3 py-2 text-sm text-gray-700">
              <input
                type="checkbox"
                className="mt-1"
                checked={sol}
                disabled={!puedeEditar}
                onChange={(e) => cambiarRapido({ que: "sol", encendido: e.target.checked })}
              />
              <span>
                Avisar cuando el sol dé de frente
                <span className="block text-xs text-gray-500">La tableta lo calcula sola con la hora y hacia dónde va la calle.</span>
              </span>
            </label>
            {!avisos.length ? (
              <p className="p-4 text-sm text-gray-600">
                Esta ruta todavía no tiene avisos.{puedeEditar ? " Use «Nuevo aviso» y marque el sitio en el mapa." : ""}
              </p>
            ) : (
              <>
              <div className="flex flex-wrap gap-1 border-b border-[#F1F5F9] p-2">
                {(Object.keys(FILTROS) as Filtro[]).map((k) => (
                  <button
                    key={k}
                    type="button"
                    aria-pressed={filtro === k}
                    onClick={() => setFiltro(k)}
                    className={`rounded-full px-2.5 py-1 text-xs font-medium ${filtro === k ? "bg-[#EEF2FF] text-[#4338CA]" : "text-gray-600 hover:bg-[#F8FAFC]"}`}
                  >
                    {FILTROS[k].texto} ({avisos.filter(FILTROS[k].pasa).length})
                  </button>
                ))}
              </div>
              <ul className="max-h-[560px] divide-y divide-[#F1F5F9] overflow-y-auto">
                {avisos.filter(FILTROS[filtro].pasa).map((a) => (
                  <li key={a.id} className="flex items-start">
                    <button type="button" onClick={() => abrir(a)} className="flex min-w-0 flex-1 items-start gap-2 px-3 py-2 text-left hover:bg-[#F8FAFC]">
                      <span className={`mt-0.5 shrink-0 rounded-full px-2 py-0.5 text-[11px] font-medium ${a.estado === "publicado" ? TIPO_CLS[a.tipo] : "bg-slate-100 text-slate-600"}`}>
                        {ETIQUETA_TIPO[a.tipo]}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className={`block truncate text-sm font-medium ${a.estado === "publicado" ? "text-gray-900" : "text-gray-500 line-through"}`}>{a.texto}</span>
                        <span className="block text-xs text-gray-500">
                          {sitio(a.anclas)} · {a.metros_antes} m antes
                          {a.origen === "auto" && " · del mapa"}
                          {a.estado !== "publicado" && " · apagado"}
                          {a.critico && <b className="text-red-700"> · crítico</b>}
                          {a.anclas.some((x) => x.por_revisar) && <b className="text-amber-700"> · revisar el sitio</b>}
                        </span>
                      </span>
                      <span className="flex shrink-0 items-center gap-1.5 pt-0.5 text-gray-500">
                        {a.fotos.length > 0 && <span title={`${a.fotos.length} foto${a.fotos.length === 1 ? "" : "s"}`}><Camera className="h-4 w-4" /></span>}
                        {a.solo_con_lluvia && <span title="Solo suena si llueve"><CloudRain className="h-4 w-4 text-blue-600" /></span>}
                        {a.voz_modo === "grabada" ? (
                          <span title={`Grabación de ${seg(a.voz_audio_seg ?? 0)} s`}><Mic className="h-4 w-4 text-[#4F46E5]" /></span>
                        ) : a.voz_modo === "ninguna" ? (
                          <span title="No suena"><VolumeX className="h-4 w-4" /></span>
                        ) : (
                          <span title={ETIQUETA_VOZ[a.voz_modo]}><Volume2 className="h-4 w-4" /></span>
                        )}
                      </span>
                    </button>
                    {puedeEditar && (
                      <button type="button" className={`${btnCls} m-2 ml-0 shrink-0`} disabled={ocupado} onClick={() => alternar(a)}>
                        {a.estado === "publicado" ? "Apagar" : "Encender"}
                      </button>
                    )}
                  </li>
                ))}
              </ul>
              </>
            )}
          </section>
        ) : (
          <section className="space-y-4 rounded-xl border border-[#E2E8F0] bg-white p-3">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-sm font-semibold text-gray-900">{form.id ? "Aviso" : "Nuevo aviso"}</h3>
              <button type="button" className={btnCls} onClick={cerrar} disabled={ocupado}>
                <X className="h-3.5 w-3.5" /> {puedeEditar ? "Cancelar" : "Cerrar"}
              </button>
            </div>

            {form.automatico && (
              <p className="rounded-lg bg-[#F1F5F9] p-2 text-xs text-gray-600">
                Este aviso lo propuso Gestivo. Si otra ruta pasa por el mismo sitio, también cambia allá. Al guardarlo, «Calcular con el mapa» ya no lo toca.
              </p>
            )}

            {/* ── Dónde ── */}
            <div className="space-y-2">
              <p className="text-xs font-medium text-gray-700">1. Dónde va</p>
              {!form.pasadas.length ? (
                <p className="rounded-lg bg-[#EEF2FF] p-2 text-xs text-[#4338CA]">Haga clic en el mapa, sobre la línea de la ruta, en el sitio del aviso.</p>
              ) : (
                <>
                  <p className="flex items-center gap-1 text-sm text-gray-800">
                    <MapPin className="h-4 w-4 text-[#4F46E5]" />
                    {sitio(anclas.map((a) => ({ avance_m: a.avanceM, avance_fin_m: a.avanceFinM })))}
                  </p>
                  {anclas[0] && (
                    <a href={streetViewEnAvance(lineaIdx, Math.max(0, anclas[0].avanceM - 25))} target="_blank" rel="noopener noreferrer" className={btnCls} title="Google Maps a nivel de calle, mirando hacia donde va la ruta. Las imágenes pueden ser viejas.">
                      <ExternalLink className="h-3.5 w-3.5" /> Ver en Street View
                    </a>
                  )}
                  {form.pasadas.length > 1 && (
                    <label className="block text-xs text-gray-600">
                      La ruta pasa {form.pasadas.length} veces por ese sitio. ¿Cuándo suena?
                      <select
                        className={`${inputCls} mt-0.5 block w-full`}
                        disabled={bloqueado}
                        value={String(form.elegida)}
                        onChange={(e) => cambiar({ elegida: e.target.value === "todas" ? "todas" : Number(e.target.value), avanceFinM: null })}
                      >
                        {form.pasadas.map((m, i) => (
                          <option key={m} value={i}>
                            Solo en la pasada {i + 1} (km {km(m)})
                          </option>
                        ))}
                        <option value="todas">En todas las pasadas</option>
                      </select>
                    </label>
                  )}
                  {puedeEditar && (
                    <div className="flex flex-wrap gap-2">
                      <button type="button" className={btnCls} disabled={ocupado} onClick={() => setModoMapa("inicio")}>
                        Cambiar el sitio
                      </button>
                      {form.elegida !== "todas" &&
                        (esTramo ? (
                          <button type="button" className={btnCls} disabled={ocupado} onClick={() => cambiar({ avanceFinM: null, repetirCadaM: "" })}>
                            Quitar el tramo (dejarlo en un punto)
                          </button>
                        ) : (
                          <button type="button" className={btnCls} disabled={ocupado} onClick={() => setModoMapa("fin")} title="Para algo que dura varias cuadras: una calle angosta, una zona escolar">
                            Es un tramo: marcar hasta dónde va
                          </button>
                        ))}
                    </div>
                  )}
                  {modoMapa && (
                    <p className="rounded-lg bg-[#EEF2FF] p-2 text-xs text-[#4338CA]">
                      {modoMapa === "inicio" ? "Haga clic en el mapa, sobre la ruta, en el sitio nuevo." : "Haga clic en el mapa, sobre la ruta, donde termina el tramo."}{" "}
                      <button type="button" className="font-semibold underline" onClick={() => setModoMapa(null)}>Dejarlo como está</button>
                    </p>
                  )}
                </>
              )}
            </div>

            {form.pasadas.length > 0 && (
              <>
                {/* ── Qué muestra ── */}
                <div className="space-y-2">
                  <p className="text-xs font-medium text-gray-700">2. Qué muestra la tableta</p>
                  <label className="block text-xs text-gray-600">
                    Texto ({form.texto.trim().length} de {TEXTO_MAX} letras)
                    <input
                      className={`${inputCls} mt-0.5 block w-full`}
                      maxLength={TEXTO_MAX}
                      placeholder="Ej.: Cuidado, arroyo"
                      value={form.texto}
                      disabled={bloqueado}
                      onChange={(e) => cambiar({ texto: e.target.value })}
                    />
                  </label>
                  <div className="flex flex-wrap gap-2">
                    <label className="text-xs text-gray-600">
                      Tipo
                      <select className={`${inputCls} mt-0.5 block`} value={form.tipo} disabled={bloqueado} onChange={(e) => cambiar({ tipo: e.target.value as TipoAviso })}>
                        {TIPOS_AVISO.map((t) => <option key={t} value={t}>{ETIQUETA_TIPO[t]}</option>)}
                      </select>
                    </label>
                    <label className="text-xs text-gray-600">
                      De qué es
                      <select
                        className={`${inputCls} mt-0.5 block`}
                        value={form.icono}
                        disabled={bloqueado}
                        onChange={(e) => {
                          const icono = e.target.value as IconoAviso;
                          // Un arroyo solo estorba cuando llueve: se propone, y se puede desmarcar.
                          cambiar({ icono, ...(icono === "arroyo" && form.icono !== "arroyo" ? { soloConLluvia: true } : {}) });
                        }}
                      >
                        {ICONOS_AVISO.map((i) => <option key={i} value={i}>{ETIQUETA_ICONO[i]}</option>)}
                      </select>
                    </label>
                    <label className="text-xs text-gray-600">
                      Avisar antes (m)
                      <input
                        type="number"
                        min={METROS_ANTES.min}
                        max={METROS_ANTES.max}
                        step={10}
                        className={`${inputCls} mt-0.5 block w-24`}
                        value={form.metrosAntes}
                        disabled={bloqueado}
                        onChange={(e) => cambiar({ metrosAntes: e.target.value })}
                      />
                    </label>
                    {esTramo && (
                      <label className="text-xs text-gray-600" title="Mientras siga dentro del tramo, vuelve a sonar cada tantos metros. Vacío: suena una sola vez.">
                        Repetir cada (m)
                        <input
                          type="number"
                          min={REPETIR_CADA_M.min}
                          max={REPETIR_CADA_M.max}
                          step={50}
                          placeholder="No repite"
                          className={`${inputCls} mt-0.5 block w-28`}
                          value={form.repetirCadaM}
                          disabled={bloqueado}
                          onChange={(e) => cambiar({ repetirCadaM: e.target.value })}
                        />
                      </label>
                    )}
                  </div>
                  <label className="flex items-center gap-2 text-sm text-gray-700">
                    <input type="checkbox" checked={form.soloConLluvia} disabled={bloqueado} onChange={(e) => cambiar({ soloConLluvia: e.target.checked })} />
                    Solo si está lloviendo <span className="text-xs text-gray-500">(la tableta lo pregunta al salir)</span>
                  </label>
                </div>

                {/* ── Cómo suena ── */}
                <div className="space-y-2">
                  <p className="text-xs font-medium text-gray-700">3. Cómo suena</p>
                  <div className="grid gap-1 sm:grid-cols-2">
                    {VOZ_MODOS.map((m) => (
                      <label
                        key={m}
                        className={`flex cursor-pointer items-center gap-2 rounded-lg border px-2 py-1.5 text-sm ${form.vozModo === m ? "border-[#4F46E5] bg-[#EEF2FF] text-[#4338CA]" : "border-[#E2E8F0] text-gray-700"}`}
                      >
                        <input type="radio" name="voz-modo" checked={form.vozModo === m} disabled={bloqueado} onChange={() => cambiar({ vozModo: m })} />
                        {ETIQUETA_VOZ[m]}
                      </label>
                    ))}
                  </div>

                  {form.vozModo === "otro" && (
                    <label className="block text-xs text-gray-600">
                      Lo que dice la voz ({form.vozTexto.trim().length} de {VOZ_TEXTO_MAX} letras)
                      <textarea
                        className="mt-0.5 block min-h-16 w-full rounded-lg border border-[#E2E8F0] bg-white p-2 text-sm text-gray-800 outline-none focus:border-[#4F46E5] disabled:bg-[#F8FAFC]"
                        maxLength={VOZ_TEXTO_MAX}
                        placeholder="Ej.: Despacio. Cuando llueve aquí se forma un arroyo; espere a que baje."
                        value={form.vozTexto}
                        disabled={bloqueado}
                        onChange={(e) => cambiar({ vozTexto: e.target.value })}
                      />
                    </label>
                  )}

                  {(form.vozModo === "igual" || form.vozModo === "otro") && (
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        className={btnCls}
                        disabled={!loQueLee}
                        onClick={() => {
                          if (loQueLee && !leerEnVozAlta(loQueLee)) toast.error("Este navegador no tiene voz para leer el texto.");
                        }}
                      >
                        <Volume2 className="h-3.5 w-3.5" /> Escuchar
                      </button>
                      <span className="text-xs text-gray-500">Suena con la voz de este equipo; la de la tableta puede ser otra.</span>
                    </div>
                  )}

                  {form.vozModo === "grabada" && (
                    <div className="space-y-2 rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] p-2">
                      {audioVisible && grabando == null && (
                        <div className="space-y-1">
                          <p className="text-xs text-gray-600">
                            {audioNuevo ? "Grabación nueva, sin guardar" : "Grabación guardada"}
                            {audioVisible.seg != null && <> · {seg(audioVisible.seg)} s</>}
                          </p>
                          <div className="flex items-center gap-2">
                            {/* El mismo archivo que sonará en la tableta. */}
                            <audio controls src={audioVisible.url} className="h-9 min-w-0 flex-1" />
                            {audioNuevo && puedeEditar && (
                              <button type="button" className={btnCls} onClick={() => ponerAudio(null)} disabled={ocupado} title="Descartar esta grabación">
                                <Trash2 className="h-3.5 w-3.5" /> Descartar
                              </button>
                            )}
                          </div>
                        </div>
                      )}
                      {form.audioGuardado && !form.audioGuardado.url && !audioNuevo && (
                        <p className="text-xs text-amber-700">Tiene una grabación guardada, pero no se pudo cargar para oírla.</p>
                      )}

                      {grabando != null ? (
                        <div className="space-y-1">
                          <div className="flex items-center gap-2">
                            <button type="button" className="inline-flex items-center gap-1.5 rounded-lg bg-red-600 px-3 py-2 text-sm font-medium text-white hover:bg-red-700" onClick={() => grabacion.current?.detener()}>
                              <Square className="h-4 w-4" /> Detener
                            </button>
                            <span className="text-sm font-medium text-red-700">Grabando… {seg(Math.min(grabando, AUDIO_MAX_SEG))} de {AUDIO_MAX_SEG} s</span>
                          </div>
                          <div className="h-1.5 overflow-hidden rounded-full bg-[#E2E8F0]">
                            <div className="h-full bg-red-600" style={{ width: `${Math.min(100, (grabando / AUDIO_MAX_SEG) * 100)}%` }} />
                          </div>
                        </div>
                      ) : (
                        puedeEditar && (
                          <div className="flex flex-wrap items-center gap-2">
                            <button type="button" className={btnCls} onClick={empezarAGrabar} disabled={ocupado || preparando}>
                              <Mic className="h-3.5 w-3.5" /> {audioVisible ? "Grabar de nuevo" : "Grabar"}
                            </button>
                            <input
                              ref={entradaAudio}
                              type="file"
                              accept="audio/*,.opus,.ogg,.m4a,.mp3,.wav,.webm"
                              className="hidden"
                              onChange={(e) => {
                                const a = e.target.files?.[0];
                                if (a) void subirArchivo(a);
                              }}
                            />
                            <button type="button" className={btnCls} onClick={() => entradaAudio.current?.click()} disabled={ocupado || preparando}>
                              {preparando ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Upload className="h-3.5 w-3.5" />}
                              {preparando ? "Preparando el audio…" : "Subir un archivo"}
                            </button>
                          </div>
                        )
                      )}
                      <p className="text-xs text-gray-500">
                        Hasta {AUDIO_MAX_SEG} segundos. Óigala antes de guardar. Como archivo sirve una nota de voz de WhatsApp, un MP3 o un M4A.
                      </p>
                    </div>
                  )}
                </div>

                {/* ── Fotos ── */}
                <div className="space-y-2">
                  <p className="text-xs font-medium text-gray-700">4. Fotos del sitio (hasta {FOTOS_AVISO_MAX})</p>
                  {form.id ? (
                    <Fotos
                      fotos={avisos.find((a) => a.id === form.id)?.fotos ?? []}
                      destino={{ avisoId: form.id }}
                      maximo={FOTOS_AVISO_MAX}
                      puedeEditar={puedeEditar && !ocupado}
                      alCambiar={alCambiar}
                    />
                  ) : (
                    <p className="text-xs text-gray-500">Guarde el aviso y ábralo de nuevo para ponerle fotos.</p>
                  )}
                </div>

                {puedeEditar && (
                  <div className="flex flex-wrap items-center gap-3 border-t border-[#F1F5F9] pt-3">
                    <button type="button" className={btnPrimario} onClick={guardar} disabled={ocupado || grabando != null || preparando}>
                      {ocupado && <Loader2 className="h-4 w-4 animate-spin" />} Guardar aviso
                    </button>
                    <label className="flex items-center gap-2 text-sm text-gray-700" title="Apagado se queda en Gestivo pero no baja a la tableta">
                      <input type="checkbox" checked={form.encendido} disabled={ocupado} onChange={(e) => cambiar({ encendido: e.target.checked })} />
                      Encendido
                    </label>
                    {form.id && !form.automatico && (
                      <button type="button" className={`${btnCls} ml-auto text-red-700`} onClick={eliminar} disabled={ocupado}>
                        <Trash2 className="h-3.5 w-3.5" /> Eliminar
                      </button>
                    )}
                  </div>
                )}
              </>
            )}
          </section>
        )}
      </div>

      {/* El mapa se queda a la vista mientras se llena el aviso. */}
      <div className="xl:sticky xl:top-28 xl:self-start">
        <MapaGuia
          linea={linea}
          puntos={puntos}
          seleccionado={null}
          redibujar={0}
          onSeleccionar={() => {}}
          avisosRuta={avisosMapa}
          avisoSel={form?.id ?? null}
          onAviso={(id) => {
            const a = avisos.find((x) => x.id === id);
            if (a && !modoMapa) abrir(a);
          }}
          borrador={borrador}
          onClicMapa={modoMapa && puedeEditar ? clicEnMapa : undefined}
        />
      </div>
    </div>
  );
}
