"use client";

/**
 * Candidatos › Inscribir a mano (pedido de GH del 4-dic-2026): el camino del asistente
 * de WhatsApp, con «Siguiente». En cada fuente (RUNT, SIMIT, antecedentes) se puede
 * escribir lo revisado a mano, consultar Croma o —solo en el servidor de pruebas—
 * simular la respuesta de Croma con esos valores. Gestivo dice lo que dicen las reglas
 * y la persona sigue (se acepta) o cierra (no se acepta). Cada paso se guarda solo.
 */
import { useCallback, useEffect, useRef, useState, useTransition } from "react";
import Link from "next/link";
import { ArrowLeft, ArrowRight, CalendarClock, Check, CheckCircle2, CircleAlert, CircleDashed, Loader2, RefreshCw, Search, UserPlus, XCircle } from "lucide-react";
import { AyudaCausa, useCausasDeCierre } from "@/components/contratacion/causas-cierre";
import { CAUSAS_PRESELECCION, MEDIOS_POSTULACION, estadoInfo } from "@/lib/contratacion/constants";
import { PASOS_INSCRIPCION, queFaltaEnElPaso, soloFaltaReingreso, type PasoInscripcion } from "@/lib/seleccion/fases";
import { usePermisos } from "@/components/permisos/permisos-provider";
import { SinPermiso } from "@/components/permisos/sin-permiso";
import type { EntornoInscripcion, ModoFuente, ProcesoEnCurso, VistaInscripcion } from "@/lib/seleccion/inscripcion-servidor";
import { decidirAntecedentes } from "@/lib/contratacion/actions";
import { fechaEnTexto, horaEnTexto } from "@/lib/seleccion/agenda";
import { CITAR_REAL } from "@/components/seleccion/acciones-reales";
import { CitarDialog } from "@/components/seleccion/citar-dialog";
import { ContactoProceso } from "@/components/seleccion/contacto-proceso";
import { EnQueVaBanner } from "@/components/seleccion/en-que-va";
import { EstadoPregunta } from "@/components/seleccion/estado-pregunta";
import { textoCitado } from "@/components/seleccion/profesor-tipos";
import { PasoContratacion, PasoExamen, PasoPrueba, PasoReconocimiento } from "./pasos-despues";
import { Dato, Segmentos } from "./partes";
import {
  buscarInscripciones,
  cerrarProcesoInscripcion,
  guardarFechaExpedicion,
  guardarPasoDatos,
  guardarPasoRequisitos,
  guardarResultadoAntecedentes,
  guardarResultadoRunt,
  guardarResultadoSimit,
  leerInscripcion,
} from "./actions";

type FuenteAnt = "policia" | "procuraduria" | "contraloria" | "rnmc";
const FUENTES_ANT: { id: FuenteAnt; nombre: string }[] = [
  { id: "policia", nombre: "Policía" },
  { id: "procuraduria", nombre: "Procuraduría" },
  { id: "contraloria", nombre: "Contraloría" },
  { id: "rnmc", nombre: "RNMC (medidas correctivas)" },
];

const campo = "h-10 w-full rounded-lg border border-[#E2E8F0] bg-white px-3 text-sm outline-none focus:border-[#4F46E5] disabled:bg-gray-50";
const etiqueta = "block text-sm font-medium text-gray-700";
const boton = "inline-flex h-10 items-center justify-center gap-2 rounded-lg px-4 text-sm font-semibold disabled:opacity-50";
const primario = `${boton} bg-[#4F46E5] text-white hover:bg-[#4338CA]`;
const secundario = `${boton} border border-[#E2E8F0] bg-white text-gray-700 hover:bg-gray-50`;
const peligro = `${boton} border border-red-200 bg-white text-red-700 hover:bg-red-50`;
const pesos = (n: number) => `$${Math.round(n).toLocaleString("es-CO")}`;
const etapa = (e: string) => estadoInfo(e)?.label ?? e;

type Color = "verde" | "rojo" | "pendiente";

/** Se acepta / No se acepta / Pendiente, con el porqué de las reglas. */
function Veredicto({ color, motivo, titulo }: { color: Color | null | undefined; motivo?: string | null; titulo: string }) {
  const c = color ?? "pendiente";
  const estilo = c === "verde" ? "border-emerald-200 bg-emerald-50 text-emerald-900" : c === "rojo" ? "border-red-200 bg-red-50 text-red-900" : "border-amber-200 bg-amber-50 text-amber-900";
  const Icono = c === "verde" ? CheckCircle2 : c === "rojo" ? XCircle : CircleDashed;
  const texto = c === "verde" ? "Se acepta" : c === "rojo" ? "No se acepta" : "Pendiente";
  return (
    <div className={`flex items-start gap-2 rounded-lg border px-3 py-2 text-sm ${estilo}`}>
      <Icono className="mt-0.5 h-4 w-4 shrink-0" />
      <div>
        <p className="font-semibold">
          {titulo}: {texto}
        </p>
        {motivo && <p className="mt-0.5">{motivo}</p>}
      </div>
    </div>
  );
}

/** Con qué se empieza en cada fuente: Croma si está activo; si no, a mano. */
const modoInicial = (entorno: EntornoInscripcion): ModoFuente => (entorno.croma === "activo" ? "croma" : "manual");

/**
 * Cómo se obtiene el resultado de una fuente (5-dic-2026): se elige primero —consultar
 * en Croma, escribir lo revisado a mano o, en el servidor de pruebas, simular— y solo
 * se muestran los campos del modo elegido: con Croma no hay nada que escribir.
 */
function SelectorModo({ entorno, modo, onModo }: { entorno: EntornoInscripcion; modo: ModoFuente; onModo: (m: ModoFuente) => void }) {
  const opciones: { id: ModoFuente; texto: string }[] = [
    ...(entorno.croma === "activo" ? [{ id: "croma" as const, texto: "Consultar en Croma" }] : []),
    { id: "manual", texto: "Escribir lo que revisé" },
    ...(entorno.desarrollo ? [{ id: "simular" as const, texto: "Simular (pruebas)" }] : []),
  ];
  return (
    <div className="space-y-1">
      <Segmentos nombre="Cómo obtener el resultado" valor={modo} onChange={onModo} opciones={opciones} />
      {entorno.croma !== "activo" && <p className="text-xs text-gray-500">Croma está {entorno.croma === "pausado" ? "en pausa" : "sin configurar"}: escriba lo que revisó en el portal oficial.</p>}
    </div>
  );
}

/** El botón del modo elegido, con lo que hace. */
function BotonModo({
  entorno,
  modo,
  ocupado,
  onEjecutar,
  textoManual = "Guardar lo que revisé",
  queConsulta,
}: {
  entorno: EntornoInscripcion;
  modo: ModoFuente;
  ocupado: boolean;
  onEjecutar: () => void;
  textoManual?: string;
  /** Con qué datos consulta Croma (se muestra en vez de los campos). */
  queConsulta: string;
}) {
  return (
    <div className="space-y-2">
      {modo === "croma" && <p className="rounded-lg bg-[#EEF2FF] px-3 py-2 text-sm text-[#3730A3]">{queConsulta} No hay que escribir nada: el resultado aparece abajo.</p>}
      <button type="button" className={primario} disabled={ocupado} onClick={onEjecutar}>
        {ocupado && <Loader2 className="h-4 w-4 animate-spin" />}
        {modo === "croma" ? "Consultar en Croma" : modo === "simular" ? "Simular Croma con estos valores" : textoManual}
      </button>
      {modo === "croma" && entorno.desarrollo && <p className="text-xs text-gray-500">Servidor de pruebas: esta consulta es real y gasta créditos. «Simular (pruebas)» no gasta.</p>}
      {modo === "simular" && <p className="text-xs text-gray-500">Pasa estos valores como si los hubiera respondido Croma. No gasta consultas.</p>}
    </div>
  );
}

