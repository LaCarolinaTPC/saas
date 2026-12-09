"use client";

import { useEffect, useMemo, useRef, useState, useSyncExternalStore, useTransition, type RefObject } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import {
  MessageCircle, Search, Send, Loader2, CheckCheck, Check, TriangleAlert,
  Paperclip, Clock, LayoutTemplate, Archive, ArchiveRestore, MessageSquarePlus, FileText, X, Download, PanelRightOpen, PanelRightClose,
  UserPlus, Mail, Bot, Hand, ArrowLeft, Flag, PhoneCall, Lightbulb,
} from "lucide-react";
import type { ConversacionResumen, MensajeChat } from "@/lib/comunicaciones/data";
import { leerTranscripcionGuardada } from "@/lib/seleccion/calidad-audio";
import { LOTE_CONVERSACIONES } from "@/lib/comunicaciones/constantes";
import {
  enviarMensaje, vincularProcesoAConversacion, marcarNoLeida, marcarPendiente, cerrarConversacion, enviarBorradorComoPlantilla, descartarBorrador,
} from "@/lib/comunicaciones/actions";
import { alternarAgenteConversacion } from "@/lib/comunicaciones/agente/actions";
import { fechaRelativa, etiquetaDia, claveDia, horaCorta, iniciales, tonoAvatar, telefonoBonito } from "@/lib/comunicaciones/formato";
import { ProcesoFormDialog, type VacanteOption } from "@/components/contratacion/procesos-client";
import { procesoParaFicha } from "@/lib/contratacion/actions";
import type { ProcesoContratacion } from "@/lib/contratacion/constants";
import { toast } from "sonner";
import { usePermisos } from "@/components/permisos/permisos-provider";
import PlantillaModal from "./PlantillaModal";
import { CitarDialog } from "@/components/seleccion/citar-dialog";
import { CITAR_REAL } from "@/components/seleccion/acciones-reales";
import { textoCitado } from "@/components/seleccion/profesor-tipos";
import FichaContacto from "./FichaContacto";
import type { FichaContacto as Ficha } from "@/lib/comunicaciones/ficha";
import { createClient } from "@/lib/supabase/client";
import { colores } from "@/lib/tema-color";

/**
 * Preferencia "panel de contacto abierto/cerrado", guardada en el navegador.
 * Se lee con useSyncExternalStore para que el servidor y la hidratación
 * coincidan (abierto) y el cliente adopte lo guardado justo después.
 */
const CLAVE_PANEL = "comunicaciones.panelContacto";
const oyentesPanel = new Set<() => void>();
const panelStore = {
  subscribe(cb: () => void) {
    oyentesPanel.add(cb);
    window.addEventListener("storage", cb);
    return () => {
      oyentesPanel.delete(cb);
      window.removeEventListener("storage", cb);
    };
  },
  get(): boolean {
    try {
      return localStorage.getItem(CLAVE_PANEL) !== "cerrado";
    } catch {
      return true;
    }
  },
  getServer(): boolean {
    return true;
  },
  set(abierto: boolean) {
    try {
      localStorage.setItem(CLAVE_PANEL, abierto ? "abierto" : "cerrado");
    } catch {
      /* sin localStorage: no se recuerda */
    }
    oyentesPanel.forEach((cb) => cb());
  },
};

function ventanaAbierta(ultimoEntranteAt: string | null): boolean {
  if (!ultimoEntranteAt) return false;
  return Date.now() - new Date(ultimoEntranteAt).getTime() < 24 * 60 * 60 * 1000;
}

/** Botón del encabezado del hilo: cuadrado con solo el ícono; la etiqueta aparece si el hilo es ancho. */
const SIN_MARCAS: Record<string, boolean> = {};

/**
 * Cuándo se ven los botones de una fila (no leída, bandera): siempre en el
 * chat abierto; en los demás, al pasar el mouse o con el teclado. En pantallas
 * táctiles no hay "pasar el mouse", así que ahí se ven siempre.
 */
const ACCION_FILA = (seleccionada: boolean) =>
  seleccionada ? "flex" : "hidden group-hover:flex focus-visible:flex [@media(hover:none)]:flex";

const BOTON_HILO =
  "flex h-8 min-w-8 shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-lg px-2 text-[11px] font-medium cursor-pointer";

/**
 * La IA atiende la conversación ahora: el agente está encendido, ya respondió
 * en ella, no se pausó y la ventana de 24 h sigue abierta (si se cerró, el
 * chat está dormido hasta que la persona vuelva a escribir).
 */
function aCargoDeIa(c: ConversacionResumen, agenteActivo: boolean): boolean {
  return agenteActivo && c.iaRespondio && !c.agentePausado && ventanaAbierta(c.ultimoEntranteAt);
}

function EstadoIcon({ m }: { m: MensajeChat }) {
  if (m.direccion !== "saliente") return null;
  if (m.estado === "failed")
    return <TriangleAlert className="h-3 w-3 text-red-500" aria-label="Falló" />;
  if (m.estado === "read") return <CheckCheck className="h-3 w-3 text-sky-500" />;
  if (m.estado === "delivered") return <CheckCheck className="h-3 w-3 text-slate-400" />;
  return <Check className="h-3 w-3 text-slate-400" />;
}

/** Las URLs firmadas valen 1 h; se renuevan antes, cuando nada se está reproduciendo. */
const RENOVAR_URL_MS = 50 * 60 * 1000;

/**
 * Conserva la primera URL firmada de un medio aunque el refresco periódico
 * (router.refresh cada 7 s) traiga una firma distinta: si el `src` cambiara,
 * el navegador reiniciaría el audio o video a mitad de reproducción. Solo se
 * adopta la URL nueva cuando el medio recién se archivó (antes era null),
 * cuando la firma está por vencer y no hay reproducción en curso, o cuando
 * el navegador no pudo cargarla (firma vencida).
 */
function useUrlEstable(urlActual: string | null, medioRef: RefObject<HTMLMediaElement | null>) {
  const [url, setUrl] = useState(urlActual);
  const desdeRef = useRef(0); // cuándo se adoptó la URL vigente
  const ultimaRef = useRef(urlActual);

  // El medio acaba de archivarse (antes no había copia): tomar la URL ya.
  if (!url && urlActual) setUrl(urlActual);

  useEffect(() => {
    ultimaRef.current = urlActual;
  }, [urlActual]);

  useEffect(() => {
    desdeRef.current = Date.now();
    const t = setInterval(() => {
      const reproduciendo = medioRef.current ? !medioRef.current.paused : false;
      const vencida = Date.now() - desdeRef.current > RENOVAR_URL_MS;
      const nueva = ultimaRef.current;
      if (vencida && !reproduciendo && nueva && nueva !== url) setUrl(nueva);
    }, 60 * 1000);
    return () => clearInterval(t);
  }, [url, medioRef]);

  const renovar = () => {
    if (ultimaRef.current && ultimaRef.current !== url) setUrl(ultimaRef.current);
  };
  return { url, renovar };
}

/** Foto, video, audio o documento dentro de la burbuja. */
function Medio({ m }: { m: MensajeChat }) {
  const medioRef = useRef<HTMLMediaElement | null>(null);
  const { url, renovar } = useUrlEstable(m.mediaUrl, medioRef);
  if (!m.mediaTipo) return null;
  const saliente = m.direccion === "saliente";
  const nombre = m.nombreArchivo ?? m.mediaTipo;

  if (!url) {
    return (
      <div className={`mb-1 flex items-center gap-1.5 text-xs ${saliente ? "text-white/80" : "text-text-tertiary"}`}>
        <Paperclip className="h-3 w-3" />
        <span className="truncate">{nombre}</span>
        <span className="opacity-70">(archivo no disponible)</span>
      </div>
    );
  }

  if (m.mediaTipo === "image" || m.mediaTipo === "sticker") {
    return (
      <a href={url} target="_blank" rel="noopener noreferrer" className="mb-1 block">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={url}
          alt={nombre}
          onError={renovar}
          className={`max-h-72 w-auto max-w-full rounded-lg ${m.mediaTipo === "sticker" ? "max-h-32" : ""}`}
          loading="lazy"
        />
      </a>
    );
  }
  if (m.mediaTipo === "video") {
    return <video ref={(el) => { medioRef.current = el; }} src={url} onError={renovar} controls preload="metadata" className="mb-1 max-h-72 w-full max-w-sm rounded-lg" />;
  }
  if (m.mediaTipo === "audio") {
    return (
      <>
        <audio ref={(el) => { medioRef.current = el; }} src={url} onError={renovar} controls preload="metadata" className="mb-1 w-64 max-w-full" />
        {m.transcripcion && <TranscripcionAudio guardada={m.transcripcion} saliente={saliente} />}
      </>
    );
  }
  return (
    <a
      href={url}
      target="_blank"
      rel="noopener noreferrer"
      className={`mb-1 flex items-center gap-2 rounded-lg px-2.5 py-2 text-xs ${
        saliente ? "bg-white/15 text-white hover:bg-white/25" : "bg-slate-100 text-text-primary hover:bg-slate-200"
      }`}
    >
      <FileText className="h-4 w-4 shrink-0" />
      <span className="min-w-0 flex-1 truncate">{nombre}</span>
      <Download className="h-3.5 w-3.5 shrink-0 opacity-70" />
    </a>
  );
}

