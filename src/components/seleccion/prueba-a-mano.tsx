"use client";

/**
 * «Registrar a mano» en Citas y profesor (10-dic-2026): para cuando la cita o la
 * prueba de manejo se hicieron por fuera de Gestivo y el proceso quedó detenido.
 * En un solo guardado: la cita que le hicieron (sin enviarle nada), el concepto
 * del profesor y, si aprobó, los exámenes de la fase 1: citar y enviar (mensaje
 * al aspirante y orden al laboratorio) o registrar la cita que ya le hicieron
 * (sin enviar nada). Si ya quedó «pasa a exámenes», solo lo de los exámenes.
 */
import { useCallback, useEffect, useRef, useState, useTransition } from "react";
import { ClipboardPen, Loader2 } from "lucide-react";
import { fechaEnTexto, horaEnTexto } from "@/lib/seleccion/agenda";
import {
  datosPruebaAMano,
  examenesAManoDesdeFicha,
  pruebaAManoDesdeFicha,
  type DatosPruebaAMano,
  type ExamenesAMano,
} from "@/app/(dashboard)/candidatos/tablero-actions";
import { textoEnvio } from "./profesor-tipos";

const campo = "w-full rounded-lg border border-[#E2E8F0] bg-white px-3 py-2 text-sm focus:border-[#4F46E5] focus:outline-none";
const etiqueta = "block text-xs font-medium text-gray-600";
const principal = "inline-flex items-center gap-1.5 rounded-lg bg-[#4F46E5] px-3 py-2 text-sm font-medium text-white hover:bg-[#4338CA] disabled:opacity-50";
const secundario = "inline-flex items-center gap-1.5 rounded-lg border border-[#E2E8F0] px-3 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-50";

type Concepto = "aprobo" | "escuela" | "no_continua";
type SiNo = "si" | "no" | "sin_tomar" | "";
type ModoExamenes = "enviar" | "sin_enviar" | "despues";

function Opciones<T extends string>({ valor, onChange, opciones }: { valor: T | null; onChange: (v: T) => void; opciones: readonly (readonly [T, string, string?])[] }) {
  return (
    <div className="flex flex-wrap gap-2">
      {opciones.map(([v, t, nota]) => (
        <button
          key={v}
          type="button"
          onClick={() => onChange(v)}
          className={`rounded-lg border px-3 py-1.5 text-left text-sm ${valor === v ? "border-[#4F46E5] bg-[#EEF2FF] text-[#4338CA]" : "border-[#E2E8F0] text-gray-700 hover:bg-gray-50"}`}
        >
          <span className="block font-medium">{t}</span>
          {nota && <span className="block text-xs opacity-80">{nota}</span>}
        </button>
      ))}
    </div>
  );
}