/** Lo que dicen las reglas de una fuente con anotación, en palabras. */
const ACCION_ANTECEDENTE: Record<string, string> = {
  tolera: "Las reglas lo toleran: no detiene el proceso.",
  revision: "Lo revisa Gestión Humana antes de seguir.",
  descarta: "Las reglas no lo dejan seguir.",
};
const cuandoEnTexto = (iso: string | null) => (iso ? new Date(iso).toLocaleString("es-CO", { timeZone: "America/Bogota", dateStyle: "medium", timeStyle: "short" }) : null);
const NOMBRE_PROVEEDOR: Record<string, string> = { manual: "Revisado a mano", simulado: "Croma simulado", croma: "Croma" };

/** Lo que se recibió de una fuente, a la vista: de dónde vino, cuándo, y todos sus datos. */
function Recibido({ fuente, children }: { fuente: VistaInscripcion["fuentes"][keyof VistaInscripcion["fuentes"]]; children?: React.ReactNode }) {
  if (fuente.estado === "sin_consultar" && !children) return <p className="rounded-lg border border-dashed border-[#CBD5E1] px-3 py-3 text-sm text-gray-500">Sin consultar todavía.</p>;
  const estilo = fuente.estado === "error" ? "border-red-200 bg-red-50" : fuente.estado === "pendiente" ? "border-amber-200 bg-amber-50" : "border-[#C7D2FE] bg-[#F5F7FF]";
  return (
    <div className={`space-y-3 rounded-xl border p-4 ${estilo}`}>
      <div className="flex flex-wrap items-center gap-2">
        <p className="text-sm font-semibold text-gray-900">Lo que se recibió</p>
        {fuente.proveedor && <span className="rounded-full bg-white px-2.5 py-0.5 text-xs font-medium text-[#4338CA] ring-1 ring-[#C7D2FE]">{NOMBRE_PROVEEDOR[fuente.proveedor] ?? fuente.proveedor}</span>}
        {fuente.cuando && <span className="text-xs text-gray-500">{cuandoEnTexto(fuente.cuando)}</span>}
      </div>
      {fuente.estado === "pendiente" && (
        <p className="flex items-center gap-2 text-sm text-amber-900">
          <Loader2 className="h-4 w-4 animate-spin" /> Croma está consultando: el resultado llega solo (use «Actualizar»).
        </p>
      )}
      {fuente.estado === "error" && <p className="text-sm text-red-800">No respondió: {fuente.error ?? "error"}. Vuelva a consultar o escriba lo que revisó a mano.</p>}
      {children}
    </div>
  );
}

