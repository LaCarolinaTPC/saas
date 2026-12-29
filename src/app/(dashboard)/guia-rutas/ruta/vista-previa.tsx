"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import dynamic from "next/dynamic";
import { toast } from "sonner";
import {
  CornerUpLeft, CornerUpRight, Loader2, MoveUpLeft, MoveUpRight, Pause, Play, RotateCcw, RotateCw, SkipForward, Undo2, UploadCloud, Volume2, VolumeX,
  type LucideIcon,
} from "lucide-react";
import { confirmar } from "@/components/ui/confirmar";
import { leerEnVozAlta } from "@/lib/ruta/audio-navegador";
import type { AvisoGuia } from "@/lib/ruta/avisos-servidor";
import { avanzarEstudio, recorrerCompleta, sitiosDeEstudio } from "@/lib/ruta/estudio-reglas";
import type { Maniobra } from "@/lib/ruta/giros-reglas";
import { estadoInicial, pantallaDe, prepararGuia, textoDeGiro, type Franja, type PasoGuia } from "@/lib/ruta/guia-reglas";
import type { DatosGuia } from "@/lib/ruta/guia-servidor";
import { armarPaquete, huellaDe } from "@/lib/ruta/paquete";
import type { GiroGuia, LimiteGuia } from "@/lib/ruta/propuesta-reglas";
import type { Publicacion } from "@/lib/ruta/publicar-servidor";
import { publicarGuia } from "./actions";

const MapaVista = dynamic(() => import("./mapa-vista"), {
  ssr: false,
  loading: () => <div className="h-[560px] w-full animate-pulse bg-[#E2E8F0]" />,
});

const btnCls =
  "inline-flex items-center gap-1.5 rounded-lg border border-[#E2E8F0] bg-white px-2.5 py-2 text-sm font-medium text-gray-700 hover:bg-[#F8FAFC] disabled:opacity-50";
const btnPrimario =
  "inline-flex items-center gap-1.5 rounded-lg bg-[#4F46E5] px-3 py-2 text-sm font-medium text-white hover:bg-[#4338CA] disabled:opacity-50";

const RITMOS = [1, 2, 4];
const DEVOLVER_MS = 30_000;
const ICONO_GIRO: Record<Maniobra, LucideIcon> = {
  izquierda: CornerUpLeft, derecha: CornerUpRight, leve_izquierda: MoveUpLeft, leve_derecha: MoveUpRight, retorno: Undo2, glorieta: RotateCw,
};
/** Colores fijos, como los de la tableta: iguales en claro y en oscuro. */
const COLOR_FRANJA: Record<Franja["tipo"], string> = {
  fuera: "#B91C1C", peligro: "#B91C1C", marcacion: "#0F172A", advertencia: "#B45309", recomendacion: "#4338CA", info: "#334155",
};

