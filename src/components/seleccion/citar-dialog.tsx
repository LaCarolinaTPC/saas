"use client";

/**
 * Citar a la prueba de manejo (entrega 2, D1): propone la fecha y la hora
 * (saltando los días sin profesor), muestra el mensaje tal como saldría y, al
 * confirmar, lo envía de una vez. Si ya tiene una cita en pie, la reprograma.
 * Desde el 4-dic-2026, a quien todavía no está citado primero se le pregunta
 * si puede venir (la cita se guarda cuando dice que sí), salvo que la persona
 * marque que ya acordó la fecha con él. Si trabajó antes en la empresa, aquí
 * mismo se aprueba el reingreso (7-dic-2026). Si ya lo citaron por otro medio
 * (llamada, en persona), «Ya está citado» guarda la cita confirmada sin enviarle
 * nada, para seguir desde la ficha (10-dic-2026).
 */
import { useEffect, useRef, useState } from "react";
import { CalendarClock, Loader2, X } from "lucide-react";
import { fechaEnTexto, hhmm, horaDelDia, horaEnTexto } from "@/lib/seleccion/agenda";
import type { ResultadoAgenda, VistaCitacion } from "@/lib/seleccion/agenda-servidor";
import type { AccionesCitar, DatosCitar } from "./profesor-tipos";

const CANAL: Record<VistaCitacion["canal"], string> = {
  texto: "Sale ya por WhatsApp.",
  plantilla: "Sale ya por WhatsApp (plantilla aprobada).",
  prueba: "Candidato de prueba: aparece en el chat de prueba, no sale por WhatsApp.",
  no_sale: "No sale solo.",
};

