"use client";

/**
 * «En qué va» (16-dic-2026, GH): el resumen de arriba de la ficha. Una frase con
 * lo que falta y de quién depende, para no tener que revisar las pestañas, un
 * botón para volver a leerlo y la ayuda «¿Qué significa cada etapa?».
 */
import { useEffect, useRef, useState } from "react";
import { CircleHelp, RefreshCw } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { PROCESO_ESTADOS, estadoInfo } from "@/lib/contratacion/constants";
import { leerFicha } from "@/lib/lectura-ficha";
import { AYUDA_ETAPAS, DE_QUIEN, type DeQuien } from "@/lib/seleccion/en-que-va";
import type { EnQueVaVista } from "@/lib/seleccion/en-que-va-servidor";
import { colores } from "@/lib/tema-color";

/** Ámbar: hay que hacer algo. Azul: va caminando. Gris: terminado. */
export const tonoDeQuien = (q: DeQuien) =>
  q === "nadie"
    ? { caja: "border-[#E2E8F0] bg-slate-50", chip: "bg-slate-200 text-slate-700" }
    : q === "gh"
      ? { caja: "border-amber-200 bg-amber-50", chip: "bg-amber-100 text-amber-900" }
      : { caja: "border-sky-200 bg-sky-50", chip: "bg-sky-100 text-sky-900" };
export const TONO_ANTECEDENTES = { bien: "bg-emerald-100 text-emerald-800", espera: "bg-slate-200 text-slate-700", revisar: "bg-red-100 text-red-800" } as const;

/** Que «1:00 p. m.» no se parta en dos renglones. */
export const juntas = (s: string) => s.replace(/ ([ap])\. m\./g, "\u00a0$1.\u00a0m.");
const hora = (d: Date) => d.toLocaleTimeString("es-CO", { timeZone: "America/Bogota", hour: "numeric", minute: "2-digit" });
function haceCuanto(desde: string): string {
  const dia = (d: Date) => Date.parse(d.toLocaleDateString("en-CA", { timeZone: "America/Bogota" }));
  const n = Math.round((dia(new Date()) - dia(new Date(desde))) / 86_400_000);
  return n <= 0 ? "en esta etapa desde hoy" : n === 1 ? "en esta etapa desde ayer" : `en esta etapa hace ${n} días`;
}

/** Si la ficha sigue abierta en otra pestaña del navegador, al volver se lee de nuevo pasado este rato. */
const VIEJO_MS = 60_000;

