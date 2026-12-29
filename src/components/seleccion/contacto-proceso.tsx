"use client";

/**
 * «Volver a contactar el…» y la llamada pendiente de un proceso (28-dic-2026).
 * Va en la ficha, en la ventana de edición y en «Inscribir a mano», también con
 * el proceso cerrado: es cuando más se usa.
 */
import { useEffect, useState, useTransition } from "react";
import { CalendarClock, PhoneCall } from "lucide-react";
import { guardarVolverAContactar, registrarLlamadaPendiente } from "@/app/(dashboard)/candidatos/por-llamar-actions";
import { leerFicha } from "@/lib/lectura-ficha";
import { fechaEnTexto } from "@/lib/seleccion/agenda";
import { MOTIVO_LLAMADA, RESULTADO_LLAMADA, type ResultadoLlamada } from "@/lib/seleccion/por-llamar";
import type { LlamadaVista } from "@/lib/seleccion/por-llamar-servidor";
import type { FechaVolver } from "@/lib/seleccion/volver-a-contactar-servidor";

const campo = "h-9 rounded-lg border border-[#E2E8F0] bg-white px-3 text-sm outline-none focus:border-[#4F46E5] disabled:opacity-60";
const primario = "h-9 rounded-lg bg-[#4F46E5] px-3 text-sm font-medium text-white hover:bg-[#4338CA] disabled:opacity-50";
const secundario = "h-9 rounded-lg border border-[#E2E8F0] bg-white px-3 text-sm font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-50";

/** Mañana en Bogotá: la primera fecha que se puede elegir. */
export const mananaBogota = () => new Date(Date.now() + 86_400_000).toLocaleDateString("en-CA", { timeZone: "America/Bogota" });

/** La ficha ya es un formulario: aquí no puede ir otro, y Enter en estos campos no debe guardar la ficha. */
const alEnter = (hacer: () => void) => (e: React.KeyboardEvent) => {
  if (e.key !== "Enter" || !(e.target instanceof HTMLInputElement)) return;
  e.preventDefault();
  hacer();
};

/** Registrar qué pasó con la llamada. Lo usan la ficha y Candidatos › Por llamar. */
export function RegistrarLlamada({ llamada, onListo }: { llamada: Pick<LlamadaVista, "id" | "procesoId" | "etapa">; onListo: () => void }) {
  const [resultado, setResultado] = useState<ResultadoLlamada | null>(null);
  const [nota, setNota] = useState("");
  const [volver, setVolver] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [ocupado, empezar] = useTransition();
  if (!resultado)
    return (
      <div className="flex flex-wrap gap-2">
        {(Object.keys(RESULTADO_LLAMADA) as ResultadoLlamada[]).map((r) => (
          <button key={r} type="button" className={secundario} onClick={() => setResultado(r)}>
            {RESULTADO_LLAMADA[r]}
          </button>
        ))}
      </div>
    );
  const guardar = () => {
    setError(null);
    empezar(async () => {
      const r = await registrarLlamadaPendiente(llamada.id, resultado, nota, volver || null).catch(() => ({ ok: false, error: "No se pudo guardar: revise la conexión." }));
      if (r.ok) onListo();
      else setError(r.error ?? "No se pudo guardar.");
    });
  };
  return (
    <div className="flex flex-wrap items-end gap-2" onKeyDown={alEnter(guardar)}>
      <label className="min-w-0 flex-1 basis-56 text-xs text-gray-600">
        {RESULTADO_LLAMADA[resultado]}: ¿qué se habló?
        <input autoFocus className={`${campo} mt-1 block w-full`} maxLength={500} value={nota} onChange={(e) => setNota(e.target.value)} placeholder="Opcional" />
      </label>
      {resultado === "contesto" && llamada.procesoId && llamada.etapa !== "contratado" && (
        <label className="text-xs text-gray-600">
          Volver a contactar el
          <input type="date" className={`${campo} mt-1 block`} min={mananaBogota()} value={volver} onChange={(e) => setVolver(e.target.value)} />
        </label>
      )}
      <button type="button" className={primario} disabled={ocupado} onClick={guardar}>
        {ocupado ? "Guardando…" : "Guardar"}
      </button>
      <button type="button" className={secundario} disabled={ocupado} onClick={() => setResultado(null)}>
        Cancelar
      </button>
      {error && (
        <p role="alert" className="basis-full text-sm text-red-700">
          {error}
        </p>
      )}
    </div>
  );
}

