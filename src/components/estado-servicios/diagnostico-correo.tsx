"use client";

/**
 * «Probar el correo» (30-nov-2026), en Selección › Tiempos y reglas, bajo el
 * estado de los servicios: revisa paso a paso dónde se rompe el correo de
 * salida (configuración, conexión, inicio de sesión, Brevo, dominio, bitácora)
 * y, si se pide, manda un correo real por el mismo camino que usa Gestivo.
 */
import { useEffect, useState, useTransition, type ReactNode } from "react";
import { CircleAlert, CircleCheck, CircleX, Mail, Send } from "lucide-react";
import { diagnosticoCorreoAccion, miCorreoAccion } from "@/app/(dashboard)/candidatos/estado-servicios-actions";
import type { DiagnosticoCorreo, NivelDiagnostico } from "@/lib/correo/diagnostico";
import { haceCuanto } from "./comun";

const ICONO: Record<NivelDiagnostico, ReactNode> = {
  ok: <CircleCheck className="mt-px h-3.5 w-3.5 shrink-0 text-emerald-600" />,
  aviso: <CircleAlert className="mt-px h-3.5 w-3.5 shrink-0 text-amber-600" />,
  error: <CircleX className="mt-px h-3.5 w-3.5 shrink-0 text-red-600" />,
  info: <span className="mt-px h-3.5 w-3.5 shrink-0" />,
};
const TEXTO: Record<NivelDiagnostico, string> = {
  ok: "text-text-secondary",
  aviso: "text-amber-800",
  error: "text-red-700",
  info: "text-text-tertiary",
};

export function DiagnosticoCorreoPanel() {
  const [para, setPara] = useState("");
  const [datos, setDatos] = useState<DiagnosticoCorreo | { error: string } | null>(null);
  const [ocupado, enTransicion] = useTransition();
  const [enviando, setEnviando] = useState(false);

  useEffect(() => {
    void miCorreoAccion().then((c) => setPara((p) => p || c || ""));
  }, []);

  const correr = (enviar: boolean) =>
    enTransicion(async () => {
      setEnviando(enviar);
      setDatos(await diagnosticoCorreoAccion(enviar ? para : undefined).catch((e: Error) => ({ error: e.message })));
    });

  const correoValido = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(para.trim());

  return (
    <div id="probar-correo" className="mt-3 scroll-mt-24 rounded-xl border border-border bg-white p-3">
      <div className="flex items-center gap-2">
        <Mail className="h-4 w-4 text-text-secondary" />
        <p className="text-sm font-medium text-text-primary">Probar el correo</p>
      </div>
      <p className="mt-0.5 text-xs text-text-tertiary">
        Revisa la configuración, la conexión, el inicio de sesión en el servidor, la página de estado de Brevo, el dominio del remitente y los últimos envíos. Con «Enviar
        prueba», además manda un correo real a la dirección que escriba.
      </p>
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <button
          type="button"
          disabled={ocupado}
          onClick={() => correr(false)}
          className="rounded-md border border-border px-2.5 py-1 text-xs font-medium text-text-secondary hover:bg-slate-50 disabled:opacity-50"
        >
          {ocupado && !enviando ? "Revisando…" : "Revisar sin enviar"}
        </button>
        <input
          type="email"
          value={para}
          onChange={(e) => setPara(e.target.value)}
          placeholder="correo@empresa.com"
          className="min-w-56 flex-1 rounded-md border border-border px-2 py-1 text-xs sm:max-w-72"
          aria-label="Correo para la prueba"
        />
        <button
          type="button"
          disabled={ocupado || !correoValido}
          onClick={() => correr(true)}
          className="inline-flex items-center gap-1 rounded-md bg-primary px-2.5 py-1 text-xs font-medium text-white hover:opacity-90 disabled:opacity-50"
        >
          <Send className="h-3.5 w-3.5" />
          {ocupado && enviando ? "Enviando…" : "Enviar prueba"}
        </button>
      </div>

      {datos && "error" in datos && <p className="mt-2 text-xs text-red-700">{datos.error}</p>}
      {datos && !("error" in datos) && (
        <div className="mt-3 space-y-2">
          <div
            className={`rounded-lg border px-3 py-2 text-xs ${datos.problemas.length ? "border-red-200 bg-red-50 text-red-800" : "border-emerald-200 bg-emerald-50 text-emerald-800"}`}
          >
            {datos.problemas.length ? (
              <>
                <p className="font-medium">
                  {datos.problemas.length === 1 ? "Hay un problema" : `Hay ${datos.problemas.length} problemas`}:
                </p>
                <ul className="mt-0.5 list-disc pl-4">
                  {datos.problemas.map((p) => (
                    <li key={p}>{p}</li>
                  ))}
                </ul>
              </>
            ) : (
              <p className="font-medium">Todo bien en lo que se puede revisar desde aquí.</p>
            )}
            <p className="mt-0.5 opacity-70">Revisado {haceCuanto(datos.at)}.</p>
          </div>
          <ul className="divide-y divide-border">
            {datos.pasos.map((p) => (
              <li key={p.id} className="py-1.5">
                <div className="flex items-start gap-1.5 text-xs font-medium text-text-primary">
                  {ICONO[p.nivel]}
                  {p.titulo}
                </div>
                <ul className="mt-0.5 space-y-0.5 pl-5">
                  {p.lineas.map((l, i) => (
                    <li key={i} className={`flex items-start gap-1.5 break-words text-xs ${TEXTO[l.nivel]}`}>
                      {l.nivel !== "info" && ICONO[l.nivel]}
                      <span className="min-w-0">{l.texto}</span>
                    </li>
                  ))}
                </ul>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