export function EnQueVaBanner({
  procesoId,
  estado,
  version,
  onActualizar,
  avisoEtapa,
  className = "",
}: {
  procesoId: string;
  /** La etapa que muestra la ficha: si ya cambió, se dice. */
  estado: string;
  /** Cambia para volver a leer (algo cambió en la ficha o llegó el proceso recargado). */
  version?: unknown;
  /** Lo demás de la ficha, para que el botón lo lea todo. */
  onActualizar?: () => void;
  /** Qué hacer si la etapa cambió con la ficha abierta (en la ventana, cerrarla y abrirla). */
  avisoEtapa?: string;
  className?: string;
}) {
  const [vista, setVista] = useState<{ de: string; v: EnQueVaVista; a: Date } | null>(null);
  const [fallo, setFallo] = useState(false);
  const [leyendo, setLeyendo] = useState(false);
  const [pedido, setPedido] = useState(0);
  const [ayuda, setAyuda] = useState(false);
  const leidoEn = useRef(0);

  useEffect(() => {
    let vivo = true;
    leerFicha("enQueVa", procesoId)
      .then((v) => {
        if (!vivo) return;
        leidoEn.current = Date.now();
        setVista(v ? { de: procesoId, v, a: new Date() } : null);
        setFallo(false);
      })
      .catch(() => vivo && setFallo(true))
      .finally(() => vivo && setLeyendo(false));
    return () => {
      vivo = false;
    };
  }, [procesoId, estado, version, pedido]);

  useEffect(() => {
    const alVolver = () => {
      if (document.visibilityState === "visible" && leidoEn.current && Date.now() - leidoEn.current > VIEJO_MS) setPedido((n) => n + 1);
    };
    document.addEventListener("visibilitychange", alVolver);
    return () => document.removeEventListener("visibilitychange", alVolver);
  }, []);

  const actual = vista?.de === procesoId ? vista : null;
  const v = actual?.v ?? null;
  const etapa = estadoInfo(v?.estado ?? estado);
  const t = v ? tonoDeQuien(v.deQuien) : { caja: "border-[#E2E8F0] bg-slate-50", chip: "" };
  const boton = "inline-flex items-center gap-1 rounded-lg border border-[#E2E8F0] bg-white px-2.5 py-1 text-xs font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-60";

  return (
    <section aria-label="En qué va el proceso" className={`rounded-lg border px-4 py-3 ${t.caja} ${className}`}>
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
        <div className="min-w-0 flex-1 basis-72">
          <div className="flex flex-wrap items-center gap-1.5 text-xs">
            {etapa && (
              <span className="rounded-full px-2 py-0.5 font-medium" style={colores({ backgroundColor: etapa.bg, color: etapa.color })}>
                Etapa: {etapa.label}
              </span>
            )}
            {v?.antecedentes && <span className={`rounded-full px-2 py-0.5 font-medium ${TONO_ANTECEDENTES[v.antecedentes.tono]}`}>{v.antecedentes.texto}</span>}
            {v && v.deQuien !== "nadie" && <span className={`rounded-full px-2 py-0.5 font-medium ${t.chip}`}>{DE_QUIEN[v.deQuien]}</span>}
          </div>
          <div aria-live="polite">
            {v ? (
              <>
                <p className="mt-1.5 text-base font-semibold text-gray-900">{juntas(v.titulo)}</p>
                <p className="mt-0.5 text-sm text-gray-700">{juntas(v.detalle)}</p>
              </>
            ) : (
              <p className="mt-1.5 text-sm text-gray-600">{fallo ? "No se pudo leer en qué va. Use «Actualizar» para intentarlo de nuevo." : "Leyendo en qué va…"}</p>
            )}
          </div>
          {v && v.estado !== estado && (
            <p className="mt-1 text-sm font-medium text-amber-900">
              La etapa cambió mientras la ficha estaba abierta.{avisoEtapa ? ` ${avisoEtapa}` : ""}
            </p>
          )}
          {v && fallo && <p className="mt-1 text-sm text-amber-900">No se pudo actualizar: esto es lo que había a las {hora(actual!.a)}</p>}
        </div>
        <div className="flex flex-col items-start gap-1 sm:items-end">
          <div className="flex flex-wrap gap-1.5">
            <button
              type="button"
              className={boton}
              disabled={leyendo}
              title="Vuelve a leer el proceso. No gasta consultas ni le escribe al aspirante."
              onClick={() => {
                setLeyendo(true);
                setPedido((n) => n + 1);
                onActualizar?.();
              }}
            >
              <RefreshCw className={`h-3.5 w-3.5 ${leyendo ? "animate-spin" : ""}`} /> Actualizar
            </button>
            <button type="button" className={boton} onClick={() => setAyuda(true)}>
              <CircleHelp className="h-3.5 w-3.5" /> ¿Qué significa cada etapa?
            </button>
          </div>
          {v && (
            <p className="text-xs text-gray-600">
              Leído a las {hora(actual!.a)}
              {v.desde && v.deQuien !== "nadie" ? ` · ${haceCuanto(v.desde)}` : ""}
            </p>
          )}
        </div>
      </div>

      <AyudaEtapas abierta={ayuda} onCambio={setAyuda} actual={v?.estado ?? estado} />
    </section>
  );
}

function AyudaEtapas({ abierta, onCambio, actual }: { abierta: boolean; onCambio: (v: boolean) => void; actual: string }) {
  return (
    <Dialog open={abierta} onOpenChange={onCambio}>
      <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>¿Qué significa cada etapa?</DialogTitle>
          <DialogDescription>La etapa dice por dónde va el proceso, no si tiene algo malo. Lo que falta en cada caso sale arriba de la ficha.</DialogDescription>
        </DialogHeader>
        <ul className="space-y-1.5">
          {PROCESO_ESTADOS.map((e) => {
            const aqui = e.value === actual;
            return (
              <li key={e.value} aria-current={aqui ? "step" : undefined} className={`rounded-lg border px-3 py-2 ${aqui ? "border-[#C7D2FE] bg-[#EEF2FF]" : "border-[#F1F5F9]"}`}>
                <p className="flex flex-wrap items-center gap-2">
                  <span className="rounded-full px-2 py-0.5 text-xs font-medium" style={colores({ backgroundColor: e.bg, color: e.color })}>
                    {e.label}
                  </span>
                  {aqui && <span className="text-xs font-semibold text-[#4338CA]">Va aquí</span>}
                </p>
                <p className="mt-1 text-sm text-gray-700">{AYUDA_ETAPAS[e.value].que}</p>
                <p className="text-sm text-gray-500">{AYUDA_ETAPAS[e.value].avanza}</p>
              </li>
            );
          })}
        </ul>
      </DialogContent>
    </Dialog>
  );
}