export default function BandejaClient({
  conversaciones,
  totales,
  hayMas,
  limite,
  busquedaServidor,
  soloCerradas = false,
  activa,
  mensajes,
  ficha,
  vacantes,
  agenteActivo,
  aviso: avisoServicios,
}: {
  conversaciones: ConversacionResumen[];
  /** Totales de TODAS las conversaciones (la lista trae solo un lote). */
  totales: { total: number; sinLeer: number; paraHumano: number; pendientes: number; cerradas?: number };
  /** La lista trae solo los chats cerrados (?cerrados=1). */
  soloCerradas?: boolean;
  /** Hay conversaciones más antiguas sin cargar. */
  hayMas: boolean;
  /** Cuántas de las más recientes se cargaron (?n=). */
  limite: number;
  /** Búsqueda que el servidor hizo sobre todas las conversaciones (?q=). */
  busquedaServidor: string | null;
  activa: string | null;
  mensajes: MensajeChat[];
  ficha: Ficha | null;
  vacantes: VacanteOption[];
  /** El agente de IA está encendido para todo el canal. */
  agenteActivo: boolean;
  /** Aviso de un servicio externo que está fallando (24-nov-2026), del servidor. */
  aviso?: React.ReactNode;
}) {
  const router = useRouter();
  // Citar exige `candidatos.editar` (también en el servidor).
  const puedeCitar = usePermisos()("candidatos.editar");
  const puedeVerCandidatos = usePermisos()("candidatos");
  // La ficha de Candidatos dentro de Comunicaciones (26-nov-2026): revisar a mano lo que
  // Croma no respondió, mover de etapa, etc., sin salir de la conversación ni pausar la IA.
  const [fichaProceso, setFichaProceso] = useState<ProcesoContratacion | null>(null);
  const [abriendoFicha, setAbriendoFicha] = useState(false);
  const abrirFichaProceso = async (id: string) => {
    setAbriendoFicha(true);
    try {
      const p = await procesoParaFicha(id);
      if (p) setFichaProceso(p);
      else toast.error("No se encontró el proceso del candidato.");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "No se pudo abrir la ficha.");
    } finally {
      setAbriendoFicha(false);
    }
  };
  const [isPending, startTransition] = useTransition();
  const [busqueda, setBusqueda] = useState(busquedaServidor ?? "");
  /** URL de la bandeja conservando lo cargado (?n=) y la búsqueda (?q=). */
  const urlBandeja = (c: string | null, cambios: { n?: number; q?: string | null; cerrados?: boolean } = {}) => {
    const p = new URLSearchParams();
    if (c) p.set("c", c);
    if (cambios.cerrados ?? soloCerradas) p.set("cerrados", "1");
    const n = cambios.n ?? limite;
    if (n > LOTE_CONVERSACIONES) p.set("n", String(n));
    const q = cambios.q === undefined ? busquedaServidor : cambios.q;
    if (q) p.set("q", q);
    const s = p.toString();
    return s ? `/comunicaciones?${s}` : "/comunicaciones";
  };
  // Con una pausa, la búsqueda va al servidor para encontrar también chats viejos.
  const [buscandoServidor, startBusqueda] = useTransition();
  useEffect(() => {
    const q = busqueda.trim();
    const objetivo = q.length >= 2 ? q : null;
    if (objetivo === busquedaServidor) return;
    const t = window.setTimeout(() => {
      startBusqueda(() => router.replace(urlBandeja(activa, { q: objetivo }), { scroll: false }));
    }, 400);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [busqueda, busquedaServidor]);
  const [filtro, setFiltro] = useState<"todas" | "no_leidas" | "pendientes" | "ia" | "humano">("todas");
  // Marca «pendiente» puesta o quitada aquí y aún no confirmada por el
  // servidor: se ve al instante. Vale solo para esta lista de conversaciones;
  // al llegar la siguiente (ya con la marca guardada) se descarta.
  const [marcasLocales, setMarcasLocales] = useState<{ base: ConversacionResumen[]; marcas: Record<string, boolean> }>({
    base: conversaciones,
    marcas: {},
  });
  const marcas = useMemo(
    () => (marcasLocales.base === conversaciones ? marcasLocales.marcas : SIN_MARCAS),
    [marcasLocales, conversaciones]
  );
  const esPendiente = (c: ConversacionResumen) => marcas[c.id] ?? c.pendiente;
  const [texto, setTexto] = useState("");
  const [archivo, setArchivo] = useState<File | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);
  const [alternando, setAlternando] = useState(false);
  const [enviando, setEnviando] = useState(false);
  const [modal, setModal] = useState<"plantilla" | "nuevo" | "candidato" | "citar" | null>(null);
  // Panel derecho con los datos del contacto; la preferencia se recuerda en el navegador.
  const panel = useSyncExternalStore(panelStore.subscribe, panelStore.get, panelStore.getServer);
  // Por debajo de 2xl no cabe como columna: se abre encima del hilo y empieza cerrado.
  const [panelFlotante, setPanelFlotante] = useState(false);
  const finRef = useRef<HTMLDivElement>(null);
  const archivoRef = useRef<HTMLInputElement>(null);

  // Chat que se está abriendo: se marca en la lista y el hilo muestra «Abriendo…» al instante.
  const [abriendo, setAbriendo] = useState<string | null>(null);
  const [abriendoPendiente, startAbrir] = useTransition();
  const cargandoChat = !!abriendo && abriendo !== activa && abriendoPendiente;
  const nombreAbriendo = abriendo ? (() => {
    const c = conversaciones.find((x) => x.id === abriendo);
    return c ? c.nombre || telefonoBonito(c.telefono) : null;
  })() : null;

  const conv = activa ? conversaciones.find((c) => c.id === activa) ?? null : null;
  const puedeEscribir = conv ? ventanaAbierta(conv.ultimoEntranteAt) : false;
  /** Lo último del chat lo escribió el contacto y ya pasaron las 24 h: la IA no lo contesta sola (7-dic-2026). */
  const quedoSinRespuesta = !!conv?.ultimoEntranteAt && !puedeEscribir && !conv.cerrada && Date.parse(conv.ultimoMensajeAt) <= Date.parse(conv.ultimoEntranteAt);

  // Tiempo real: la base avisa por Supabase Realtime (canal privado
  // 'comunicaciones', migración 20261105220000) cada vez que entra un mensaje,
  // cambia un estado de entrega o se toca una conversación, y solo entonces se
  // relee la página. Antes se releía cada 7 s aunque no pasara nada.
  const modalRef = useRef(modal);
  const cambioPendiente = useRef(false);
  useEffect(() => {
    modalRef.current = modal;
    // Lo que llegó con un modal abierto se aplica al cerrarlo.
    if (!modal && cambioPendiente.current) {
      cambioPendiente.current = false;
      router.refresh();
    }
  }, [modal, router]);

  // Mientras se abre un chat no se relee: un router.refresh() a mitad de la
  // navegación la reiniciaba y, con mensajes llegando seguido, el chat se
  // quedaba «pensando». Lo que llegue entretanto se aplica al terminar.
  const navegandoRef = useRef(false);
  useEffect(() => {
    navegandoRef.current = cargandoChat;
    if (!cargandoChat && cambioPendiente.current && !modalRef.current) {
      cambioPendiente.current = false;
      router.refresh();
    }
  }, [cargandoChat, router]);

  useEffect(() => {
    const supabase = createClient();
    let rafaga: number | undefined;
    let respaldo: number | undefined;
    let conectadoAntes = false;

    let ultimaRelectura = 0;
    const releer = () => {
      if (modalRef.current || navegandoRef.current) {
        cambioPendiente.current = true;
        return;
      }
      ultimaRelectura = Date.now();
      router.refresh();
    };
    // Un mensaje genera varios avisos seguidos (mensaje + conversación +
    // estados): se agrupan en una sola relectura, y entre relecturas pasan al
    // menos 3 s para que no se encimen (cada una arma la bandeja completa).
    const ESPACIO_MIN_MS = 3000;
    const alAviso = () => {
      if (rafaga) return;
      const espera = Math.max(500, ESPACIO_MIN_MS - (Date.now() - ultimaRelectura));
      rafaga = window.setTimeout(() => {
        rafaga = undefined;
        releer();
      }, espera);
    };
    // Sin conexión en vivo se vuelve a preguntar, pero cada minuto, no cada 7 s.
    const iniciarRespaldo = () => {
      if (respaldo) return;
      respaldo = window.setInterval(() => {
        if (document.visibilityState === "visible") releer();
      }, 60_000);
    };
    const detenerRespaldo = () => {
      if (respaldo) window.clearInterval(respaldo);
      respaldo = undefined;
    };

    iniciarRespaldo();
    let canal: ReturnType<typeof supabase.channel> | null = null;
    let cancelado = false;
    (async () => {
      // El canal es privado: Realtime necesita el token de la sesión.
      await supabase.realtime.setAuth();
      if (cancelado) return;
      canal = supabase
        .channel("comunicaciones", { config: { private: true } })
        .on("broadcast", { event: "cambio" }, alAviso)
        .subscribe((estado) => {
          if (estado === "SUBSCRIBED") {
            detenerRespaldo();
            // Al reconectar puede haberse perdido algo: ponerse al día.
            if (conectadoAntes) releer();
            conectadoAntes = true;
          } else if (estado === "CHANNEL_ERROR" || estado === "TIMED_OUT" || estado === "CLOSED") {
            iniciarRespaldo();
          }
        });
    })();

    return () => {
      cancelado = true;
      if (rafaga) window.clearTimeout(rafaga);
      detenerRespaldo();
      if (canal) supabase.removeChannel(canal);
    };
  }, [router]);

  useEffect(() => {
    finRef.current?.scrollIntoView({ block: "end" });
  }, [mensajes.length, activa]);

  const alternarPanel = () => panelStore.set(!panel);

  /** El proceso recién creado queda ligado a la conversación (etiqueta "Candidato"). */
  async function onCandidatoCreado(procesoId: string) {
    if (!activa) return;
    const r = await vincularProcesoAConversacion(activa, procesoId);
    if (!r.ok) setError(r.error ?? "El candidato se creó, pero no se pudo marcar la conversación.");
    startTransition(() => router.refresh());
  }

  // Sobre todas las conversaciones, no solo las cargadas.
  const sinLeer = totales.sinLeer;
  const paraHumano = totales.paraHumano;
  // El total del servidor, corregido con las marcas que se acaban de cambiar aquí.
  const pendientes = Math.max(
    0,
    totales.pendientes +
      Object.entries(marcas).reduce((suma, [id, marcada]) => {
        const c = conversaciones.find((x) => x.id === id);
        return !c || c.pendiente === marcada ? suma : suma + (marcada ? 1 : -1);
      }, 0)
  );
  const conIa = useMemo(
    () => conversaciones.filter((c) => aCargoDeIa(c, agenteActivo)).length,
    [conversaciones, agenteActivo]
  );

  const filtradas = useMemo(() => {
    const q = busqueda.trim().toLowerCase();
    return conversaciones.filter((c) => {
      if (filtro === "no_leidas" && c.noLeidos === 0) return false;
      if (filtro === "pendientes" && !(marcas[c.id] ?? c.pendiente)) return false;
      if (filtro === "humano" && !c.requiereHumano) return false;
      if (filtro === "ia" && !aCargoDeIa(c, agenteActivo)) return false;
      if (!q) return true;
      return c.telefono.includes(q) || (c.nombre ?? "").toLowerCase().includes(q);
    });
  }, [conversaciones, busqueda, filtro, agenteActivo, marcas]);

  /** Días distintos del hilo, para los separadores "Hoy" / "Ayer" / fecha. */
  const mensajesPorDia = useMemo(() => {
    const grupos: { clave: string; etiqueta: string; items: MensajeChat[] }[] = [];
    for (const m of mensajes) {
      const clave = claveDia(m.timestamp);
      const ultimo = grupos[grupos.length - 1];
      if (ultimo && ultimo.clave === clave) ultimo.items.push(m);
      else grupos.push({ clave, etiqueta: etiquetaDia(m.timestamp), items: [m] });
    }
    return grupos;
  }, [mensajes]);

  async function onMarcarNoLeida(e: React.MouseEvent, conversacionId: string) {
    e.stopPropagation();
    // Si es la conversación abierta, cerrarla antes: mientras siga abierta,
    // el refresco periódico la vuelve a marcar como leída.
    if (conversacionId === activa) router.push(urlBandeja(null), { scroll: false });
    const r = await marcarNoLeida(conversacionId);
    if (!r.ok) {
      setError(r.error ?? "No se pudo marcar como no leída.");
      return;
    }
    startTransition(() => router.refresh());
  }

  /** Pone o quita la bandera «pendiente por responder»; no cierra el hilo. */
  async function onAlternarPendiente(e: React.MouseEvent, c: ConversacionResumen) {
    e.stopPropagation();
    setError(null);
    const marcar = !esPendiente(c);
    const conMarca = (valor: boolean | undefined) => {
      const siguiente = { ...marcas };
      if (valor === undefined) delete siguiente[c.id];
      else siguiente[c.id] = valor;
      setMarcasLocales({ base: conversaciones, marcas: siguiente });
    };
    conMarca(marcar);
    const r = await marcarPendiente(c.id, marcar);
    if (!r.ok) {
      conMarca(undefined);
      setError(r.error ?? "No se pudo cambiar la marca de pendiente.");
      return;
    }
    startTransition(() => router.refresh());
  }

  async function onEnviar() {
    if (!activa || enviando) return;
    if (!archivo && !texto.trim()) return;
    setEnviando(true);
    setError(null);
    setAviso(null);

    let res: { ok: boolean; error?: string };
    if (archivo) {
      const form = new FormData();
      form.append("conversacionId", activa);
      form.append("archivo", archivo);
      form.append("texto", texto);
      try {
        const r = await fetch("/api/comunicaciones/adjuntos", { method: "POST", body: form });
        res = (await r.json().catch(() => ({ ok: false, error: `HTTP ${r.status}` }))) as typeof res;
      } catch {
        res = { ok: false, error: "No se pudo subir el archivo." };
      }
    } else {
      res = await enviarMensaje(activa, texto);
    }

    setEnviando(false);
    if (!res.ok) {
      setError(res.error ?? "No se pudo enviar.");
      startTransition(() => router.refresh());
      return;
    }
    setTexto("");
    setArchivo(null);
    startTransition(() => router.refresh());
  }

  /**
   * Pausa el agente en este chat o lo reactiva. Es la única forma de pausarlo a mano: escribir no
   * lo pausa. Al reactivarlo actúa de una vez (contesta o envía el mensaje de reactivación); con
   * el chat ya activo, `activar` sirve para pedirle que escriba ahora.
   */
  async function onAlternarAgente(activar: boolean) {
    if (!activa || alternando) return;
    setError(null);
    setAviso(null);
    setAlternando(true);
    const r = await alternarAgenteConversacion(activa, activar)
      .catch(() => ({ ok: false, error: "No se pudo cambiar el agente. Vuelva a intentarlo.", aviso: undefined }))
      .finally(() => setAlternando(false));
    if (!r.ok) setError(r.error ?? "No se pudo cambiar el agente.");
    else if (r.aviso) setAviso(r.aviso);
    startTransition(() => router.refresh());
    // La respuesta de la IA llega en segundos: refrescar sin esperar el ciclo de 7 s.
    if (r.ok && activar) setTimeout(() => startTransition(() => router.refresh()), 5000);
  }

  function onElegirArchivo(e: React.ChangeEvent<HTMLInputElement>) {
    const f = e.target.files?.[0] ?? null;
    e.target.value = "";
    if (!f) return;
    setError(null);
    setArchivo(f);
  }

  function irA(conversacionId: string) {
    if (conversacionId === activa) return;
    setModal(null);
    setAviso(null);
    setPanelFlotante(false);
    setArchivo(null);
    setError(null);
    setAbriendo(conversacionId);
    // Una sola navegación: antes se pedía además un router.refresh() y el
    // servidor armaba la página dos veces por clic.
    startAbrir(() => router.push(urlBandeja(conversacionId), { scroll: false }));
  }

  return (
    <div className="flex h-full min-h-0 flex-col p-4 pb-20 sm:p-6 sm:pb-20 md:pb-6 lg:p-8">
      {avisoServicios && <div className="mb-3 shrink-0">{avisoServicios}</div>}
      <div className="mb-4 flex flex-wrap items-center gap-x-3 gap-y-2">
        <div className="hidden h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-primary/10 sm:flex">
          <MessageCircle className="h-5 w-5 text-primary" />
        </div>
        <div className="min-w-0">
          <h1 className="text-xl font-bold tracking-tight text-text-primary sm:text-2xl">Comunicaciones</h1>
          <p className="text-sm text-text-tertiary">
            WhatsApp de la empresa · {totales.total.toLocaleString("es-CO")} conversaciones
            {hayMas && !busquedaServidor ? ` · mostrando las ${conversaciones.length.toLocaleString("es-CO")} más recientes` : ""}
            {sinLeer > 0 && (
              <>
                {" · "}
                <span className="font-semibold text-emerald-700">{sinLeer} sin leer</span>
              </>
            )}
            {agenteActivo && (
              <>
                {" · "}
                <button
                  onClick={() => setFiltro("ia")}
                  className="inline-flex items-center gap-1 font-semibold text-sky-700 hover:underline cursor-pointer"
                  title="Ver las conversaciones que está atendiendo el agente de IA"
                >
                  <Bot className="h-3.5 w-3.5" /> {conIa} con la IA
                </button>
              </>
            )}
          </p>
        </div>
        {isPending && <Loader2 className="ml-2 h-4 w-4 animate-spin text-text-muted" />}
        <div className="ml-auto flex shrink-0 items-center gap-2">
          <button
            onClick={() => setModal("nuevo")}
            className="flex items-center gap-1.5 whitespace-nowrap rounded-lg bg-primary px-3 py-1.5 text-xs font-medium text-white hover:bg-primary/90 cursor-pointer"
            title="Nuevo mensaje"
          >
            <MessageSquarePlus className="h-3.5 w-3.5" /> <span className="hidden sm:inline">Nuevo mensaje</span>
          </button>
          {/* Desde el 21-nov-2026 los indicadores, el canal y la IA están en Candidatos (Indicadores y Selección): aquí solo los mensajes. */}
        </div>
      </div>

      <div
        className={`grid min-h-0 flex-1 grid-cols-1 gap-4 lg:grid-cols-[300px_minmax(0,1fr)] ${
          conv && ficha && panel
            ? ficha.proceso
              ? // Con candidato, la columna derecha lleva su ficha (26-nov-2026): más ancha.
                "2xl:grid-cols-[300px_minmax(0,1fr)_440px]"
              : "2xl:grid-cols-[340px_minmax(0,1fr)_300px]"
            : "2xl:grid-cols-[340px_minmax(0,1fr)]"
        }`}
      >
        {/* Lista de conversaciones; en pantallas chicas se oculta mientras hay un hilo abierto */}
        <div
          className={`min-h-0 flex-col rounded-2xl border border-border bg-surface-raised ${
            conv ? "hidden lg:flex" : "flex"
          }`}
        >
          <div className="space-y-2 border-b border-border p-3">
            <div className="flex items-center gap-2 rounded-lg border border-border bg-white px-2.5 py-1.5">
              <Search className="h-3.5 w-3.5 shrink-0 text-text-muted" />
              <input
                value={busqueda}
                onChange={(e) => setBusqueda(e.target.value)}
                placeholder="Buscar nombre o teléfono…"
                className="w-full bg-transparent text-xs outline-none placeholder:text-text-muted"
              />
            </div>
            <div className="flex flex-wrap items-center gap-1" role="tablist" aria-label="Filtrar conversaciones">
              {soloCerradas && (
                <button
                  onClick={() => router.push(urlBandeja(null, { cerrados: false, n: LOTE_CONVERSACIONES }), { scroll: false })}
                  className="flex items-center gap-1.5 rounded-full bg-text-primary px-2.5 py-1 text-[11px] font-medium text-white cursor-pointer"
                  title="Chats de candidatos contratados o con el proceso cerrado. Clic para volver a la bandeja."
                >
                  Cerrados <span className="tabular-nums text-white/70">{totales.cerradas ?? 0}</span> ✕
                </button>
              )}
              {(
                [
                  { valor: "todas", etiqueta: "Todas", n: busquedaServidor ? conversaciones.length : totales.total },
                  { valor: "no_leidas", etiqueta: "Sin leer", n: sinLeer },
                  { valor: "pendientes", etiqueta: "Pendientes", n: pendientes },
                  ...(agenteActivo ? [{ valor: "ia", etiqueta: "IA a cargo", n: conIa } as const] : []),
                  ...(agenteActivo || paraHumano > 0
                    ? [{ valor: "humano", etiqueta: "Requieren humano", n: paraHumano } as const]
                    : []),
                ] as const
              ).map((f) => {
                const activo = filtro === f.valor;
                return (
                  <button
                    key={f.valor}
                    role="tab"
                    aria-selected={activo}
                    onClick={() => setFiltro(f.valor)}
                    className={`flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-medium transition-colors cursor-pointer ${
                      activo
                        ? "bg-text-primary text-white"
                        : "bg-slate-100 text-text-secondary hover:bg-slate-200"
                    }`}
                  >
                    {f.etiqueta}
                    <span className={`tabular-nums ${activo ? "text-white/70" : "text-text-muted"}`}>{f.n}</span>
                  </button>
                );
              })}
              {/* 30-nov-2026: los chats de procesos terminados salen de la bandeja; se ven aquí. */}
              {!soloCerradas && (totales.cerradas ?? 0) > 0 && (
                <button
                  onClick={() => router.push(urlBandeja(null, { cerrados: true, n: LOTE_CONVERSACIONES, q: null }), { scroll: false })}
                  className="flex items-center gap-1.5 rounded-full bg-slate-100 px-2.5 py-1 text-[11px] font-medium text-text-secondary hover:bg-slate-200 cursor-pointer"
                  title="Chats de candidatos contratados o con el proceso cerrado. No salen en la bandeja; se reabren solos si la persona escribe."
                >
                  Cerrados <span className="tabular-nums text-text-muted">{totales.cerradas}</span>
                </button>
              )}
            </div>
            {/* Con un chat abierto el error sale sobre la caja de texto; sin él, aquí. */}
            {error && !conv && (
              <p className="rounded-lg bg-red-50 px-2.5 py-1.5 text-[11px] text-red-700">{error}</p>
            )}
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto">
            {filtradas.length === 0 ? (
              <p className="p-6 text-center text-xs text-text-tertiary">
                {conversaciones.length === 0
                  ? "Aún no hay conversaciones. Llegarán aquí cuando alguien escriba al WhatsApp de la empresa, o inicia una con «Nuevo mensaje»."
                  : filtro === "no_leidas" && !busqueda
                    ? "Todo leído. No hay conversaciones pendientes."
                    : filtro === "pendientes" && !busqueda
                      ? "No hay chats marcados como pendientes. Usa la bandera en un chat que aún no has contestado para no perderlo."
                    : filtro === "humano" && !busqueda
                      ? "Ninguna conversación espera a una persona del equipo."
                      : filtro === "ia" && !busqueda
                        ? "La IA no está atendiendo ninguna conversación ahora. Responderá cuando alguien escriba."
                        : buscandoServidor
                          ? "Buscando en todas las conversaciones…"
                          : `Ninguna conversación coincide con «${busqueda.trim()}».`}
              </p>
            ) : (
              filtradas.map((c) => {
                const noLeida = c.noLeidos > 0;
                const pendiente = esPendiente(c);
                const seleccionada = c.id === (cargandoChat ? abriendo : activa);
                const tono = tonoAvatar(c.telefono);
                return (
                  <div
                    key={c.id}
                    role="button"
                    tabIndex={0}
                    onClick={() => irA(c.id)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        irA(c.id);
                      }
                    }}
                    aria-current={seleccionada ? "true" : undefined}
                    className={`group relative flex w-full cursor-pointer items-center gap-3 border-b border-border/60 py-2.5 pl-3 pr-3 text-left transition-colors outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary/40 ${
                      seleccionada ? "bg-primary/5" : c.requiereHumano ? "bg-amber-50/70 hover:bg-amber-50" : "hover:bg-slate-50"
                    }`}
                  >
                    {/* Barra izquierda: naranja gruesa = requiere humano (30-nov-2026), verde = sin leer, ámbar = pendiente, primario = abierta */}
                    <span
                      aria-hidden
                      className={`absolute inset-y-0 left-0 ${c.requiereHumano ? "w-1" : "w-0.5"} ${
                        c.requiereHumano ? "bg-orange-500" : noLeida ? "bg-emerald-500" : pendiente ? "bg-amber-500" : seleccionada ? "bg-primary" : "bg-transparent"
                      }`}
                    />
                    <span
                      className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-xs font-semibold"
                      style={colores({ background: tono.bg, color: tono.fg })}
                    >
                      {iniciales(c.nombre, c.telefono)}
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-baseline justify-between gap-2">
                        <span className="flex min-w-0 items-center gap-1.5">
                          <span
                            className={`truncate text-sm ${
                              noLeida ? "font-semibold text-text-primary" : "font-medium text-text-primary/85"
                            }`}
                          >
                            {c.nombre ?? telefonoBonito(c.telefono)}
                          </span>
                          {c.esCandidato && (
                            <span
                              className="shrink-0 rounded-full bg-violet-50 px-1.5 py-px text-[9px] font-semibold uppercase tracking-wide text-violet-700"
                              title="Creado como candidato desde esta conversación"
                            >
                              Candidato
                            </span>
                          )}
                          {aCargoDeIa(c, agenteActivo) && (
                            <span
                              className="flex shrink-0 items-center gap-0.5 rounded-full bg-sky-50 px-1.5 py-px text-[9px] font-semibold uppercase tracking-wide text-sky-700"
                              title="El agente de IA está atendiendo esta conversación"
                            >
                              <Bot className="h-2.5 w-2.5" /> IA
                            </span>
                          )}
                          {c.listoParaCitar ? (
                            <span
                              className="shrink-0 rounded-full bg-emerald-50 px-1.5 py-px text-[9px] font-semibold uppercase tracking-wide text-emerald-700"
                              title="El asistente completó el prefiltro: Gestión Humana debe citarlo"
                            >
                              Listo para citar
                            </span>
                          ) : c.paraLlamar ? (
                            <span
                              className="flex shrink-0 items-center gap-0.5 rounded-full bg-rose-50 px-1.5 py-px text-[9px] font-semibold uppercase tracking-wide text-rose-700"
                              title="Aspirante que no respondió a la reactivación: hay que llamarlo"
                            >
                              <PhoneCall className="h-2.5 w-2.5" /> Llamar
                            </span>
                          ) : (
                            c.requiereHumano && (
                              <span
                                className="flex shrink-0 items-center gap-0.5 rounded-full bg-orange-500 px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wide text-white"
                                title="El agente de IA pasó esta conversación a una persona del equipo: hay que atenderla"
                              >
                                <Hand className="h-2.5 w-2.5" /> Humano
                              </span>
                            )
                          )}
                        </span>
                        <span
                          className={`shrink-0 text-[11px] tabular-nums ${
                            noLeida ? "font-semibold text-emerald-700" : "text-text-muted"
                          }`}
                        >
                          {fechaRelativa(c.ultimoMensajeAt)}
                        </span>
                      </div>
                      <div className="mt-0.5 flex items-center justify-between gap-2">
                        <span
                          className={`truncate text-xs ${
                            noLeida ? "font-medium text-text-primary" : "text-text-tertiary"
                          }`}
                        >
                          {c.ultimoMensaje || "Sin mensajes"}
                        </span>
                        <span className="flex shrink-0 items-center gap-1">
                          {/* Bandera: fija si está pendiente; si no, en el chat abierto, al pasar el mouse o en pantallas táctiles */}
                          <button
                            type="button"
                            onClick={(e) => onAlternarPendiente(e, c)}
                            className={`h-5 w-5 shrink-0 items-center justify-center rounded cursor-pointer ${
                              pendiente
                                ? "flex text-amber-600 hover:bg-amber-100"
                                : `text-text-muted hover:bg-slate-200 hover:text-text-primary ${ACCION_FILA(seleccionada)}`
                            }`}
                            aria-pressed={pendiente}
                            aria-label={pendiente ? "Quitar la marca de pendiente" : "Marcar como pendiente por responder"}
                            title={
                              pendiente
                                ? `Pendiente por responder${c.pendientePor ? ` · la marcó ${c.pendientePor}` : ""}. Clic para quitar la marca.`
                                : "Marcar como pendiente por responder (no se borra al abrir el chat)"
                            }
                          >
                            <Flag className="h-3.5 w-3.5" fill={pendiente ? "currentColor" : "none"} />
                          </button>
                          {noLeida ? (
                            <span className="flex h-[18px] min-w-[18px] shrink-0 items-center justify-center rounded-full bg-emerald-500 px-1.5 text-[10px] font-bold tabular-nums text-white">
                              {c.noLeidos > 99 ? "99+" : c.noLeidos}
                            </span>
                          ) : (
                            <button
                              type="button"
                              onClick={(e) => onMarcarNoLeida(e, c.id)}
                              className={`h-5 w-5 shrink-0 items-center justify-center rounded text-text-muted hover:bg-slate-200 hover:text-text-primary cursor-pointer ${ACCION_FILA(seleccionada)}`}
                              aria-label="Marcar como no leída"
                              title="Marcar como no leída"
                            >
                              <Mail className="h-3.5 w-3.5" />
                            </button>
                          )}
                        </span>
                      </div>
                    </div>
                  </div>
                );
              })
            )}
            {hayMas && !busquedaServidor && (
              <div className="p-3 text-center">
                <button
                  type="button"
                  disabled={isPending}
                  onClick={() => startTransition(() => router.replace(urlBandeja(activa, { n: limite + LOTE_CONVERSACIONES }), { scroll: false }))}
                  className="w-full rounded-lg border border-border bg-white px-3 py-2 text-xs font-medium text-text-secondary hover:bg-slate-50 disabled:opacity-60 cursor-pointer"
                >
                  {isPending ? "Cargando…" : `Cargar conversaciones anteriores (${(totales.total - conversaciones.length).toLocaleString("es-CO")} más)`}
                </button>
                <p className="mt-1 text-[10px] text-text-muted">O búsquelas por nombre o teléfono: el buscador revisa todas.</p>
              </div>
            )}
          </div>
        </div>

        {/* Hilo; @container: sus botones se ajustan a su propio ancho, no al de la ventana */}
        <div
          className={`@container relative min-h-0 min-w-0 flex-col overflow-hidden rounded-2xl border border-border bg-surface-raised ${
            conv || cargandoChat ? "flex" : "hidden lg:flex"
          }`}
        >
          {cargandoChat ? (
            <div className="flex flex-1 flex-col items-center justify-center gap-2 p-8 text-center" aria-live="polite">
              <Loader2 className="h-6 w-6 animate-spin text-primary" />
              <p className="text-sm font-medium text-text-primary">
                Abriendo {nombreAbriendo ?? "la conversación"}…
              </p>
            </div>
          ) : !conv ? (
            <div className="flex flex-1 flex-col items-center justify-center p-8 text-center">
              <div className="mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-primary/10">
                <MessageCircle className="h-6 w-6 text-primary" />
              </div>
              <p className="text-sm font-medium text-text-primary">Selecciona una conversación</p>
              <p className="mt-1 max-w-xs text-xs text-text-tertiary">
                Los mensajes que lleguen al WhatsApp de la empresa aparecen en la lista de la izquierda.
              </p>
            </div>
          ) : (
            <>
              <div className="flex items-center gap-2 border-b border-border px-3 py-2.5 @lg:px-4">
                <button
                  onClick={() => router.push(urlBandeja(null), { scroll: false })}
                  className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-text-secondary hover:bg-slate-100 cursor-pointer lg:hidden"
                  aria-label="Volver a la lista de conversaciones"
                >
                  <ArrowLeft className="h-4 w-4" />
                </button>
                <div className="min-w-0 flex-1">
                  <div className="flex min-w-0 items-center gap-2">
                    <span className="truncate text-sm font-semibold text-text-primary">
                      {conv.nombre ?? telefonoBonito(conv.telefono)}
                    </span>
                    {ficha?.proceso &&
                      (puedeVerCandidatos ? (
                        <button
                          type="button"
                          onClick={() => void abrirFichaProceso(ficha.proceso!.id)}
                          disabled={abriendoFicha}
                          className="shrink-0 rounded-full bg-violet-50 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-violet-700 hover:bg-violet-100 disabled:opacity-60 cursor-pointer"
                          title="Abrir la ficha del candidato aquí (no pausa al asistente)"
                        >
                          {abriendoFicha ? "Abriendo…" : "Candidato · ficha"}
                        </button>
                      ) : (
                        <Link
                          href={`/candidatos?q=${encodeURIComponent(ficha.proceso.cedula)}`}
                          className="hidden shrink-0 rounded-full bg-violet-50 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-violet-700 hover:bg-violet-100 @md:inline"
                          title={ficha.proceso.desdeConversacion ? "Candidato creado desde esta conversación" : "Este número ya tiene un proceso de contratación"}
                        >
                          Candidato
                        </Link>
                      ))}
                    {ficha?.proceso && puedeCitar && ["pendiente", "antecedentes", "citado"].includes(ficha.proceso.estado) && (
                      <button
                        onClick={() => setModal("citar")}
                        className="shrink-0 rounded-full bg-emerald-600 px-2.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-white hover:bg-emerald-700"
                        title={ficha.proceso.estado === "citado" ? "Mover la cita de la prueba de manejo" : "Citar a la prueba de manejo y enviarle la citación"}
                      >
                        {ficha.proceso.estado === "citado" ? "Reprogramar" : "Citar"}
                      </button>
                    )}
                  </div>
                  <div className="truncate whitespace-nowrap text-xs text-text-tertiary">{telefonoBonito(conv.telefono)}</div>
                </div>
                <div className="flex shrink-0 items-center gap-1.5">
                  {agenteActivo &&
                    (conv.agentePausado ? (
                      <button
                        onClick={() => onAlternarAgente(true)}
                        className={`${BOTON_HILO} ${
                          conv.requiereHumano
                            ? "bg-amber-50 text-amber-700 hover:bg-amber-100"
                            : "border border-border bg-white text-text-secondary hover:bg-slate-50"
                        }`}
                        disabled={alternando}
                        title={`El agente de IA no responde en esta conversación. Clic para que la retome: ${puedeEscribir ? "lee el chat y escribe enseguida" : "le envía el mensaje de reactivación, porque la ventana de 24 h está cerrada"}.`}
                        aria-label="Reactivar el agente de IA en esta conversación"
                      >
                        <Bot className="h-3.5 w-3.5" />
                        <span>
                          <span className="hidden @2xl:inline">{conv.requiereHumano ? "Pidió humano · " : "IA pausada · "}</span>
                          Reactivar IA
                        </span>
                      </button>
                    ) : (
                      <button
                        onClick={() => onAlternarAgente(false)}
                        className={`${BOTON_HILO} bg-emerald-50 text-emerald-700 hover:bg-emerald-100`}
                        title="El agente de IA responde esta conversación y sigue respondiendo aunque alguien del equipo escriba. Clic para pausarlo en este chat."
                        aria-label="Pausar el agente de IA en esta conversación"
                      >
                        <Hand className="h-3.5 w-3.5" />
                        <span>
                          <span className="hidden @2xl:inline">IA activa · </span>
                          Pausar IA
                        </span>
                      </button>
                    ))}
                  {!puedeEscribir && (
                    <span
                      className="hidden items-center gap-1.5 whitespace-nowrap rounded-lg bg-amber-50 px-2 py-1 text-[11px] font-medium text-amber-700 @3xl:flex"
                      title="Solo se puede escribir con plantilla hasta que el contacto responda"
                    >
                      <Clock className="h-3 w-3" /> Ventana cerrada
                    </span>
                  )}
                  <button
                    onClick={() => setModal("plantilla")}
                    className={`${BOTON_HILO} ${
                      puedeEscribir
                        ? "border border-border bg-white text-text-secondary hover:bg-slate-50"
                        : "bg-primary text-white hover:bg-primary/90"
                    }`}
                    title="Enviar una plantilla"
                    aria-label="Enviar una plantilla"
                  >
                    <LayoutTemplate className="h-3.5 w-3.5" /> <span className="hidden @xl:inline">Plantilla</span>
                  </button>
                  {/* 30-nov-2026: cerrar el chat a mano (sale de la bandeja; el historial queda en «Cerrados» y en la ficha). */}
                  <button
                    onClick={async () => {
                      const cerrar = !conv.cerrada;
                      const r = await cerrarConversacion(conv.id, cerrar);
                      if (!r.ok) return setError(r.error ?? "No se pudo cambiar el chat.");
                      if (cerrar) router.push(urlBandeja(null), { scroll: false });
                      else router.refresh();
                    }}
                    className={`${BOTON_HILO} border border-border bg-white text-text-secondary hover:bg-slate-50`}
                    aria-label={conv.cerrada ? "Reabrir el chat" : "Cerrar el chat"}
                    title={
                      conv.cerrada
                        ? "Vuelve a la bandeja"
                        : "Sale de la bandeja y queda en «Cerrados» (y en la ficha del candidato, si tiene). No se borra nada; se reabre solo si la persona escribe."
                    }
                  >
                    {conv.cerrada ? <ArchiveRestore className="h-3.5 w-3.5" /> : <Archive className="h-3.5 w-3.5" />}{" "}
                    <span className="hidden @xl:inline">{conv.cerrada ? "Reabrir" : "Cerrar chat"}</span>
                  </button>
                  <button
                    onClick={(e) => onMarcarNoLeida(e, conv.id)}
                    className={`${BOTON_HILO} border border-border bg-white text-text-secondary hover:bg-slate-50`}
                    aria-label="Marcar como no leída y cerrar"
                    title="Marcar como no leída (cierra el hilo para retomarlo después)"
                  >
                    <Mail className="h-3.5 w-3.5" /> <span className="hidden @xl:inline">Marcar como no leída</span>
                  </button>
                  <button
                    onClick={(e) => onAlternarPendiente(e, conv)}
                    className={`${BOTON_HILO} ${
                      esPendiente(conv)
                        ? "bg-amber-50 text-amber-700 hover:bg-amber-100"
                        : "border border-border bg-white text-text-secondary hover:bg-slate-50"
                    }`}
                    aria-pressed={esPendiente(conv)}
                    aria-label={esPendiente(conv) ? "Quitar la marca de pendiente" : "Marcar como pendiente por responder"}
                    title={
                      esPendiente(conv)
                        ? `Pendiente por responder${conv.pendientePor ? ` · la marcó ${conv.pendientePor}` : ""}. Se quita sola al responder, o con clic.`
                        : "Marcar como pendiente por responder: no se borra al abrir el chat y se quita sola al responder"
                    }
                  >
                    <Flag className="h-3.5 w-3.5" fill={esPendiente(conv) ? "currentColor" : "none"} />
                    <span className="hidden @3xl:inline">{esPendiente(conv) ? "Pendiente" : "Marcar pendiente"}</span>
                  </button>
                  {ficha && !ficha.proceso && (
                    <button
                      onClick={() => setModal("candidato")}
                      className={`${BOTON_HILO} border border-border bg-white text-text-secondary hover:bg-slate-50`}
                      title="Crear a este contacto como candidato con el formulario de procesos de contratación"
                      aria-label="Crear candidato"
                    >
                      <UserPlus className="h-3.5 w-3.5" /> <span className="hidden @3xl:inline">Crear candidato</span>
                    </button>
                  )}
                  {ficha && (
                    <>
                      {/* 2xl: columna fija, se recuerda abierta o cerrada */}
                      <button
                        onClick={alternarPanel}
                        className={`${BOTON_HILO} hidden border border-border bg-white text-text-secondary hover:bg-slate-50 2xl:flex`}
                        aria-label={panel ? "Ocultar datos del contacto" : "Mostrar datos del contacto"}
                        title={panel ? "Ocultar datos del contacto" : "Mostrar datos del contacto"}
                      >
                        {panel ? <PanelRightClose className="h-3.5 w-3.5" /> : <PanelRightOpen className="h-3.5 w-3.5" />}
                      </button>
                      {/* Menos de 2xl: panel flotante encima del hilo */}
                      <button
                        onClick={() => setPanelFlotante((v) => !v)}
                        className={`${BOTON_HILO} border border-border bg-white text-text-secondary hover:bg-slate-50 2xl:hidden`}
                        aria-label="Datos del contacto"
                        title="Datos del contacto"
                        aria-expanded={panelFlotante}
                      >
                        <PanelRightOpen className="h-3.5 w-3.5" />
                      </button>
                    </>
                  )}
                </div>
              </div>

              <div className="min-h-0 flex-1 overflow-y-auto bg-slate-50/60 p-4">
                {mensajes.length === 0 && (
                  <p className="py-10 text-center text-xs text-text-tertiary">
                    Todavía no hay mensajes en esta conversación.
                  </p>
                )}
                {mensajesPorDia.map((g) => (
                <div key={g.clave} className="space-y-2">
                <div className="sticky top-0 z-[1] my-2 flex justify-center">
                  <span className="rounded-full border border-border bg-white/90 px-2.5 py-0.5 text-[10px] font-medium text-text-tertiary shadow-sm backdrop-blur">
                    {g.etiqueta}
                  </span>
                </div>
                {g.items.map((m) => (
                  <div
                    key={m.id}
                    className={`flex ${m.direccion === "saliente" ? "justify-end" : "justify-start"}`}
                  >
                    <div
                      className={`max-w-[78%] rounded-2xl px-3 py-2 text-sm shadow-sm ${
                        m.direccion === "saliente"
                          ? "rounded-br-md bg-primary text-white"
                          : "rounded-bl-md border border-border bg-white text-text-primary"
                      }`}
                    >
                      {m.plantilla && (
                        <div className="mb-1 flex items-center gap-1 text-[10px] uppercase tracking-wide text-white/70">
                          <LayoutTemplate className="h-3 w-3" /> Plantilla · {m.plantilla}
                        </div>
                      )}
                      <Medio m={m} />
                      {m.contenido && (
                        <p className="whitespace-pre-wrap break-words">{m.contenido}</p>
                      )}
                      <div
                        className={`mt-1 flex items-center justify-end gap-1 text-[10px] ${
                          m.direccion === "saliente" ? "text-white/70" : "text-text-muted"
                        }`}
                      >
                        {m.generadoPorIa ? (
                          <span className="flex items-center gap-0.5 truncate">
                            <Bot className="h-3 w-3" /> Agente IA
                          </span>
                        ) : (
                          m.enviadoPor && <span className="truncate">{m.enviadoPor.split("@")[0]}</span>
                        )}
                        <span>{horaCorta(m.timestamp)}</span>
                        <EstadoIcon m={m} />
                      </div>
                      {m.estado === "failed" && m.errorMensaje && (
                        <p className="mt-1 text-[10px] text-red-200">{m.errorMensaje}</p>
                      )}
                    </div>
                  </div>
                ))}
                </div>
                ))}
                <div ref={finRef} />
              </div>

              <div className="border-t border-border p-3">
                {conv.borrador && (
                  <BorradorSugerido
                    key={conv.id}
                    conversacionId={conv.id}
                    borrador={conv.borrador}
                    ventanaAbierta={puedeEscribir}
                    onUsar={(t) => setTexto(t)}
                    onListo={() => router.refresh()}
                  />
                )}
                {error && (
                  <p className="mb-2 rounded-lg bg-red-50 px-3 py-1.5 text-xs text-red-700">{error}</p>
                )}
                {aviso && !error && (
                  <p className="mb-2 flex items-center gap-1.5 rounded-lg bg-sky-50 px-3 py-1.5 text-xs text-sky-800">
                    <Bot className="h-3.5 w-3.5 shrink-0" /> {aviso}
                  </p>
                )}
                {/* 5-dic-2026: escribir ya no pausa a la IA; aquí se ve si responde en este chat y se pausa o reactiva. */}
                {agenteActivo && (
                  <p
                    className={`mb-2 flex flex-wrap items-center gap-x-2 gap-y-1 rounded-lg px-3 py-1.5 text-xs ${
                      conv.agentePausado ? "bg-amber-50 text-amber-800" : "bg-emerald-50 text-emerald-800"
                    }`}
                  >
                    <Bot className="h-3.5 w-3.5 shrink-0" />
                    <span className="min-w-0 flex-1 basis-48">
                      {conv.agentePausado
                        ? `La IA está pausada en este chat. Al reactivarla ${puedeEscribir ? "lee la conversación y escribe enseguida." : "le envía el mensaje de reactivación (la ventana de 24 h está cerrada)."}`
                        : quedoSinRespuesta
                          ? "El contacto escribió y quedó sin respuesta. La ventana de 24 h está cerrada: la IA puede enviarle el mensaje de reactivación."
                          : "La IA sigue respondiendo en este chat aunque usted escriba."}
                    </span>
                    {!conv.agentePausado && quedoSinRespuesta && (
                      <button
                        type="button"
                        onClick={() => onAlternarAgente(true)}
                        disabled={alternando}
                        className="shrink-0 cursor-pointer rounded-md bg-emerald-700 px-2 py-0.5 font-semibold text-white hover:bg-emerald-800 disabled:opacity-60"
                      >
                        {alternando ? "Enviando…" : "Que la IA le escriba ahora"}
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => onAlternarAgente(conv.agentePausado)}
                      disabled={alternando}
                      className="shrink-0 cursor-pointer rounded-md border border-current px-2 py-0.5 font-semibold hover:bg-white/60 disabled:opacity-60"
                    >
                      {conv.agentePausado ? "Reactivar la IA" : "Pausar la IA en este chat"}
                    </button>
                  </p>
                )}
                {archivo && (
                  <div className="mb-2 flex items-center gap-2 rounded-lg border border-border bg-white px-2.5 py-1.5 text-xs text-text-secondary">
                    <Paperclip className="h-3.5 w-3.5 shrink-0 text-text-muted" />
                    <span className="min-w-0 flex-1 truncate">{archivo.name}</span>
                    <span className="shrink-0 text-text-muted">{(archivo.size / 1024 / 1024).toFixed(1)} MB</span>
                    <button
                      onClick={() => setArchivo(null)}
                      className="rounded p-0.5 text-text-muted hover:bg-slate-100 cursor-pointer"
                      aria-label="Quitar adjunto"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>
                )}
                <div className="flex items-end gap-2">
                  <input
                    ref={archivoRef}
                    type="file"
                    className="hidden"
                    onChange={onElegirArchivo}
                    accept="image/jpeg,image/png,video/mp4,audio/*,application/pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.txt"
                  />
                  <button
                    onClick={() => archivoRef.current?.click()}
                    disabled={!puedeEscribir || enviando}
                    className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-border bg-white text-text-secondary hover:bg-slate-50 disabled:bg-slate-50 disabled:text-slate-300 cursor-pointer disabled:cursor-not-allowed"
                    aria-label="Adjuntar archivo"
                    title="Adjuntar foto, audio o documento"
                  >
                    <Paperclip className="h-4 w-4" />
                  </button>
                  <textarea
                    value={texto}
                    onChange={(e) => setTexto(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" && !e.shiftKey) {
                        e.preventDefault();
                        onEnviar();
                      }
                    }}
                    rows={1}
                    placeholder={
                      !puedeEscribir
                        ? "Ventana de 24 h cerrada: usa una plantilla."
                        : archivo
                          ? "Texto que acompaña al archivo (opcional)…"
                          : "Escribe un mensaje…"
                    }
                    disabled={!puedeEscribir || enviando}
                    className="max-h-32 min-h-9 flex-1 resize-y rounded-xl border border-border bg-white px-3 py-2 text-sm outline-none placeholder:text-text-muted focus-visible:ring-2 focus-visible:ring-primary/30 disabled:bg-slate-50 disabled:text-text-muted"
                  />
                  <button
                    onClick={onEnviar}
                    disabled={!puedeEscribir || enviando || (!texto.trim() && !archivo)}
                    className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-primary text-white transition-colors hover:bg-primary/90 disabled:bg-slate-200 disabled:text-slate-400 cursor-pointer disabled:cursor-not-allowed"
                    aria-label="Enviar mensaje"
                  >
                    {enviando ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
                  </button>
                </div>
              </div>
            </>
          )}
        </div>

        {conv && ficha && panel && (
          <div className="hidden min-h-0 2xl:block">
            <FichaContacto
              ficha={ficha}
              ventanaAbierta={puedeEscribir}
              ultimoEntranteAt={conv.ultimoEntranteAt}
              onCerrar={alternarPanel}
              onCrearCandidato={() => setModal("candidato")}
              onVerFicha={ficha.proceso && puedeVerCandidatos ? () => void abrirFichaProceso(ficha.proceso!.id) : undefined}
            />
          </div>
        )}
      </div>

      {conv && ficha && panelFlotante && (
        <div className="fixed inset-0 z-[60] flex justify-end bg-slate-900/20 2xl:hidden" onClick={() => setPanelFlotante(false)}>
          <div
            className={`grid h-full w-full ${ficha.proceso ? "max-w-[460px]" : "max-w-[340px]"} grid-rows-[minmax(0,1fr)] p-3`}
            onClick={(e) => e.stopPropagation()}
          >
            <FichaContacto
              ficha={ficha}
              ventanaAbierta={puedeEscribir}
              ultimoEntranteAt={conv.ultimoEntranteAt}
              onCerrar={() => setPanelFlotante(false)}
              onCrearCandidato={() => {
                setPanelFlotante(false);
                setModal("candidato");
              }}
              onVerFicha={
                ficha.proceso && puedeVerCandidatos
                  ? () => {
                      setPanelFlotante(false);
                      void abrirFichaProceso(ficha.proceso!.id);
                    }
                  : undefined
              }
            />
          </div>
        </div>
      )}

      {modal === "plantilla" && conv && (
        <PlantillaModal
          conversacionId={conv.id}
          destinatario={conv.nombre ?? `+${conv.telefono}`}
          onCerrar={() => setModal(null)}
          onEnviado={irA}
        />
      )}
      {modal === "nuevo" && (
        <PlantillaModal onCerrar={() => setModal(null)} onEnviado={irA} />
      )}
      {modal === "citar" && ficha?.proceso && (
        <CitarDialog
          procesoId={ficha.proceso.id}
          nombre={ficha.proceso.nombre}
          acciones={CITAR_REAL}
          onClose={() => setModal(null)}
          onHecho={(r, reprogramada) => {
            setModal(null);
            toast.success(textoCitado(r, reprogramada));
            router.refresh();
          }}
        />
      )}
      {fichaProceso && (
        // La misma ficha que en Candidatos (datos, pestañas, «Lo revisé a mano»). Guardar no pausa al asistente.
        <ProcesoFormDialog
          proceso={fichaProceso}
          vacancies={vacantes}
          onClose={() => {
            setFichaProceso(null);
            router.refresh();
          }}
        />
      )}
      {modal === "candidato" && conv && ficha && (
        <ProcesoFormDialog
          proceso={null}
          vacancies={vacantes}
          titulo="Crear candidato desde la conversación"
          inicial={{
            nombre: ficha.conductor?.nombre ?? ficha.nombreWhatsApp ?? "",
            cedula: ficha.conductor?.cedula ?? "",
            celular: ficha.telefono.replace(/\D/g, "").slice(-10),
            medio_postulacion: "whatsapp",
          }}
          onCreado={onCandidatoCreado}
          onClose={() => setModal(null)}
        />
      )}
    </div>
  );
}

