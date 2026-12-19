"use client";

import { useState, useTransition } from "react";
import { Loader2 } from "lucide-react";
import { guardarModo } from "@/lib/modo-mantenimiento/actions";
import { MAX_MENSAJE } from "@/lib/modo-mantenimiento/reglas";

/**
 * Prender y apagar el aviso de mantenimiento. Las horas que se escriben y se
 * muestran son de Bogotá. `desdeTexto` y `porTexto` llegan ya formateados.
 */
export default function ModoMantenimientoForm({
  activo: activoInicial,
  mensaje: mensajeInicial,
  hastaLocal: hastaInicial,
  estadoTexto,
  editable,
}: {
  activo: boolean;
  mensaje: string;
  hastaLocal: string;
  estadoTexto: string | null;
  editable: boolean;
}) {
  const [activo, setActivo] = useState(activoInicial);
  const [mensaje, setMensaje] = useState(mensajeInicial);
  const [hasta, setHasta] = useState(hastaInicial);
  const [pending, startTransition] = useTransition();
  const [resultado, setResultado] = useState<{ ok: boolean; texto: string } | null>(null);

  function guardar(nuevoActivo: boolean) {
    setResultado(null);
    startTransition(async () => {
      const r = await guardarModo({ activo: nuevoActivo, mensaje, hastaLocal: hasta });
      if (r.ok) {
        setActivo(nuevoActivo);
        setResultado({
          ok: true,
          texto: nuevoActivo ? "Aviso publicado: todos los usuarios lo ven arriba de la pantalla." : "Aviso quitado.",
        });
      } else setResultado({ ok: false, texto: r.error });
    });
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-3">
        <p className="text-sm text-gray-500">
          Muestra un aviso arriba de todas las pantallas y en el ingreso. No bloquea el uso de Gestivo.
        </p>
        <span
          className={`shrink-0 rounded-full px-2.5 py-0.5 text-xs font-semibold ${
            activo ? "bg-[#FEF3C7] text-[#92400E]" : "bg-[#F1F5F9] text-[#475569]"
          }`}
        >
          {activo ? "Activo" : "Apagado"}
        </span>
      </div>
      {estadoTexto && <p className="text-xs text-gray-500">{estadoTexto}</p>}

      {editable ? (
        <>
          <div className="space-y-1.5">
            <label htmlFor="mant-mensaje" className="text-sm font-medium text-gray-900">
              Mensaje
            </label>
            <textarea
              id="mant-mensaje"
              rows={3}
              maxLength={MAX_MENSAJE}
              value={mensaje}
              onChange={(e) => setMensaje(e.target.value)}
              className="w-full rounded-lg border border-[#E2E8F0] bg-white px-3 py-2 text-sm outline-none focus:border-[#4F46E5] focus:ring-2 focus:ring-[#4F46E5]/20"
            />
          </div>
          <div className="space-y-1.5">
            <label htmlFor="mant-hasta" className="text-sm font-medium text-gray-900">
              Regreso estimado <span className="font-normal text-gray-500">(hora de Colombia, opcional)</span>
            </label>
            <div className="flex items-center gap-2">
              <input
                id="mant-hasta"
                type="datetime-local"
                value={hasta}
                onChange={(e) => setHasta(e.target.value)}
                className="rounded-lg border border-[#E2E8F0] bg-white px-3 py-2 text-sm outline-none focus:border-[#4F46E5] focus:ring-2 focus:ring-[#4F46E5]/20"
              />
              {hasta && (
                <button type="button" onClick={() => setHasta("")} className="text-xs text-gray-500 hover:text-gray-900">
                  Quitar hora
                </button>
              )}
            </div>
            <p className="text-xs text-gray-500">
              Si la hora pasa y el aviso sigue activo, se deja de mostrar la hora pero el aviso sigue hasta que lo apagues.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {activo ? (
              <>
                <button
                  onClick={() => guardar(false)}
                  disabled={pending}
                  className="inline-flex items-center gap-2 rounded-lg bg-[#059669] px-4 py-2 text-sm font-medium text-white disabled:opacity-60"
                >
                  {pending && <Loader2 className="h-4 w-4 animate-spin" />}
                  Terminar mantenimiento
                </button>
                <button
                  onClick={() => guardar(true)}
                  disabled={pending}
                  className="rounded-lg border border-[#E2E8F0] px-4 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-60"
                >
                  Guardar cambios del aviso
                </button>
              </>
            ) : (
              <button
                onClick={() => guardar(true)}
                disabled={pending}
                className="inline-flex items-center gap-2 rounded-lg bg-[#D97706] px-4 py-2 text-sm font-medium text-white disabled:opacity-60"
              >
                {pending && <Loader2 className="h-4 w-4 animate-spin" />}
                Activar modo mantenimiento
              </button>
            )}
          </div>
          {resultado && (
            <p className={`text-sm ${resultado.ok ? "text-[#059669]" : "text-[#DC2626]"}`}>{resultado.texto}</p>
          )}
        </>
      ) : (
        <p className="text-sm text-gray-500">Solo el administrador puede activarlo.</p>
      )}
    </div>
  );
}
