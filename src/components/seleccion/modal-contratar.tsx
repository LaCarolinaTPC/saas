"use client";

/**
 * «Para contratar falta…» (3-dic-2026, pedido de GH, caso Freddy Zorro). Al guardar el
 * formulario con el estado «Contratado» sin cumplir las condiciones, en vez de un error en
 * rojo sale esta ventana: lo que falta, un botón por cada cosa para registrarla a mano en su
 * pestaña, el visto bueno ahí mismo (si tiene el permiso) y «Contratar con excepción» con la
 * justificación (si tiene ese permiso). Si con lo hecho ya cumple, «Contratar».
 */
import { useEffect, useState } from "react";
import { CheckCircle2, Circle, X } from "lucide-react";
import { leerFicha } from "@/lib/lectura-ficha";
import { aprobarContratacionFicha, type DatosEntrega3 } from "@/app/(dashboard)/candidatos/entrega3-actions";
import { FECHA_CONTRATO_DIAS_ADELANTE, FECHA_CONTRATO_DIAS_ATRAS, validarFechaContrato } from "@/lib/seleccion/contratacion";
import type { Pestana } from "./panel-seleccion";
import { botonPri, botonSec, campo } from "./seccion-entrega3";

const hoyBogota = () => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Bogota" }).format(new Date());
const enDiasDesdeHoy = (n: number) => {
  const d = new Date(`${hoyBogota()}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

/** Dónde se registra a mano cada condición. */
const DONDE: Record<string, { pestana: Pestana; texto: string }> = {
  antecedentes: { pestana: "croma", texto: "Revisar en Antecedentes" },
  examenes: { pestana: "citas", texto: "Registrar en Citas y profesor" },
  rutas: { pestana: "citas", texto: "Registrar en Citas y profesor" },
  carpeta: { pestana: "documentos", texto: "Validar en Carpeta" },
  psicotecnica: { pestana: "contratacion", texto: "Registrar en Día de contratación" },
  entrevista: { pestana: "contratacion", texto: "Registrar en Día de contratación" },
  induccion: { pestana: "contratacion", texto: "Registrar en Día de contratación" },
};

export function ModalContratar({
  procesoId,
  nombre,
  fechaInicial,
  onVolver,
  onIrA,
  onContratar,
}: {
  procesoId: string;
  nombre: string;
  /** La fecha de contratación del formulario, si tiene; si no, hoy. */
  fechaInicial: string | null;
  onVolver: () => void;
  /** Cierra la ventana y abre la pestaña donde se registra lo que falta. */
  onIrA: (pestana: Pestana) => void;
  /** Guarda lo demás del formulario y contrata. Devuelve el error, o null si quedó contratado. */
  onContratar: (justificacion: string | null, fecha: string) => Promise<string | null>;
}) {
  const [datos, setDatos] = useState<DatosEntrega3 | null>(null);
  const [version, setVersion] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const [fecha, setFecha] = useState(() => fechaInicial || hoyBogota());
  const [justificacion, setJustificacion] = useState("");
  // 11-dic-2026: sin fecha en el formulario, la de ingreso en GEMA si ya entró (si no, hoy).
  const deGema = datos?.fechaContrato?.origen === "gema" ? datos.fechaContrato.fecha : null;
  useEffect(() => {
    if (!fechaInicial && deGema) setFecha(deGema);
  }, [fechaInicial, deGema]);

  useEffect(() => {
    let vivo = true;
    leerFicha("datosEntrega3", procesoId)
      .then((d) => vivo && setDatos(d))
      .catch((e) => vivo && setError(e instanceof Error ? e.message : "No se pudieron leer las condiciones."));
    return () => {
      vivo = false;
    };
  }, [procesoId, version]);

  // Esc vuelve al formulario sin cerrarlo (el formulario también escucha Esc: aquí se detiene).
  useEffect(() => {
    const alTeclear = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.stopImmediatePropagation();
      onVolver();
    };
    window.addEventListener("keydown", alTeclear, true);
    return () => window.removeEventListener("keydown", alTeclear, true);
  }, [onVolver]);

  const c = datos?.condiciones;
  const malFecha = validarFechaContrato(fecha, hoyBogota());

  async function correr(fn: () => Promise<string | null>) {
    setOcupado(true);
    setError(null);
    try {
      const e = await fn();
      if (e) setError(e);
    } catch (e) {
      setError(e instanceof Error ? e.message : "No se pudo completar.");
    } finally {
      setOcupado(false);
    }
  }

  const darVistoBueno = () =>
    correr(async () => {
      const r = await aprobarContratacionFicha(procesoId, true);
      if (!r.ok) return r.error ?? "No se pudo dar el visto bueno.";
      setVersion((n) => n + 1);
      return null;
    });

  return (
    <div className="fixed inset-0 z-[60] flex items-start justify-center overflow-y-auto bg-black/50 p-3 sm:p-6" role="dialog" aria-modal="true" aria-labelledby="titulo-contratar">
      <div className="w-full max-w-xl rounded-xl bg-white shadow-xl">
        <div className="flex items-start justify-between gap-3 border-b border-[#F1F5F9] px-5 py-4">
          <div>
            <h3 id="titulo-contratar" className="text-base font-semibold text-gray-900">
              {c?.ok ? `${nombre} cumple todo para contratar` : `Para contratar a ${nombre} falta`}
            </h3>
            <p className="mt-0.5 text-xs text-gray-500">Puede registrarlo a mano en su pestaña{datos?.puede.excepcion ? " o contratarlo con excepción" : ""}. Lo demás que cambió en el formulario se guarda al contratar.</p>
          </div>
          <button type="button" onClick={onVolver} className="rounded-md p-1 text-gray-400 hover:bg-gray-100 hover:text-gray-600" aria-label="Volver al formulario">
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="space-y-4 px-5 py-4">
          {!c ? (
            <p className="text-sm text-gray-500">{error ?? "Revisando las condiciones…"}</p>
          ) : (
            <>
              <ul className="space-y-2 text-sm">
                {c.condiciones.map((x) => {
                  const donde = DONDE[x.id];
                  return (
                    <li key={x.id} className="flex items-start gap-2">
                      {x.cumple ? <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" /> : <Circle className="mt-0.5 h-4 w-4 shrink-0 text-amber-500" />}
                      <span className="min-w-0 flex-1">
                        <span className={x.cumple ? "text-gray-500" : "font-medium text-gray-900"}>{x.nombre}</span>
                        <span className="block text-xs text-gray-500">{x.detalle}</span>
                      </span>
                      {!x.cumple && donde && (
                        <button type="button" className={`${botonSec} shrink-0 !px-2 !py-1 text-xs`} onClick={() => onIrA(donde.pestana)}>
                          {donde.texto}
                        </button>
                      )}
                      {!x.cumple && x.id === "aprobacion" && datos.puede.aprobar && (
                        <button type="button" className={`${botonPri} shrink-0 !px-2 !py-1 text-xs`} disabled={ocupado} onClick={darVistoBueno}>
                          Dar el visto bueno
                        </button>
                      )}
                    </li>
                  );
                })}
              </ul>
              {!c.aprobadaAt && !datos.puede.aprobar && (
                <p className="text-xs text-gray-500">El visto bueno lo da quien tenga el permiso «dar el visto bueno para contratar».</p>
              )}

              {(c.ok || datos.puede.excepcion) && (
                <label className="flex flex-wrap items-center gap-2 text-sm text-gray-700">
                  Fecha de contratación
                  <input
                    type="date"
                    className="rounded-md border border-[#CBD5E1] bg-white px-2 py-1 text-sm"
                    value={fecha}
                    min={enDiasDesdeHoy(-FECHA_CONTRATO_DIAS_ATRAS)}
                    max={enDiasDesdeHoy(FECHA_CONTRATO_DIAS_ADELANTE)}
                    onChange={(e) => setFecha(e.target.value)}
                  />
                  {fecha && fecha !== hoyBogota() && <span className="text-xs text-gray-500">(no es hoy)</span>}
                  {fecha && malFecha && <span className="w-full text-xs text-red-600">{malFecha}</span>}
                </label>
              )}

              {c.ok ? (
                <p className="rounded-md bg-emerald-50 px-3 py-2 text-sm text-emerald-800">Ya cumple todo: puede contratarlo.</p>
              ) : datos.puede.excepcion ? (
                <div className="space-y-2 rounded-lg border border-amber-200 bg-amber-50 p-3">
                  <p className="text-sm font-medium text-amber-900">Contratar con excepción</p>
                  <p className="text-xs text-amber-800">Falta: {c.faltan.join("; ")}. La justificación queda en el historial del proceso.</p>
                  <textarea
                    className={campo}
                    rows={3}
                    maxLength={1000}
                    value={justificacion}
                    onChange={(e) => setJustificacion(e.target.value)}
                    placeholder="Por qué se contrata sin cumplir todo (al menos una frase)"
                  />
                  {justificacion.trim().length < 15 && <p className="text-xs text-amber-800">Escriba al menos una frase (15 caracteres) para habilitar «Contratar con excepción».</p>}
                </div>
              ) : (
                <p className="rounded-md bg-gray-50 px-3 py-2 text-sm text-gray-700">
                  No tienes el permiso «contratar con excepción»: podrás contratarlo cuando cumpla todo. Si hay que contratarlo antes, pídeselo a quien tenga ese permiso.
                </p>
              )}
              {error && <p className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
            </>
          )}
        </div>

        <div className="flex flex-wrap justify-end gap-2 border-t border-[#F1F5F9] px-5 py-3">
          <button type="button" className={botonSec} onClick={onVolver}>
            Volver al formulario
          </button>
          {c?.ok && (
            <button
              type="button"
              className="rounded-md bg-emerald-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-emerald-700 disabled:opacity-50"
              disabled={ocupado || !!malFecha}
              onClick={() => correr(() => onContratar(null, fecha))}
            >
              {ocupado ? "Contratando…" : "Contratar"}
            </button>
          )}
          {c && !c.ok && datos?.puede.excepcion && (
            <button
              type="button"
              className={botonPri}
              disabled={ocupado || !!malFecha || justificacion.trim().length < 15}
              onClick={() => correr(() => onContratar(justificacion.trim(), fecha))}
            >
              {ocupado ? "Contratando…" : "Contratar con excepción"}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