export function CitarDialog({
  procesoId,
  nombre,
  acciones,
  onClose,
  onHecho,
}: {
  procesoId: string;
  nombre: string;
  acciones: AccionesCitar;
  onClose: () => void;
  onHecho: (r: ResultadoAgenda, reprogramada: boolean) => void;
}) {
  const [datos, setDatos] = useState<DatosCitar | null>(null);
  const [fecha, setFecha] = useState("");
  const [hora, setHora] = useState("");
  const [por, setPor] = useState<"aspirante" | "empresa">("aspirante");
  const [preguntar, setPreguntar] = useState(false);
  const [yaCitado, setYaCitado] = useState(false);
  const [vista, setVista] = useState<VistaCitacion | null>(null);
  // N4 (25-nov-2026): el texto se puede ajustar para este aspirante. null = el del catálogo.
  const [propio, setPropio] = useState<string | null>(null);
  const [apruebaReingreso, setApruebaReingreso] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);
  const pedido = useRef(0);

  useEffect(() => {
    let vivo = true;
    acciones
      .datos(procesoId)
      .then((d) => {
        if (!vivo) return;
        setDatos(d);
        setFecha(d.propuesta.fecha);
        setHora(d.propuesta.hora);
        setPreguntar(d.puedePreguntar === true);
        setVista(d.vista);
      })
      .catch((e: Error) => vivo && setError(e.message));
    return () => {
      vivo = false;
    };
  }, [acciones, procesoId]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && !enviando && onClose();
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [onClose, enviando]);

  const reprogramar = Boolean(datos?.vigente);
  // Las fases en orden (4-dic-2026): sin lo anterior listo no se cita por primera vez.
  // Si solo falta aprobar el reingreso, lo decide aquí quien lo cita.
  const reingreso = reprogramar ? null : (datos?.reingreso ?? null);
  const bloqueado = !reprogramar && !reingreso && (datos?.faltan?.length ?? 0) > 0;
  // Solo cuando sale como texto: la plantilla aprobada de Meta no se puede cambiar.
  const editable = vista?.canal === "texto" || vista?.canal === "prueba";

  function cambiar(f: string, h: string, quien: "aspirante" | "empresa" = por, pregunta: boolean = preguntar) {
    setFecha(f);
    setHora(h);
    setError(null);
    setPropio(null);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(f) || !/^\d{2}:\d{2}$/.test(h)) return;
    const n = ++pedido.current;
    acciones
      .vista(procesoId, { fecha: f, hora: h }, reprogramar, quien, pregunta)
      .then((v) => n === pedido.current && setVista(v))
      .catch(() => undefined);
  }

  /** Al cambiar el día, la hora pasa a la de ese día (sábado, o la que marcó el profesor). */
  function cambiarFecha(f: string) {
    const h = datos && /^\d{4}-\d{2}-\d{2}$/.test(f) ? horaDelDia(f, datos.ajustes, datos.excepciones) : null;
    cambiar(f, h ?? hora);
  }

  const excepcion = datos?.excepciones.find((e) => e.fecha === fecha) ?? null;
  const aviso =
    excepcion && !excepcion.disponible
      ? "Ese día el profesor no puede. Elige otro día."
      : excepcion?.hora && hhmm(excepcion.hora) !== hora
        ? `Ese día el profesor puede a las ${horaEnTexto(excepcion.hora)}.`
        : fecha && datos && horaDelDia(fecha, datos.ajustes, []) === null
          ? "Ese día es domingo o festivo."
          : null;

  async function confirmar() {
    if (!datos || enviando) return;
    setEnviando(true);
    setError(null);
    const cuando = { fecha, hora };
    const texto = editable && propio != null && propio.trim() !== (vista?.texto ?? "").trim() ? propio.trim() : null;
    if (texto != null && (texto.length < 10 || texto.length > 1500)) {
      setEnviando(false);
      return setError("El mensaje debe tener entre 10 y 1.500 caracteres.");
    }
    const r = await (datos.vigente ? acciones.reprogramar(datos.vigente.id, cuando, por, texto) : acciones.citar(procesoId, cuando, yaCitado ? null : texto, yaCitado ? false : preguntar, Boolean(reingreso) && apruebaReingreso, yaCitado)).catch((e: Error) => ({
      ok: false as const,
      error: e.message,
    }));
    setEnviando(false);
    if (!r.ok) return setError(r.error ?? "No se pudo citar.");
    onHecho(r, reprogramar);
  }

  return (
    <div className="fixed inset-0 z-[70] flex items-end justify-center bg-black/50 sm:items-center sm:p-4" onClick={() => !enviando && onClose()}>
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Citar a la prueba de manejo"
        onClick={(e) => e.stopPropagation()}
        className="max-h-[92dvh] w-full max-w-lg overflow-y-auto rounded-t-2xl bg-white p-5 shadow-xl sm:rounded-2xl"
      >
        <div className="mb-3 flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h3 className="flex items-center gap-2 text-base font-semibold text-gray-900">
              <CalendarClock className="h-5 w-5 shrink-0 text-[#4F46E5]" /> {reprogramar ? "Reprogramar la cita" : "Citar a la prueba de manejo"}
            </h3>
            <p className="truncate text-sm text-gray-500">{nombre}</p>
          </div>
          <button type="button" onClick={onClose} disabled={enviando} aria-label="Cerrar" className="rounded-lg p-2 text-gray-400 hover:bg-gray-100 hover:text-gray-600">
            <X className="h-5 w-5" />
          </button>
        </div>

        {!datos && !error ? (
          <p className="flex items-center gap-2 py-8 text-sm text-gray-500">
            <Loader2 className="h-4 w-4 animate-spin" /> Buscando la próxima fecha…
          </p>
        ) : (
          datos &&
          (bloqueado ? (
            <div className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
              <p className="font-semibold">Todavía no se puede citar: falta terminar la fase anterior.</p>
              <ul className="mt-2 list-disc space-y-1 pl-5">
                {datos.faltan!.map((f) => (
                  <li key={f}>{f}</li>
                ))}
              </ul>
              <p className="mt-2 text-amber-800">Complételo en la ficha o en Candidatos › Inscribir a mano, y vuelva a citar.</p>
            </div>
          ) : (
            <div className="space-y-4">
              {reingreso && (
                <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
                  <p className="font-semibold">Es un reingreso: decida si puede seguir</p>
                  <p className="mt-1">{reingreso}</p>
                  <label className="mt-2 flex cursor-pointer items-start gap-2 font-medium">
                    <input type="checkbox" checked={apruebaReingreso} onChange={(e) => setApruebaReingreso(e.target.checked)} className="mt-0.5 h-4 w-4 shrink-0 accent-[#4F46E5]" />
                    Apruebo el reingreso: puede seguir en el proceso (queda en el historial con su usuario)
                  </label>
                </div>
              )}
              {datos.vigente && (
                <p className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-800">
                  Ya está citado para el {fechaEnTexto(datos.vigente.fecha)} a las {horaEnTexto(datos.vigente.hora)}. Al guardar, esa cita se mueve.
                </p>
              )}
              <div className="grid grid-cols-2 gap-3">
                <label className="text-sm font-medium text-gray-700">
                  Día
                  <input
                    type="date"
                    value={fecha}
                    onChange={(e) => cambiarFecha(e.target.value)}
                    className="mt-1 h-12 w-full rounded-lg border border-[#E2E8F0] px-3 text-base outline-none focus:border-[#4F46E5]"
                  />
                </label>
                <label className="text-sm font-medium text-gray-700">
                  Hora
                  <input
                    type="time"
                    value={hora}
                    onChange={(e) => cambiar(fecha, e.target.value)}
                    className="mt-1 h-12 w-full rounded-lg border border-[#E2E8F0] px-3 text-base outline-none focus:border-[#4F46E5]"
                  />
                </label>
              </div>
              {fecha && hora && (
                <p className="text-sm text-gray-600">
                  {fechaEnTexto(fecha)} a las {horaEnTexto(hora)}
                </p>
              )}
              {aviso && <p className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-800">{aviso}</p>}

              {!datos.vigente && (
                <fieldset className="text-sm">
                  <legend className="mb-1 font-medium text-gray-700">¿Ya acordó la fecha con el aspirante?</legend>
                  {datos.preguntada && (
                    <p className="mb-2 rounded-lg bg-sky-50 px-3 py-2 text-sm text-sky-800">
                      {datos.preguntada.envio && !["enviado", "prueba"].includes(datos.preguntada.envio) ? (
                        <>
                          Se propuso el {fechaEnTexto(datos.preguntada.fecha)} a las {horaEnTexto(datos.preguntada.hora)}, pero la pregunta no salió (quedó como borrador en
                          Comunicaciones o no hay chat): todavía no se le ha escrito.
                        </>
                      ) : (
                        <>
                          Ya se le preguntó por el {fechaEnTexto(datos.preguntada.fecha)} a las {horaEnTexto(datos.preguntada.hora)}
                          {datos.preguntada.otraFecha
                            ? " y dijo que no puede."
                            : datos.preguntada.acepto
                              ? " y dijo que sí: ya tiene la citación. La cita se guarda cuando la confirme."
                              : " y todavía no responde."}
                        </>
                      )}
                    </p>
                  )}
                  <div className={`grid gap-2 ${datos.puedePreguntar ? "sm:grid-cols-3" : "grid-cols-2"}`}>
                    {(
                      [
                        ...(datos.puedePreguntar ? ([["preguntar", "Todavía no", "Le pregunta si puede venir. La cita se guarda cuando diga que sí."]] as const) : []),
                        ["citar", "Sí, ya la acordamos", "Guarda la cita y le envía la citación."],
                        ["registrar", "Ya está citado", "Lo citaron por otro medio (llamada, en persona): guarda la cita sin enviarle nada."],
                      ] as const
                    ).map(([v, t, nota]) => (
                      <button
                        key={v}
                        type="button"
                        onClick={() => {
                          setYaCitado(v === "registrar");
                          setPreguntar(v === "preguntar");
                          cambiar(fecha, hora, por, v === "preguntar");
                        }}
                        className={`rounded-lg border px-3 py-2 text-left ${(yaCitado ? "registrar" : preguntar ? "preguntar" : "citar") === v ? "border-[#4F46E5] bg-[#EEF2FF] text-[#4338CA]" : "border-[#E2E8F0] text-gray-700"}`}
                      >
                        <span className="block font-medium">{t}</span>
                        <span className="block text-xs opacity-80">{nota}</span>
                      </button>
                    ))}
                  </div>
                </fieldset>
              )}

              {datos.vigente && (
                <fieldset className="text-sm">
                  <legend className="mb-1 font-medium text-gray-700">¿Quién pidió moverla?</legend>
                  <div className="grid grid-cols-2 gap-2">
                    {(
                      [
                        ["aspirante", "El aspirante", "Cuenta como reprogramación"],
                        ["empresa", "La empresa", "No le cuenta al aspirante"],
                      ] as const
                    ).map(([v, t, nota]) => (
                      <button
                        key={v}
                        type="button"
                        onClick={() => {
                          setPor(v);
                          cambiar(fecha, hora, v);
                        }}
                        className={`rounded-lg border px-3 py-2 text-left ${por === v ? "border-[#4F46E5] bg-[#EEF2FF] text-[#4338CA]" : "border-[#E2E8F0] text-gray-700"}`}
                      >
                        <span className="block font-medium">{t}</span>
                        <span className="block text-xs opacity-80">{nota}</span>
                      </button>
                    ))}
                  </div>
                </fieldset>
              )}

              {yaCitado ? (
                <p className="rounded-lg bg-slate-50 px-3 py-2 text-sm text-gray-600">
                  No se le envía ningún mensaje. Queda citado para ese día en la agenda del profesor y el proceso pasa a «Citado».
                </p>
              ) : (
              <div>
                <p className="mb-1 text-sm font-medium text-gray-700">Mensaje para el aspirante</p>
                {editable ? (
                  <>
                    <textarea
                      aria-label="Mensaje para el aspirante"
                      rows={6}
                      maxLength={1500}
                      value={propio ?? vista?.texto ?? ""}
                      onChange={(e) => setPropio(e.target.value)}
                      className="w-full rounded-xl border border-[#E2E8F0] bg-white px-3 py-2 text-sm text-gray-900 outline-none focus:border-[#4F46E5]"
                    />
                    {propio != null && propio.trim() !== (vista?.texto ?? "").trim() && (
                      <p className="mt-1 flex flex-wrap items-center gap-2 text-xs text-amber-700">
                        Mensaje ajustado solo para este aspirante: revise que la fecha y la hora sean las de arriba.
                        <button type="button" onClick={() => setPropio(null)} className="font-medium text-[#4F46E5] hover:underline">
                          Volver al del catálogo
                        </button>
                      </p>
                    )}
                  </>
                ) : (
                  <div className="whitespace-pre-wrap break-words rounded-xl bg-[#EFEAE2] p-3">
                    <p className="rounded-xl rounded-bl-md bg-white px-3 py-2 text-sm text-gray-900 shadow-sm">{vista?.texto ?? "—"}</p>
                  </div>
                )}
                {vista && (
                  <p className={`mt-1 text-xs ${vista.canal === "no_sale" ? "font-medium text-amber-700" : "text-gray-500"}`}>
                    {CANAL[vista.canal]} {vista.aviso ?? ""}
                  </p>
                )}
              </div>
              )}
            </div>
          ))
        )}

        {error && <p className="mt-3 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}

        <div className="mt-5 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <button type="button" onClick={onClose} disabled={enviando} className="h-12 rounded-lg border border-[#E2E8F0] px-4 text-sm font-medium text-gray-700 hover:bg-gray-50">
            Cancelar
          </button>
          <button
            type="button"
            onClick={confirmar}
            title={reingreso && !apruebaReingreso ? "Primero marque «Apruebo el reingreso»" : undefined}
            disabled={!datos || bloqueado || (Boolean(reingreso) && !apruebaReingreso) || enviando || !fecha || !hora || (excepcion ? !excepcion.disponible : false)}
            className="flex h-12 items-center justify-center gap-2 rounded-lg bg-[#4F46E5] px-5 text-sm font-semibold text-white hover:bg-[#4338CA] disabled:opacity-50"
          >
            {enviando && <Loader2 className="h-4 w-4 animate-spin" />}
            {reprogramar
              ? "Mover la cita y avisar"
              : yaCitado
                ? "Guardar como citado"
                : preguntar
                ? vista?.canal === "no_sale"
                  ? "Dejar la pregunta como borrador"
                  : "Preguntarle si puede"
                : vista?.canal === "no_sale"
                  ? "Citar (sin enviar el mensaje)"
                  : "Citar y enviar"}
          </button>
        </div>
      </div>
    </div>
  );
}
