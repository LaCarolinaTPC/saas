"use client";

import { useMemo, useRef, useState, useTransition } from "react";
import dynamic from "next/dynamic";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Camera, Check, Loader2, Map as MapaIcono, MapPin, RefreshCw, Trash2, TriangleAlert, Undo2 } from "lucide-react";
import { confirmar } from "@/components/ui/confirmar";
import { validarOrden, type PuntoPlanilla } from "@/lib/ruta/marcacion-reglas";
import { reducirFoto } from "@/lib/ruta/fotos-navegador";
import type { DatosGuia, FotoGuia, PuntoMarcacion, TiempoAviso } from "@/lib/ruta/guia-servidor";
import { calcularGuiaConMapa, cambiarRadio, confirmarPunto, guardarAjustes, moverPunto, proponerPuntosDesdeGema, quitarFoto } from "./actions";
import type { PuntoMapa } from "./mapa-guia";
import type { AvisoGuia } from "@/lib/ruta/avisos-servidor";
import { AvisosPanel } from "./avisos-panel";
import { PasosPanel } from "./pasos-panel";
import { useGuiaRapida } from "./use-guia-rapida";
import { GirosPanel, LimitesPanel } from "./calles-panel";

const MapaGuia = dynamic(() => import("./mapa-guia"), {
  ssr: false,
  loading: () => <div className="h-[620px] w-full animate-pulse rounded-xl bg-[#E2E8F0]" />,
});

const FOTOS_MAX = 2;
const inputCls =
  "h-9 rounded-lg border border-[#E2E8F0] bg-white px-2 text-sm text-gray-800 outline-none focus:border-[#4F46E5]";
const btnCls =
  "inline-flex items-center gap-1.5 rounded-lg border border-[#E2E8F0] bg-white px-2.5 py-1.5 text-xs font-medium text-gray-700 hover:bg-[#F8FAFC] disabled:opacity-50";
const btnPrimario =
  "inline-flex items-center gap-1.5 rounded-lg bg-[#4F46E5] px-3 py-2 text-sm font-medium text-white hover:bg-[#4338CA] disabled:opacity-50";

