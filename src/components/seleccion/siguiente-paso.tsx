"use client";

/**
 * «Siguiente paso» de la ficha, antes de citar (GH, 7-dic-2026): revisaban los
 * antecedentes a mano, quedaban limpios y la ficha seguía en «Antecedentes» sin
 * decir qué seguía. Dice qué falta o, con todo listo, ofrece preguntarle si
 * puede venir a la prueba de manejo. A quien trabajó antes en la empresa no se
 * le pregunta solo: aquí se decide si sigue.
 */
import { useEffect, useState } from "react";
import { ArrowRight, CalendarClock } from "lucide-react";
import type { SiguientePasoCita } from "@/app/(dashboard)/candidatos/agenda-actions";
import { confirmar } from "@/components/ui/confirmar";
import { updateProcesoEstado } from "@/lib/contratacion/actions";
import { leerFicha } from "@/lib/lectura-ficha";
import { marcarGuardado } from "@/lib/guardado-reciente";
import { CITAR_PRUEBA } from "./acciones-prueba";
import { CITAR_REAL } from "./acciones-reales";
import { CitarDialog } from "./citar-dialog";
import { EstadoPregunta } from "./estado-pregunta";
import { ETIQUETA_MENSAJE, avisarPrueba, textoCitado } from "./profesor-tipos";

const CAUSA_REINTEGRO = "No aprobado reintegro";

export function SiguientePaso({
  proceso, puedeEditar, modo, version, onCambio, onCerrado,
}: {
  proceso: { id: string; nombre: string; estado: string };
  puedeEditar: boolean;
  modo: "real" | "prueba";
  /** Cambia para volver a leer (una revisión manual, un cambio en tiempo real). */
  version: number;
  onCambio: () => void;
  onCerrado: (causa: string) => void;
}) {
  const [paso, setPaso] = useState<SiguientePasoCita | null>(null);
  const [fallo, setFallo] = useState(false);
  const [citando, setCitando] = useState(false);
  const [cerrando, setCerrando] = useState(false);
  const [mensaje, setMensaje] = useState<string | null>(null);

  useEffect(() => {
    let vivo = true;
    leerFicha("siguientePasoCita", proceso.id)
      .then((r) => {
        if (!vivo) return;
        setPaso(r);
        setFallo(false);
      })
      .catch(() => vivo && setFallo(true));
    return () => {
      vivo = false;
    };
  }, [proceso.id, proceso.estado, version]);

  async function noSigue() {
    if (!(await confirmar(`¿Cerrar el proceso de ${proceso.nombre} con la causa «${CAUSA_REINTEGRO}»?`))) return;
    setCerrando(true);
    setMensaje(null);
    try {
      const r = await updateProcesoEstado(proceso.id, "cierre", CAUSA_REINTEGRO);
      if (!r.ok) return setMensaje(r.error);
      setPaso(null);
      onCerrado(CAUSA_REINTEGRO);
    } catch (e) {
      setMensaje(e instanceof Error ? e.message : "No se pudo cerrar.");
    } finally {
      setCerrando(false);
    }
  }

  if (!paso && fallo) return <p className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-800">No se pudo leer el siguiente paso. Recargue la página para intentarlo de nuevo.</p>;
  if (!paso) return mensaje ? <p className="rounded-lg bg-[#EEF2FF] px-3 py-2 text-sm text-[#4338CA]">{mensaje}</p> : null;
  const listo = paso.faltan.length === 0;
  const puedeSeguir = listo || Boolean(paso.reingreso);

  return (
    <section className={`rounded-lg border p-3 ${puedeSeguir ? "border-[#C7D2FE] bg-[#EEF2FF]" : "border-[#E2E8F0] bg-gray-50"}`} aria-label="Siguiente paso">
      <h4 className="flex items-center gap-1.5 text-sm font-semibold text-gray-900">
        <ArrowRight className="h-4 w-4 shrink-0 text-[#4F46E5]" /> Siguiente paso: cita a la prueba de manejo
      </h4>

      {!puedeSeguir ? (
        <>
          <p className="mt-1 text-sm text-gray-700">Todavía no se puede citar. Falta:</p>
          <ul className="mt-1 list-disc space-y-0.5 pl-5 text-sm text-gray-700">
            {paso.faltan.map((f) => (
              <li key={f}>{f}</li>
            ))}
          </ul>
        </>
      ) : paso.reingreso ? (
        <div className="mt-1 space-y-1 text-sm text-gray-700">
          <p>
            Lo demás está listo. <strong>Es un reingreso</strong>, por eso Gestivo no lo cita solo: decida si sigue.
          </p>
          <p>{paso.reingreso}</p>
        </div>
      ) : (
        !paso.pregunta && !paso.sinRespuesta.length && <p className="mt-1 text-sm text-gray-700">Todo lo anterior está listo. Falta preguntarle si puede venir: verá el mensaje antes de enviarlo.</p>
      )}
      {puedeSeguir && !paso.pregunta && paso.sinRespuesta.length > 0 && (
        <p className="mt-1 text-sm text-gray-700">
          Todavía no responde: <strong>{paso.sinRespuesta.join(", ")}</strong>. Gestivo la sigue consultando{paso.reingreso ? "." : " y, cuando responda, le pregunta solo si puede venir."} Si no quiere esperar, revísela a mano en la pestaña Antecedentes o siga ya desde aquí.
        </p>
      )}

      {paso.pregunta && (
        <div className="mt-2">
          <EstadoPregunta pregunta={paso.pregunta} />
        </div>
      )}

      {puedeSeguir &&
        (puedeEditar ? (
          <div className="mt-3 flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => setCitando(true)}
              disabled={cerrando}
              className={`inline-flex items-center gap-1.5 rounded-lg px-4 py-2 text-sm font-semibold disabled:opacity-50 ${
                paso.pregunta ? "border border-[#C7D2FE] bg-white text-[#4338CA] hover:bg-gray-50" : "bg-[#4F46E5] text-white hover:bg-[#4338CA]"
              }`}
            >
              <CalendarClock className="h-4 w-4" />
              {paso.reingreso ? "Sí sigue: aprobar y citar" : paso.pregunta ? "Cambiar la fecha o citar" : "Preguntarle si puede venir"}
            </button>
            {paso.reingreso && (
              <button
                type="button"
                onClick={noSigue}
                disabled={cerrando}
                className="rounded-lg border border-red-200 bg-white px-4 py-2 text-sm font-medium text-red-700 hover:bg-red-50 disabled:opacity-50"
              >
                {cerrando ? "Cerrando…" : "No sigue: cerrar"}
              </button>
            )}
          </div>
        ) : (
          <p className="mt-2 text-xs text-gray-600">Para citarlo hace falta el permiso de editar Candidatos: pídaselo al administrador o avísele a quien lo tenga.</p>
        ))}
      {mensaje && <p className="mt-2 text-sm text-gray-700">{mensaje}</p>}

      {citando && (
        <CitarDialog
          procesoId={proceso.id}
          nombre={proceso.nombre}
          acciones={modo === "prueba" ? CITAR_PRUEBA : CITAR_REAL}
          onClose={() => setCitando(false)}
          onHecho={(r, reprogramada) => {
            setCitando(false);
            setMensaje(textoCitado(r, reprogramada));
            if (modo === "prueba") {
              const clave = r.clave ?? (reprogramada ? "cita_reprogramada" : "citacion");
              avisarPrueba({ texto: r.texto, procesoId: proceso.id, etiqueta: ETIQUETA_MENSAJE[clave], clave });
            }
            marcarGuardado();
            onCambio();
          }}
        />
      )}
    </section>
  );
}