export function InscribirClient({
  entorno,
  enCurso,
  vacantes,
  inicial,
  puedeEditar,
  puedeDecidirAntecedentes = false,
}: {
  entorno: EntornoInscripcion;
  enCurso: { id: string; nombre: string; cedula: string; estado: string; actualizado: string }[];
  vacantes: { id: string; title: string }[];
  inicial: VistaInscripcion | null;
  puedeEditar: boolean;
  /** Permiso de aceptar o rechazar con hallazgos de antecedentes (si no, se dice a quién pedirlo). */
  puedeDecidirAntecedentes?: boolean;
}) {
  const [vista, setVista] = useState<VistaInscripcion | null>(inicial);
  const [paso, setPaso] = useState<PasoInscripcion>(inicial?.paso ?? "datos");
  const [ocupado, enTransicion] = useTransition();
  const [aviso, setAviso] = useState<{ texto: string; error: boolean; existenteId?: string } | null>(null);
  const [citar, setCitar] = useState(false);
  // Un paso que todavía no se puede abrir: se dice qué falta y se ofrece ir a terminarlo (4-dic-2026).
  const [bloqueo, setBloqueo] = useState<PasoInscripcion | null>(null);
  const irAPaso = (p: PasoInscripcion) => {
    setBloqueo(null);
    setPaso(p);
  };
  // El aviso sale arriba: si se tocó «Siguiente» al final de la página, se sube a verlo.
  const avisoBloqueo = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (bloqueo) avisoBloqueo.current?.scrollIntoView({ behavior: "smooth", block: "center" });
  }, [bloqueo]);
  // Al cambiar de paso, arriba: el formulario anterior podía dejar la vista a mitad de página.
  const arriba = useRef<HTMLDivElement>(null);
  const primerPaso = useRef(true);
  useEffect(() => {
    if (primerPaso.current) {
      primerPaso.current = false;
      return;
    }
    arriba.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  }, [paso]);

  const recargar = useCallback(async (id: string, irAlPaso = false) => {
    const v = await leerInscripcion(id);
    setVista(v);
    if (v && irAlPaso) setPaso(v.paso);
    if (v) window.history.replaceState(null, "", `/candidatos/inscribir?proceso=${v.id}`);
    return v;
  }, []);

  const correr = useCallback(
    (fn: () => Promise<{ ok: boolean; error?: string; mensaje?: string; procesoId?: string; existenteId?: string }>, exito?: string) => {
      setAviso(null);
      enTransicion(async () => {
        const r = await fn().catch((e: Error) => ({ ok: false, error: e.message }) as { ok: false; error: string; existenteId?: string });
        if (!r.ok) {
          setAviso({ texto: r.error ?? "No se pudo completar.", error: true, existenteId: "existenteId" in r ? r.existenteId : undefined });
          return;
        }
        const id = ("procesoId" in r && r.procesoId) || vista?.id;
        setBloqueo(null);
        if (id) await recargar(id);
        setAviso({ texto: r.mensaje ?? exito ?? "Guardado.", error: false });
      });
    },
    [recargar, vista?.id]
  );

  // Lo que se guarda en las secciones de la ficha (paso 9) no pasa por `correr`: se vuelve a leer la vista.
  const vistaId = vista?.id ?? null;
  const alCambiar = useCallback(() => {
    if (vistaId) void recargar(vistaId);
  }, [recargar, vistaId]);

  const indice = PASOS_INSCRIPCION.findIndex((p) => p.id === paso);
  // El paso en el que va (lo de antes, hecho) y hasta cuál se puede abrir (el reconocimiento va a la par de la fase 2).
  const indiceVa = vista ? PASOS_INSCRIPCION.findIndex((p) => p.id === vista.paso) : 0;
  const indiceLogrado = vista ? PASOS_INSCRIPCION.findIndex((p) => p.id === vista.pasoMaximo) : 0;
  const pasoVa = vista ? PASOS_INSCRIPCION[indiceVa] : PASOS_INSCRIPCION[0];
  const faltaAhora = vista
    ? queFaltaEnElPaso({
        paso: vista.paso,
        estado: vista.estado,
        autorizacion: vista.autorizacion,
        celular: vista.celular,
        runtHecho: Boolean(vista.runt) || (entorno.croma !== "activo" && Boolean(vista.licencia)),
        edad: vista.edad,
        fechaNacimiento: vista.fechaNacimiento,
        ciudad: vista.ciudad,
        traslado: vista.traslado,
        experienciaMeses: vista.experienciaMeses,
        hojaVida: vista.hojaVida,
        faltanParaCitar: vista.faltanParaCitar,
        pendienteExamenes: vista.despues?.pendienteExamenes ?? null,
      })
    : ["la cédula, el primer apellido, el celular y la autorización"];
  const terminado = !!vista && (vista.estado === "contratado" || vista.estado === "cierre");
  // Cerrado: se ve lo que tenía pero no se cambia aquí (el servidor tampoco lo deja); el aviso de
  // arriba dice cómo reabrirlo. Sin «editar», solo lectura con el aviso del permiso.
  const soloVer = !puedeEditar || vista?.estado === "cierre";

  function abrir(id: string) {
    setAviso(null);
    setBloqueo(null);
    enTransicion(async () => {
      await recargar(id, true);
    });
  }

  function nuevo() {
    setVista(null);
    setPaso("datos");
    setBloqueo(null);
    setAviso(null);
    window.history.replaceState(null, "", "/candidatos/inscribir");
  }

  return (
    <div ref={arriba} className="min-h-screen scroll-mt-4 bg-[#F8FAFC]">
      <div className="mx-auto max-w-6xl px-4 py-6 sm:px-6">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <Link href="/candidatos" className="rounded-lg p-2 text-gray-500 hover:bg-gray-100" aria-label="Volver a Candidatos">
              <ArrowLeft className="h-5 w-5" />
            </Link>
            <div>
              <h1 className="flex items-center gap-2 text-xl font-bold text-gray-900">
                <UserPlus className="h-5 w-5 text-[#4F46E5]" /> Inscribir a mano
              </h1>
              <p className="text-sm text-gray-500">El mismo camino del asistente de WhatsApp, paso a paso. Cada paso se guarda solo.</p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            {entorno.desarrollo && <span className="rounded-full bg-amber-100 px-2.5 py-1 text-xs font-semibold text-amber-800">Servidor de pruebas: se puede simular Croma</span>}
            {vista && (
              <button type="button" className={secundario} onClick={nuevo}>
                <UserPlus className="h-4 w-4" /> Otro aspirante
              </button>
            )}
          </div>
        </div>

        <div className="grid gap-4 lg:grid-cols-[1fr_280px]">
          <div className="space-y-4">
            {/* Los pasos: hechos, el actual y los que faltan (no se puede saltar adelante). */}
            <ol className="grid grid-cols-3 gap-1 rounded-xl border border-[#F1F5F9] bg-white p-2 sm:grid-cols-5 2xl:grid-cols-9">
              {PASOS_INSCRIPCION.map((p, i) => {
                const hecho = vista ? i < indiceVa || vista.estado === "contratado" : false;
                const alcanzable = vista ? i <= indiceLogrado : i === 0;
                const actual = p.id === paso;
                return (
                  <li key={p.id}>
                    <button
                      type="button"
                      onClick={() => (alcanzable ? irAPaso(p.id) : setBloqueo(p.id))}
                      title={alcanzable ? undefined : `Todavía no: falta terminar «${pasoVa.titulo}»`}
                      className={`flex w-full flex-col items-start gap-1 rounded-lg px-2 py-2 text-left text-xs ${actual ? "bg-[#EEF2FF] text-[#3730A3]" : alcanzable ? "text-gray-700 hover:bg-gray-50" : "text-gray-400 hover:bg-gray-50"}`}
                    >
                      <span className="flex items-center gap-1 font-semibold">
                        <span className={`flex h-5 w-5 items-center justify-center rounded-full text-[11px] ${hecho ? "bg-emerald-500 text-white" : actual ? "bg-[#4F46E5] text-white" : "bg-gray-100 text-gray-500"}`}>
                          {hecho ? <Check className="h-3 w-3" /> : i + 1}
                        </span>
                        {p.titulo}
                      </span>
                      <span className="hidden text-[11px] font-normal text-gray-500 sm:block">{p.detalle}</span>
                    </button>
                  </li>
                );
              })}
            </ol>

            {vista && (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#F1F5F9] bg-white px-4 py-3 text-sm">
                <div>
                  <span className="font-semibold text-gray-900">{vista.nombre}</span> <span className="text-gray-500">· CC {vista.cedula}</span>
                  {vista.estado === "cierre" && <span className="ml-2 rounded-full bg-gray-100 px-2 py-0.5 text-xs text-gray-700">{etapa(vista.estado)}</span>}
                </div>
                <div className="flex items-center gap-2">
                  {/* Abierto, «Actualizar» está en el resumen de abajo. */}
                  {vista.estado === "cierre" && (
                    <button type="button" className={secundario} disabled={ocupado} onClick={() => correr(async () => ({ ok: true }), "Actualizado.")}>
                      <RefreshCw className="h-4 w-4" /> Actualizar
                    </button>
                  )}
                  <Link href={`/candidatos?q=${encodeURIComponent(vista.cedula)}`} className={secundario}>
                    Ver la ficha
                  </Link>
                </div>
              </div>
            )}

            {/* El mismo resumen de la ficha (16-dic-2026); cerrado, lo dice el aviso de más abajo. */}
            {vista && vista.estado !== "cierre" && <EnQueVaBanner procesoId={vista.id} estado={vista.estado} version={vista} onActualizar={alCambiar} />}

            {/* La fecha para volver a contactarlo y la llamada pendiente, como en la ficha (28-dic-2026). */}
            {vista && <ContactoProceso procesoId={vista.id} estado={vista.estado} puedeEditar={puedeEditar} version={vista} onCambio={alCambiar} />}

            {!puedeEditar && <SinPermiso paraQue="inscribir aspirantes o cambiar sus datos (puede ver todo el camino)" permiso="candidatos.editar" />}

            {bloqueo && (
              <div ref={avisoBloqueo} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
                <p>
                  Todavía no se puede abrir «{PASOS_INSCRIPCION.find((p) => p.id === bloqueo)?.titulo}»: primero hay que terminar «{pasoVa.titulo}»
                  {faltaAhora.length ? `. Falta: ${faltaAhora.join("; ")}.` : "."}
                </p>
                <div className="flex gap-2">
                  {paso !== pasoVa.id && (
                    <button type="button" className={`${secundario} h-8`} onClick={() => irAPaso(pasoVa.id)}>
                      Ir a «{pasoVa.titulo}»
                    </button>
                  )}
                  <button type="button" className="text-xs text-amber-800 underline" onClick={() => setBloqueo(null)}>
                    Entendido
                  </button>
                </div>
              </div>
            )}

            {vista && vista.origen !== "manual" && (
              <div className="rounded-lg bg-sky-50 px-3 py-2 text-sm text-sky-900">
                {vista.origen?.startsWith("whatsapp")
                  ? "Este proceso empezó con el asistente de WhatsApp. Puede seguirlo aquí: lo que guarde es lo mismo que en la ficha, y el asistente sigue con lo que le toque."
                  : "Este proceso no se inscribió aquí. Puede seguirlo igual: lo que guarde es lo mismo que en la ficha."}
              </div>
            )}

            {aviso && (
              <div className={`rounded-lg px-3 py-2 text-sm ${aviso.error ? "bg-red-50 text-red-700" : "bg-emerald-50 text-emerald-800"}`}>
                {aviso.texto}
                {aviso.existenteId && (
                  <button type="button" className="ml-2 font-semibold underline" onClick={() => abrir(aviso.existenteId!)}>
                    Seguir con ese proceso
                  </button>
                )}
              </div>
            )}

            {vista?.estado === "cierre" && (
              <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-900">
                Proceso cerrado{vista.causaCierre ? `: ${vista.causaCierre}` : ""}. Aquí queda solo para consulta. Si fue un error,{" "}
                <Link href={`/candidatos?q=${encodeURIComponent(vista.cedula)}`} className="font-semibold underline">
                  reábralo desde la ficha
                </Link>{" "}
                (cambie la etapa y guarde) y siga aquí.
              </div>
            )}

            <section className="rounded-xl border border-[#F1F5F9] bg-white p-4 sm:p-5">
              {paso === "datos" && <PasoDatos key={vista?.id ?? "nuevo"} vista={vista} entorno={entorno} vacantes={vacantes} ocupado={ocupado || soloVer} correr={correr} />}
              {paso === "requisitos" && vista && <PasoRequisitos key={vista.id} vista={vista} entorno={entorno} ocupado={ocupado || soloVer} correr={correr} />}
              {paso === "antecedentes" && vista && <PasoAntecedentes key={vista.id} vista={vista} entorno={entorno} ocupado={ocupado || soloVer} correr={correr} puedeDecidir={puedeDecidirAntecedentes} />}
              {paso === "cita" && vista && <PasoCita vista={vista} ocupado={ocupado || soloVer} onCitar={() => setCitar(true)} />}
              {paso === "prueba" && vista && <PasoPrueba key={`${vista.id}-${vista.estado}`} vista={vista} ocupado={ocupado || soloVer} correr={correr} />}
              {paso === "examenes1" && vista && <PasoExamen key={`${vista.id}-f1-${vista.estado}`} fase={1} vista={vista} ocupado={ocupado || soloVer} correr={correr} />}
              {paso === "examenes2" && vista && <PasoExamen key={`${vista.id}-f2-${vista.estado}`} fase={2} vista={vista} ocupado={ocupado || soloVer} correr={correr} />}
              {paso === "reconocimiento" && vista && <PasoReconocimiento key={`${vista.id}-${vista.despues?.salidas.length ?? 0}`} vista={vista} ocupado={ocupado || soloVer} correr={correr} />}
              {paso === "contratacion" && vista && <PasoContratacion key={vista.id} vista={vista} ocupado={ocupado || soloVer} correr={correr} irA={irAPaso} alCambiar={alCambiar} />}

              {vista && vista.estado !== "cierre" && vista.estado !== "contratado" && (
                <CerrarProceso vista={vista} ocupado={ocupado || soloVer} correr={correr} />
              )}

              <div className="mt-5 flex items-center justify-between border-t border-[#F1F5F9] pt-4">
                <button type="button" className={secundario} disabled={indice <= 0} onClick={() => irAPaso(PASOS_INSCRIPCION[Math.max(0, indice - 1)].id)}>
                  <ArrowLeft className="h-4 w-4" /> Anterior
                </button>
                {ocupado ? (
                  <span className="flex items-center gap-2 text-sm text-gray-500">
                    <Loader2 className="h-4 w-4 animate-spin" /> Trabajando…
                  </span>
                ) : (
                  // Lo que falta para seguir, a la vista (antes «Siguiente» quedaba apagado sin decir por qué).
                  !terminado &&
                  indice < PASOS_INSCRIPCION.length - 1 &&
                  indice + 1 > indiceLogrado &&
                  faltaAhora.length > 0 && <span className="mx-3 flex-1 text-right text-xs text-gray-500">Para seguir falta: {faltaAhora.join("; ")}.</span>
                )}
                <button
                  type="button"
                  className={primario}
                  disabled={indice >= PASOS_INSCRIPCION.length - 1}
                  onClick={() => {
                    const siguiente = PASOS_INSCRIPCION[Math.min(PASOS_INSCRIPCION.length - 1, indice + 1)].id;
                    if (!vista || indice + 1 > indiceLogrado) setBloqueo(siguiente);
                    else irAPaso(siguiente);
                  }}
                >
                  Siguiente <ArrowRight className="h-4 w-4" />
                </button>
              </div>
            </section>
          </div>

          <aside className="space-y-2">
            <BuscarEnProceso vistaId={vista?.id ?? null} onAbrir={abrir} />
            <h2 className="pt-2 text-sm font-semibold text-gray-700">A mitad de camino (inscritos a mano)</h2>
            {enCurso.length === 0 && <p className="text-sm text-gray-500">Nadie inscrito a mano en curso.</p>}
            <ul className="space-y-1">
              {enCurso.map((p) => (
                <li key={p.id}>
                  <button
                    type="button"
                    onClick={() => abrir(p.id)}
                    className={`w-full rounded-lg border px-3 py-2 text-left text-sm hover:bg-white ${vista?.id === p.id ? "border-[#4F46E5] bg-white" : "border-transparent"}`}
                  >
                    <span className="block truncate font-medium text-gray-900">{p.nombre}</span>
                    <span className="text-xs text-gray-500">
                      CC {p.cedula} · {etapa(p.estado)}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </aside>
        </div>
      </div>

      {citar && vista && (
        <CitarDialog
          procesoId={vista.id}
          nombre={vista.nombre}
          acciones={CITAR_REAL}
          onClose={() => setCitar(false)}
          onHecho={(r, reprogramada) => {
            setCitar(false);
            setAviso({ texto: textoCitado(r, reprogramada), error: false });
            void recargar(vista.id);
          }}
        />
      )}
    </div>
  );
}

type Correr = (fn: () => Promise<{ ok: boolean; error?: string; mensaje?: string; procesoId?: string; existenteId?: string }>, exito?: string) => void;

function PasoDatos({ vista, entorno, vacantes, ocupado, correr }: { vista: VistaInscripcion | null; entorno: EntornoInscripcion; vacantes: { id: string; title: string }[]; ocupado: boolean; correr: Correr }) {
  const [cedula, setCedula] = useState(vista?.cedula ?? "");
  const [apellido, setApellido] = useState(vista?.primerApellido ?? "");
  const [nombre, setNombre] = useState(vista && vista.nombre !== "POR CONFIRMAR" ? vista.nombre : "");
  const [celular, setCelular] = useState((vista?.celular ?? "").replace(/^57(?=3\d{9}$)/, ""));
  const [vacante, setVacante] = useState(vista?.vacancyId ?? vacantes[0]?.id ?? "");
  const [medio, setMedio] = useState(vista?.medio ?? "");
  const [autoriza, setAutoriza] = useState(vista?.autorizacion === "si");
  // Plan Padrino (29-dic-2026): sin chat, lo responde quien inscribe. Ya respondido, solo se corrige en la ficha.
  const permisos = usePermisos();
  const [recomendado, setRecomendado] = useState<boolean | null>(vista?.recomendado ?? null);
  const [recomendadoPor, setRecomendadoPor] = useState(vista?.recomendadoPor ?? "");
  const yaRespondio = vista?.recomendado != null;
  const sinChat = !vista || !vista.origen || vista.origen === "manual";
  const puedeRecomendar = !vista || permisos("candidatos.padrino_aprobacion.editar") || (sinChat && permisos("candidatos.padrino_registro.editar"));
  // RUNT
  const cat0 = vista?.runt?.categorias?.[0];
  const [categorias, setCategorias] = useState(vista?.runt?.categorias?.map((c) => c.categoria).join(", ") ?? vista?.licencia ?? "");
  const [vence, setVence] = useState(cat0?.vence ?? "");
  const [activa, setActiva] = useState(cat0 ? cat0.activa : true);
  const [restricciones, setRestricciones] = useState((vista?.runt?.restricciones ?? []).join(", "));
  const [noAparece, setNoAparece] = useState(false);
  const [modoRunt, setModoRunt] = useState<ModoFuente>(modoInicial(entorno));
  const lic = vista?.preseleccion?.licencia;

  return (
    <div className="space-y-6">
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          correr(() => guardarPasoDatos({ procesoId: vista?.id ?? null, cedula, primerApellido: apellido, nombre, celular, vacancyId: vacante || null, medio: medio || null, autorizacion: autoriza, ...(yaRespondio || !puedeRecomendar ? {} : { recomendado, recomendadoPor }) }), "Datos guardados. Ahora el RUNT.");
        }}
      >
        <h2 className="text-base font-semibold text-gray-900">1. Datos y autorización</h2>
        <div className="grid gap-3 sm:grid-cols-2">
          <label className={etiqueta}>
            Cédula *
            <input className={campo} inputMode="numeric" required value={cedula} onChange={(e) => setCedula(e.target.value.replace(/\D/g, ""))} placeholder="Solo números" />
          </label>
          <label className={etiqueta}>
            Primer apellido *
            <input className={campo} required value={apellido} onChange={(e) => setApellido(e.target.value.toUpperCase())} placeholder="Con él se consulta el RUNT" />
          </label>
          <label className={etiqueta}>
            Nombre completo
            <input className={campo} value={nombre} onChange={(e) => setNombre(e.target.value.toUpperCase())} placeholder="Opcional: lo trae el RUNT" />
          </label>
          <label className={etiqueta}>
            Celular *
            <input className={campo} inputMode="tel" required value={celular} onChange={(e) => setCelular(e.target.value)} placeholder="3001234567" />
            <span className="text-xs font-normal text-gray-500">Sin él Gestivo no le puede enviar la citación ni los avisos.</span>
          </label>
          <label className={etiqueta}>
            Vacante
            <select className={campo} value={vacante} onChange={(e) => setVacante(e.target.value)}>
              <option value="">—</option>
              {vacantes.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.title}
                </option>
              ))}
            </select>
          </label>
          <label className={etiqueta}>
            Medio de postulación
            <select className={campo} value={medio} onChange={(e) => setMedio(e.target.value)}>
              <option value="">—</option>
              {MEDIOS_POSTULACION.map((m) => (
                <option key={m.value} value={m.value}>
                  {m.label}
                </option>
              ))}
            </select>
          </label>
          <label className={etiqueta}>
            ¿Viene recomendado? (Plan Padrino){vista ? "" : " *"}
            <select
              required={!vista}
              className={campo}
              value={recomendado == null ? "" : recomendado ? "si" : "no"}
              onChange={(e) => setRecomendado(e.target.value === "" ? null : e.target.value === "si")}
              disabled={yaRespondio || !puedeRecomendar}
            >
              <option value="">{vista ? "Sin respuesta" : "Elija sí o no"}</option>
              <option value="si">Sí, viene recomendado</option>
              <option value="no">No</option>
            </select>
            <span className="text-xs font-normal text-gray-500">
              {yaRespondio
                ? "Ya quedó respondido: se corrige en la ficha del candidato, con el motivo."
                : puedeRecomendar
                  ? "Márquelo antes de contratarlo: ese día cuenta como fecha de registro en el Plan Padrino."
                  : "Lo marca quien tiene el permiso «Plan Padrino · registro» o «Plan Padrino · aprobación»."}
            </span>
          </label>
          {recomendado === true && (
            <label className={etiqueta}>
              Quién lo recomendó
              <input className={campo} value={recomendadoPor} onChange={(e) => setRecomendadoPor(e.target.value)} maxLength={120} placeholder="Nombre del padrino, si se sabe" disabled={yaRespondio || !puedeRecomendar} />
            </label>
          )}
        </div>
        <label className="flex items-start gap-2 rounded-lg border border-[#E2E8F0] bg-gray-50 p-3 text-sm text-gray-700">
          <input type="checkbox" className="mt-1" checked={autoriza} onChange={(e) => setAutoriza(e.target.checked)} />
          <span>
            <span className="font-medium">El aspirante autorizó el tratamiento de sus datos personales.</span>
            {entorno.textoAutorizacion && <span className="mt-1 block max-h-24 overflow-y-auto text-xs text-gray-500">{entorno.textoAutorizacion}</span>}
          </span>
        </label>
        <button type="submit" className={primario} disabled={ocupado}>
          {vista ? "Guardar los cambios" : "Guardar y seguir con el RUNT"}
        </button>
      </form>

      {vista && (
        <div className="space-y-3 border-t border-[#F1F5F9] pt-5">
          <h3 className="text-base font-semibold text-gray-900">Licencia de conducción (RUNT)</h3>
          <p className="text-xs text-gray-500">
            Se piden {entorno.reglas.licencias.join(" o ")}
            {entorno.reglas.licenciaVigenciaMinimaMeses > 0 ? `, con al menos ${entorno.reglas.licenciaVigenciaMinimaMeses} meses de vigencia` : ", vigente"}.
          </p>
          <SelectorModo entorno={entorno} modo={modoRunt} onModo={setModoRunt} />
          {modoRunt !== "croma" && (
            <div className="grid gap-3 sm:grid-cols-4">
              <label className={etiqueta}>
                Categoría(s)
                <input className={campo} value={categorias} onChange={(e) => setCategorias(e.target.value.toUpperCase())} placeholder={entorno.reglas.licencias.join(", ")} disabled={noAparece} />
              </label>
              <label className={etiqueta}>
                Vence
                <input type="date" className={campo} value={vence} onChange={(e) => setVence(e.target.value)} disabled={noAparece} />
              </label>
              <label className={etiqueta}>
                Restricciones
                <input className={campo} value={restricciones} onChange={(e) => setRestricciones(e.target.value)} placeholder="Ej.: con lentes" disabled={noAparece} />
              </label>
              <div className="space-y-1 pt-6 text-sm text-gray-700">
                <label className="flex items-center gap-2">
                  <input type="checkbox" checked={activa} onChange={(e) => setActiva(e.target.checked)} disabled={noAparece} /> Activa
                </label>
                {modoRunt === "simular" && (
                  <label className="flex items-center gap-2">
                    <input type="checkbox" checked={noAparece} onChange={(e) => setNoAparece(e.target.checked)} /> No aparece en el RUNT
                  </label>
                )}
              </div>
            </div>
          )}
          <BotonModo
            entorno={entorno}
            modo={modoRunt}
            ocupado={ocupado}
            queConsulta={`Croma consulta el RUNT con la cédula ${vista.cedula} y el primer apellido ${vista.primerApellido ?? "(falta)"}.`}
            onEjecutar={() =>
              correr(
                () =>
                  guardarResultadoRunt(
                    vista.id,
                    modoRunt,
                    modoRunt === "croma" ? null : { categorias, vence: vence || null, activa, restricciones: restricciones || null, noAparece: modoRunt === "simular" && noAparece, nota: null }
                  ),
                modoRunt === "croma" ? "RUNT consultado." : "RUNT guardado."
              )
            }
          />

          <Recibido fuente={vista.fuentes.runt}>
            {vista.runt &&
              (vista.runt.registrado === false ? (
                <p className="text-base font-semibold text-gray-900">No aparece en el RUNT con esa cédula y ese apellido.</p>
              ) : (
                <>
                  <dl className="grid gap-3 sm:grid-cols-2">
                    <Dato etiqueta="Nombre según el RUNT" ancho>
                      {vista.runt.nombre ?? "No lo trae"}
                    </Dato>
                    <Dato etiqueta="Cédula consultada">{vista.runt.cedula ?? vista.cedula}</Dato>
                    <Dato etiqueta="Restricciones">{vista.runt.restricciones?.length ? vista.runt.restricciones.join(" · ") : "Ninguna"}</Dato>
                  </dl>
                  {vista.runt.categorias.length ? (
                    <div className="overflow-hidden rounded-lg border border-[#E2E8F0] bg-white">
                      <table className="w-full text-sm">
                        <thead className="bg-gray-50 text-left text-xs text-gray-500">
                          <tr>
                            <th className="px-3 py-2">Categoría</th>
                            <th className="px-3 py-2">Vence</th>
                            <th className="px-3 py-2">Estado</th>
                          </tr>
                        </thead>
                        <tbody>
                          {vista.runt.categorias.map((c, i) => (
                            <tr key={`${c.categoria}-${i}`} className="border-t border-[#F1F5F9]">
                              <td className="px-3 py-2 text-base font-semibold text-gray-900">{c.categoria}</td>
                              <td className="px-3 py-2 text-gray-800">{c.vence ? fechaEnTexto(c.vence) : "Sin fecha"}</td>
                              <td className={`px-3 py-2 font-medium ${c.activa ? "text-emerald-700" : "text-red-700"}`}>{c.activa ? "Activa" : "Inactiva"}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  ) : (
                    <p className="text-base font-semibold text-gray-900">No tiene licencias de conducción.</p>
                  )}
                  {vista.runt.nombreNoCoincide && (
                    <p className="rounded-lg bg-amber-100 px-3 py-2 text-sm text-amber-900">
                      El nombre del RUNT no coincide con el del registro civil{vista.runt.nombreRegistro ? ` (${vista.runt.nombreRegistro})` : ""}: la licencia se revisa a mano.
                    </p>
                  )}
                </>
              ))}
          </Recibido>
          {(vista.runt || vista.licencia) && <Veredicto titulo="Licencia" color={lic?.color as Color} motivo={lic?.motivo} />}
        </div>
      )}
    </div>
  );
}

function PasoRequisitos({ vista, entorno, ocupado, correr }: { vista: VistaInscripcion; entorno: EntornoInscripcion; ocupado: boolean; correr: Correr }) {
  const ciudades = entorno.reglas.ciudades;
  const enLista = (c: string | null) => !!c && ciudades.some((x) => x.toLowerCase() === c.toLowerCase());
  const [nacimiento, setNacimiento] = useState(vista.fechaNacimiento ?? "");
  const [edad, setEdad] = useState(vista.edad != null && !vista.fechaNacimiento ? String(vista.edad) : "");
  const [ciudad, setCiudad] = useState(vista.ciudad && enLista(vista.ciudad) ? vista.ciudad : vista.ciudad ? "__otra" : "");
  const [otra, setOtra] = useState(vista.ciudad && !enLista(vista.ciudad) ? vista.ciudad : "");
  const [traslado, setTraslado] = useState<"" | "si" | "no">(vista.traslado == null ? "" : vista.traslado ? "si" : "no");
  const [experiencia, setExperiencia] = useState(vista.experienciaMeses != null ? String(vista.experienciaMeses) : "");
  const [hojaVida, setHojaVida] = useState(vista.hojaVida);
  const [simit, setSimit] = useState(vista.simitValor != null && vista.simit ? String(vista.simitValor) : "");
  const [modoSimit, setModoSimit] = useState<ModoFuente>(modoInicial(entorno));
  const pre = vista.preseleccion;
  const ciudadFinal = ciudad === "__otra" ? otra.trim() : ciudad;
  const fuera = ciudad === "__otra";

  return (
    <div className="space-y-6">
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          correr(
            () =>
              guardarPasoRequisitos(vista.id, {
                fechaNacimiento: nacimiento || null,
                edad: edad ? Number(edad) : null,
                ciudad: ciudadFinal || null,
                traslado: fuera ? (traslado === "" ? null : traslado === "si") : null,
                experienciaMeses: experiencia === "" ? null : Number(experiencia),
                hojaVida,
              }),
            "Requisitos guardados."
          );
        }}
      >
        <h2 className="text-base font-semibold text-gray-900">2. Requisitos</h2>
        <div className="grid gap-3 sm:grid-cols-2">
          <label className={etiqueta}>
            Fecha de nacimiento
            <input type="date" className={campo} value={nacimiento} onChange={(e) => setNacimiento(e.target.value)} />
          </label>
          <label className={etiqueta}>
            o la edad (años)
            <input className={campo} inputMode="numeric" value={edad} onChange={(e) => setEdad(e.target.value.replace(/\D/g, ""))} disabled={!!nacimiento} />
          </label>
          <label className={etiqueta}>
            Ciudad donde vive
            <select className={campo} value={ciudad} onChange={(e) => setCiudad(e.target.value)}>
              <option value="">—</option>
              {ciudades.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
              <option value="__otra">Otra…</option>
            </select>
          </label>
          {fuera && (
            <label className={etiqueta}>
              ¿Cuál?
              <input className={campo} value={otra} onChange={(e) => setOtra(e.target.value)} />
            </label>
          )}
          {fuera && (
            <label className={etiqueta}>
              ¿Se traslada por su cuenta?
              <select className={campo} value={traslado} onChange={(e) => setTraslado(e.target.value as "" | "si" | "no")}>
                <option value="">Todavía no lo dice</option>
                <option value="si">Sí</option>
                <option value="no">No</option>
              </select>
            </label>
          )}
          <label className={etiqueta}>
            Experiencia conduciendo (meses)
            <input className={campo} inputMode="numeric" value={experiencia} onChange={(e) => setExperiencia(e.target.value.replace(/\D/g, ""))} />
            <span className="text-xs font-normal text-gray-500">Con menos de {entorno.reglas.experienciaMeses} queda pendiente la carta laboral (no descarta).</span>
          </label>
        </div>
        <label className="flex items-center gap-2 text-sm text-gray-700">
          <input type="checkbox" checked={hojaVida} onChange={(e) => setHojaVida(e.target.checked)} /> Entregó la hoja de vida
        </label>
        <button type="submit" className={primario} disabled={ocupado}>
          Guardar requisitos
        </button>
      </form>

      <div className="space-y-3 border-t border-[#F1F5F9] pt-5">
        <h3 className="text-base font-semibold text-gray-900">SIMIT (multas de tránsito)</h3>
        <p className="text-xs text-gray-500">Tope: {pesos(entorno.reglas.simitTope)}.</p>
        <SelectorModo entorno={entorno} modo={modoSimit} onModo={setModoSimit} />
        {modoSimit !== "croma" && (
          <label className={`${etiqueta} max-w-xs`}>
            Valor en multas (pesos)
            <input className={campo} inputMode="numeric" value={simit} onChange={(e) => setSimit(e.target.value.replace(/\D/g, ""))} placeholder="0 si no tiene" />
          </label>
        )}
        <BotonModo
          entorno={entorno}
          modo={modoSimit}
          ocupado={ocupado}
          queConsulta={`Croma consulta el SIMIT con la cédula ${vista.cedula}.`}
          onEjecutar={() =>
            correr(
              () => guardarResultadoSimit(vista.id, modoSimit, modoSimit === "croma" ? null : simit === "" ? null : Number(simit), null),
              modoSimit === "croma" ? "SIMIT consultado." : "SIMIT guardado."
            )
          }
        />
        <Recibido fuente={vista.fuentes.simit}>
          {vista.simit && (
            <dl className="grid gap-3 sm:grid-cols-2">
              <Dato etiqueta="Valor en multas">
                <span className={`text-2xl ${(vista.simitValor ?? 0) > entorno.reglas.simitTope ? "text-red-700" : (vista.simitValor ?? 0) > 0 ? "text-amber-700" : "text-emerald-700"}`}>{pesos(vista.simitValor ?? 0)}</span>
              </Dato>
              <Dato etiqueta="Estado">{({ ok: "Sin multas", deuda: "Con multas", acuerdo_pago: "Con acuerdo de pago", pendiente: "Sin verificar" } as Record<string, string>)[vista.simit] ?? vista.simit}</Dato>
            </dl>
          )}
        </Recibido>
      </div>

      <div className="space-y-2 border-t border-[#F1F5F9] pt-5">
        <h3 className="text-base font-semibold text-gray-900">Preselección</h3>
        {!pre && <p className="text-sm text-gray-500">Todavía sin evaluar.</p>}
        {pre && (
          <>
            <div className="grid gap-2 sm:grid-cols-2">
              <Veredicto titulo="Edad" color={pre.edad.color as Color} motivo={pre.edad.motivo} />
              <Veredicto titulo="Residencia" color={pre.residencia.color as Color} motivo={pre.residencia.motivo} />
              <Veredicto titulo="Licencia" color={pre.licencia.color as Color} motivo={pre.licencia.motivo} />
              <Veredicto titulo="SIMIT" color={pre.simit.color as Color} motivo={pre.simit.motivo} />
            </div>
            {vista.estado === "antecedentes" && <p className="rounded-lg bg-emerald-50 px-3 py-2 text-sm font-medium text-emerald-800">Pasa a antecedentes: siga con «Siguiente».</p>}
            {pre.global === "no_cumple" && vista.estado !== "cierre" && (
              <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-800">No cumple: no sigue a antecedentes. Ciérrelo abajo («No se acepta») o corrija el dato si estaba mal.</p>
            )}
          </>
        )}
        {vista.reingreso && <p className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-800">Trabajó antes en la empresa: el reingreso se aprueba al citarlo (paso 4).</p>}
      </div>
    </div>
  );
}

function PasoAntecedentes({
  vista,
  entorno,
  ocupado,
  correr,
  puedeDecidir,
}: {
  vista: VistaInscripcion;
  entorno: EntornoInscripcion;
  ocupado: boolean;
  correr: Correr;
  puedeDecidir: boolean;
}) {
  const [expedicion, setExpedicion] = useState(vista.fechaExpedicion ?? "");
  const [resultados, setResultados] = useState<Record<FuenteAnt, "" | "limpio" | "hallazgo" | "error">>({ policia: "", procuraduria: "", contraloria: "", rnmc: "" });
  const [notas, setNotas] = useState<Record<FuenteAnt, string>>({ policia: "", procuraduria: "", contraloria: "", rnmc: "" });
  const [medidas, setMedidas] = useState("1");
  const [justificacion, setJustificacion] = useState("");
  const [modoAnt, setModoAnt] = useState<ModoFuente>(modoInicial(entorno));
  const ant = vista.antecedentes;
  const color: Color | null = ant ? (ant.permite ? "verde" : ant.veredicto === "pendiente" ? "pendiente" : ant.decision === "rechazado" || ant.veredicto === "descarta" ? "rojo" : "pendiente") : null;
  const motivo = ant
    ? ant.permite
      ? ant.decision === "aprobado"
        ? "Aprobados por Gestión Humana."
        : ant.veredicto === "tolerable"
          ? "Con anotaciones que las reglas toleran."
          : "Sin anotaciones."
      : ant.veredicto === "pendiente"
        ? "Falta la respuesta de alguna fuente."
        : ant.veredicto === "revision"
          ? "Hay algo para revisar: falta el visto bueno de Gestión Humana."
          : "Las reglas no lo dejan seguir (solo con el visto bueno de Gestión Humana)."
    : null;
  const elegidos = (Object.entries(resultados) as [FuenteAnt, string][]).filter(([, v]) => v);
  const decidir = ant && !ant.permite && ant.veredicto !== "pendiente" && ant.decision !== "rechazado";

  function guardar(m: ModoFuente) {
    if (m === "croma") return correr(() => guardarResultadoAntecedentes(vista.id, "croma", null), "Antecedentes consultados.");
    if (m === "simular") {
      const simulado = Object.fromEntries(elegidos) as Partial<Record<FuenteAnt, "limpio" | "hallazgo" | "error">>;
      return correr(() => guardarResultadoAntecedentes(vista.id, "simular", { simulado: { ...simulado, rnmcMedidas: Number(medidas) || 1 } }), "Antecedentes simulados.");
    }
    const manual = Object.fromEntries(elegidos.filter(([, v]) => v !== "error").map(([f, v]) => [f, { hallazgo: v === "hallazgo", nota: notas[f] || null }]));
    return correr(() => guardarResultadoAntecedentes(vista.id, "manual", { manual }), "Antecedentes guardados.");
  }

  return (
    <div className="space-y-6">
      <h2 className="text-base font-semibold text-gray-900">3. Antecedentes</h2>
      {vista.estado === "pendiente" && <p className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-800">{vista.preseleccion?.global === "pasa" ? "Lo dejaron en «Preselección» a mano. Para que siga, guarde los requisitos (paso 2)." : "Primero la preselección: los 4 requisitos en verde (paso 2)."}</p>}
      <form
        className="flex flex-wrap items-end gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          correr(() => guardarFechaExpedicion(vista.id, expedicion), "Fecha de expedición guardada.");
        }}
      >
        <label className={etiqueta}>
          Fecha de expedición de la cédula *
          <input type="date" className={campo} value={expedicion} onChange={(e) => setExpedicion(e.target.value)} />
          <span className="text-xs font-normal text-gray-500">La pide el RNMC.</span>
        </label>
        <button type="submit" className={secundario} disabled={ocupado || !expedicion}>
          Guardar la fecha
        </button>
      </form>

      <SelectorModo entorno={entorno} modo={modoAnt} onModo={setModoAnt} />
      {modoAnt !== "croma" && (
        <div className="grid gap-3 sm:grid-cols-2">
          {FUENTES_ANT.map((f) => (
            <label key={f.id} className={etiqueta}>
              {f.nombre}
              <select className={campo} value={resultados[f.id]} onChange={(e) => setResultados((r) => ({ ...r, [f.id]: e.target.value as "" }))}>
                <option value="">— (no la revisé)</option>
                <option value="limpio">Sin anotaciones</option>
                <option value="hallazgo">Con anotación</option>
                {modoAnt === "simular" && <option value="error">No responde</option>}
              </select>
              {resultados[f.id] === "hallazgo" && modoAnt === "manual" && (
                <input className={`${campo} mt-1`} value={notas[f.id]} onChange={(e) => setNotas((n) => ({ ...n, [f.id]: e.target.value }))} placeholder="Qué encontró (obligatorio)" />
              )}
              {f.id === "rnmc" && resultados.rnmc === "hallazgo" && modoAnt === "simular" && (
                <span className="mt-1 flex items-center gap-2 text-xs font-normal text-gray-500">
                  Medidas:
                  <input className="h-8 w-16 rounded border border-[#E2E8F0] px-2" inputMode="numeric" value={medidas} onChange={(e) => setMedidas(e.target.value.replace(/\D/g, ""))} />
                </span>
              )}
            </label>
          ))}
        </div>
      )}
      <BotonModo
        entorno={entorno}
        modo={modoAnt}
        ocupado={ocupado || vista.estado !== "antecedentes"}
        queConsulta={`Croma consulta Policía, Procuraduría, Contraloría y RNMC con la cédula ${vista.cedula}.`}
        textoManual="Guardar las que marqué"
        onEjecutar={() => guardar(modoAnt)}
      />

      <div className="space-y-2">
        <p className="text-sm font-semibold text-gray-900">Lo que se recibió de cada fuente</p>
        <div className="grid gap-3 sm:grid-cols-2">
          {FUENTES_ANT.map((f) => {
            const ev = ant?.fuentes.find((x) => x.fuente === f.id);
            const fuente = vista.fuentes[f.id];
            const estado = ev?.estado ?? "sin_consultar";
            const limpio = estado === "limpio";
            const hallazgo = estado === "hallazgo";
            const tolerado = hallazgo && ev?.accion === "tolera";
            const estilo = tolerado ? "border-amber-200 bg-amber-50" : hallazgo ? "border-red-200 bg-red-50" : limpio ? "border-emerald-200 bg-emerald-50" : fuente.estado === "error" ? "border-red-200 bg-red-50" : fuente.estado === "pendiente" ? "border-amber-200 bg-amber-50" : "border-dashed border-[#CBD5E1] bg-white";
            return (
              <div key={f.id} className={`space-y-1.5 rounded-xl border p-3 ${estilo}`}>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-sm font-semibold text-gray-900">{f.nombre}</p>
                  {fuente.proveedor && <span className="rounded-full bg-white px-2 py-0.5 text-xs font-medium text-gray-600 ring-1 ring-[#E2E8F0]">{NOMBRE_PROVEEDOR[fuente.proveedor] ?? fuente.proveedor}</span>}
                </div>
                <p className={`text-base font-semibold ${tolerado ? "text-amber-800" : hallazgo ? "text-red-800" : limpio ? "text-emerald-800" : "text-gray-600"}`}>
                  {limpio ? "Sin anotaciones" : hallazgo ? "Con anotación" : fuente.estado === "pendiente" ? "Croma está consultando…" : fuente.estado === "error" ? "No respondió" : estado === "sin_consultar" ? "Sin consultar" : estado}
                </p>
                {ev?.detalle && <p className="whitespace-pre-wrap text-sm text-gray-800">{ev.detalle}</p>}
                {ev?.motivo && <p className="text-sm text-gray-700">{ev.motivo}</p>}
                {ev?.accion && <p className="text-sm font-medium text-gray-900">{ACCION_ANTECEDENTE[ev.accion] ?? ev.accion}</p>}
                {fuente.estado === "error" && <p className="text-sm text-red-800">{fuente.error ?? "Error"}: vuelva a consultar o revísela a mano.</p>}
                {fuente.cuando && <p className="text-xs text-gray-500">{cuandoEnTexto(fuente.cuando)}</p>}
              </div>
            );
          })}
        </div>
      </div>
      {!["pendiente", "antecedentes", "cierre"].includes(vista.estado) && (
        <p className="text-xs text-gray-500">
          Los antecedentes ya quedaron registrados y el proceso siguió adelante. Para corregir una fuente, ábrala en la ficha (pestaña «Antecedentes»), donde queda en el historial.
        </p>
      )}

      {ant && <Veredicto titulo="Antecedentes" color={color} motivo={motivo} />}
      {decidir && !puedeDecidir && (
        <SinPermiso paraQue="aceptar o rechazar a un aspirante con hallazgos en los antecedentes (mientras tanto queda esperando esa decisión)" permiso="candidatos.decidir_antecedentes" />
      )}
      {decidir && puedeDecidir && (
        <div className="space-y-2 rounded-lg border border-amber-200 bg-amber-50 p-3">
          <p className="text-sm font-medium text-amber-900">Decisión de Gestión Humana (queda en el historial con la justificación)</p>
          <textarea className="w-full rounded-lg border border-[#E2E8F0] p-2 text-sm" rows={2} value={justificacion} onChange={(e) => setJustificacion(e.target.value)} placeholder="Por qué se acepta o no" />
          <div className="flex flex-wrap gap-2">
            <button type="button" className={primario} disabled={ocupado} onClick={() => correr(() => decidirAntecedentes(vista.id, true, justificacion), "Antecedentes aceptados. En unos segundos queda listo para citar (use «Actualizar»).")}>
              Se acepta
            </button>
            <button type="button" className={peligro} disabled={ocupado} onClick={() => correr(() => decidirAntecedentes(vista.id, false, justificacion), "No se acepta: el proceso quedó cerrado por antecedentes.")}>
              No se acepta (cerrar)
            </button>
          </div>
        </div>
      )}
      {vista.faltanParaCitar.length > 0 && vista.estado === "antecedentes" && (
        <div className="rounded-lg bg-gray-50 px-3 py-2 text-sm text-gray-700">
          <p className="font-medium">Para citarlo falta:</p>
          <ul className="mt-1 list-disc pl-5">
            {vista.faltanParaCitar.map((f) => (
              <li key={f}>{f}</li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

function PasoCita({ vista, ocupado, onCitar }: { vista: VistaInscripcion; ocupado: boolean; onCitar: () => void }) {
  const antes = ["pendiente", "antecedentes"].includes(vista.estado);
  // El reingreso se aprueba en la ventana de citar (7-dic-2026): no impide abrirla.
  const reingreso = antes && soloFaltaReingreso(vista.faltanParaCitar);
  const bloqueado = antes && !reingreso && vista.faltanParaCitar.length > 0;
  return (
    <div className="space-y-4">
      <h2 className="text-base font-semibold text-gray-900">4. Cita a la prueba de manejo</h2>
      {reingreso && (
        <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
          <span className="font-semibold">Es un reingreso</span>: lo demás está listo. Al citarlo verá cuándo trabajó y por qué salió, y ahí mismo aprueba que siga. Si no sigue, ciérrelo abajo.
        </p>
      )}
      {bloqueado && (
        <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
          <p className="font-semibold">Todavía no se puede citar: falta terminar la fase anterior.</p>
          <ul className="mt-1 list-disc pl-5">
            {vista.faltanParaCitar.map((f) => (
              <li key={f}>{f}</li>
            ))}
          </ul>
        </div>
      )}
      {vista.cita && (
        <p className="flex items-center gap-2 rounded-lg bg-emerald-50 px-3 py-2 text-sm text-emerald-900">
          <CalendarClock className="h-4 w-4" /> Citado el {fechaEnTexto(vista.cita.fecha)} a las {horaEnTexto(vista.cita.hora)} ({vista.cita.estado}). El profesor lo ve ese día.
        </p>
      )}
      {!vista.cita && vista.pregunta && <EstadoPregunta pregunta={vista.pregunta} />}
      {(antes || vista.estado === "citado") && (
        <button type="button" className={primario} disabled={ocupado || bloqueado} onClick={onCitar}>
          <CalendarClock className="h-4 w-4" /> {vista.cita ? "Mover la cita" : "Citar a la prueba de manejo"}
        </button>
      )}
    </div>
  );
}

function CerrarProceso({ vista, ocupado, correr }: { vista: VistaInscripcion; ocupado: boolean; correr: Correr }) {
  const propuesta = vista.preseleccion?.incumplido ? CAUSAS_PRESELECCION[vista.preseleccion.incumplido] : "";
  const [abierto, setAbierto] = useState(false);
  const [causa, setCausa] = useState(propuesta);
  const causas = useCausasDeCierre(abierto);
  const [obs, setObs] = useState("");
  if (!abierto) {
    return (
      <div className="mt-5 flex items-center gap-2 text-sm">
        <CircleAlert className="h-4 w-4 text-gray-400" />
        <button type="button" className="text-red-700 underline-offset-2 hover:underline" onClick={() => setAbierto(true)}>
          No se acepta: cerrar el proceso
        </button>
      </div>
    );
  }
  return (
    <div className="mt-5 space-y-2 rounded-lg border border-red-200 bg-red-50 p-3">
      <p className="text-sm font-medium text-red-900">Cerrar el proceso (no se acepta)</p>
      <select className={campo} value={causa} onChange={(e) => setCausa(e.target.value)}>
        <option value="">Elija la causa…</option>
        {causas.map((c) => (
          <option key={c} value={c}>
            {c}
          </option>
        ))}
      </select>
      <AyudaCausa causa={causa} />
      <input className={campo} value={obs} onChange={(e) => setObs(e.target.value)} placeholder="Observación (opcional)" />
      <div className="flex gap-2">
        <button type="button" className={peligro} disabled={ocupado || !causa} onClick={() => correr(() => cerrarProcesoInscripcion(vista.id, causa, obs || null), "Proceso cerrado.")}>
          Cerrar el proceso
        </button>
        <button type="button" className={secundario} onClick={() => setAbierto(false)}>
          Cancelar
        </button>
      </div>
    </div>
  );
}

const ORIGEN: Record<string, string> = { manual: "a mano", whatsapp_agente: "asistente de WhatsApp", whatsapp: "asistente de WhatsApp", chat_prueba: "chat de prueba" };

/** 4-dic-2026 (GH): escoger cualquier candidato en proceso (de cualquier origen), por nombre o cédula. */
function BuscarEnProceso({ vistaId, onAbrir }: { vistaId: string | null; onAbrir: (id: string) => void }) {
  const [q, setQ] = useState("");
  const [resultado, setResultado] = useState<{ q: string; lista: ProcesoEnCurso[] } | null>(null);
  const [buscando, setBuscando] = useState(false);
  useEffect(() => {
    const texto = q.trim();
    if (texto.length < 3) return;
    let vivo = true;
    const t = setTimeout(() => {
      setBuscando(true);
      buscarInscripciones(texto)
        .then((lista) => vivo && setResultado({ q: texto, lista }))
        .catch(() => vivo && setResultado({ q: texto, lista: [] }))
        .finally(() => vivo && setBuscando(false));
    }, 300);
    return () => {
      vivo = false;
      clearTimeout(t);
    };
  }, [q]);
  const texto = q.trim();
  const lista = texto.length >= 3 && resultado?.q === texto ? resultado.lista : null;
  return (
    <div className="space-y-1.5">
      <h2 className="text-sm font-semibold text-gray-700">Buscar un candidato en proceso</h2>
      <label className="relative block">
        <Search className="pointer-events-none absolute left-2.5 top-2.5 h-4 w-4 text-gray-400" />
        <input
          type="search"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Nombre o cédula"
          className="h-9 w-full rounded-lg border border-[#E2E8F0] bg-white pl-8 pr-3 text-sm outline-none focus:border-[#4F46E5]"
        />
      </label>
      <p className="text-[11px] text-gray-500">Todos los procesos abiertos, también los que empezaron con el asistente de WhatsApp.</p>
      {texto.length > 0 && texto.length < 3 && <p className="text-xs text-gray-400">Escriba al menos 3 letras o números.</p>}
      {buscando && !lista && <p className="flex items-center gap-1 text-xs text-gray-500"><Loader2 className="h-3 w-3 animate-spin" /> Buscando…</p>}
      {lista && lista.length === 0 && <p className="text-xs text-gray-500">Nadie en proceso con «{texto}».</p>}
      {lista && lista.length > 0 && (
        <ul className="space-y-1">
          {lista.map((p) => (
            <li key={p.id}>
              <button
                type="button"
                onClick={() => onAbrir(p.id)}
                className={`w-full rounded-lg border px-3 py-2 text-left text-sm hover:bg-white ${vistaId === p.id ? "border-[#4F46E5] bg-white" : "border-[#E2E8F0] bg-white/60"}`}
              >
                <span className="block truncate font-medium text-gray-900">{p.nombre}</span>
                <span className="text-xs text-gray-500">
                  CC {p.cedula} · {etapa(p.estado)}
                  {p.origen ? ` · ${ORIGEN[p.origen] ?? p.origen}` : ""}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