const km = (m: number) => (m / 1000).toLocaleString("es-CO", { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const distancia = (m: number) => (m >= 1000 ? `${km(m)} km` : `${Math.round(m / 10) * 10} m`);
const fechaHora = (iso: string) => new Date(iso).toLocaleString("es-CO", { timeZone: "America/Bogota", dateStyle: "medium", timeStyle: "short" });

/** Lo ya visto se guarda en el navegador: recorrer una ruta toma varios ratos. */
const llaveVistos = (ruta: string) => `guia-ruta-vistos:${ruta}`;
function leerVistos(ruta: string): Set<string> {
  try {
    return new Set(JSON.parse(localStorage.getItem(llaveVistos(ruta)) ?? "[]") as string[]);
  } catch {
    return new Set();
  }
}

/**
 * Vista previa: la ruta como la verá la tableta en modo estudio, con el mismo
 * motor. Al ver todos los sitios donde pasa algo se habilita Publicar.
 */
export function VistaPrevia({ datos, giros, limites, avisos, sol, publicaciones, errorPublicar, puedeEditar, guardando }: {
  datos: DatosGuia;
  giros: GiroGuia[];
  limites: LimiteGuia[];
  avisos: AvisoGuia[];
  sol: boolean;
  publicaciones: Publicacion[];
  errorPublicar: string | null;
  puedeEditar: boolean;
  guardando: boolean;
}) {
  const { ruta, guia, puntos, fotos, planilla } = datos;
  const trazado = datos.trazado!;
  const paquete = useMemo(
    () => armarPaquete({
      ruta, trazado, puntos, planilla, fotos, avisos,
      guia: {
        salida_texto: guia?.salida_texto ?? null, tiempo_aviso: guia?.tiempo_aviso ?? "tarde_y_adelanto", tiempo_margen_min: guia?.tiempo_margen_min ?? 2,
        sol_aviso: sol, giros, limites,
      },
    }, ""),
    [ruta, trazado, puntos, planilla, fotos, avisos, guia, sol, giros, limites]
  );
  const g = useMemo(() => prepararGuia(paquete, { modo: "estudio", llueve: false, despachoT: null, red: null }), [paquete]);
  const huella = useMemo(() => huellaDe(paquete), [paquete]);
  const sitios = useMemo(() => sitiosDeEstudio(paquete), [paquete]);
  const revision = useMemo(() => recorrerCompleta(g), [g]);
  const urlFoto = useMemo(() => new Map([...fotos, ...avisos.flatMap((a) => a.fotos)].map((f) => [f.id, f.url])), [fotos, avisos]);
  const urlAudio = useMemo(() => new Map(avisos.map((a) => [a.id, a.audioUrl])), [avisos]);

  const enSitio = useCallback((m: number): PasoGuia => {
    const estado = estadoInicial(g, m);
    return { estado, pantalla: pantallaDe(g, estado), voz: null, pausa: false };
  }, [g]);
  const [paso, setPaso] = useState<PasoGuia>(() => enSitio(0));
  const [andando, setAndando] = useState(false);
  const [ritmo, setRitmo] = useState(1);
  const [conVoz, setConVoz] = useState(true);
  const [parar, setParar] = useState(true);
  /** Pasa de un sitio sin ver al siguiente, sin andar lo que hay entre ellos. */
  const [soloSitios, setSoloSitios] = useState(false);
  const [dicho, setDicho] = useState("");
  const [vistos, setVistos] = useState<ReadonlySet<string>>(() => leerVistos(ruta));
  const [publicando, setPublicando] = useState(false);
  const pasoRef = useRef(paso);
  const vistosRef = useRef(vistos);
  useEffect(() => {
    vistosRef.current = vistos;
  }, [vistos]);
  /** Desde dónde se viene andando sin saltar. */
  const desdeRef = useRef(0);
  const audioRef = useRef<HTMLAudioElement | null>(null);

  const callar = useCallback(() => {
    audioRef.current?.pause();
    if (typeof speechSynthesis !== "undefined") speechSynthesis.cancel();
  }, []);
  const poner = useCallback((p: PasoGuia) => {
    pasoRef.current = p;
    setPaso(p);
  }, []);
  const saltar = useCallback((m: number) => {
    callar();
    desdeRef.current = m;
    setDicho("");
    poner(enSitio(m));
  }, [callar, enSitio, poner]);

  // Si cambia la guía, se sigue desde el mismo sitio con lo nuevo.
  const guiaRef = useRef(g);
  useEffect(() => {
    if (guiaRef.current === g) return;
    guiaRef.current = g;
    saltar(Math.min(pasoRef.current.estado.avanceM, paquete.longitudM - 50));
  }, [g, paquete, saltar]);

  useEffect(() => callar, [callar]);

  useEffect(() => {
    if (!andando) return;
    let cuadro = 0;
    let antes = performance.now();
    const seguir = (ahora: number) => {
      cuadro = requestAnimationFrame(seguir);
      const real = ahora - antes;
      if (real < 80) return;
      antes = ahora;
      // Al volver de otra pestaña no recupera lo que no se vio.
      const p = avanzarEstudio(g, pasoRef.current.estado, Math.min(real, 400) * ritmo, ritmo);
      poner(p);
      if (p.voz) {
        setDicho(p.voz.texto);
        if (conVoz) {
          callar();
          const url = p.voz.audio ? urlAudio.get(p.voz.audio) : null;
          if (url) {
            audioRef.current = new Audio(url);
            void audioRef.current.play().catch(() => toast.error("No se pudo tocar la grabación."));
          } else leerEnVozAlta(p.voz.texto);
        }
      }
      const m = p.estado.avanceM;
      const nuevos = sitios.filter((s) => s.desdeM >= desdeRef.current - 1 && s.hastaM <= m && s.hastaM > m - 200).map((s) => s.clave);
      if (nuevos.length) vistosRef.current = new Set([...vistosRef.current, ...nuevos]);
      if (nuevos.length) setVistos((v) => (nuevos.every((k) => v.has(k)) ? v : new Set([...v, ...nuevos])));
      if (p.pausa && parar) {
        setAndando(false);
        return;
      }
      // Sin cortar lo que se está diciendo ni dejar a medias un sitio.
      if (soloSitios && (p.estado.fase === "terminada" || p.estado.t >= p.estado.vozHastaT)) {
        const sinVer = sitios.filter((s) => !vistosRef.current.has(s.clave));
        const enCurso = p.estado.fase !== "terminada" && sinVer.some((s) => s.desdeM >= desdeRef.current - 1 && s.desdeM <= m + 50 && s.hastaM > m);
        const proximo = sinVer.find((s) => s.desdeM > m) ?? sinVer[0];
        if (!enCurso && proximo) {
          saltar(proximo.desdeM);
          return;
        }
        if (!proximo) setAndando(false);
      }
      if (p.estado.fase === "terminada") setAndando(false);
    };
    cuadro = requestAnimationFrame(seguir);
    return () => cancelAnimationFrame(cuadro);
  }, [andando, g, ritmo, conVoz, parar, soloSitios, sitios, urlAudio, callar, poner, saltar]);

  useEffect(() => {
    try {
      localStorage.setItem(llaveVistos(ruta), JSON.stringify([...vistos]));
    } catch {
      // Sin espacio en el navegador: solo se pierde el avance al recargar.
    }
  }, [ruta, vistos]);

  const { estado, pantalla } = paso;
  const terminada = estado.fase === "terminada";
  const faltan = sitios.filter((s) => !vistos.has(s.clave));
  const vigente = publicaciones.find((p) => p.vigente) ?? null;
  const sinCambios = vigente?.huella === huella;
  const porConfirmar = puntos.filter((p) => !p.confirmado).length;
  const porRevisar = avisos.filter((a) => a.estado !== "apagado" && a.anclas.some((x) => x.por_revisar)).length;

  const siguiente = () => {
    const s = faltan.find((x) => x.desdeM >= estado.avanceM - 1) ?? faltan[0];
    if (!s) return;
    saltar(s.desdeM);
    setAndando(true);
  };
  const reproducir = () => {
    if (terminada) saltar(0);
    if (andando) callar();
    setAndando(!andando);
  };
  const devolver = () => saltar(Math.max(0, estado.avanceM - (DEVOLVER_MS / 1000) * 8));

  const publicar = async () => {
    const ojo = [
      porConfirmar ? `${porConfirmar} puntos de marcación están sin confirmar.` : "",
      porRevisar ? `${porRevisar} avisos quedaron por revisar con el trazado nuevo y no van en la tableta.` : "",
    ].filter(Boolean).join(" ");
    if (!(await confirmar(`${ojo ? `${ojo} ` : ""}Se publica la versión ${(publicaciones[0]?.version ?? 0) + 1} de ${ruta}. Es la que bajarán las tabletas. ¿Publicar?`))) return;
    setPublicando(true);
    try {
      const r = await publicarGuia(ruta, huella);
      if (!r.success) toast.error(r.error, { duration: 12_000 });
      else toast.success(`Publicada la versión ${r.data!.version} (${(r.data!.tamano / 1e6).toLocaleString("es-CO", { maximumFractionDigits: 1 })} MB)`);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    } finally {
      setPublicando(false);
    }
  };

  const Giro = pantalla.giro ? ICONO_GIRO[pantalla.giro.maniobra] : null;
  const foto = pantalla.fotos.map((id) => urlFoto.get(id)).find(Boolean);

  return (
    <div className="space-y-4">
      {/* ── La pantalla de la tableta ── */}
      <div className="overflow-hidden rounded-xl border border-[#E2E8F0] bg-white">
        <div className="flex min-h-16 items-center gap-3 px-4 py-2" style={{ background: "#0F172A", color: "#fff" }}>
          {Giro && pantalla.giro ? (
            <>
              <Giro className="h-9 w-9 shrink-0" />
              <p className="min-w-0 text-lg font-semibold">{textoDeGiro(pantalla.giro, pantalla.giro.faltaM > 15 ? pantalla.giro.faltaM : null)}</p>
            </>
          ) : (
            <p className="text-lg font-semibold">{terminada ? "Fin de la ruta" : "Siga por la ruta"}</p>
          )}
          <span className="ml-auto shrink-0 text-sm" style={{ color: "#CBD5E1" }}>km {km(estado.avanceM)} de {km(paquete.longitudM)}</span>
        </div>
        <div className="grid lg:grid-cols-[1fr_280px]">
          <MapaVista linea={g.linea} paquete={paquete} avanceM={estado.avanceM} />
          <div className="space-y-4 border-t border-[#E2E8F0] p-4 lg:border-l lg:border-t-0">
            {foto && (
              // eslint-disable-next-line @next/next/no-img-element -- URL firmada de una hora: no pasa por el optimizador.
              <img src={foto} alt="Foto del sitio" className="max-h-64 w-full rounded-lg object-cover" />
            )}
            <div>
              <p className="text-xs font-medium uppercase text-gray-500">Límite</p>
              <div className="mt-1 flex h-16 w-16 items-center justify-center rounded-full text-2xl font-bold" style={{ border: "6px solid #DC2626", background: "#fff", color: "#0F172A" }}>
                {pantalla.limiteKph ?? "–"}
              </div>
            </div>
            {pantalla.proximo && (
              <div>
                <p className="text-xs font-medium uppercase text-gray-500">Próxima marcación</p>
                <p className="text-base font-semibold text-gray-900">{pantalla.proximo.punto.nombre}</p>
                <p className="text-sm text-gray-600">
                  {pantalla.proximo.punto.orden} de {puntos.length} · a {distancia(pantalla.proximo.faltaM)}
                  {pantalla.proximo.minuto != null && <> · minuto {pantalla.proximo.minuto}</>}
                </p>
              </div>
            )}
            <div aria-live="polite">
              <p className="text-xs font-medium uppercase text-gray-500">Lo último que dijo</p>
              <p className="text-sm text-gray-800">{dicho || "Nada todavía"}</p>
            </div>
          </div>
        </div>
        <div className="min-h-14 px-4 py-2" style={{ background: pantalla.franja ? COLOR_FRANJA[pantalla.franja.tipo] : "#E2E8F0", color: "#fff" }}>
          {pantalla.franja && <p className="text-lg font-semibold">{pantalla.franja.texto}</p>}
          {pantalla.otros.length > 0 && <p className="text-sm">{pantalla.otros.join(" · ")}</p>}
        </div>
      </div>

      {/* ── Controles ── */}
      <div className="flex flex-wrap items-center gap-2 rounded-xl border border-[#E2E8F0] bg-white p-3">
        <button type="button" className={btnPrimario} onClick={reproducir}>
          {andando ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4" />} {andando ? "Pausar" : terminada ? "Empezar de nuevo" : "Andar"}
        </button>
        <button type="button" className={btnCls} onClick={devolver} title="Vuelve unos 240 metros"><RotateCcw className="h-4 w-4" /> 30 s</button>
        <button type="button" className={btnCls} onClick={siguiente} disabled={!faltan.length} title="Salta al siguiente giro, reloj o aviso que falta por ver">
          <SkipForward className="h-4 w-4" /> Siguiente sitio
        </button>
        <div className="flex overflow-hidden rounded-lg border border-[#E2E8F0]" role="group" aria-label="Velocidad">
          {RITMOS.map((r) => (
            <button key={r} type="button" aria-pressed={ritmo === r} onClick={() => setRitmo(r)} className={`px-3 py-2 text-sm font-medium ${ritmo === r ? "bg-[#4F46E5] text-white" : "bg-white text-gray-700 hover:bg-[#F8FAFC]"}`}>{r}×</button>
          ))}
        </div>
        <button type="button" className={btnCls} aria-pressed={conVoz} onClick={() => { callar(); setConVoz(!conVoz); }}>
          {conVoz ? <Volume2 className="h-4 w-4" /> : <VolumeX className="h-4 w-4" />} {conVoz ? "Con voz" : "Sin voz"}
        </button>
        <label className="flex items-center gap-2 text-sm text-gray-700">
          <input type="checkbox" checked={parar} onChange={(e) => setParar(e.target.checked)} /> Parar en los relojes y las fotos
        </label>
        <label className="flex items-center gap-2 text-sm text-gray-700" title="Salta lo que hay entre un sitio y otro">
          <input type="checkbox" checked={soloSitios} onChange={(e) => setSoloSitios(e.target.checked)} /> Solo los sitios que faltan por ver
        </label>
        <input
          type="range" min={0} max={Math.floor(paquete.longitudM - 50)} step={50} value={Math.min(estado.avanceM, paquete.longitudM - 50)}
          onChange={(e) => saltar(Number(e.target.value))} aria-label="Sitio de la ruta" className="min-w-48 flex-1"
        />
      </div>

      {/* ── Publicar ── */}
      <section className="space-y-3 rounded-xl border border-[#E2E8F0] bg-white p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-semibold text-gray-900">Publicar</h3>
            <p className="text-sm text-gray-600">
              {vigente
                ? `Versión ${vigente.version}, publicada el ${fechaHora(vigente.publicado_at)}${vigente.publicado_por ? ` por ${vigente.publicado_por}` : ""}. ${sinCambios ? "No hay cambios desde entonces." : "Hay cambios sin publicar."}`
                : "Esta ruta no se ha publicado."}
            </p>
          </div>
          {puedeEditar && !errorPublicar && (
            <button type="button" className={btnPrimario} onClick={publicar} disabled={publicando || guardando || sinCambios || faltan.length > 0 || !sitios.length}>
              {publicando ? <Loader2 className="h-4 w-4 animate-spin" /> : <UploadCloud className="h-4 w-4" />} {publicando ? "Publicando…" : "Publicar"}
            </button>
          )}
        </div>
        {errorPublicar ? (
          <p className="text-sm text-amber-700">No se pudieron leer las publicaciones: {errorPublicar}. Si dice que falta una tabla, falta aplicar la migración 20261229232009_gestivo_ruta_publicaciones.sql.</p>
        ) : (
          <>
            <div className="h-2 overflow-hidden rounded-full bg-[#E2E8F0]"><div className="h-full" style={{ width: `${sitios.length ? (100 * (sitios.length - faltan.length)) / sitios.length : 0}%`, background: "#059669" }} /></div>
            <p className="text-sm text-gray-600">
              {!sitios.length
                ? "Todavía no hay giros, relojes ni avisos que mostrar."
                : faltan.length
                  ? `Vistos ${sitios.length - faltan.length} de ${sitios.length} sitios. Para publicar hay que verlos todos; con «Solo los sitios que faltan por ver» se recorren seguidos.`
                  : "Ya se vieron todos los sitios de la ruta."}
            </p>
          </>
        )}
        {porConfirmar > 0 && <p className="text-sm text-amber-700">{porConfirmar} puntos de marcación sin confirmar.</p>}
        {porRevisar > 0 && <p className="text-sm text-amber-700">{porRevisar} avisos por revisar: no van en la tableta hasta que los ubique de nuevo.</p>}
        {revision.sinDecir.length > 0 && (
          <details className="text-sm text-amber-700">
            <summary className="cursor-pointer">La voz no alcanza a decir {revision.sinDecir.length} aviso{revision.sinDecir.length === 1 ? "" : "s"} porque hay varios juntos. En la pantalla sí salen.</summary>
            <ul className="mt-1 list-disc pl-5">{revision.sinDecir.map((t) => <li key={t}>{t}</li>)}</ul>
          </details>
        )}
      </section>
    </div>
  );
}
