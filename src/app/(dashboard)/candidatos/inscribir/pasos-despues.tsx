"use client";

/**
 * Inscribir a mano, pasos 5 a 9 (GH, 4-dic-2026: «coloca las demás fases, para que puedan
 * colocarlas como revisiones manuales si es necesario»): prueba de manejo, exámenes fase 1 y 2,
 * reconocimiento de ruta y contratación. Hacen lo mismo que el profesor, el laboratorio, el
 * encargado del reconocimiento y la ficha (mismas funciones, mismos mensajes al aspirante), cada
 * fase solo con la anterior lista: el servidor lo vuelve a revisar.
 */
import { useCallback, useState } from "react";
import Link from "next/link";
import { CheckCircle2, CircleDashed, FileText, FlaskConical, Plus, Trash2, XCircle } from "lucide-react";
import type { VistaInscripcion } from "@/lib/seleccion/inscripcion-servidor";
import { fechaEnTexto, horaEnTexto } from "@/lib/seleccion/agenda";
import { CAUSAS_DESISTIMIENTO } from "@/lib/seleccion/estadisticas-examenes";
import { validarFechaContrato } from "@/lib/seleccion/contratacion";
import { textoEnvio } from "@/components/seleccion/profesor-tipos";
import { SeccionCarpeta, SeccionContratacion } from "@/components/seleccion/seccion-entrega3";
import { SeccionDiaContratacion } from "@/components/seleccion/seccion-entrega4";
import type { PasoInscripcion } from "@/lib/seleccion/fases";
import { contratarFicha } from "../entrega3-actions";
import { revisarListoDesdeFicha } from "../tablero-actions";
import { Dato, Segmentos, Tarjeta } from "./partes";
import { confirmarPasoLaboratorio, decidirPasoNoApto, descartarPasoLaboratorio, enviarPasoExamenes, guardarPasoClase, guardarPasoExamen, guardarPasoPrueba, guardarPasoReconocimiento } from "./actions";

type Correr = (fn: () => Promise<{ ok: boolean; error?: string; mensaje?: string }>, exito?: string) => void;
type Props = { vista: VistaInscripcion; ocupado: boolean; correr: Correr };

const campo = "h-10 w-full rounded-lg border border-[#E2E8F0] bg-white px-3 text-sm outline-none focus:border-[#4F46E5] disabled:bg-gray-50";
const etiqueta = "block text-sm font-medium text-gray-700";
const boton = "inline-flex h-10 items-center justify-center gap-2 rounded-lg px-4 text-sm font-semibold disabled:opacity-50";
const primario = `${boton} bg-[#4F46E5] text-white hover:bg-[#4338CA]`;
const secundario = `${boton} border border-[#E2E8F0] bg-white text-gray-700 hover:bg-gray-50`;
const peligro = `${boton} border border-red-200 bg-white text-red-700 hover:bg-red-50`;
const hoyBogota = () => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Bogota" }).format(new Date());

/** Lo que devuelve una acción, con el mensaje al aspirante en palabras. */
const conEnvio = async (p: Promise<{ ok: boolean; error?: string; envio?: string }>, exito: string) => {
  const r = await p;
  return r.ok ? { ok: true, mensaje: r.envio ? `${exito} ${textoEnvio(r.envio)}` : exito } : r;
};

function Aviso({ tono, children }: { tono: "info" | "espera" | "bien" | "mal"; children: React.ReactNode }) {
  const estilo = {
    info: "bg-sky-50 text-sky-900",
    espera: "border border-amber-200 bg-amber-50 text-amber-900",
    bien: "bg-emerald-50 text-emerald-900",
    mal: "border border-red-200 bg-red-50 text-red-900",
  }[tono];
  return <div className={`rounded-lg px-3 py-2 text-sm ${estilo}`}>{children}</div>;
}

function Opciones<T extends string>({ valor, onChange, opciones }: { valor: T | null; onChange: (v: T) => void; opciones: readonly (readonly [T, string])[] }) {
  return (
    <div className="flex flex-wrap gap-2">
      {opciones.map(([v, t]) => (
        <button
          key={v}
          type="button"
          onClick={() => onChange(v)}
          className={`rounded-lg border px-3 py-1.5 text-sm ${valor === v ? "border-[#4F46E5] bg-[#EEF2FF] font-semibold text-[#3730A3]" : "border-[#E2E8F0] text-gray-700 hover:bg-gray-50"}`}
        >
          {t}
        </button>
      ))}
    </div>
  );
}

const SI_NO = [
  ["si", "Bien"],
  ["no", "Mal"],
  ["sin_tomar", "No se tomó"],
] as const;
const RESULTADO_PRUEBA: Record<string, string> = { aprobo: "aprobó (pasa a exámenes)", escuela: "va a escuela", no_continua: "no continúa" };
const RESULTADO_EXAMEN: Record<string, string> = { apto: "apto", no_apto: "no apto", aplazado: "aplazado", desistio: "desistió", pendiente: "sin resultado" };

// ── 5. Prueba de manejo ─────────────────────────────────────────────────────

