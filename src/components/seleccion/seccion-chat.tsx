"use client";

/**
 * El chat de WhatsApp del candidato dentro de su ficha (30-nov-2026), de solo
 * lectura. Cuando el proceso termina, el chat se cierra y sale de la bandeja
 * de Comunicaciones: el historial sigue aquí. Para escribirle, el enlace lo
 * abre en Comunicaciones.
 */
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { ExternalLink, FileText, MessageCircle } from "lucide-react";
import { chatDeProceso, type ChatDeProceso } from "@/lib/contratacion/actions";

const NOMBRE_MEDIO: Record<string, string> = { image: "Foto", audio: "Audio", video: "Video", document: "Documento", sticker: "Sticker" };
const hora = (iso: string) => (iso ? new Date(iso).toLocaleTimeString("es-CO", { timeZone: "America/Bogota", hour: "numeric", minute: "2-digit" }) : "");
const dia = (iso: string) =>
  iso ? new Date(iso).toLocaleDateString("es-CO", { timeZone: "America/Bogota", weekday: "short", day: "numeric", month: "short", year: "numeric" }) : "";

export function SeccionChat({ procesoId, version = 0 }: { procesoId: string; version?: number }) {
  const [chat, setChat] = useState<ChatDeProceso | null | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);
  const fin = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let vivo = true;
    chatDeProceso(procesoId)
      .then((c) => {
        if (vivo) setChat(c);
      })
      .catch((e: Error) => {
        if (vivo) setError(e.message);
      });
    return () => {
      vivo = false;
    };
  }, [procesoId, version]);
  useEffect(() => {
    fin.current?.scrollIntoView({ block: "nearest" });
  }, [chat]);

  if (error) return <p className="text-sm text-red-700">{error}</p>;
  if (chat === undefined) return <p className="text-sm text-gray-400">Cargando el chat…</p>;
  if (!chat) return <p className="text-sm text-gray-500">Este candidato no tiene un chat de WhatsApp enlazado.</p>;

  // El separador de día va cuando cambia la fecha respecto al mensaje anterior.
  const conDia = chat.mensajes.map((m, i) => ({ m, dia: dia(m.fecha), nuevoDia: i === 0 || dia(m.fecha) !== dia(chat.mensajes[i - 1].fecha) }));
  return (
    <section>
      <div className="mb-2 flex flex-wrap items-center gap-2">
        <h4 className="flex items-center gap-1.5 text-sm font-semibold text-gray-900">
          <MessageCircle className="h-4 w-4" /> Chat de WhatsApp
        </h4>
        <span className={`rounded-full px-2 py-0.5 text-[10px] font-medium ${chat.cerrada ? "bg-slate-100 text-slate-600" : "bg-emerald-50 text-emerald-700"}`}>
          {chat.cerrada ? "Cerrado" : "Abierto"}
        </span>
        <span className="text-xs text-gray-400">{chat.mensajes.length} mensajes</span>
        <Link href={`/comunicaciones?c=${chat.conversacionId}`} className="ml-auto inline-flex items-center gap-1 text-xs font-medium text-[#4F46E5] hover:underline">
          Abrir en Comunicaciones <ExternalLink className="h-3 w-3" />
        </Link>
      </div>
      {chat.cerrada && (
        <p className="mb-2 text-xs text-gray-500">
          El chat está cerrado y no sale en la bandeja de Comunicaciones. Se reabre solo si la persona escribe o si alguien le escribe.
        </p>
      )}
      <div className="max-h-[32rem] space-y-1.5 overflow-y-auto rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-3">
        {chat.mensajes.length === 0 && <p className="text-center text-xs text-gray-400">Sin mensajes.</p>}
        {conDia.map(({ m, dia: d, nuevoDia }) => (
          <div key={m.id}>
            {nuevoDia && <p className="my-2 text-center text-[10px] font-medium uppercase tracking-wide text-gray-400">{d}</p>}
            <div className={`flex ${m.entrante ? "justify-start" : "justify-end"}`}>
              <div className={`max-w-[85%] rounded-xl px-3 py-1.5 text-xs ${m.entrante ? "bg-white text-gray-800 shadow-sm" : "bg-[#DCF8C6] text-gray-900"}`}>
                {m.tipo && (
                  <p className="mb-0.5 flex items-center gap-1 font-medium text-gray-600">
                    <FileText className="h-3 w-3" />
                    {m.url ? (
                      <a href={m.url} target="_blank" rel="noreferrer" className="text-[#4F46E5] hover:underline">
                        {m.archivo ?? NOMBRE_MEDIO[m.tipo] ?? "Archivo"}
                      </a>
                    ) : (
                      <span>{m.archivo ?? `${NOMBRE_MEDIO[m.tipo] ?? "Archivo"} (sin copia)`}</span>
                    )}
                  </p>
                )}
                {m.transcripcion && <p className="mb-0.5 italic text-gray-600">«{m.transcripcion}»</p>}
                {m.texto && <p className="whitespace-pre-wrap break-words">{m.texto}</p>}
                <p className="mt-0.5 text-right text-[10px] text-gray-400">
                  {m.autor ? `${m.autor} · ` : ""}
                  {hora(m.fecha)}
                </p>
              </div>
            </div>
          </div>
        ))}
        <div ref={fin} />
      </div>
    </section>
  );
}