export function ContactoProceso({ procesoId, estado, puedeEditar, version, onCambio }: { procesoId: string; estado: string; puedeEditar: boolean; version?: unknown; onCambio?: () => void }) {
  const [datos, setDatos] = useState<{ de: string; volver: FechaVolver | null; llamada: LlamadaVista | null } | null>(null);
  const [pedido, setPedido] = useState(0);
  const [editando, setEditando] = useState(false);
  const [fecha, setFecha] = useState("");
  const [nota, setNota] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [ocupado, empezar] = useTransition();

  useEffect(() => {
    let vivo = true;
    leerFicha("contactoDeProceso", procesoId)
      .then((d) => vivo && setDatos({ de: procesoId, ...d }))
      // Es un complemento de la ficha: si no se puede leer, no se muestra.
      .catch(() => vivo && setDatos(null));
    return () => {
      vivo = false;
    };
  }, [procesoId, estado, version, pedido]);

  const actual = datos?.de === procesoId ? datos : null;
  // Sin la migración no viene la fecha: no se ofrece algo que no se puede guardar.
  if (!actual?.volver && !actual?.llamada) return null;
  const { volver, llamada } = actual;
  const listo = () => {
    setEditando(false);
    setError(null);
    setPedido((n) => n + 1);
    onCambio?.();
  };
  const guardar = (f: string | null) => {
    setError(null);
    empezar(async () => {
      const r = await guardarVolverAContactar(procesoId, f, nota).catch(() => ({ ok: false, error: "No se pudo guardar: revise la conexión." }));
      if (r.ok) listo();
      else setError(r.error ?? "No se pudo guardar.");
    });
  };
  const pendiente = !!volver?.fecha && !volver.atendidaAt;

  return (
    <div className="space-y-3">
      {llamada && (
        <section className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-3 text-sm text-amber-900">
          <p className="flex flex-wrap items-center gap-x-1.5 font-semibold">
            <PhoneCall className="h-4 w-4" /> Por llamar: {MOTIVO_LLAMADA[llamada.motivo].toLowerCase()}
            {llamada.intentos > 0 && <span className="font-normal">· {llamada.intentos === 1 ? "1 intento" : `${llamada.intentos} intentos`} sin respuesta</span>}
          </p>
          {llamada.detalle && <p className="mt-1">{llamada.detalle}</p>}
          {puedeEditar && (
            <div className="mt-2">
              <RegistrarLlamada llamada={llamada} onListo={listo} key={`${llamada.id}-${llamada.intentos}`} />
            </div>
          )}
        </section>
      )}
      {volver && estado !== "contratado" && (pendiente || editando || puedeEditar) && (
        <section className="rounded-lg border border-[#E2E8F0] px-3 py-2.5 text-sm">
          {editando ? (
            <div className="flex flex-wrap items-end gap-2" onKeyDown={alEnter(() => fecha && !ocupado && guardar(fecha))}>
              <label className="text-xs text-gray-600">
                Volver a contactar el
                <input type="date" autoFocus className={`${campo} mt-1 block`} min={mananaBogota()} value={fecha} onChange={(e) => setFecha(e.target.value)} />
              </label>
              <label className="min-w-0 flex-1 basis-56 text-xs text-gray-600">
                Nota
                <input className={`${campo} mt-1 block w-full`} maxLength={300} value={nota} onChange={(e) => setNota(e.target.value)} placeholder="Por ejemplo: termina su contrato en enero" />
              </label>
              <button type="button" className={primario} disabled={ocupado || !fecha} onClick={() => guardar(fecha)}>
                {ocupado ? "Guardando…" : "Guardar"}
              </button>
              <button type="button" className={secundario} disabled={ocupado} onClick={() => setEditando(false)}>
                Cancelar
              </button>
              <p className="basis-full text-xs text-gray-500">Ese día Gestivo le escribe por WhatsApp. Hasta entonces no le salen recordatorios ni se le propone cita.</p>
            </div>
          ) : (
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="flex items-center gap-1.5 text-gray-700">
                <CalendarClock className="h-4 w-4 shrink-0" />
                {pendiente ? (
                  <span>
                    <strong>Volver a contactar el {fechaEnTexto(volver.fecha!)}</strong>
                    {volver.nota ? ` · ${volver.nota}` : ""}
                  </span>
                ) : (
                  "¿Quedaron en hablar después?"
                )}
              </p>
              {puedeEditar && (
                <div className="flex gap-2">
                  <button
                    type="button"
                    className={secundario}
                    disabled={ocupado}
                    onClick={() => {
                      setFecha(pendiente ? volver.fecha! : "");
                      setNota(pendiente ? (volver.nota ?? "") : "");
                      setEditando(true);
                    }}
                  >
                    {pendiente ? "Cambiar" : "Volver a contactar el…"}
                  </button>
                  {pendiente && (
                    <button type="button" className={secundario} disabled={ocupado} onClick={() => guardar(null)}>
                      Quitar
                    </button>
                  )}
                </div>
              )}
            </div>
          )}
          {error && (
            <p role="alert" className="mt-2 text-red-700">
              {error}
            </p>
          )}
        </section>
      )}
    </div>
  );
}