export function PasoPrueba({ vista, ocupado, correr }: Props) {
  const d = vista.despues;
  const [ruta, setRuta] = useState<(typeof SI_NO)[number][0] | null>(null);
  const [motor, setMotor] = useState<(typeof SI_NO)[number][0] | null>(null);
  const [resultado, setResultado] = useState<"aprobo" | "escuela" | "no_continua" | null>(null);
  const [clases, setClases] = useState("");
  const [obs, setObs] = useState("");
  const [clase, setClase] = useState<"sigue" | "listo" | "no_continua" | null>(null);
  const [elegir, setElegir] = useState(false);
  const [fecha, setFecha] = useState(d?.plan?.fecha ?? "");
  const [hora, setHora] = useState(d?.plan?.hora ?? "06:30");
  const [lab, setLab] = useState(d?.plan?.laboratorioFechaElegida ?? d?.plan?.laboratorioId ?? "");

  const titulo = <h2 className="text-base font-semibold text-gray-900">5. Prueba de manejo</h2>;
  if (!d) return <div className="space-y-3">{titulo}<Aviso tono="espera">Todavía no: primero la cita a la prueba de manejo (paso 4).</Aviso></div>;
  const siNo = (v: string | null) => (v ? (SI_NO.find(([x]) => x === v)?.[1] ?? v) : "No se registró");
  const resumen = d.prueba && (
    <Tarjeta titulo="Lo registrado de la prueba de manejo" cuando={fechaEnTexto(d.prueba.fecha)} tono={d.prueba.resultado === "no_continua" ? "mal" : d.prueba.resultado === "escuela" ? "espera" : "bien"}>
      <dl className="grid gap-3 sm:grid-cols-2">
        <Dato etiqueta="Resultado" ancho>
          <span className="text-lg first-letter:uppercase">{RESULTADO_PRUEBA[d.prueba.resultado] ?? d.prueba.resultado}</span>
        </Dato>
        <Dato etiqueta="Prueba de ruta escrita">{siNo(d.prueba.rutaEscrita)}</Dato>
        <Dato etiqueta="Partes del motor">{siNo(d.prueba.partesMotor)}</Dato>
        {d.prueba.observacion && (
          <Dato etiqueta="Observación" ancho>
            <span className="font-normal">{d.prueba.observacion}</span>
          </Dato>
        )}
        {d.clase && (
          <Dato etiqueta={`Última clase de escuela (${fechaEnTexto(d.clase.fecha)})`} ancho>
            {d.clase.resultado === "listo" ? "Listo para exámenes" : d.clase.resultado === "sigue" ? "Sigue en escuela" : "No continúa"}
            {d.clase.observacion ? <span className="font-normal"> · {d.clase.observacion}</span> : null}
          </Dato>
        )}
      </dl>
    </Tarjeta>
  );

  // Guardó «aprobó» o «listo»: falta «Listo para exámenes» (cita la fase 1 y envía el mensaje).
  if (d.pendienteExamenes) {
    const plan = d.plan;
    const labActual = plan?.laboratorios.find((l) => l.id === lab);
    return (
      <div className="space-y-3">
        {titulo}
        {resumen}
        <h3 className="text-sm font-semibold text-gray-900">Listo para exámenes</h3>
        {plan?.fase1Apta ? (
          <Aviso tono="info">
            El laboratorio ya respondió <b>apto</b> en la fase 1. Al confirmar no se le cita otra vez: sigue a la <b>fase 2</b> con su cita y su mensaje.
          </Aviso>
        ) : plan && !elegir ? (
          <Aviso tono="info">
            Se le citará el <b>{fechaEnTexto(plan.fecha)}</b> a las <b>{horaEnTexto(plan.hora)}</b> en <b>{plan.laboratorio ?? "el laboratorio"}</b>
            {plan.direccion ? ` (${plan.direccion})` : ""}, con el mensaje (la carta del banco) y la orden al laboratorio.
          </Aviso>
        ) : null}
        {plan && !plan.fase1Apta && !elegir && plan.laboratorios.length > 0 && (
          <button type="button" className={secundario} onClick={() => setElegir(true)}>
            Elegir otra fecha, hora o laboratorio
          </button>
        )}
        {plan && !plan.fase1Apta && elegir && (
          <div className="grid gap-3 rounded-lg border border-[#E2E8F0] p-3 sm:grid-cols-3">
            <label className={etiqueta}>
              Fecha
              <input type="date" className={`${campo} mt-1`} min={plan.ahora.fecha} value={fecha} onChange={(e) => setFecha(e.target.value)} />
            </label>
            <label className={etiqueta}>
              Hora
              <input type="time" className={`${campo} mt-1`} value={hora} onChange={(e) => setHora(e.target.value)} />
            </label>
            <label className={etiqueta}>
              Laboratorio
              <select className={`${campo} mt-1`} value={lab} onChange={(e) => setLab(e.target.value)}>
                {plan.laboratorios.map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.nombre}
                  </option>
                ))}
              </select>
            </label>
            <p className="text-xs text-gray-500 sm:col-span-3">
              {labActual?.direccion ? `${labActual.nombre}: ${labActual.direccion}. ` : ""}Con fecha elegida, la orden le sale al laboratorio enseguida.{" "}
              <button type="button" className="font-medium text-[#4F46E5]" onClick={() => setElegir(false)}>
                Usar la fecha propuesta
              </button>
            </p>
          </div>
        )}
        <button
          type="button"
          className={primario}
          disabled={ocupado}
          onClick={() =>
            correr(() => conEnvio(enviarPasoExamenes(vista.id, elegir && !plan?.fase1Apta ? { fecha, hora, laboratorioId: lab } : null), "Enviado a exámenes."))
          }
        >
          Confirmar y enviar a exámenes
        </button>
      </div>
    );
  }

  if (vista.estado === "en_escuela") {
    return (
      <div className="space-y-3">
        {titulo}
        {resumen}
        <Aviso tono="info">
          Está en escuela{d.clase ? `; última clase (${fechaEnTexto(d.clase.fecha)}): ${d.clase.resultado === "listo" ? "listo para exámenes" : d.clase.resultado === "sigue" ? "sigue" : "no continúa"}` : ""}. Registre la clase como
          lo haría el profesor.
        </Aviso>
        <Opciones
          valor={clase}
          onChange={setClase}
          opciones={[
            ["sigue", "Sigue en escuela"],
            ["listo", "Listo para exámenes"],
            ["no_continua", "No continúa"],
          ]}
        />
        <input className={campo} value={obs} onChange={(e) => setObs(e.target.value)} placeholder={clase === "no_continua" ? "Por qué no continúa (obligatorio)" : "Observación (opcional)"} />
        <button type="button" className={primario} disabled={ocupado || !clase} onClick={() => clase && correr(() => guardarPasoClase(vista.id, { resultado: clase, observacion: obs || null }), "Clase guardada.")}>
          Guardar la clase
        </button>
      </div>
    );
  }

  const llegoAntes = d.respuestasLaboratorio.some((r) => r.estado === "pendiente" && (r.fase ?? 1) === 1);
  const delLaboratorio = llegoAntes && (
    <div className="space-y-1">
      <p className="text-xs text-amber-800">El laboratorio respondió antes de la prueba: se puede confirmar ya (queda la fase 1 apta y, al aprobar la prueba, sigue a la fase 2).</p>
      <RespuestasLaboratorio vista={vista} ocupado={ocupado} correr={correr} fase={1} puedeConfirmar />
    </div>
  );
  const puedeRegistrar = vista.estado === "prueba_manejo" || (vista.estado === "citado" && !!vista.cita);
  if (!puedeRegistrar) {
    return (
      <div className="space-y-3">
        {titulo}
        {resumen ?? <Aviso tono="espera">Todavía no: primero la cita a la prueba de manejo (paso 4).</Aviso>}
      </div>
    );
  }
  return (
    <div className="space-y-4">
      {titulo}
      {delLaboratorio}
      {vista.cita && (
        <Aviso tono="info">
          Citado el {fechaEnTexto(vista.cita.fecha)} a las {horaEnTexto(vista.cita.hora)}. Lo normal es que lo registre el profesor ese día; aquí queda igual (marca la llegada).
        </Aviso>
      )}
      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <p className={`${etiqueta} mb-1`}>Prueba de ruta escrita</p>
          <Opciones valor={ruta} onChange={setRuta} opciones={SI_NO} />
        </div>
        <div>
          <p className={`${etiqueta} mb-1`}>Partes del motor</p>
          <Opciones valor={motor} onChange={setMotor} opciones={SI_NO} />
        </div>
      </div>
      <div>
        <p className={`${etiqueta} mb-1`}>Resultado</p>
        <Opciones
          valor={resultado}
          onChange={setResultado}
          opciones={[
            ["aprobo", "Pasa a exámenes"],
            ["escuela", "Va a escuela"],
            ["no_continua", "No continúa"],
          ]}
        />
      </div>
      {resultado === "escuela" && (
        <label className={etiqueta}>
          Clases sugeridas
          <input className={`${campo} mt-1 max-w-[10rem]`} inputMode="numeric" value={clases} onChange={(e) => setClases(e.target.value.replace(/\D/g, ""))} />
        </label>
      )}
      <input className={campo} value={obs} onChange={(e) => setObs(e.target.value)} placeholder={resultado === "no_continua" ? "Por qué no continúa (obligatorio)" : "Observación: cómo le fue (opcional)"} />
      <button
        type="button"
        className={primario}
        disabled={ocupado || !resultado}
        onClick={() =>
          resultado &&
          correr(
            () => guardarPasoPrueba(vista.id, { resultado, rutaEscrita: ruta, partesMotor: motor, clasesSugeridas: clases ? Number(clases) : null, observacion: obs || null }),
            resultado === "aprobo" ? "Prueba guardada: falta «Listo para exámenes»." : "Prueba guardada."
          )
        }
      >
        Guardar la prueba
      </button>
    </div>
  );
}