export function PruebaAMano({
  procesoId,
  estado,
  version = 0,
  onHecho,
}: {
  procesoId: string;
  estado: string;
  version?: number;
  /** Se guardó: `texto` dice qué pasó (este bloque desaparece si el proceso salió de la etapa). */
  onHecho: (texto: string) => void;
}) {
  const [datos, setDatos] = useState<DatosPruebaAMano | null>(null);
  const [abierto, setAbierto] = useState(false);
  const [mensaje, setMensaje] = useState<{ texto: string; error: boolean } | null>(null);
  const [ocupado, enTransicion] = useTransition();

  // La prueba
  const [fecha, setFecha] = useState("");
  const [hora, setHora] = useState("07:00");
  const [concepto, setConcepto] = useState<Concepto | null>(null);
  const [rutaEscrita, setRutaEscrita] = useState<SiNo>("");
  const [partesMotor, setPartesMotor] = useState<SiNo>("");
  const [clases, setClases] = useState("");
  const [nota, setNota] = useState("");
  // Los exámenes
  const [modo, setModo] = useState<ModoExamenes>("enviar");
  const [exFecha, setExFecha] = useState("");
  const [exHora, setExHora] = useState("");
  const [exLab, setExLab] = useState("");

  // Solo vale la última lectura pedida: una que empezó a mitad de un guardado (la ficha se
  // refresca sola) puede llegar después con el estado viejo.
  const pedido = useRef(0);
  const cargar = useCallback(() => {
    const n = ++pedido.current;
    datosPruebaAMano(procesoId)
      .then((d) => {
        if (n !== pedido.current) return;
        if ("error" in d) return setDatos(null);
        setDatos(d);
        setFecha(d.citaPrueba && d.citaPrueba.fecha < d.hoy ? d.citaPrueba.fecha : d.hoy);
        setExFecha(d.plan?.fecha ?? "");
        setExHora(d.plan?.hora ?? "");
        setExLab(d.plan?.laboratorioId ?? d.plan?.laboratorios[0]?.id ?? "");
      })
      .catch(() => n === pedido.current && setDatos(null));
  }, [procesoId]);
  // El estado del proceso cambia desde otras partes de la ficha: se vuelve a leer.
  useEffect(cargar, [cargar, version, estado]);

  if (!datos || (!datos.sinPrueba && !datos.porEnviarExamenes)) return null;

  const plan = datos.plan;
  const fase1Apta = !!plan?.fase1Apta;
  const cambioPlan = !!plan && (exFecha !== plan.fecha || exHora !== plan.hora || exLab !== (plan.laboratorioId ?? ""));
  const examenes = (): ExamenesAMano =>
    modo === "despues"
      ? { modo: "despues" }
      : modo === "sin_enviar"
        ? { modo: "sin_enviar", elegidos: { fecha: exFecha, hora: exHora, laboratorioId: exLab } }
        : { modo: "enviar", elegidos: fase1Apta || !cambioPlan ? null : { fecha: exFecha, hora: exHora, laboratorioId: exLab } };
  const faltaExamenes =
    modo === "sin_enviar" ? !exFecha || !exHora || !exLab : modo === "enviar" && !fase1Apta && cambioPlan ? !exFecha || !exHora || !exLab || exFecha < datos.hoy : false;

  // El aviso de lo que pasó lo muestra «Citas» (este bloque puede desaparecer al cambiar de etapa).
  const terminar = (texto: string) => {
    setMensaje(null);
    setAbierto(false);
    setConcepto(null);
    setRutaEscrita("");
    setPartesMotor("");
    setClases("");
    setNota("");
    setModo("enviar");
    cargar();
    onHecho(texto);
  };
  const textoExamenes = (envio?: string) =>
    modo === "despues"
      ? " Los exámenes quedan por citar (aquí mismo)."
      : modo === "sin_enviar"
        ? ` Citado a exámenes el ${fechaEnTexto(exFecha)} a las ${horaEnTexto(exHora)}, sin enviarle mensaje ni orden al laboratorio.`
        : ` Citado a exámenes${fase1Apta ? " (fase 2: la fase 1 ya estaba apta)" : ""}. ${textoEnvio(envio)}`;

  const guardarPrueba = () => {
    if (!concepto) return;
    setMensaje(null);
    enTransicion(async () => {
      const r = await pruebaAManoDesdeFicha(procesoId, {
        resultado: concepto,
        rutaEscrita: rutaEscrita || null,
        partesMotor: partesMotor || null,
        clasesSugeridas: concepto === "escuela" && clases ? Number(clases) : null,
        observacion: nota,
        fecha,
        cita: datos.faltaCita ? { fecha, hora } : null,
        examenes: concepto === "aprobo" ? examenes() : { modo: "despues" },
      }).catch((e: Error) => ({ ok: false, error: e.message, envio: undefined, aviso: undefined }));
      if (!r.ok) return setMensaje({ texto: r.error ?? "No se pudo guardar.", error: true });
      if (r.aviso) {
        setMensaje({ texto: r.aviso, error: true });
        cargar();
        onHecho(r.aviso);
        return;
      }
      terminar(
        `Guardado: ${concepto === "aprobo" ? "pasa a exámenes." : concepto === "escuela" ? "pasa a escuela." : "no continúa, el proceso quedó cerrado."}${concepto === "aprobo" ? textoExamenes(r.envio) : ""}`
      );
    });
  };

  const guardarExamenes = () => {
    setMensaje(null);
    enTransicion(async () => {
      const r = await examenesAManoDesdeFicha(procesoId, examenes()).catch((e: Error) => ({ ok: false, error: e.message, envio: undefined }));
      if (!r.ok) return setMensaje({ texto: r.error ?? "No se pudo guardar.", error: true });
      terminar(textoExamenes(r.envio).trim());
    });
  };

  const seccionExamenes = (
    <div className="space-y-2 rounded-lg border border-[#E2E8F0] p-3">
      <p className="text-sm font-semibold text-gray-900">Exámenes médicos, fase 1</p>
      {fase1Apta && (
        <p className="rounded-lg bg-[#EEF2FF] px-3 py-2 text-xs text-[#3730A3]">
          El laboratorio ya respondió <b>apto</b> en la fase 1: no se le cita otra vez, sigue a la fase 2 con su cita y su mensaje.
        </p>
      )}
      <Opciones
        valor={modo}
        onChange={setModo}
        opciones={[
          ["enviar", fase1Apta ? "Pasar a la fase 2 y enviar" : "Citar y enviar", fase1Apta ? "Cita de la fase 2 y su mensaje" : "Mensaje al aspirante y orden al laboratorio"],
          ...(fase1Apta ? [] : ([["sin_enviar", "Ya está citado", "Lo citaron por fuera: se guarda sin enviar nada"]] as const)),
          ["despues", "Después", "Queda pendiente aquí mismo"],
        ]}
      />
      {modo !== "despues" && !fase1Apta && plan && (
        <>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
            <label className={etiqueta}>
              Fecha
              <input type="date" value={exFecha} min={modo === "enviar" ? datos.hoy : undefined} onChange={(e) => setExFecha(e.target.value)} className={`${campo} mt-1`} />
            </label>
            <label className={etiqueta}>
              Hora
              <input type="time" value={exHora} onChange={(e) => setExHora(e.target.value)} className={`${campo} mt-1`} />
            </label>
            <label className={etiqueta}>
              Laboratorio
              <select value={exLab} onChange={(e) => setExLab(e.target.value)} className={`${campo} mt-1`}>
                {plan.laboratorios.map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.nombre}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <p className="text-xs text-gray-500">
            {modo === "sin_enviar"
              ? "La cita que le hicieron (puede ser de un día que ya pasó). No sale ningún mensaje ni orden: el laboratorio ya debe tenerla."
              : cambioPlan
                ? "Con la fecha y el laboratorio elegidos; la orden le sale al laboratorio enseguida."
                : `Propuesta de Gestivo: ${fechaEnTexto(plan.fecha)} a las ${horaEnTexto(plan.hora)}${plan.laboratorio ? ` en ${plan.laboratorio}` : ""}. Puede cambiarla.`}
          </p>
        </>
      )}
    </div>
  );

  // Ya quedó «pasa a exámenes»: solo falta la cita del laboratorio.
  if (datos.porEnviarExamenes) {
    return (
      <section className="space-y-2 rounded-lg border border-emerald-200 bg-emerald-50/40 px-3 py-3">
        <p className="flex items-center gap-1.5 text-sm font-semibold text-gray-900">
          <ClipboardPen className="h-4 w-4" /> {datos.porEnviarExamenes === "escuela" ? "Terminó la escuela" : "Aprobó la prueba de manejo"}: falta citarlo a exámenes
        </p>
        {seccionExamenes}
        {modo !== "despues" && (
          <button type="button" className={principal} disabled={ocupado || faltaExamenes} onClick={guardarExamenes}>
            {ocupado && <Loader2 className="h-4 w-4 animate-spin" />}
            {modo === "sin_enviar" ? "Guardar la cita a exámenes" : fase1Apta ? "Pasar a la fase 2 y enviar" : "Citar a exámenes y enviar"}
          </button>
        )}
        {mensaje && <p className={`text-xs ${mensaje.error ? "text-red-700" : "text-emerald-800"}`}>{mensaje.texto}</p>}
      </section>
    );
  }

  return (
    <section className="space-y-3 rounded-lg border border-dashed border-[#CBD5E1] px-3 py-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <p className="flex items-center gap-1.5 text-sm font-semibold text-gray-900">
            <ClipboardPen className="h-4 w-4" /> Registrar la prueba de manejo a mano
          </p>
          <p className="text-xs text-gray-500">Si la cita o la prueba se hicieron por fuera de Gestivo: la cita, el concepto del profesor y los exámenes.</p>
        </div>
        {!abierto && (
          <button type="button" className={secundario} onClick={() => setAbierto(true)}>
            Registrar a mano
          </button>
        )}
      </div>

      {abierto && (
        <>
          {datos.faltaCita ? (
            <div className="space-y-1">
              <p className="text-sm text-gray-700">En Gestivo no tiene cita: se guarda la que le hicieron, sin enviarle nada.</p>
              <div className="grid grid-cols-2 gap-2 sm:w-96">
                <label className={etiqueta}>
                  Día de la prueba
                  <input type="date" value={fecha} max={datos.hoy} onChange={(e) => setFecha(e.target.value)} className={`${campo} mt-1`} />
                </label>
                <label className={etiqueta}>
                  Hora
                  <input type="time" value={hora} onChange={(e) => setHora(e.target.value)} className={`${campo} mt-1`} />
                </label>
              </div>
            </div>
          ) : (
            <div className="space-y-1">
              {datos.citaPrueba && (
                <p className="text-sm text-gray-700">
                  Citado el {fechaEnTexto(datos.citaPrueba.fecha)} a las {horaEnTexto(datos.citaPrueba.hora)}.
                </p>
              )}
              <label className={`${etiqueta} sm:w-48`}>
                Día de la prueba
                <input type="date" value={fecha} max={datos.hoy} onChange={(e) => setFecha(e.target.value)} className={`${campo} mt-1`} />
              </label>
            </div>
          )}

          <div className="space-y-1">
            <p className={etiqueta}>Concepto del profesor</p>
            <Opciones
              valor={concepto}
              onChange={setConcepto}
              opciones={[
                ["aprobo", "Pasa a exámenes"],
                ["escuela", "Va a escuela"],
                ["no_continua", "No continúa", "Cierra el proceso"],
              ]}
            />
          </div>

          <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
            <label className={etiqueta}>
              Prueba de ruta escrita
              <select value={rutaEscrita} onChange={(e) => setRutaEscrita(e.target.value as SiNo)} className={`${campo} mt-1`}>
                <option value="">Sin dato</option>
                <option value="si">Sí</option>
                <option value="no">No</option>
                <option value="sin_tomar">No se tomó</option>
              </select>
            </label>
            <label className={etiqueta}>
              Partes del motor
              <select value={partesMotor} onChange={(e) => setPartesMotor(e.target.value as SiNo)} className={`${campo} mt-1`}>
                <option value="">Sin dato</option>
                <option value="si">Sí</option>
                <option value="no">No</option>
                <option value="sin_tomar">No se tomó</option>
              </select>
            </label>
            {concepto === "escuela" && (
              <label className={etiqueta}>
                Clases sugeridas (opcional)
                <input value={clases} onChange={(e) => setClases(e.target.value.replace(/\D/g, "").slice(0, 2))} inputMode="numeric" className={`${campo} mt-1`} />
              </label>
            )}
          </div>

          <label className={etiqueta}>
            Observación{concepto === "no_continua" ? " (obligatoria)" : ""}
            <textarea
              value={nota}
              onChange={(e) => setNota(e.target.value)}
              rows={2}
              maxLength={1000}
              className={`${campo} mt-1`}
              placeholder="Cómo le fue, quién hizo la prueba…"
            />
          </label>

          {concepto === "aprobo" && seccionExamenes}

          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              className={principal}
              disabled={ocupado || !concepto || !fecha || (datos.faltaCita && !hora) || (concepto === "no_continua" && !nota.trim()) || (concepto === "aprobo" && faltaExamenes)}
              onClick={guardarPrueba}
            >
              {ocupado && <Loader2 className="h-4 w-4 animate-spin" />}
              {concepto === "aprobo" && modo === "enviar" ? (fase1Apta ? "Guardar y pasar a la fase 2" : "Guardar y citar a exámenes") : "Guardar"}
            </button>
            <button type="button" className={secundario} disabled={ocupado} onClick={() => setAbierto(false)}>
              Cancelar
            </button>
          </div>
        </>
      )}

      {mensaje && <p className={`text-xs ${mensaje.error ? "text-red-700" : "text-emerald-800"}`}>{mensaje.texto}</p>}
    </section>
  );
}