const km = (m: number) => (m / 1000).toLocaleString("es-CO", { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const fecha = (iso: string | null) =>
  iso ? new Date(iso).toLocaleDateString("es-CO", { timeZone: "America/Bogota", dateStyle: "medium" }) : "sin fecha";

const ORIGEN: Record<PuntoMarcacion["origen"], { texto: string; ayuda: string; cls: string }> = {
  geocerca: { texto: "Geocerca de GEMA", ayuda: "Ubicado con la geocerca de GEMA del mismo nombre.", cls: "bg-[#EEF2FF] text-[#4338CA]" },
  final: { texto: "Sin geocerca: al final", ayuda: "GEMA no tiene geocerca con este nombre. Quedó al final del trazado: revíselo.", cls: "bg-amber-100 text-amber-800" },
  interpolado: { texto: "Sin geocerca: aproximado", ayuda: "GEMA no tiene geocerca con este nombre. Quedó repartido por minutos entre sus vecinos: muévalo a su sitio.", cls: "bg-amber-100 text-amber-800" },
  manual: { texto: "Movido a mano", ayuda: "Una persona lo puso en este sitio.", cls: "bg-slate-100 text-slate-700" },
};

const TIEMPO: Record<TiempoAviso, string> = {
  tarde_y_adelanto: "Avisa si va tarde o adelantado",
  solo_tarde: "Avisa solo si va tarde",
  apagado: "No avisa",
};

/** Fotos de un punto o de la salida: ver, subir (se reducen aquí) y quitar. */
function Fotos({ fotos, destino, puedeEditar, alCambiar }: {
  fotos: FotoGuia[];
  destino: { puntoId: string } | { salidaRuta: string };
  puedeEditar: boolean;
  alCambiar: () => void;
}) {
  const entrada = useRef<HTMLInputElement>(null);
  const [ocupado, setOcupado] = useState(false);

  const subir = async (archivo: File) => {
    setOcupado(true);
    try {
      const f = await reducirFoto(archivo);
      const form = new FormData();
      form.set("archivo", f.blob, "foto");
      form.set("ancho", String(f.ancho));
      form.set("alto", String(f.alto));
      if (f.tomadaAt) form.set("tomada_at", f.tomadaAt);
      if ("puntoId" in destino) form.set("punto_id", destino.puntoId);
      else form.set("salida_ruta", destino.salidaRuta);
      const res = await fetch("/api/guia-rutas/fotos", { method: "POST", body: form });
      const json = (await res.json().catch(() => null)) as { ok: boolean; error?: string } | null;
      if (!res.ok || !json?.ok) throw new Error(json?.error ?? "No se pudo subir la foto.");
      toast.success("Foto guardada");
      alCambiar();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    } finally {
      setOcupado(false);
      if (entrada.current) entrada.current.value = "";
    }
  };

  const quitar = async (id: string) => {
    if (!(await confirmar("¿Quitar esta foto? Se borra de Gestivo."))) return;
    setOcupado(true);
    const r = await quitarFoto(id);
    setOcupado(false);
    if (!r.success) toast.error(r.error);
    else alCambiar();
  };

  return (
    <div className="flex flex-wrap items-start gap-2">
      {fotos.map((f) => (
        <figure key={f.id} className="w-36">
          <div className="relative overflow-hidden rounded-lg border border-[#E2E8F0] bg-[#F1F5F9]">
            {f.url ? (
              // URL firmada de Storage, de una hora: no pasa por el optimizador de imágenes.
              // eslint-disable-next-line @next/next/no-img-element
              <img src={f.url} alt="Foto del sitio" className="h-24 w-36 object-cover" />
            ) : (
              <div className="flex h-24 w-36 items-center justify-center text-xs text-gray-500">No se pudo cargar</div>
            )}
            {puedeEditar && (
              <button
                type="button"
                onClick={() => quitar(f.id)}
                disabled={ocupado}
                className="absolute top-1 right-1 rounded-md bg-white/90 p-1 text-red-600 hover:bg-white disabled:opacity-50"
                title="Quitar la foto"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
          <figcaption className="mt-0.5 text-[11px] text-gray-500">{fecha(f.tomada_at)}</figcaption>
        </figure>
      ))}
      {puedeEditar && fotos.length < FOTOS_MAX && (
        <>
          <input
            ref={entrada}
            type="file"
            accept="image/*"
            className="hidden"
            onChange={(e) => {
              const a = e.target.files?.[0];
              if (a) void subir(a);
            }}
          />
          <button
            type="button"
            onClick={() => entrada.current?.click()}
            disabled={ocupado}
            className="flex h-24 w-36 flex-col items-center justify-center gap-1 rounded-lg border border-dashed border-[#CBD5E1] bg-white text-xs text-gray-600 hover:bg-[#F8FAFC] disabled:opacity-50"
          >
            {ocupado ? <Loader2 className="h-4 w-4 animate-spin" /> : <Camera className="h-4 w-4" />}
            {ocupado ? "Subiendo…" : "Subir foto"}
          </button>
        </>
      )}
      {!fotos.length && !puedeEditar && <p className="text-xs text-gray-500">Sin fotos.</p>}
    </div>
  );
}

function MinutosPorHora({ planilla }: { planilla: PuntoPlanilla | undefined }) {
  if (!planilla) return <p className="text-xs text-amber-700">Este punto ya no sale en la planilla de GEMA de los últimos 30 días.</p>;
  const horas = Object.entries(planilla.minutosPorHora);
  const todosIguales = horas.every(([, m]) => m === planilla.minutos);
  return (
    <div>
      <p className="text-xs text-gray-600">
        Minuto programado desde la salida: <b className="text-gray-900">{planilla.minutos}</b>
        {todosIguales ? " (igual a todas las horas)" : " (el más común; cambia según la hora de salida)"}
      </p>
      {!todosIguales && (
        <div className="mt-1 flex flex-wrap gap-1">
          {horas.map(([h, m]) => (
            <span
              key={h}
              className={`rounded px-1.5 py-0.5 text-[11px] ${m === planilla.minutos ? "bg-[#F1F5F9] text-gray-600" : "bg-amber-100 font-semibold text-amber-800"}`}
              title={`Salidas de las ${h}:00 a las ${h}:59`}
            >
              {h} h: {m}
            </span>
          ))}
        </div>
      )}
    </div>
  );
}

export function GuiaClient({ datos, avisos: avisosServidor, errorAvisos, puedeEditar }: {
  datos: DatosGuia;
  avisos: AvisoGuia[];
  /** No se pudieron leer los avisos (falta su migración). */
  errorAvisos: string | null;
  puedeEditar: boolean;
}) {
  const router = useRouter();
  const [pestana, setPestana] = useState<"puntos" | "pasos" | "giros" | "limites" | "avisos">("puntos");
  const [pendiente, iniciar] = useTransition();
  const [ocupado, setOcupado] = useState(false);
  const [seleccionado, setSeleccionado] = useState<string | null>(null);
  const [redibujar, setRedibujar] = useState(0);
  const [avisosGema, setAvisosGema] = useState<string[]>([]);
  const [calculando, setCalculando] = useState(false);

  const { ruta, trazado, guia, puntos, fotos, planilla } = datos;
  const deServidor = useMemo(
    () => ({ giros: datos.guia?.giros ?? [], limites: datos.guia?.limites ?? [], avisos: avisosServidor, sello: datos.guia?.updated_at ?? null }),
    [datos, avisosServidor]
  );
  const { giros, limites, avisos, guardando, cambiar } = useGuiaRapida(ruta, trazado?.linea ?? null, deServidor);
  const pasos = guia?.pasos_diferencias ?? null;
  /** Tramos del trazado por donde no pasan los buses, sin revisar. */
  const porCorregir = pasos && pasos.kml_id === trazado?.id ? pasos.diferencias.filter((d) => !d.revisada) : [];
  // Calculados con un trazado anterior.
  const girosViejos = Boolean(trazado && giros.some((g) => g.kml_id !== trazado.id));
  const [salidaTexto, setSalidaTexto] = useState(guia?.salida_texto ?? "");
  const [tiempoAviso, setTiempoAviso] = useState<TiempoAviso>(guia?.tiempo_aviso ?? "tarde_y_adelanto");
  const [margen, setMargen] = useState(String(guia?.tiempo_margen_min ?? 2));
  const sinGuardar =
    salidaTexto.trim() !== (guia?.salida_texto ?? "") ||
    tiempoAviso !== (guia?.tiempo_aviso ?? "tarde_y_adelanto") ||
    margen !== String(guia?.tiempo_margen_min ?? 2);

  const planillaPorAbrev = useMemo(() => new Map(planilla.map((p) => [p.abreviatura, p])), [planilla]);
  const fotosDe = (puntoId: string) => fotos.filter((f) => f.punto_id === puntoId);
  const fotosSalida = fotos.filter((f) => f.salida_ruta === ruta);
  const confirmados = puntos.filter((p) => p.confirmado).length;
  const sinFoto = puntos.filter((p) => !fotos.some((f) => f.punto_id === p.id)).length;
  // Sin puntos todavía no «faltan»: la lista ya dice que hay que proponerlos.
  const faltanEnGuia = puntos.length ? planilla.filter((p) => !puntos.some((x) => x.abreviatura === p.abreviatura)) : [];
  const errorOrden = validarOrden(puntos.map((p) => ({ id: p.id, nombre: p.nombre, orden: p.orden, avanceM: p.avance_m })));
  const trazadoCambio = Boolean(trazado && guia?.kml_id && guia.kml_id !== trazado.id);

  const puntosMapa: PuntoMapa[] = useMemo(
    () => puntos.map((p) => ({ id: p.id, orden: p.orden, nombre: p.nombre, lat: p.lat, lon: p.lon, radioM: p.radio_m, confirmado: p.confirmado })),
    [puntos]
  );

  const refrescar = () => iniciar(() => router.refresh());

  /** Corre una acción, avisa el resultado y vuelve a leer los datos. */
  const hacer = async (accion: () => Promise<{ success: boolean; error?: string }>, exito?: string) => {
    setOcupado(true);
    const r = await accion();
    setOcupado(false);
    if (!r.success) toast.error(r.error ?? "No se pudo guardar.");
    else if (exito) toast.success(exito);
    setRedibujar((n) => n + 1);
    // La acción ya trae la página al día; si falló, se relee por si otra persona cambió algo.
    if (!r.success) refrescar();
    return r.success;
  };

  const proponer = async () => {
    if (puntos.length && !(await confirmar("Se vuelven a ubicar los puntos que nadie ha confirmado ni movido. Los confirmados y los movidos a mano no cambian. ¿Continuar?"))) return;
    setOcupado(true);
    const r = await proponerPuntosDesdeGema(ruta);
    setOcupado(false);
    if (!r.success) {
      toast.error(r.error);
      return;
    }
    const d = r.data!;
    setAvisosGema(d.avisos);
    toast.success(`GEMA: ${d.nuevos} nuevos, ${d.actualizados} actualizados, ${d.respetados} sin tocar${d.quitados ? `, ${d.quitados} quitados` : ""}`);
    setRedibujar((n) => n + 1);
  };

  const calcular = async () => {
    if (giros.length && !(await confirmar("Se vuelven a calcular los giros, los límites y los avisos automáticos. Lo que alguien corrigió, apagó o agregó a mano se respeta. ¿Continuar?"))) return;
    setCalculando(true);
    try {
      const r = await calcularGuiaConMapa(ruta);
      if (!r.success) {
        toast.error(r.error);
        return;
      }
      const d = r.data!;
      toast.success(`Mapa: ${d.giros} giros, ${d.limites} tramos de límite y ${d.avisos} avisos (${d.avisosNuevos} nuevos)`);
      if (d.perdidos) toast.warning(`${d.perdidos} correcciones a mano ya no caben en el trazado y se quitaron. Revise los giros y los límites.`, { duration: 15_000 });
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    } finally {
      setCalculando(false);
    }
  };

  if (!trazado) {
    return (
      <div className="flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-800">
        <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" />
        <span>Esta ruta no tiene trazado vigente. Cárguelo primero en Operativo › Rutas (botón «Cargar KML») y vuelva aquí.</span>
      </div>
    );
  }

  const trabajando = ocupado || pendiente;

  return (
    <div className="space-y-4">
      {/* ── Resumen ── */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#E2E8F0] bg-white p-3">
        <p className="text-sm text-gray-600">
          Trazado v{trazado.version} · <b className="text-gray-900">{km(trazado.longitudM)} km</b> ·{" "}
          <b className="text-gray-900">{puntos.length}</b> puntos de marcación ·{" "}
          <b className={confirmados === puntos.length && puntos.length ? "text-emerald-700" : "text-amber-700"}>
            {confirmados} confirmados
          </b>
          {puntos.length > 0 && sinFoto > 0 && <> · <b className="text-amber-700">{sinFoto} sin foto</b></>}
          {" · "}<b className="text-gray-900">{avisos.length}</b> aviso{avisos.length === 1 ? "" : "s"}
        </p>
        {puedeEditar && pestana !== "puntos" && pestana !== "pasos" && !errorAvisos && (
          <button
            type="button"
            className={btnPrimario}
            onClick={calcular}
            disabled={calculando || trabajando || guardando}
            title="Saca los giros, los límites y los avisos de colegios, cámaras, glorietas y puentes de OpenStreetMap"
          >
            {calculando ? <Loader2 className="h-4 w-4 animate-spin" /> : <MapaIcono className="h-4 w-4" />}
            {calculando ? "Calculando… (unos 15 segundos)" : "Calcular con el mapa"}
          </button>
        )}
        {puedeEditar && pestana === "puntos" && (
          <button type="button" className={btnPrimario} onClick={proponer} disabled={trabajando}>
            {trabajando ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />}
            Proponer desde GEMA
          </button>
        )}
      </div>

      {porCorregir.length > 0 && pestana !== "pasos" && (
        <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-800">
          Los buses no pasan por el trazado en {porCorregir.map((d) => `el km ${km(d.desde_m)} a ${km(d.hasta_m)}`).join(" y en ")}. Lo que revise ahí va a cambiar cuando se corrija.{" "}
          <button type="button" className="font-semibold underline" onClick={() => setPestana("pasos")}>Ver por dónde pasan</button>
        </div>
      )}

      {girosViejos && (
        <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-800">
          El trazado cambió después de calcular los giros, los límites y los avisos. Use «Calcular con el mapa» en esas pestañas y revíselos.
        </div>
      )}

      {(trazadoCambio || errorOrden || faltanEnGuia.length > 0 || avisosGema.length > 0) && (
        <div className="space-y-1 rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-800">
          {trazadoCambio && <p>El trazado cambió después de ubicar estos puntos. Use «Proponer desde GEMA» y revise los que estaban confirmados.</p>}
          {errorOrden && <p>Orden: {errorOrden}</p>}
          {faltanEnGuia.length > 0 && puntos.length > 0 && (
            <p>La planilla de GEMA trae puntos que no están aquí: {faltanEnGuia.map((p) => p.nombre).join(", ")}. Use «Proponer desde GEMA».</p>
          )}
          {avisosGema.map((a) => <p key={a}>{a}</p>)}
        </div>
      )}

      <div className="flex gap-1 border-b border-[#E2E8F0]" role="tablist">
        {([["puntos", "Puntos de marcación"], ["pasos", `Por dónde pasan${porCorregir.length ? ` (${porCorregir.length})` : ""}`], ["giros", `Giros (${giros.length})`], ["limites", "Límites"], ["avisos", `Avisos (${avisos.length})`]] as const).map(([k, texto]) => (
          <button
            key={k}
            type="button"
            role="tab"
            aria-selected={pestana === k}
            onClick={() => setPestana(k)}
            className={`-mb-px border-b-2 px-3 py-2 text-sm font-medium ${pestana === k ? "border-[#4F46E5] text-[#4F46E5]" : "border-transparent text-gray-600 hover:text-gray-900"}`}
          >
            {texto}
          </button>
        ))}
      </div>

      {pestana === "pasos" && (
        <PasosPanel ruta={ruta} linea={trazado.linea} kmlId={trazado.id} puntos={puntosMapa} pasos={pasos} puedeEditar={puedeEditar} alCambiar={refrescar} />
      )}

      {pestana === "giros" && (
        <GirosPanel ruta={ruta} linea={trazado.linea} puntos={puntosMapa} giros={giros} puedeEditar={puedeEditar} guardando={guardando} cambiar={cambiar} alCambiar={refrescar} />
      )}

      {pestana === "limites" && (
        <LimitesPanel linea={trazado.linea} puntos={puntosMapa} limites={limites} puedeEditar={puedeEditar} guardando={guardando} cambiar={cambiar} />
      )}

      {pestana === "avisos" && (
        <AvisosPanel ruta={ruta} linea={trazado.linea} puntos={puntosMapa} avisos={avisos} error={errorAvisos} puedeEditar={puedeEditar} cambiar={cambiar} alCambiar={refrescar} />
      )}

      {pestana === "puntos" && (
      <div className="grid gap-4 xl:grid-cols-[440px_1fr]">
        <div className="space-y-4">
          {/* ── Salida ── */}
          <section className="space-y-2 rounded-xl border border-[#E2E8F0] bg-white p-3">
            <h3 className="text-sm font-semibold text-gray-900">Salida</h3>
            <p className="text-xs text-gray-500">Dónde arranca la práctica y cómo reconocer el sitio. La tableta lo muestra antes de salir.</p>
            <textarea
              className="min-h-16 w-full rounded-lg border border-[#E2E8F0] bg-white p-2 text-sm text-gray-800 outline-none focus:border-[#4F46E5] disabled:bg-[#F8FAFC]"
              placeholder="Ej.: Patio de la terminal, frente a la caseta de despacho"
              maxLength={300}
              value={salidaTexto}
              disabled={!puedeEditar}
              onChange={(e) => setSalidaTexto(e.target.value)}
            />
            <Fotos fotos={fotosSalida} destino={{ salidaRuta: ruta }} puedeEditar={puedeEditar} alCambiar={refrescar} />
          </section>

          {/* ── Puntos ── */}
          <section className="rounded-xl border border-[#E2E8F0] bg-white">
            <div className="border-b border-[#E2E8F0] p-3">
              <h3 className="text-sm font-semibold text-gray-900">Puntos de marcación</h3>
              <p className="text-xs text-gray-500">
                Donde se marca la cartulina, en el orden de la planilla.
                {puedeEditar && " Para mover uno, arrástrelo en el mapa: solo se deja soltar sobre el trazado y sin salirse del orden."}
              </p>
            </div>
            {!puntos.length ? (
              <p className="p-4 text-sm text-gray-600">
                Todavía no hay puntos.{" "}
                {puedeEditar
                  ? "Use «Proponer desde GEMA»: trae los relojes de la planilla de tiempos y los ubica con las geocercas."
                  : "Quien tenga el permiso de editar la guía debe proponerlos desde GEMA."}
                {planilla.length > 0 && <> GEMA trae {planilla.length}: {planilla.map((p) => p.nombre).join(", ")}.</>}
              </p>
            ) : (
              <ul className="divide-y divide-[#F1F5F9]">
                {puntos.map((p) => {
                  const abierto = p.id === seleccionado;
                  const pl = planillaPorAbrev.get(p.abreviatura);
                  const o = ORIGEN[p.origen];
                  return (
                    <li key={p.id} className={abierto ? "bg-[#F8FAFC]" : ""}>
                      <button type="button" onClick={() => setSeleccionado(abierto ? null : p.id)} className="flex w-full items-center gap-2 px-3 py-2 text-left">
                        <span className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-xs font-bold text-white ${p.confirmado ? "bg-emerald-600" : "bg-amber-600"}`}>
                          {p.orden}
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-sm font-medium text-gray-900">{p.nombre}</span>
                          <span className="block text-xs text-gray-500">
                            {p.abreviatura} · km {km(p.avance_m)}{pl ? ` · minuto ${pl.minutos}` : ""} · {fotosDe(p.id).length} foto{fotosDe(p.id).length === 1 ? "" : "s"}
                          </span>
                        </span>
                        {p.confirmado ? (
                          <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2 py-0.5 text-[11px] font-medium text-emerald-800">
                            <Check className="h-3 w-3" /> Confirmado
                          </span>
                        ) : (
                          <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-medium text-amber-800">Por confirmar</span>
                        )}
                      </button>
                      {abierto && (
                        <div className="space-y-3 px-3 pb-3">
                          <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium ${o.cls}`} title={o.ayuda}>
                            <MapPin className="h-3 w-3" /> {o.texto}
                          </span>
                          {(p.origen === "final" || p.origen === "interpolado") && <p className="text-xs text-amber-700">{o.ayuda}</p>}
                          <MinutosPorHora planilla={pl} />
                          <div>
                            <p className="mb-1 text-xs font-medium text-gray-700">Fotos del sitio (hasta {FOTOS_MAX})</p>
                            <Fotos fotos={fotosDe(p.id)} destino={{ puntoId: p.id }} puedeEditar={puedeEditar} alCambiar={refrescar} />
                          </div>
                          {puedeEditar && (
                            <div className="flex flex-wrap items-end gap-2">
                              <label className="text-xs text-gray-600">
                                Radio (m)
                                <input
                                  key={`${p.id}-${p.radio_m}`}
                                  type="number"
                                  min={15}
                                  max={150}
                                  defaultValue={p.radio_m}
                                  disabled={trabajando}
                                  className={`${inputCls} mt-0.5 block w-20`}
                                  title="A esta distancia la tableta da el reloj por pasado"
                                  onBlur={(e) => {
                                    const v = Number(e.target.value);
                                    if (v !== p.radio_m) void hacer(() => cambiarRadio(p.id, v), "Radio guardado");
                                  }}
                                />
                              </label>
                              {p.confirmado ? (
                                <button type="button" className={btnCls} disabled={trabajando} onClick={() => hacer(() => confirmarPunto(p.id, false))}>
                                  <Undo2 className="h-3.5 w-3.5" /> Quitar confirmación
                                </button>
                              ) : (
                                <button type="button" className={btnPrimario} disabled={trabajando} onClick={() => hacer(() => confirmarPunto(p.id, true), "Punto confirmado")}>
                                  <Check className="h-4 w-4" /> Confirmar este sitio
                                </button>
                              )}
                            </div>
                          )}
                          {p.confirmado && p.confirmado_por && (
                            <p className="text-[11px] text-gray-500">Confirmado por {p.confirmado_por} el {fecha(p.confirmado_at)}.</p>
                          )}
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </section>

          {/* ── Tiempo entre relojes ── */}
          <section className="space-y-2 rounded-xl border border-[#E2E8F0] bg-white p-3">
            <h3 className="text-sm font-semibold text-gray-900">Tiempo entre relojes</h3>
            <p className="text-xs text-gray-500">La tableta compara contra el minuto programado de cada reloj. Nunca pide correr.</p>
            <div className="flex flex-wrap items-end gap-2">
              <label className="text-xs text-gray-600">
                Aviso
                <select className={`${inputCls} mt-0.5 block`} value={tiempoAviso} disabled={!puedeEditar} onChange={(e) => setTiempoAviso(e.target.value as TiempoAviso)}>
                  {(Object.keys(TIEMPO) as TiempoAviso[]).map((k) => <option key={k} value={k}>{TIEMPO[k]}</option>)}
                </select>
              </label>
              <label className="text-xs text-gray-600">
                Margen (min)
                <input type="number" min={1} max={15} className={`${inputCls} mt-0.5 block w-20`} value={margen} disabled={!puedeEditar || tiempoAviso === "apagado"} onChange={(e) => setMargen(e.target.value)} />
              </label>
            </div>
          </section>

          {puedeEditar && (
            <div className="flex items-center gap-3">
              <button
                type="button"
                className={btnPrimario}
                disabled={trabajando || !sinGuardar}
                onClick={() => hacer(() => guardarAjustes(ruta, { salidaTexto, tiempoAviso, tiempoMargenMin: Number(margen) }), "Guardado")}
              >
                Guardar salida y aviso de tiempo
              </button>
              {sinGuardar && <span className="text-xs text-amber-700">Hay cambios sin guardar</span>}
            </div>
          )}
        </div>

        {/* El mapa se queda a la vista mientras se recorre la lista. */}
        <div className="xl:sticky xl:top-28 xl:self-start">
        <MapaGuia
          linea={trazado.linea}
          puntos={puntosMapa}
          seleccionado={seleccionado}
          redibujar={redibujar}
          onSeleccionar={setSeleccionado}
          onMover={puedeEditar ? (id, lat, lon) => void hacer(() => moverPunto(id, lat, lon), "Punto movido: confírmelo") : undefined}
        />
        </div>
      </div>
      )}
    </div>
  );
}