/**
 * Mensaje de la selección en modo «revisar antes de enviar» (N2, N4): con la
 * ventana abierta se pasa al cuadro de texto para ajustarlo y enviarlo; con la
 * ventana cerrada se envía como plantilla aprobada con un clic.
 */
function BorradorSugerido({
  conversacionId,
  borrador,
  ventanaAbierta,
  onUsar,
  onListo,
}: {
  conversacionId: string;
  borrador: { clave: string; texto: string; plantilla: string | null; parametros: string[] | null };
  ventanaAbierta: boolean;
  onUsar: (texto: string) => void;
  onListo: () => void;
}) {
  const [ocupado, setOcupado] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const correr = async (fn: () => Promise<{ ok: boolean; error?: string }>) => {
    setOcupado(true);
    setError(null);
    const r = await fn().catch((e: Error) => ({ ok: false, error: e.message }));
    setOcupado(false);
    if (r.ok) onListo();
    else setError(r.error ?? "No se pudo.");
  };
  return (
    <div className="mb-2 rounded-xl border border-violet-200 bg-violet-50 px-3 py-2 text-xs text-violet-900">
      <p className="mb-1 flex items-center gap-1.5 font-semibold">
        <Lightbulb className="h-3.5 w-3.5 shrink-0" /> Mensaje sugerido para revisar
      </p>
      <p className="whitespace-pre-wrap text-violet-800">{borrador.texto}</p>
      <div className="mt-2 flex flex-wrap gap-2">
        {ventanaAbierta ? (
          <button
            onClick={() => onUsar(borrador.texto)}
            className="rounded-lg bg-violet-600 px-2.5 py-1 font-medium text-white hover:bg-violet-700 cursor-pointer"
          >
            Usar y editar
          </button>
        ) : (
          <button
            disabled={ocupado || !borrador.plantilla}
            onClick={() => correr(() => enviarBorradorComoPlantilla(conversacionId))}
            title={borrador.plantilla ? `Plantilla ${borrador.plantilla}` : "La plantilla aún no está aprobada por Meta"}
            className="rounded-lg bg-violet-600 px-2.5 py-1 font-medium text-white hover:bg-violet-700 disabled:opacity-50 cursor-pointer disabled:cursor-not-allowed"
          >
            {borrador.plantilla ? "Enviar como plantilla" : "Plantilla sin aprobar"}
          </button>
        )}
        <button
          disabled={ocupado}
          onClick={() => correr(() => descartarBorrador(conversacionId))}
          className="rounded-lg border border-violet-200 bg-white px-2.5 py-1 text-violet-700 hover:bg-violet-100 disabled:opacity-50 cursor-pointer"
        >
          Descartar
        </button>
      </div>
      {error && <p className="mt-1.5 text-red-700">{error}</p>}
    </div>
  );
}

/** Transcripción bajo el audio; si no se entendió, lo dice (23-nov-2026). */
function TranscripcionAudio({ guardada, saliente }: { guardada: string; saliente: boolean }) {
  const t = leerTranscripcionGuardada(guardada);
  if (!t) return null;
  const color = saliente ? "text-white/80" : "text-text-secondary";
  if (t.calidad === "sin_voz") {
    return <p className={`mb-1 max-w-xs text-xs italic ${color}`} title="Transcripción automática">No se entendió el audio (silencio o mucho ruido).</p>;
  }
  return (
    <p className={`mb-1 max-w-xs whitespace-pre-wrap text-xs italic ${color}`} title="Transcripción automática">
      {t.calidad === "dudosa" && <span className="not-italic font-medium text-amber-600">Mucho ruido: puede estar mal transcrito. </span>}«{t.texto}»
    </p>
  );
}
