"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { MessageCircle, Phone, RefreshCw } from "lucide-react";
import { RegistrarLlamada } from "@/components/seleccion/contacto-proceso";
import { estadoInfo } from "@/lib/contratacion/constants";
import { leerFicha } from "@/lib/lectura-ficha";
import { MOTIVO_LLAMADA, RESULTADO_LLAMADA, type MotivoLlamada } from "@/lib/seleccion/por-llamar";
import type { LlamadaVista } from "@/lib/seleccion/por-llamar-servidor";

const fechaHora = (iso: string) => new Intl.DateTimeFormat("es-CO", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit", timeZone: "America/Bogota" }).format(new Date(iso));

type Lista = { pendientes: LlamadaVista[]; hechas: LlamadaVista[] } | null;

export function PorLlamarClient({ inicial, puedeEditar }: { inicial: Lista; puedeEditar: boolean }) {
  const router = useRouter();
  const [lista, setLista] = useState(inicial);
  const [motivo, setMotivo] = useState<MotivoLlamada | "todos">("todos");
  const [leyendo, setLeyendo] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function releer() {
    setLeyendo(true);
    setError(null);
    try {
      setLista(await leerFicha("listaPorLlamar"));
    } catch (e) {
      setError(e instanceof Error ? e.message : "No se pudo leer la lista.");
    } finally {
      setLeyendo(false);
    }
  }

  if (!lista)
    return (
      <div className="rounded-xl border border-amber-200 bg-amber-50 p-6 text-sm text-amber-900">
        No se pudo leer la lista. Si acaba de publicarse, falta aplicar la migración 20261228231108.{" "}
        <button type="button" className="font-semibold underline" onClick={() => router.refresh()}>
          Reintentar
        </button>
      </div>
    );

  const cuantos = (m: MotivoLlamada) => lista.pendientes.filter((l) => l.motivo === m).length;
  const motivos = (Object.keys(MOTIVO_LLAMADA) as MotivoLlamada[]).filter((m) => cuantos(m) > 0);
  const elegido = motivo !== "todos" && !motivos.includes(motivo) ? "todos" : motivo;
  const visibles = lista.pendientes.filter((l) => elegido === "todos" || l.motivo === elegido);
  const chip = (activo: boolean) => `rounded-full px-3 py-1 text-sm font-medium ${activo ? "bg-[#4F46E5] text-white" : "bg-gray-100 text-gray-700 hover:bg-gray-200"}`;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className={chip(elegido === "todos")} aria-pressed={elegido === "todos"} onClick={() => setMotivo("todos")}>
          Todos ({lista.pendientes.length})
        </button>
        {motivos.map((m) => (
          <button key={m} type="button" className={chip(elegido === m)} aria-pressed={elegido === m} onClick={() => setMotivo(m)}>
            {MOTIVO_LLAMADA[m]} ({cuantos(m)})
          </button>
        ))}
        <button type="button" onClick={() => void releer()} disabled={leyendo} className="ml-auto inline-flex h-9 items-center gap-1.5 rounded-lg border border-[#E2E8F0] bg-white px-3 text-sm font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-50">
          <RefreshCw className={`h-4 w-4 ${leyendo ? "animate-spin" : ""}`} /> Actualizar
        </button>
      </div>
      {error && (
        <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">
          {error}
        </p>
      )}

      {visibles.length === 0 ? (
        <p className="rounded-xl border border-border bg-white p-10 text-center text-sm text-text-tertiary">No hay llamadas pendientes.</p>
      ) : (
        <ul className="divide-y divide-[#F1F5F9] rounded-xl border border-border bg-white">
          {visibles.map((l) => (
            <li key={l.id} className="space-y-2 px-4 py-3">
              <Persona l={l} />
              {l.dijo && <p className="text-sm text-gray-600">Escribió: «{l.dijo}»</p>}
              {l.intentos > 0 && l.ultimoIntentoAt && (
                <p className="text-sm text-gray-600">
                  {l.intentos === 1 ? "1 intento" : `${l.intentos} intentos`} sin respuesta; el último, {fechaHora(l.ultimoIntentoAt)}
                  {l.nota ? ` · ${l.nota}` : ""}
                </p>
              )}
              {puedeEditar && <RegistrarLlamada key={`${l.id}-${l.intentos}`} llamada={l} onListo={() => void releer()} />}
            </li>
          ))}
        </ul>
      )}

      {lista.hechas.length > 0 && (
        <details className="rounded-xl border border-border bg-white px-4 py-3">
          <summary className="cursor-pointer text-sm font-semibold text-gray-800">Llamadas registradas en los últimos 7 días ({lista.hechas.length})</summary>
          <ul className="mt-2 divide-y divide-[#F1F5F9]">
            {lista.hechas.map((l) => (
              <li key={l.id} className="py-2 text-sm text-gray-700">
                <span className="font-medium">{l.nombre}</span> · {l.resultado ? RESULTADO_LLAMADA[l.resultado] : ""}
                {l.nota ? ` · ${l.nota}` : ""}
                <span className="text-gray-500">
                  {" "}
                  · {l.cerradaAt ? fechaHora(l.cerradaAt) : ""}
                  {l.cerradaPor ? `, ${l.cerradaPor}` : ""}
                </span>
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}

function Persona({ l }: { l: LlamadaVista }) {
  const etapa = l.etapa ? estadoInfo(l.etapa) : null;
  return (
    <div className="flex flex-wrap items-start justify-between gap-2">
      <div className="min-w-0">
        <p className="font-medium text-gray-900">
          {l.cedula ? (
            <Link href={`/candidatos?q=${encodeURIComponent(l.cedula)}`} className="hover:underline">
              {l.nombre}
            </Link>
          ) : (
            l.nombre
          )}
          {etapa && <span className="ml-2 text-xs font-normal text-gray-500">{etapa.label}</span>}
        </p>
        <p className="text-sm text-gray-700">
          <strong>{MOTIVO_LLAMADA[l.motivo]}</strong>
          {l.detalle ? ` · ${l.detalle}` : ""}
          <span className="text-gray-500"> · desde {fechaHora(l.creadaAt)}</span>
        </p>
      </div>
      <div className="flex gap-2">
        {l.celular && (
          <a href={`tel:${l.celular}`} className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-emerald-600 px-3 text-sm font-medium text-white hover:bg-emerald-700">
            <Phone className="h-4 w-4" /> {l.celular}
          </a>
        )}
        {l.conversacionId && (
          <Link href={`/comunicaciones?c=${l.conversacionId}`} className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-[#E2E8F0] px-3 text-sm font-medium text-gray-700 hover:bg-gray-50">
            <MessageCircle className="h-4 w-4" /> Chat
          </Link>
        )}
      </div>
    </div>
  );
}