// ── Lo que llegó del laboratorio ────────────────────────────────────────────

const cuandoTexto = (iso: string) =>
  new Intl.DateTimeFormat("es-CO", { timeZone: "America/Bogota", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" }).format(new Date(iso));

/**
 * Lo que mandó el laboratorio para esta fase (GH, 4-dic-2026): lo que respondió apto aparece
 * arriba, con su texto y su archivo, para confirmarlo con un clic (si vino con la frase acordada
 * ya quedó registrado solo). También los archivos de la carpeta y las órdenes que se le enviaron.
 */
export function RespuestasLaboratorio({ vista, ocupado, correr, fase, puedeConfirmar }: Props & { fase: 1 | 2; puedeConfirmar: boolean }) {
  const d = vista.despues;
  if (!d) return null;
  const faseActual = vista.estado === "en_examenes_fase2" ? 2 : 1;
  const respuestas = d.respuestasLaboratorio.filter((r) => (r.fase ?? faseActual) === fase && r.estado !== "descartado");
  const pendientes = respuestas.filter((r) => r.estado === "pendiente");
  const archivos = d.archivosExamen.filter((a) => a.fase === fase);
  if (!respuestas.length && !archivos.length && !d.ordenes.length) {
    return <p className="rounded-lg border border-dashed border-[#CBD5E1] px-3 py-3 text-sm text-gray-500">Todavía no ha llegado nada del laboratorio para la fase {fase}. Cuando responda aparece aquí para confirmarlo.</p>;
  }
  const etiquetaResultado = (r: string | null) => (r ? RESULTADO_EXAMEN[r] ?? r.replace(/_/g, " ") : "no dice el resultado");
  return (
    <div className="space-y-2 rounded-lg border border-[#E2E8F0] p-3">
      <p className="flex items-center gap-2 text-sm font-semibold text-gray-900">
        <FlaskConical className="h-4 w-4 text-[#4F46E5]" /> Lo que llegó del laboratorio
      </p>
      {respuestas.length === 0 && <p className="text-sm text-gray-600">El laboratorio todavía no ha respondido la fase {fase}. Cuando responda aparece aquí para confirmarlo; si ya sabe el resultado, elija «Escribirlo a mano».</p>}
      {pendientes.map((r) => (
        <div key={r.id} className={`space-y-3 rounded-xl border p-4 text-sm ${r.resultado === "apto" ? "border-emerald-200 bg-emerald-50" : "border-amber-200 bg-amber-50"}`}>
          <div className="flex flex-wrap items-center gap-2">
            <p className="text-sm font-semibold text-gray-900">Respuesta del laboratorio por confirmar</p>
            <span className="text-xs text-gray-500">{cuandoTexto(r.cuando)}</span>
          </div>
          <dl className="grid gap-3 sm:grid-cols-2">
            <Dato etiqueta="Lo que leyó Gestivo">
              <span className={`text-lg first-letter:uppercase ${r.resultado === "apto" ? "text-emerald-800" : "text-amber-900"}`}>{etiquetaResultado(r.resultado)}</span>
            </Dato>
            <Dato etiqueta="Fase">
              {r.fase ?? fase}
              {r.sinAsignar ? <span className="font-normal"> · trae su cédula (sin asignar todavía)</span> : null}
            </Dato>
            {r.texto && (
              <Dato etiqueta="Mensaje del laboratorio" ancho>
                <span className="whitespace-pre-line text-sm font-normal">{r.texto}</span>
              </Dato>
            )}
            {r.archivo && (
              <Dato etiqueta="Archivo" ancho>
                <a href={r.archivo.url ?? undefined} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-sm font-medium text-[#4F46E5] underline">
                  <FileText className="h-4 w-4" /> {r.archivo.nombre}
                </a>
              </Dato>
            )}
          </dl>
          {puedeConfirmar ? (
            <div className="flex flex-wrap gap-2">
              {(r.resultado ? [r.resultado as "apto" | "no_apto" | "aplazado"] : (["apto", "no_apto", "aplazado"] as const)).map((res) => (
                <button
                  key={res}
                  type="button"
                  className={res === "apto" ? primario : secundario}
                  disabled={ocupado}
                  onClick={() => correr(() => conEnvio(confirmarPasoLaboratorio(vista.id, r.id, fase, res), `Fase ${fase}: ${RESULTADO_EXAMEN[res]} (lo que respondió el laboratorio).`))}
                >
                  Confirmar {RESULTADO_EXAMEN[res]}
                </button>
              ))}
              <button type="button" className={secundario} disabled={ocupado} onClick={() => correr(() => descartarPasoLaboratorio(r.id), "Descartado: no era de él.")}>
                No es de él
              </button>
            </div>
          ) : (
            <p className="text-xs">Se confirma con el aspirante en la fase {fase}.</p>
          )}
        </div>
      ))}
      {respuestas
        .filter((r) => r.estado === "confirmado")
        .map((r) => (
          <div key={r.id} className="text-sm text-gray-700">
            <CheckCircle2 className="mr-1 inline h-4 w-4 text-emerald-600" />
            {cuandoTexto(r.cuando)} · <b>{etiquetaResultado(r.resultado)}</b> · {r.porFrase ? "registrado solo (frase acordada)" : `confirmado${r.resueltoPor ? ` por ${r.resueltoPor}` : ""}`}
            {r.texto ? <span className="block whitespace-pre-line pl-5 text-xs text-gray-500">{r.texto}</span> : null}
            {r.archivo && (
              <a href={r.archivo.url ?? undefined} target="_blank" rel="noreferrer" className="ml-5 inline-flex items-center gap-1 text-xs font-medium text-[#4F46E5] underline">
                <FileText className="h-3.5 w-3.5" /> {r.archivo.nombre}
              </a>
            )}
          </div>
        ))}
      {archivos.length > 0 && (
        <div className="text-sm">
          <p className="text-xs font-medium text-gray-500">En la carpeta (exámenes fase {fase})</p>
          {archivos.map((a, i) => (
            <a key={`${a.nombre}-${i}`} href={a.url ?? undefined} target="_blank" rel="noreferrer" className="mr-3 inline-flex items-center gap-1 text-xs font-medium text-[#4F46E5] underline">
              <FileText className="h-3.5 w-3.5" /> {a.nombre}
            </a>
          ))}
        </div>
      )}
      {d.ordenes.length > 0 && (
        <p className="text-xs text-gray-500">
          Órdenes al laboratorio:{" "}
          {d.ordenes
            .map((o) => `${cuandoTexto(o.cuando)} por ${o.canal === "correo" ? "correo" : "WhatsApp"} (${o.resultado})`)
            .join(" · ")}
        </p>
      )}
    </div>
  );
}

// ── 6 y 7. Exámenes ─────────────────────────────────────────────────────────

export function PasoExamen({ vista, ocupado, correr, fase }: Props & { fase: 1 | 2 }) {
  const d = vista.despues;
  const [resultado, setResultado] = useState<"apto" | "no_apto" | "aplazado" | "desistio" | null>(null);
  const [obs, setObs] = useState("");
  const [causa, setCausa] = useState("");
  const [decision, setDecision] = useState("");
  // De dónde sale el resultado (5-dic-2026): lo que respondió el laboratorio o escribirlo a mano.
  const [modo, setModo] = useState<"laboratorio" | "manual">("laboratorio");
  const titulo = <h2 className="text-base font-semibold text-gray-900">{fase === 1 ? "6. Exámenes fase 1" : "7. Exámenes fase 2"}</h2>;
  const ex = d?.examenes.find((e) => e.fase === fase) ?? null;
  const cita = d?.citasExamen.filter((c) => c.tipo === (fase === 1 ? "examen_f1" : "examen_f2")).at(-1) ?? null;
  const pendiente = fase === 1 ? vista.estado === "en_examenes" : vista.estado === "en_examenes_fase2" && ex?.resultado !== "apto";
  const abierto = vista.estado !== "cierre" && vista.estado !== "contratado";
  const mostrarFormulario = pendiente && ex?.resultado !== "no_apto";
  const antes = fase === 1 ? "falta aprobar la prueba de manejo y «Listo para exámenes» (paso 5)" : "primero la fase 1 apta (paso 6)";

  return (
    <div className="space-y-3">
      {titulo}
      {(d?.laboratorio || cita) && (
        <Aviso tono="info">
          {d?.laboratorio ? `Laboratorio: ${d.laboratorio}. ` : ""}
          {cita ? `Cita el ${fechaEnTexto(cita.fecha)} a las ${horaEnTexto(cita.hora)} (${cita.estado}).` : "Sin cita en el laboratorio."}
          {fase === 1 ? " Lo normal es que el laboratorio responda en Candidatos › Laboratorios; aquí queda igual." : ""}
        </Aviso>
      )}
      {ex && (
        <Tarjeta
          titulo={`Resultado registrado de la fase ${fase}`}
          cuando={ex.fecha ? fechaEnTexto(ex.fecha) : null}
          tono={ex.resultado === "apto" ? "bien" : ex.resultado === "no_apto" || ex.resultado === "desistio" ? "mal" : "espera"}
        >
          <dl className="grid gap-3 sm:grid-cols-2">
            <Dato etiqueta="Resultado">
              <span className="text-lg first-letter:uppercase">{RESULTADO_EXAMEN[ex.resultado] ?? ex.resultado}</span>
            </Dato>
            <Dato etiqueta="Laboratorio">{d?.laboratorio ?? "Sin laboratorio"}</Dato>
            {ex.observacion && (
              <Dato etiqueta="Observación" ancho>
                <span className="font-normal">{ex.observacion}</span>
              </Dato>
            )}
          </dl>
        </Tarjeta>
      )}
      {mostrarFormulario && (
        <div className="space-y-1">
          <p className={etiqueta}>¿De dónde sale el resultado?</p>
          <Segmentos
            nombre="De dónde sale el resultado"
            valor={modo}
            onChange={setModo}
            opciones={[
              { id: "laboratorio", texto: "Lo que respondió el laboratorio" },
              { id: "manual", texto: "Escribirlo a mano" },
            ]}
          />
        </div>
      )}
      {(!mostrarFormulario || modo === "laboratorio") && (
        <RespuestasLaboratorio
          vista={vista}
          ocupado={ocupado}
          correr={correr}
          fase={fase}
          puedeConfirmar={abierto && ex?.resultado !== "apto" && ex?.resultado !== "no_apto" && (fase === 1 || vista.estado === "en_examenes_fase2")}
        />
      )}
      {ex?.resultado === "no_apto" && abierto && (
        <div className="space-y-2 rounded-lg border border-red-200 bg-red-50 p-3">
          <p className="text-sm font-medium text-red-900">Revisión manual del no apto: ¿sigue o no sigue?</p>
          <input className={campo} value={decision} onChange={(e) => setDecision(e.target.value)} placeholder="Qué se decidió y por qué (queda en el historial)" />
          <div className="flex flex-wrap gap-2">
            <button type="button" className={primario} disabled={ocupado || decision.trim().length < 5} onClick={() => correr(() => conEnvio(decidirPasoNoApto(vista.id, true, decision), "Sigue: el examen queda apto."))}>
              Sigue (queda apto)
            </button>
            <button type="button" className={peligro} disabled={ocupado || decision.trim().length < 5} onClick={() => correr(() => decidirPasoNoApto(vista.id, false, decision), "No sigue: proceso cerrado por exámenes.")}>
              No sigue (cerrar)
            </button>
          </div>
        </div>
      )}
      {!pendiente && !ex && <Aviso tono="espera">Todavía no: {antes}.</Aviso>}
      {mostrarFormulario && modo === "manual" && (
        <div className="space-y-3">
          <p className={etiqueta}>Resultado que dio el laboratorio</p>
          <Opciones
            valor={resultado}
            onChange={setResultado}
            opciones={[
              ["apto", "Apto"],
              ["no_apto", "No apto"],
              ["aplazado", "Aplazado"],
              ["desistio", "Desistió"],
            ]}
          />
          {resultado === "desistio" && (
            <select className={campo} value={causa} onChange={(e) => setCausa(e.target.value)}>
              <option value="">Por qué desistió…</option>
              {CAUSAS_DESISTIMIENTO.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          )}
          <input
            className={campo}
            value={obs}
            onChange={(e) => setObs(e.target.value)}
            placeholder={resultado === "no_apto" || resultado === "aplazado" ? "Qué dice el laboratorio (obligatorio)" : "Observación (opcional)"}
          />
          {resultado === "apto" && fase === 1 && <p className="text-xs text-gray-500">Apto: se le cita a la fase 2 en el mismo laboratorio y le sale el mensaje. Si la ficha ya tiene la fecha de la fase 2 y ese día pasó, no se le cita otra vez.</p>}
          {resultado === "apto" && fase === 2 && <p className="text-xs text-gray-500">Apto: pasa a reconocimiento de ruta.</p>}
          {resultado === "no_apto" && <p className="text-xs text-gray-500">No apto: no se cierra solo; queda para la revisión manual (sigue o no sigue).</p>}
          {resultado === "desistio" && <p className="text-xs text-gray-500">Desistió: se cierra el proceso con «Desistimiento».</p>}
          <button
            type="button"
            className={resultado === "desistio" ? peligro : primario}
            disabled={ocupado || !resultado || (resultado === "desistio" && !causa)}
            onClick={() => resultado && correr(() => conEnvio(guardarPasoExamen(vista.id, { fase, resultado, observacion: obs || null, causa: causa || null }), `Fase ${fase}: ${RESULTADO_EXAMEN[resultado]}.`))}
          >
            Guardar el resultado
          </button>
        </div>
      )}
    </div>
  );
}

// ── 8. Reconocimiento de ruta ───────────────────────────────────────────────

export function PasoReconocimiento({ vista, ocupado, correr }: Props) {
  const d = vista.despues;
  const [salidas, setSalidas] = useState<{ ruta: string; resultado: "aprendida" | "repetir" }[]>([{ ruta: "", resultado: "aprendida" }]);
  const [obs, setObs] = useState("");
  const [noSigue, setNoSigue] = useState(false);
  const [rutaNo, setRutaNo] = useState("");
  const [obsNo, setObsNo] = useState("");
  const puede = ["en_examenes_fase2", "reconocimiento_ruta", "listo_contratar"].includes(vista.estado);
  const rutas = d?.rutas ?? [];
  const cambiar = (i: number, c: Partial<(typeof salidas)[number]>) => setSalidas((s) => s.map((x, j) => (j === i ? { ...x, ...c } : x)));

  return (
    <div className="space-y-3">
      <h2 className="text-base font-semibold text-gray-900">8. Reconocimiento de ruta</h2>
      {d && d.salidas.length > 0 && (
        <Tarjeta titulo="Salidas registradas" origen={`${d.salidas.filter((x) => x.resultado === "aprendida").length} aprendidas`}>
          <div className="overflow-hidden rounded-lg border border-[#E2E8F0] bg-white">
            <table className="w-full text-sm">
              <thead className="bg-gray-50 text-left text-xs text-gray-500">
                <tr>
                  <th className="px-3 py-2">Ruta</th>
                  <th className="px-3 py-2">Resultado</th>
                  <th className="px-3 py-2">Día</th>
                  <th className="px-3 py-2">Observación</th>
                </tr>
              </thead>
              <tbody>
                {d.salidas.map((s, i) => (
                  <tr key={`${s.ruta}-${i}`} className="border-t border-[#F1F5F9]">
                    <td className="px-3 py-2 text-base font-semibold text-gray-900">{s.ruta}</td>
                    <td className={`px-3 py-2 font-medium ${s.resultado === "aprendida" ? "text-emerald-700" : s.resultado === "repetir" ? "text-amber-700" : "text-red-700"}`}>
                      <span className="inline-flex items-center gap-1">
                        {s.resultado === "aprendida" ? <CheckCircle2 className="h-4 w-4" /> : s.resultado === "repetir" ? <CircleDashed className="h-4 w-4" /> : <XCircle className="h-4 w-4" />}
                        {s.resultado === "aprendida" ? "Aprendida" : s.resultado === "repetir" ? "Debe repetirla" : "No continúa"}
                      </span>
                    </td>
                    <td className="px-3 py-2 text-gray-800">{fechaEnTexto(s.fecha)}</td>
                    <td className="px-3 py-2 text-gray-600">{s.observacion ?? "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Tarjeta>
      )}
      {!puede ? (
        <Aviso tono="espera">{d?.salidas.length ? "El reconocimiento ya no está pendiente." : "Todavía no: el reconocimiento de ruta empieza con la fase 2 de exámenes."}</Aviso>
      ) : (
        <>
          <Aviso tono="info">
            Lo normal es que lo cite y lo registre su encargado (<Link href="/reconocimiento" className="font-medium underline">Reconocimiento de ruta</Link>); aquí queda igual.
          </Aviso>
          {!noSigue ? (
            <div className="space-y-2">
              {salidas.map((s, i) => (
                <div key={i} className="flex flex-wrap items-center gap-2">
                  <select className={`${campo} max-w-xs`} value={s.ruta} onChange={(e) => cambiar(i, { ruta: e.target.value })}>
                    <option value="">Ruta…</option>
                    {rutas.map((r) => (
                      <option key={r} value={r}>
                        {r}
                      </option>
                    ))}
                  </select>
                  <Opciones
                    valor={s.resultado}
                    onChange={(v) => cambiar(i, { resultado: v })}
                    opciones={[
                      ["aprendida", "Aprendida"],
                      ["repetir", "Repetir"],
                    ]}
                  />
                  {salidas.length > 1 && (
                    <button type="button" className="text-gray-400 hover:text-red-600" aria-label="Quitar la ruta" onClick={() => setSalidas((x) => x.filter((_, j) => j !== i))}>
                      <Trash2 className="h-4 w-4" />
                    </button>
                  )}
                </div>
              ))}
              <button type="button" className="inline-flex items-center gap-1 text-sm font-medium text-[#4F46E5]" onClick={() => setSalidas((x) => [...x, { ruta: "", resultado: "aprendida" }])}>
                <Plus className="h-4 w-4" /> Otra ruta
              </button>
              <input className={campo} value={obs} onChange={(e) => setObs(e.target.value)} placeholder="Observación (opcional)" />
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  className={primario}
                  disabled={ocupado || salidas.some((s) => !s.ruta)}
                  onClick={() => correr(() => guardarPasoReconocimiento(vista.id, { salidas, observacion: obs || null }), "Reconocimiento guardado.")}
                >
                  Guardar las salidas
                </button>
                <button type="button" className={peligro} onClick={() => setNoSigue(true)}>
                  No continúa
                </button>
              </div>
            </div>
          ) : (
            <div className="space-y-2 rounded-lg border border-red-200 bg-red-50 p-3">
              <select className={campo} value={rutaNo} onChange={(e) => setRutaNo(e.target.value)}>
                <option value="">En qué ruta…</option>
                {rutas.map((r) => (
                  <option key={r} value={r}>
                    {r}
                  </option>
                ))}
              </select>
              <input className={campo} value={obsNo} onChange={(e) => setObsNo(e.target.value)} placeholder="Por qué no continúa (obligatorio)" />
              <div className="flex gap-2">
                <button
                  type="button"
                  className={peligro}
                  disabled={ocupado || !rutaNo || !obsNo.trim()}
                  onClick={() => correr(() => guardarPasoReconocimiento(vista.id, { salidas: [], noContinua: { ruta: rutaNo, observacion: obsNo } }), "Registrado: no continúa.")}
                >
                  Guardar «no continúa»
                </button>
                <button type="button" className={secundario} onClick={() => setNoSigue(false)}>
                  Cancelar
                </button>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}

// ── 9. Contratación ─────────────────────────────────────────────────────────

/** Abierta al entrar si falta algo ahí; después queda como la deje la persona (no se cierra sola al guardar). */
function Desplegable({ titulo, abierto, children }: { titulo: string; abierto: boolean; children: React.ReactNode }) {
  const [open, setOpen] = useState(abierto);
  return (
    <details open={open} onToggle={(e) => setOpen(e.currentTarget.open)} className="rounded-lg border border-[#E2E8F0] p-3">
      <summary className="cursor-pointer text-sm font-semibold text-gray-900">{titulo}</summary>
      <div className="mt-3">{children}</div>
    </details>
  );
}

/** Dónde se completa cada condición: un paso anterior del asistente, o aquí mismo (más abajo). */
function dondeSeCompleta(id: string, estado: string): { paso?: PasoInscripcion; texto: string } | null {
  if (id === "antecedentes") return { paso: "antecedentes", texto: "Ir al paso 3" };
  if (id === "examenes") return estado === "en_examenes" ? { paso: "examenes1", texto: "Ir al paso 6" } : { paso: "examenes2", texto: "Ir al paso 7" };
  if (id === "rutas") return { paso: "reconocimiento", texto: "Ir al paso 8" };
  if (id === "carpeta") return { texto: "Abajo: Carpeta" };
  if (id === "psicotecnica") return { texto: "Abajo: Psicotécnica" };
  if (id === "entrevista") return { texto: "Abajo: Entrevista" };
  if (id === "induccion") return { texto: "Abajo: Inducción" };
  if (id === "aprobacion") return { texto: "Abajo: visto bueno" };
  return null;
}

/**
 * Paso 9 (4-dic-2026, GH): todo lo que falta para contratar se completa aquí, con las mismas
 * secciones y permisos de la ficha: la carpeta (subir y validar documentos, referencias), la
 * psicotécnica, la entrevista y la inducción, el visto bueno y la contratación (o con excepción).
 * Lo de pasos anteriores (antecedentes, exámenes, rutas) lleva a su paso. Rechazarlo: «No se acepta».
 */
export function PasoContratacion({
  vista,
  ocupado,
  correr,
  irA,
  alCambiar,
}: Props & { irA: (paso: PasoInscripcion) => void; alCambiar: () => void }) {
  const d = vista.despues;
  // 11-dic-2026: la que ya tiene el proceso, si tiene (antes siempre hoy).
  const [fecha, setFecha] = useState(() => d?.fechaContrato || hoyBogota());
  // Las secciones de la ficha se vuelven a leer cuando cambia algo en otra de ellas.
  const [version, setVersion] = useState(0);
  const cambio = useCallback(() => {
    setVersion((n) => n + 1);
    alCambiar();
  }, [alCambiar]);
  const titulo = <h2 className="text-base font-semibold text-gray-900">9. Contratación</h2>;
  if (vista.estado === "contratado") {
    return (
      <div className="space-y-3">
        {titulo}
        <Aviso tono="bien">Contratado{d?.fechaContrato ? ` con ingreso el ${fechaEnTexto(d.fechaContrato)}` : ""}. El alta sigue en la ficha y en Recursos Humanos.</Aviso>
      </div>
    );
  }
  if (vista.estado === "cierre") return <div className="space-y-3">{titulo}<Aviso tono="mal">El proceso está cerrado.</Aviso></div>;
  const c = d?.contratacion ?? null;
  if (!c) return <div className="space-y-3">{titulo}<Aviso tono="espera">Todavía no: la contratación se revisa desde la fase 2 de exámenes y el reconocimiento de ruta.</Aviso></div>;
  const malFecha = validarFechaContrato(fecha, hoyBogota());

  // Sin condiciones (apagadas en Tiempos y reglas): contratar directo.
  if (!c.exigir) {
    return (
      <div className="space-y-3">
        {titulo}
        <Aviso tono="info">Las condiciones para contratar están apagadas (Selección › Tiempos y reglas): no se exige ninguna.</Aviso>
        <div className="flex flex-wrap items-end gap-3">
          <label className={etiqueta}>
            Fecha de ingreso
            <input type="date" className={`${campo} mt-1`} value={fecha} onChange={(e) => setFecha(e.target.value)} />
          </label>
          <button type="button" className={primario} disabled={ocupado || !!malFecha} onClick={() => correr(() => contratarFicha(vista.id, undefined, fecha), "Contratado.")}>
            Contratar
          </button>
        </div>
        {malFecha && <p className="text-sm text-red-700">{malFecha}</p>}
      </div>
    );
  }

  const falta = (id: string) => c.condiciones.some((x) => x.id === id && !x.cumple);
  return (
    <div className="space-y-4">
      {titulo}
      <div className="rounded-lg border border-[#E2E8F0] p-3">
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
          <p className="text-sm font-semibold text-gray-900">
            Para contratar {c.ok ? <span className="font-normal text-emerald-700">· cumple todo</span> : <span className="font-normal text-gray-500">· falta {c.faltan.length}</span>}
          </p>
          <button type="button" className={secundario} disabled={ocupado} onClick={() => correr(() => revisarListoDesdeFicha(vista.id), "Está listo para contratar.")}>
            Revisar ahora
          </button>
        </div>
        <ul className="space-y-1.5 text-sm">
          {c.condiciones.map((x) => {
            const donde = x.cumple ? null : dondeSeCompleta(x.id, vista.estado);
            return (
              <li key={x.id} className="flex flex-wrap items-start justify-between gap-2">
                <span className="flex items-start gap-2">
                  {x.cumple ? <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" /> : <XCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-600" />}
                  <span>
                    <span className="font-medium text-gray-900">{x.nombre}:</span> <span className="text-gray-600">{x.detalle}</span>
                  </span>
                </span>
                {donde &&
                  (donde.paso ? (
                    <button type="button" className="text-xs font-medium text-[#4F46E5] hover:underline" onClick={() => irA(donde.paso!)}>
                      {donde.texto}
                    </button>
                  ) : (
                    <span className="text-xs text-gray-400">{donde.texto}</span>
                  ))}
              </li>
            );
          })}
        </ul>
      </div>

      <Desplegable titulo="Carpeta: documentos y referencias" abierto={falta("carpeta")}>
        <SeccionCarpeta procesoId={vista.id} version={version} onCambio={cambio} />
      </Desplegable>

      <Desplegable titulo="Psicotécnica, entrevista e inducción" abierto={falta("psicotecnica") || falta("entrevista") || falta("induccion")}>
        <SeccionDiaContratacion procesoId={vista.id} abierto version={version} onCambio={cambio} />
      </Desplegable>

      <SeccionContratacion procesoId={vista.id} estado={vista.estado} version={version} sinLista onCambio={cambio} />
    </div>
  );
}
