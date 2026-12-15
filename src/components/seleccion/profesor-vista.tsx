"use client";

/**
 * Pantalla del profesor de manejo (entrega 2, E1 y E2), pensada para el
 * celular en el patio: una columna, botones grandes, un paso a la vez y la
 * acción principal fija abajo. Es la misma en /profesor (acciones reales) y en
 * Candidatos › Selección, dentro del marco de celular (acciones de prueba).
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, CalendarClock, CalendarOff, ChevronLeft, ChevronRight, Glasses, Loader2, Phone, RefreshCw } from "lucide-react";
import { estadoInfo } from "@/lib/contratacion/constants";
import { ESTADO_CITA_LABEL, citaVigente, fechaEnTexto, horaEnTexto } from "@/lib/seleccion/agenda";
import type { CitaDelDia } from "@/lib/seleccion/agenda-servidor";
import type { AspiranteProfesor, HistorialProfesor, PendientesProfesor, PlanExamenes, ResultadoProfesor } from "@/lib/seleccion/profesor-servidor";
import { useAvisosProcesos } from "@/hooks/use-avisos-procesos";
import { motivoNoAtiende } from "@/lib/seleccion/laboratorios";
import { DisponibilidadProfesor } from "./disponibilidad-profesor";
import { HistorialProfesorLista } from "./historial-profesor";
import { ETIQUETA_MENSAJE, EVENTO_PRUEBA, avisarPrueba, textoEnvio, type AccionesProfesor } from "./profesor-tipos";

const hoyBogota = () => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Bogota" }).format(new Date());
const enDias = (fecha: string, n: number) => {
  const d = new Date(`${fecha}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

interface Elegido {
  procesoId: string;
  nombre: string;
  cedula: string;
  celular: string | null;
  estado: string;
  lentes: boolean;
}

const PRINCIPAL = "flex min-h-14 w-full items-center justify-center gap-2 rounded-xl bg-[#4F46E5] px-4 text-base font-semibold text-white active:bg-[#4338CA] disabled:opacity-50";
const SECUNDARIO = "flex min-h-12 w-full items-center justify-center gap-2 rounded-xl border border-[#E2E8F0] bg-white px-4 text-base font-medium text-gray-700 active:bg-gray-50 disabled:opacity-50";
const CAMPO = "w-full rounded-xl border border-[#E2E8F0] bg-white px-3 py-3 text-base outline-none focus:border-[#4F46E5]";

function Opciones<T extends string>({ valor, onChange, opciones, columnas = 3 }: { valor: T | null; onChange: (v: T) => void; opciones: readonly (readonly [T, string, string?])[]; columnas?: 1 | 2 | 3 }) {
  return (
    <div className={`grid gap-2 ${columnas === 1 ? "grid-cols-1" : columnas === 2 ? "grid-cols-2" : "grid-cols-3"}`}>
      {opciones.map(([v, t, tono]) => (
        <button
          key={v}
          type="button"
          aria-pressed={valor === v}
          onClick={() => onChange(v)}
          className={`min-h-12 rounded-xl border px-2 py-2 text-base font-medium ${
            valor === v ? (tono === "rojo" ? "border-red-500 bg-red-50 text-red-700" : tono === "verde" ? "border-emerald-500 bg-emerald-50 text-emerald-700" : "border-[#4F46E5] bg-[#EEF2FF] text-[#4338CA]") : "border-[#E2E8F0] bg-white text-gray-700"
          }`}
        >
          {t}
        </button>
      ))}
    </div>
  );
}

const SI_NO = [
  ["si", "Bien", "verde"],
  ["no", "Mal", "rojo"],
  ["sin_tomar", "No se tomó"],
] as const;

export function ProfesorVista({ acciones, puedeEditar, modoPrueba = false }: { acciones: AccionesProfesor; puedeEditar: boolean; modoPrueba?: boolean }) {
  const [fecha, setFecha] = useState(hoyBogota);
  const [pend, setPend] = useState<PendientesProfesor | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [cargando, setCargando] = useState(false);
  const [ocupado, setOcupado] = useState<string | null>(null);
  const [elegido, setElegido] = useState<Elegido | null>(null);
  const [verDias, setVerDias] = useState(false);
  const [aviso, setAviso] = useState<string | null>(null);

  // Solo vale la respuesta del día que se está viendo: una lectura vieja (de otro
  // día o anterior a un cambio) que llegue tarde no tapa la buena.
  const pedido = useRef(0);
  const cargar = useCallback(() => {
    const n = ++pedido.current;
    return acciones
      .pendientes(fecha)
      .then((p) => {
        if (n !== pedido.current) return;
        setPend(p);
        setError(null);
      })
      .catch((e: Error) => n === pedido.current && setError(e.message));
  }, [acciones, fecha]);
  useEffect(() => {
    void cargar();
  }, [cargar]);
  const actualizar = () => {
    setCargando(true);
    void cargar().finally(() => setCargando(false));
  };
  useAvisosProcesos(cargar);
  // En el modo de prueba, el chat avisa cuando cita o cambia algo.
  useEffect(() => {
    if (!modoPrueba) return;
    window.addEventListener(EVENTO_PRUEBA, cargar);
    return () => window.removeEventListener(EVENTO_PRUEBA, cargar);
  }, [modoPrueba, cargar]);

  const hecho = useCallback(
    (r?: ResultadoProfesor, procesoId?: string) => {
      if (r?.texto && r.envio === "prueba") avisarPrueba({ texto: r.texto, procesoId, etiqueta: ETIQUETA_MENSAJE[r.claveMensaje ?? ""] ?? "Mensaje al aspirante", clave: r.claveMensaje ?? undefined, adjuntos: r.documentos });
      else if (modoPrueba) avisarPrueba();
      // Se devuelve la lectura para que la ficha sepa cuándo ya tiene la etapa al día.
      return cargar();
    },
    [cargar, modoPrueba]
  );

  async function cita(c: CitaDelDia, accion: "llego" | "no_asistio" | "deshacer") {
    if (ocupado) return;
    setOcupado(`${c.id}-${accion}`);
    setAviso(null);
    const r = await acciones.cita(c.id, accion).catch((e: Error) => ({ ok: false as const, error: e.message }));
    setOcupado(null);
    if (!r.ok) return setAviso(r.error ?? "No se pudo guardar.");
    const claveInasistencia = "inasistencia";
    if (accion === "no_asistio" && "texto" in r && r.texto && r.envio === "prueba") avisarPrueba({ texto: r.texto, procesoId: c.proceso_id, etiqueta: ETIQUETA_MENSAJE[claveInasistencia], clave: claveInasistencia });
    else if (modoPrueba) avisarPrueba();
    cargar();
  }

  const deCita = (c: CitaDelDia): Elegido => ({ procesoId: c.proceso_id, nombre: c.nombre, cedula: c.cedula, celular: c.celular, estado: c.procesoEstado, lentes: c.lentes });
  const deAspirante = (a: AspiranteProfesor): Elegido => ({ procesoId: a.procesoId, nombre: a.nombre, cedula: a.cedula, celular: a.celular, estado: a.estado, lentes: false });

  // El estado del aspirante elegido, al día con la última lectura.
  const estadoActual = useMemo(() => {
    if (!elegido || !pend) return elegido?.estado ?? null;
    const c = pend.citas.find((x) => x.proceso_id === elegido.procesoId);
    const a = [...(pend.porEnviarExamenes ?? []), ...pend.porCalificar, ...pend.escuela].find((x) => x.procesoId === elegido.procesoId);
    return a?.estado ?? c?.procesoEstado ?? null;
  }, [elegido, pend]);

  if (verDias) {
    return (
      <div className="space-y-4 p-4">
        <button type="button" onClick={() => setVerDias(false)} className="flex min-h-12 items-center gap-2 text-base font-medium text-[#4F46E5]">
          <ArrowLeft className="h-5 w-5" /> Volver
        </button>
        <DisponibilidadProfesor
          reglaMismoDia
          acciones={acciones.disponibilidad}
          puedeEditar={puedeEditar}
          fechaInicial={fecha}
          aviso={modoPrueba ? "Ojo: estos días son los de verdad (no hay una agenda de prueba aparte). Lo que marques cambia la fecha que propone «Citar»; aquí solo se mueven las citas de candidatos de prueba." : undefined}
          onCambio={cargar}
        />
      </div>
    );
  }

  if (elegido) {
    return (
      <FichaAspirante
        key={elegido.procesoId}
        acciones={acciones}
        puedeEditar={puedeEditar}
        elegido={elegido}
        estado={estadoActual}
        onVolver={() => setElegido(null)}
        onHecho={(r) => hecho(r, elegido.procesoId)}
      />
    );
  }

  const esHoy = fecha === hoyBogota();
  const idsDeCitas = new Set((pend?.citas ?? []).filter((c) => c.estado !== "programada" && c.estado !== "pide_otra_fecha").map((c) => c.proceso_id));
  const porCalificar = (pend?.porCalificar ?? []).filter((a) => !idsDeCitas.has(a.procesoId));
  const porEnviar = pend?.porEnviarExamenes ?? [];
  // Doble confirmación (5-dic-2026): la cita a la prueba le aparece al profesor solo cuando el
  // aspirante confirma que va. Las que no han confirmado (o piden otra fecha) no se le muestran:
  // si alguno llega sin haber respondido, Gestión Humana la confirma desde la agenda de Candidatos.
  const confirmadas = (pend?.citas ?? []).filter((c) => c.estado !== "programada" && c.estado !== "pide_otra_fecha");
  const nada = pend && confirmadas.length === 0 && porCalificar.length === 0 && pend.escuela.length === 0 && porEnviar.length === 0;

  return (
    <div className="space-y-5 p-4">
      <header className="space-y-2">
        <div className="flex items-center justify-between gap-2">
          <div className="min-w-0">
            <p className="text-sm text-gray-500">{esHoy ? "Hoy" : "Día"}</p>
            <h1 className="truncate text-xl font-bold first-letter:uppercase text-gray-900">{fechaEnTexto(fecha)}</h1>
          </div>
          <button type="button" onClick={actualizar} aria-label="Actualizar" className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl border border-[#E2E8F0] bg-white text-gray-600">
            {cargando ? <Loader2 className="h-5 w-5 animate-spin" /> : <RefreshCw className="h-5 w-5" />}
          </button>
        </div>
        <div className="flex items-center gap-2">
          <button type="button" onClick={() => setFecha(enDias(fecha, -1))} aria-label="Día anterior" className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl border border-[#E2E8F0] bg-white">
            <ChevronLeft className="h-5 w-5" />
          </button>
          <input type="date" value={fecha} onChange={(e) => e.target.value && setFecha(e.target.value)} aria-label="Día" className="h-12 min-w-0 flex-1 rounded-xl border border-[#E2E8F0] bg-white px-3 text-base" />
          <button type="button" onClick={() => setFecha(enDias(fecha, 1))} aria-label="Día siguiente" className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl border border-[#E2E8F0] bg-white">
            <ChevronRight className="h-5 w-5" />
          </button>
        </div>
        {!esHoy && (
          <button type="button" onClick={() => setFecha(hoyBogota())} className="text-base font-medium text-[#4F46E5]">
            Volver a hoy
          </button>
        )}
        {pend && (
          <p className={`rounded-xl px-3 py-2 text-base ${pend.horaPrueba ? "bg-[#EEF2FF] text-[#4338CA]" : "bg-amber-50 text-amber-800"}`}>
            {pend.horaPrueba
              ? `Prueba de manejo a las ${horaEnTexto(pend.horaPrueba)}${pend.excepcion?.disponible ? " (hora cambiada)" : ""}`
              : pend.excepcion
                ? "Marcado como día en que no puedes."
                : "Este día no hay prueba de manejo (domingo o festivo)."}
          </p>
        )}
      </header>

      {error && <p className="rounded-xl bg-red-50 px-3 py-2 text-base text-red-700">{error}</p>}
      {aviso && <p className="rounded-xl bg-red-50 px-3 py-2 text-base text-red-700">{aviso}</p>}
      {!pend && !error && (
        <p className="flex items-center gap-2 py-6 text-base text-gray-500">
          <Loader2 className="h-5 w-5 animate-spin" /> Cargando…
        </p>
      )}
      {nada && <p className="rounded-xl border border-dashed border-[#CBD5E1] px-4 py-8 text-center text-base text-gray-500">No tienes aspirantes para este día.</p>}

      {porEnviar.length > 0 && (
        <section className="space-y-2">
          <h2 className="text-base font-semibold text-gray-900">Por enviar a exámenes · {porEnviar.length}</h2>
          {porEnviar.map((a) => (
            <button
              key={a.procesoId}
              type="button"
              onClick={() => setElegido(deAspirante(a))}
              className="flex min-h-16 w-full items-center justify-between gap-3 rounded-2xl border-2 border-emerald-200 bg-emerald-50 p-3 text-left active:bg-emerald-100"
            >
              <span className="min-w-0">
                <span className="block truncate text-lg font-semibold leading-tight text-gray-900">{a.nombre}</span>
                <span className="block text-base text-emerald-800">{a.estado === "en_escuela" ? "Terminó la escuela" : "Aprobó la prueba"} · falta «Listo para exámenes»</span>
              </span>
              <ChevronRight className="h-5 w-5 shrink-0 text-emerald-600" />
            </button>
          ))}
        </section>
      )}

      {pend &&
        (
          [
            ["Prueba de manejo", confirmadas],
          ] as const
        ).map(([titulo, lista]) => {
          if (lista.length === 0) return null;
          return (
        <section key={titulo} className="space-y-2">
          <h2 className="text-base font-semibold text-gray-900">{titulo} · {lista.length}</h2>
          {lista.map((c) => {
            const vigente = citaVigente(c);
            // Llegó a la prueba y falta el resultado.
            const porRegistrar = c.estado === "asistio" && c.procesoEstado === "prueba_manejo";
            return (
              <article key={c.id} className="space-y-3 rounded-2xl border border-[#E2E8F0] bg-white p-3">
                <button type="button" onClick={() => setElegido(deCita(c))} className="block w-full text-left">
                  <div className="flex items-start justify-between gap-2">
                    <p className="text-lg font-semibold leading-tight text-gray-900">{c.nombre}</p>
                    <span
                      className={`shrink-0 rounded-full px-2.5 py-1 text-sm font-medium ${
                        c.estado === "asistio" ? "bg-emerald-50 text-emerald-700" : c.estado === "no_asistio" ? "bg-red-50 text-red-700" : c.estado === "confirmada" ? "bg-sky-50 text-sky-700" : "bg-amber-50 text-amber-800"
                      }`}
                    >
                      {ESTADO_CITA_LABEL[c.estado]}
                    </span>
                  </div>
                  <p className="text-base text-gray-600">
                    {horaEnTexto(c.hora)} · CC {c.cedula}
                  </p>
                  {c.lentes && (
                    <p className="mt-1 flex items-center gap-1.5 text-base font-medium text-amber-700">
                      <Glasses className="h-5 w-5" /> Debe traer lentes
                    </p>
                  )}
                  {c.estado === "asistio" && !porRegistrar && <p className="mt-1 text-base text-gray-500">Prueba registrada · {estadoInfo(c.procesoEstado)?.label ?? c.procesoEstado}</p>}
                </button>
                {puedeEditar && vigente && (
                  <div className="grid grid-cols-2 gap-2">
                    <button type="button" onClick={() => cita(c, "llego")} disabled={!!ocupado} className={PRINCIPAL}>
                      {ocupado === `${c.id}-llego` && <Loader2 className="h-5 w-5 animate-spin" />} Llegó
                    </button>
                    <button type="button" onClick={() => cita(c, "no_asistio")} disabled={!!ocupado} className={SECUNDARIO}>
                      {ocupado === `${c.id}-no_asistio` && <Loader2 className="h-5 w-5 animate-spin" />} No asistió
                    </button>
                  </div>
                )}
                {puedeEditar && porRegistrar && (
                  <button type="button" onClick={() => setElegido(deCita(c))} className={PRINCIPAL}>
                    {porEnviar.some((a) => a.procesoId === c.proceso_id) ? "Listo para exámenes" : "Registrar la prueba"}
                  </button>
                )}
                {c.avisoInasistenciaHora && (
                  <p className="text-base text-gray-600">Hoy a las {horaEnTexto(c.avisoInasistenciaHora)} le llega el mensaje para reprogramar. Si sí vino, corríjalo antes.</p>
                )}
                {puedeEditar && c.estado === "no_asistio" && (
                  <button type="button" onClick={() => cita(c, "deshacer")} disabled={!!ocupado} className={SECUNDARIO}>
                    {ocupado === `${c.id}-deshacer` && <Loader2 className="h-5 w-5 animate-spin" />} Sí vino (deshacer)
                  </button>
                )}
              </article>
            );
          })}
        </section>
          );
        })}

      {(
        [
          ["Falta el resultado de la prueba", porCalificar, () => "Llegó a la prueba"],
          ["En escuela", pend?.escuela ?? [], (a: AspiranteProfesor) =>
            `${a.clases === 0 ? "Sin clases todavía" : a.clases === 1 ? "1 clase" : `${a.clases} clases`}${a.clasesPendientes != null ? ` · le faltan ${a.clasesPendientes}` : ""}${a.faltas > 0 ? ` · ${a.faltas === 1 ? "1 falta" : `${a.faltas} faltas`}` : ""}`],
        ] as const
      ).map(([titulo, lista, detalle]) =>
        lista.length === 0 ? null : (
          <section key={titulo} className="space-y-2">
            <h2 className="text-base font-semibold text-gray-900">
              {titulo} · {lista.length}
            </h2>
            {lista.map((a) => (
              <button key={a.procesoId} type="button" onClick={() => setElegido(deAspirante(a))} className="flex min-h-16 w-full items-center justify-between gap-3 rounded-2xl border border-[#E2E8F0] bg-white p-3 text-left active:bg-gray-50">
                <span className="min-w-0">
                  <span className="block truncate text-lg font-semibold leading-tight text-gray-900">{a.nombre}</span>
                  <span className="block text-base text-gray-600">
                    {detalle(a)}
                    {a.concepto ? ` · ${a.concepto === "acepta" ? "aceptado" : "no aceptado"}` : ""}
                  </span>
                </span>
                <ChevronRight className="h-5 w-5 shrink-0 text-gray-400" />
              </button>
            ))}
          </section>
        )
      )}

      <button type="button" onClick={() => setVerDias(true)} className={SECUNDARIO}>
        <CalendarOff className="h-5 w-5" /> Días que no puedo
      </button>
    </div>
  );
}

type Panel = "principal" | "observacion" | "concepto";

function FichaAspirante({
  acciones,
  puedeEditar,
  elegido,
  estado,
  onVolver,
  onHecho,
}: {
  acciones: AccionesProfesor;
  puedeEditar: boolean;
  elegido: Elegido;
  /** Estado del proceso al día; null si ya salió de la lista del profesor. */
  estado: string | null;
  onVolver: () => void;
  /** Devuelve la lectura de la lista que dispara: al terminar, la etapa del aspirante está al día. */
  onHecho: (r?: ResultadoProfesor) => Promise<unknown> | void;
}) {
  const [historial, setHistorial] = useState<HistorialProfesor | null>(null);
  const [version, setVersion] = useState(0);
  const [panel, setPanel] = useState<Panel>("principal");
  const [ocupado, setOcupado] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [listo, setListo] = useState<string | null>(null);

  // Prueba de manejo
  const [rutaEscrita, setRutaEscrita] = useState<"si" | "no" | "sin_tomar" | null>(null);
  const [partesMotor, setPartesMotor] = useState<"si" | "no" | "sin_tomar" | null>(null);
  const [resPrueba, setResPrueba] = useState<"aprobo" | "escuela" | "no_continua" | null>(null);
  const [clases, setClases] = useState("");
  // Clase y ruta
  const [resClase, setResClase] = useState<"sigue" | "listo" | "no_continua" | null>(null);
  // ¿Llegó a la clase? y cuántas clases más necesita (lo decide el profesor, clase a clase).
  const [vino, setVino] = useState<"si" | "no" | null>(null);
  const [faltan, setFaltan] = useState("");
  // «Listo para exámenes»: primero se muestra qué pasará (día, hora, laboratorio) y después se confirma.
  const [plan, setPlan] = useState<PlanExamenes | null>(null);
  // «Elegir fecha y hora» (27-nov-2026): el profesor pone el día, la hora y el laboratorio.
  const [elegir, setElegir] = useState(false);
  const [fechaElegida, setFechaElegida] = useState("");
  const [horaElegida, setHoraElegida] = useState("");
  const [labElegido, setLabElegido] = useState("");
  const [concepto, setConcepto] = useState<"acepta" | "rechaza" | null>(null);
  const [nota, setNota] = useState("");

  useEffect(() => {
    let vivo = true;
    acciones
      .historial(elegido.procesoId)
      .then((h) => vivo && setHistorial(h))
      .catch(() => vivo && setHistorial(null));
    return () => {
      vivo = false;
    };
  }, [acciones, elegido.procesoId, version]);

  // Desde exámenes en adelante el aspirante ya no es del profesor: el reconocimiento de ruta lo lleva
  // su encargado, en su propia pantalla (24-nov-2026). Aquí no se registra ninguna ruta (5-dic-2026).
  const etapa: "prueba" | "escuela" | "fuera" = estado === "en_escuela" ? "escuela" : estado && ["citado", "prueba_manejo", "antecedentes", "pendiente"].includes(estado) ? "prueba" : "fuera";

  // Lo guardado cambió la etapa (pasó a escuela, a exámenes o se cerró) y la lista del profesor todavía
  // no se ha vuelto a leer: mientras tanto no se muestra el formulario de la etapa anterior, para que
  // no se registre nada sobre alguien que ya no está ahí (5-dic-2026).
  const [actualizando, setActualizando] = useState(false);

  async function guardar(fn: () => Promise<ResultadoProfesor>, mensaje: (r: ResultadoProfesor) => string, decirSiHuboMensaje = true, cambiaEtapa = false): Promise<boolean> {
    if (ocupado) return false;
    setOcupado(true);
    setError(null);
    setListo(null);
    const r = await fn().catch((e: Error) => ({ ok: false as const, error: e.message }));
    setOcupado(false);
    if (!r.ok) {
      setError(r.error ?? "No se pudo guardar. Revisa la señal e inténtalo otra vez.");
      return false;
    }
    // Que quede claro si al aspirante le salió algo (23-nov-2026).
    setListo(`${mensaje(r)}${r.envio ? ` ${textoEnvio(r.envio)}` : decirSiHuboMensaje ? " Al aspirante no se le envió ningún mensaje." : ""}`);
    setPlan(null);
    setElegir(false);
    setNota("");
    setResPrueba(null);
    setRutaEscrita(null);
    setPartesMotor(null);
    setClases("");
    setResClase(null);
    setVino(null);
    setFaltan("");
    setConcepto(null);
    setPanel("principal");
    setVersion((v) => v + 1);
    const lectura = onHecho(r);
    if (cambiaEtapa) {
      setActualizando(true);
      void Promise.resolve(lectura)
        .catch(() => undefined)
        .then(() => setActualizando(false));
    }
    return true;
  }

  const faltaNota = (cierra: boolean) => cierra && !nota.trim();

  // Guardó «pasa a exámenes» y falta el segundo paso (23-nov-2026).
  const porEnviarExamenes = historial?.porEnviarExamenes ?? null;

  /** «Elegir otra fecha y hora»: arranca con la fecha propuesta y el laboratorio del ajuste (Rescate…). */
  function abrirElegir() {
    if (!plan) return;
    setFechaElegida(plan.fecha);
    setHoraElegida(plan.hora);
    setLabElegido(plan.laboratorioFechaElegida ?? plan.laboratorioId ?? plan.laboratorios[0]?.id ?? "");
    setElegir(true);
  }
  const labActual = plan?.laboratorios.find((l) => l.id === labElegido) ?? null;
  // Lo mismo que revisa el servidor, para avisar antes de confirmar.
  const problemaElegido = (() => {
    if (!plan || !elegir) return null;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(fechaElegida)) return "Elige la fecha.";
    if (!/^\d{2}:\d{2}$/.test(horaElegida)) return "Elige la hora.";
    if (`${fechaElegida} ${horaElegida}` < `${plan.ahora.fecha} ${plan.ahora.hora}`) return "La fecha y la hora no pueden ser anteriores a este momento.";
    if (!labActual) return "Elige el laboratorio.";
    const noAtiende = motivoNoAtiende({ nombre: labActual.nombre, dias_atencion: labActual.dias, fechas_sin_atencion: labActual.cerrado }, fechaElegida);
    return noAtiende ? `El ${fechaEnTexto(fechaElegida)} ${noAtiende}: elige otro día u otro laboratorio.` : null;
  })();

  const principal = porEnviarExamenes ? (
    <div className="space-y-3">
      <h2 className="text-lg font-semibold text-gray-900">Listo para exámenes</h2>
      <p className="rounded-xl bg-emerald-50 px-3 py-3 text-base text-emerald-900">
        {porEnviarExamenes === "escuela" ? "Terminó la escuela." : "Aprobó la prueba de manejo."} Falta enviarlo a exámenes{plan?.fase1Apta ? "." : ": al confirmar se le cita al laboratorio y le llega el mensaje con la carta del banco."}
      </p>
      {plan?.fase1Apta && (
        <p className="rounded-xl bg-[#EEF2FF] px-3 py-3 text-base text-[#3730A3]">
          El laboratorio ya respondió <b>apto</b> en la fase 1 de exámenes. Al confirmar no se le cita otra vez: sigue a la <b>fase 2</b> con su cita y su mensaje.
        </p>
      )}
      {plan && !plan.fase1Apta && !elegir && (
        <p className="rounded-xl bg-[#EEF2FF] px-3 py-3 text-base text-[#3730A3]">
          Se le citará el <b>{fechaEnTexto(plan.fecha)}</b> a las <b>{horaEnTexto(plan.hora)}</b> en <b>{plan.laboratorio ?? "el laboratorio"}</b>
          {plan.direccion ? ` (${plan.direccion})` : ""}.
        </p>
      )}
      {plan && !plan.fase1Apta && !elegir && plan.laboratorios.length > 0 && (
        <button type="button" onClick={abrirElegir} className={SECUNDARIO}>
          <CalendarClock className="h-5 w-5" /> Elegir otra fecha y hora
        </button>
      )}
      {plan && !plan.fase1Apta && elegir && (
        <div className="space-y-3 rounded-xl border border-[#E2E8F0] p-3">
          <div className="grid grid-cols-2 gap-2">
            <label className="block text-base font-medium text-gray-700">
              Fecha
              <input type="date" value={fechaElegida} min={plan.ahora.fecha} onChange={(e) => setFechaElegida(e.target.value)} className={`${CAMPO} mt-1`} />
            </label>
            <label className="block text-base font-medium text-gray-700">
              Hora
              <input
                type="time"
                value={horaElegida}
                min={fechaElegida === plan.ahora.fecha ? plan.ahora.hora : undefined}
                onChange={(e) => setHoraElegida(e.target.value)}
                className={`${CAMPO} mt-1`}
              />
            </label>
          </div>
          <label className="block text-base font-medium text-gray-700">
            Laboratorio
            <select value={labElegido} onChange={(e) => setLabElegido(e.target.value)} className={`${CAMPO} mt-1`}>
              {plan.laboratorios.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.nombre}
                </option>
              ))}
            </select>
          </label>
          {problemaElegido ? (
            <p className="rounded-xl bg-amber-50 px-3 py-2 text-base text-amber-800">{problemaElegido}</p>
          ) : (
            <p className="rounded-xl bg-[#EEF2FF] px-3 py-3 text-base text-[#3730A3]">
              Se le citará el <b>{fechaEnTexto(fechaElegida)}</b> a las <b>{horaEnTexto(horaElegida)}</b> en <b>{labActual?.nombre}</b>
              {labActual?.direccion ? ` (${labActual.direccion})` : ""}. La orden le sale al laboratorio enseguida.
            </p>
          )}
          <button type="button" onClick={() => setElegir(false)} className="min-h-12 text-base font-medium text-[#4F46E5]">
            Usar la fecha propuesta
          </button>
        </div>
      )}
      <p className="text-sm text-gray-500">¿Te equivocaste? Deshaz la {porEnviarExamenes === "escuela" ? "clase" : "prueba"} abajo, en «Lo registrado».</p>
    </div>
  ) : etapa === "prueba" ? (
      <div className="space-y-4">
        <h2 className="text-lg font-semibold text-gray-900">Prueba de manejo</h2>
        <div>
          <p className="mb-1 text-base font-medium text-gray-700">Prueba de ruta escrita</p>
          <Opciones valor={rutaEscrita} onChange={setRutaEscrita} opciones={SI_NO} />
        </div>
        <div>
          <p className="mb-1 text-base font-medium text-gray-700">Partes del motor</p>
          <Opciones valor={partesMotor} onChange={setPartesMotor} opciones={SI_NO} />
        </div>
        <div>
          <p className="mb-1 text-base font-medium text-gray-700">Resultado</p>
          <Opciones
            columnas={1}
            valor={resPrueba}
            onChange={setResPrueba}
            opciones={[
              ["aprobo", "Pasa a exámenes", "verde"],
              ["escuela", "Va a escuela"],
              ["no_continua", "No continúa", "rojo"],
            ]}
          />
        </div>
        {resPrueba === "escuela" && (
          <label className="block text-base font-medium text-gray-700">
            ¿Cuántas clases le calculas? (opcional)
            <input value={clases} onChange={(e) => setClases(e.target.value.replace(/\D/g, "").slice(0, 2))} inputMode="numeric" className={`${CAMPO} mt-1`} />
          </label>
        )}
        <label className="block text-base font-medium text-gray-700">
          Observación{resPrueba === "no_continua" ? " (obligatoria)" : ""}
          <textarea value={nota} onChange={(e) => setNota(e.target.value)} rows={3} maxLength={1000} className={`${CAMPO} mt-1`} placeholder="Cómo le fue, qué debe mejorar…" />
        </label>
      </div>
    ) : etapa === "escuela" ? (
      <div className="space-y-4">
        <h2 className="text-lg font-semibold text-gray-900">Clase {(historial?.clases ?? 0) + 1} de escuela</h2>
        {historial && (historial.clasesPendientes != null || historial.faltas > 0) && (
          <p className="rounded-xl bg-[#EEF2FF] px-3 py-2 text-base text-[#4338CA]">
            {historial.clasesPendientes != null ? `Calculaste que le faltan ${historial.clasesPendientes === 1 ? "1 clase" : `${historial.clasesPendientes} clases`}.` : ""}
            {historial.faltas > 0 ? ` Ha faltado ${historial.faltas === 1 ? "1 vez" : `${historial.faltas} veces`}.` : ""}
          </p>
        )}
        <div>
          <p className="mb-1 text-base font-medium text-gray-700">¿Llegó a la clase?</p>
          <Opciones
            columnas={2}
            valor={vino}
            onChange={(v) => {
              setVino(v);
              setResClase(null);
            }}
            opciones={[
              ["si", "Sí llegó", "verde"],
              ["no", "No llegó", "rojo"],
            ]}
          />
        </div>
        {vino === "si" && (
          <div>
            <p className="mb-1 text-base font-medium text-gray-700">¿Cómo queda?</p>
            <Opciones
              columnas={1}
              valor={resClase}
              onChange={setResClase}
              opciones={[
                ["sigue", "Necesita más clases"],
                ["listo", "Listo: pasa a exámenes", "verde"],
                ["no_continua", "No continúa", "rojo"],
              ]}
            />
          </div>
        )}
        {vino === "no" && (
          <div>
            <p className="mb-1 text-base font-medium text-gray-700">¿Qué hacemos?</p>
            <Opciones
              columnas={1}
              valor={resClase}
              onChange={setResClase}
              opciones={[
                ["sigue", "Sigue en escuela (queda la falta)"],
                ["no_continua", "No continúa", "rojo"],
              ]}
            />
          </div>
        )}
        {vino === "si" && resClase === "sigue" && (
          <label className="block text-base font-medium text-gray-700">
            ¿Cuántas clases más necesita? (opcional)
            <input value={faltan} onChange={(e) => setFaltan(e.target.value.replace(/\D/g, "").slice(0, 2))} inputMode="numeric" className={`${CAMPO} mt-1`} placeholder="Por ejemplo, 2" />
          </label>
        )}
        {vino && (
          <label className="block text-base font-medium text-gray-700">
            Observación{resClase === "no_continua" ? " (obligatoria)" : ""}
            <textarea
              value={nota}
              onChange={(e) => setNota(e.target.value)}
              rows={3}
              maxLength={1000}
              className={`${CAMPO} mt-1`}
              placeholder={vino === "no" ? "¿Avisó? ¿Por qué no vino?" : "Qué se trabajó en la clase…"}
            />
          </label>
        )}
      </div>
    ) : (
      <p className="rounded-xl bg-gray-50 px-3 py-3 text-base text-gray-600">
        {estado === null ? "Este aspirante ya no está en tu lista" : `Está en «${estadoInfo(estado)?.label ?? estado}»`}: no tienes nada por registrar.
        {estado && ["en_examenes", "en_examenes_fase2", "reconocimiento_ruta"].includes(estado) ? " Los exámenes y el reconocimiento de ruta los llevan Gestión Humana y el encargado de rutas." : ""}
      </p>
    );

  /** Primer toque de «Listo para exámenes»: muestra el día, la hora y el laboratorio; el segundo confirma. */
  async function verPlanExamenes() {
    if (ocupado) return;
    setOcupado(true);
    setError(null);
    const p = await acciones.planExamenes(elegido.procesoId).catch(() => null);
    setOcupado(false);
    if (!p) return setError("No se pudo calcular la cita del laboratorio. Inténtalo otra vez.");
    setPlan(p);
  }

  const accionPrincipal = porEnviarExamenes
    ? plan
      ? {
          texto: "Confirmar y enviar a exámenes",
          deshabilitado: elegir && !!problemaElegido,
          fn: () =>
            guardar(
              () => acciones.examenes(elegido.procesoId, elegir ? { fecha: fechaElegida, hora: horaElegida, laboratorioId: labElegido } : null),
              () => (elegir ? `Enviado a exámenes: ${fechaEnTexto(fechaElegida)} a las ${horaEnTexto(horaElegida)} en ${labActual?.nombre ?? "el laboratorio"}.` : "Enviado a exámenes."),
              true,
              true
            ),
        }
      : { texto: "Listo para exámenes", deshabilitado: false, fn: () => void verPlanExamenes() }
    : etapa === "prueba"
      ? {
          texto: "Guardar la prueba",
          deshabilitado: !resPrueba || faltaNota(resPrueba === "no_continua"),
          fn: async () => {
            const aExamenes = resPrueba === "aprobo";
            const ok = await guardar(
              () => acciones.prueba(elegido.procesoId, { resultado: resPrueba!, rutaEscrita, partesMotor, clasesSugeridas: clases ? Number(clases) : null, observacion: nota }),
              () => (aExamenes ? "Prueba guardada. Revisa la fecha de los exámenes y confirma." : resPrueba === "escuela" ? "Guardado: pasa a escuela." : "Guardado: el proceso quedó cerrado."),
              true,
              !aExamenes
            );
            // 27-nov-2026: enseguida la fecha propuesta del examen; el segundo toque confirma (antes eran tres).
            if (ok && aExamenes) await verPlanExamenes();
          },
        }
      : etapa === "escuela"
        ? {
            texto: vino === "no" ? "Guardar la falta" : "Guardar la clase",
            deshabilitado: !vino || !resClase || faltaNota(resClase === "no_continua"),
            fn: async () => {
              const aExamenes = resClase === "listo" && vino === "si";
              const ok = await guardar(
                () => acciones.clase(elegido.procesoId, { resultado: resClase!, observacion: nota, asistio: vino === "si", clasesFaltantes: vino === "si" && faltan ? Number(faltan) : null }),
                () =>
                  resClase === "listo"
                    ? "Clase guardada. Revisa la fecha de los exámenes y confirma."
                    : resClase === "no_continua"
                      ? "Guardado: el proceso quedó cerrado."
                      : vino === "no"
                        ? "Falta guardada: sigue en escuela."
                        : `Clase guardada: sigue en escuela${faltan ? ` (le faltan ${faltan})` : ""}.`,
                true,
                resClase === "no_continua"
              );
              // 27-nov-2026: enseguida la fecha propuesta del examen; el segundo toque confirma.
              if (ok && aExamenes) await verPlanExamenes();
            },
          }
        : null;

  return (
    <div className="flex min-h-full flex-col">
      <div className="flex-1 space-y-4 p-4">
        <button type="button" onClick={onVolver} className="flex min-h-12 items-center gap-2 text-base font-medium text-[#4F46E5]">
          <ArrowLeft className="h-5 w-5" /> Volver
        </button>
        <header>
          <h1 className="text-xl font-bold leading-tight text-gray-900">{elegido.nombre}</h1>
          <p className="text-base text-gray-600">
            CC {elegido.cedula}
            {estado ? ` · ${estadoInfo(estado)?.label ?? estado}` : ""}
          </p>
          {elegido.lentes && (
            <p className="mt-1 flex items-center gap-1.5 text-base font-medium text-amber-700">
              <Glasses className="h-5 w-5" /> Debe traer lentes (restricción de la licencia)
            </p>
          )}
          {elegido.celular && (
            <a href={`tel:${elegido.celular}`} className="mt-2 inline-flex min-h-12 items-center gap-2 rounded-xl border border-[#E2E8F0] bg-white px-4 text-base font-medium text-gray-700">
              <Phone className="h-5 w-5" /> Llamar
            </a>
          )}
        </header>

        {listo && <p className="rounded-xl bg-emerald-50 px-3 py-3 text-base font-medium text-emerald-800">{listo}</p>}
        {error && <p className="rounded-xl bg-red-50 px-3 py-3 text-base text-red-700">{error}</p>}

        {puedeEditar && (
          <>
            {panel === "principal" &&
              (actualizando ? (
                <p className="flex items-center gap-2 rounded-xl bg-gray-50 px-3 py-3 text-base text-gray-600">
                  <Loader2 className="h-5 w-5 animate-spin" /> Actualizando…
                </p>
              ) : (
                principal
              ))}
            {panel === "observacion" && (
              <div className="space-y-3">
                <h2 className="text-lg font-semibold text-gray-900">Observación</h2>
                <textarea value={nota} onChange={(e) => setNota(e.target.value)} rows={5} maxLength={2000} autoFocus className={CAMPO} placeholder="Lo que quieras dejar anotado de este aspirante…" />
              </div>
            )}
            {panel === "concepto" && (
              <div className="space-y-3">
                <h2 className="text-lg font-semibold text-gray-900">Tu concepto</h2>
                <Opciones
                  columnas={2}
                  valor={concepto}
                  onChange={setConcepto}
                  opciones={[
                    ["acepta", "Lo acepto", "verde"],
                    ["rechaza", "No lo acepto", "rojo"],
                  ]}
                />
                {concepto === "rechaza" && <p className="text-base text-red-700">Al guardar, el proceso se cierra. Gestión Humana lo puede reabrir.</p>}
                <textarea value={nota} onChange={(e) => setNota(e.target.value)} rows={4} maxLength={1000} className={CAMPO} placeholder={concepto === "rechaza" ? "Por qué no lo aceptas (obligatorio)" : "Nota (opcional)"} />
              </div>
            )}
            {/* 5-dic-2026: se quitaron los botones «Observación» y «Mi concepto» (confundían a los profesores).
                La observación va en el registro de la prueba o de la clase; los paneles quedan sin entrada. */}
            {panel === "principal" ? null : (
              <button
                type="button"
                onClick={() => {
                  setNota("");
                  setPanel("principal");
                }}
                className="min-h-12 text-base font-medium text-gray-500"
              >
                Cancelar
              </button>
            )}
          </>
        )}

        <section className="space-y-2 border-t border-[#F1F5F9] pt-4">
          <h2 className="text-base font-semibold text-gray-900">Lo registrado</h2>
          {historial ? (
            <HistorialProfesorLista
              historial={historial}
              grande
              onDeshacer={puedeEditar ? (r) => guardar(() => acciones.deshacer(elegido.procesoId, r.tipo, r.id), () => "Registro deshecho.", false) : undefined}
            />
          ) : (
            <p className="text-base text-gray-400">Cargando…</p>
          )}
        </section>
      </div>

      {puedeEditar && (panel !== "principal" || accionPrincipal) && (
        <div className="sticky bottom-0 border-t border-[#E2E8F0] bg-white/95 p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] backdrop-blur">
          {panel === "observacion" ? (
            <button type="button" disabled={ocupado || !nota.trim()} onClick={() => guardar(() => acciones.observacion(elegido.procesoId, nota), () => "Observación guardada.", false)} className={PRINCIPAL}>
              {ocupado && <Loader2 className="h-5 w-5 animate-spin" />} Guardar la observación
            </button>
          ) : panel === "concepto" ? (
            <button
              type="button"
              disabled={ocupado || !concepto || faltaNota(concepto === "rechaza")}
              onClick={() => guardar(() => acciones.concepto(elegido.procesoId, { concepto: concepto!, nota }), () => (concepto === "acepta" ? "Concepto guardado: lo aceptas." : "Concepto guardado: el proceso quedó cerrado."), false)}
              className={PRINCIPAL}
            >
              {ocupado && <Loader2 className="h-5 w-5 animate-spin" />} Guardar mi concepto
            </button>
          ) : (
            accionPrincipal &&
            !actualizando && (
              <button type="button" disabled={ocupado || accionPrincipal.deshabilitado} onClick={accionPrincipal.fn} className={PRINCIPAL}>
                {ocupado && <Loader2 className="h-5 w-5 animate-spin" />} {accionPrincipal.texto}
              </button>
            )
          )}
        </div>
      )}
    </div>
  );
}
