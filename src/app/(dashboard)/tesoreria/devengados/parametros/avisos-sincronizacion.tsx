"use client";

import { useState, useTransition } from "react";
import { AlertTriangle, CheckCircle2, Loader2, Mail, Save, Send } from "lucide-react";
import { guardarCorreosSincronizacion, probarCorreosSincronizacion, type AvisosSincronizacion } from "@/lib/sincronizacion/actions";

/** A quién se le escribe cuando una sincronización falla o se atrasa. */
export function AvisosSincronizacionPanel({ datos }: { datos: AvisosSincronizacion }) {
  const [guardados, setGuardados] = useState((datos.correos ?? []).join(", "));
  const [texto, setTexto] = useState(guardados);
  const [msg, setMsg] = useState<{ ok: boolean; texto: string } | null>(null);
  const [accion, setAccion] = useState<"guardar" | "probar" | null>(null);
  const [pendiente, iniciar] = useTransition();
  const sinGuardar = texto.trim() !== guardados;
  const ilegible = datos.correos === null;

  function guardar() {
    setMsg(null);
    setAccion("guardar");
    iniciar(async () => {
      const r = await guardarCorreosSincronizacion(texto);
      if (r.ok && r.correos) {
        const limpio = r.correos.join(", ");
        setGuardados(limpio);
        setTexto(limpio);
      }
      setMsg(r);
    });
  }

  function probar() {
    setMsg(null);
    setAccion("probar");
    iniciar(async () => setMsg(await probarCorreosSincronizacion()));
  }

  return (
    <div className="mt-6 rounded-xl border border-[#E2E8F0] bg-white p-6">
      <div className="flex items-center gap-2">
        <Mail className="h-4 w-4 text-gray-400" />
        <h2 className="text-sm font-semibold text-gray-900">Avisos si falla una sincronización</h2>
      </div>
      <p className="mt-1 text-sm text-gray-500">
        Gestivo revisa cada hora y escribe a estos correos si alguna no corrió, se cortó, falló o dejó de traer datos.
        Avisa al detectarlo, una vez al día mientras siga y cuando se resuelve.
      </p>

      {!datos.sistemas ? (
        <p className="mt-3 text-sm text-gray-500">No se pudo revisar el estado en este momento.</p>
      ) : (
        <ul className="mt-3 divide-y divide-[#E2E8F0] rounded-lg border border-[#E2E8F0] text-sm">
          {datos.sistemas.map((s) => (
            <li key={s.id} className="grid gap-x-4 gap-y-1 px-3 py-2 sm:grid-cols-[14rem_1fr]">
              <span className="font-medium text-gray-700">{s.nombre}</span>
              {s.problemas.length === 0 ? (
                <span className="flex items-center gap-2 text-emerald-700">
                  <CheckCircle2 className="h-4 w-4 shrink-0" /> Al día
                </span>
              ) : (
                <div className="min-w-0 space-y-2">
                  {s.problemas.map((p) => (
                    <p key={p.clave} className="flex items-start gap-2 text-amber-800">
                      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                      <span className="min-w-0 break-words">
                        <span className="font-medium">{p.titulo}.</span> {p.queHacer}
                      </span>
                    </p>
                  ))}
                </div>
              )}
            </li>
          ))}
        </ul>
      )}

      {ilegible ? (
        <p className="mt-4 text-sm text-red-600">No se pudieron leer los correos guardados. Recargue la página.</p>
      ) : (
        <>
          <label htmlFor="correos-avisos-sync" className="mt-4 mb-1 block text-xs font-medium text-gray-600">
            Correos que reciben el aviso (uno o varios, separados por coma)
          </label>
          <textarea
            id="correos-avisos-sync"
            rows={2}
            value={texto}
            onChange={(e) => {
              setTexto(e.target.value);
              setMsg(null);
            }}
            disabled={!datos.puedeEditar || pendiente}
            placeholder="sistemas@empresa.com, tesoreria@empresa.com"
            className="w-full rounded-lg border border-[#E2E8F0] px-3 py-2 text-sm outline-none focus:border-[#4F46E5] disabled:bg-gray-50 disabled:text-gray-500"
          />
          {!guardados && <p className="mt-1 text-sm text-amber-700">Sin correos guardados no se avisa a nadie.</p>}

          {datos.puedeEditar ? (
            <div className="mt-3 flex flex-wrap items-center gap-3">
              <button
                type="button"
                onClick={guardar}
                disabled={pendiente || !sinGuardar}
                className="inline-flex items-center gap-2 rounded-lg bg-[#4F46E5] px-4 py-2 text-sm font-medium text-white disabled:opacity-40"
              >
                {pendiente && accion === "guardar" ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
                Guardar
              </button>
              <button
                type="button"
                onClick={probar}
                disabled={pendiente || sinGuardar || !guardados}
                className="inline-flex items-center gap-2 rounded-lg border border-[#E2E8F0] px-4 py-2 text-sm font-medium text-gray-700 disabled:opacity-40"
              >
                {pendiente && accion === "probar" ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
                Enviar prueba
              </button>
              {sinGuardar && <span className="text-sm text-gray-500">Guarde los cambios antes de enviar la prueba.</span>}
            </div>
          ) : (
            <p className="mt-3 text-sm text-amber-700">Para cambiar los correos necesita el permiso de editar Parámetros.</p>
          )}
        </>
      )}
      <p role="status" className={`mt-3 text-sm empty:hidden ${msg?.ok ? "text-emerald-700" : "text-red-600"}`}>
        {msg?.texto}
      </p>
    </div>
  );
}
