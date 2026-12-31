"use client";

import { useEffect, useState } from "react";
import dynamic from "next/dynamic";
import { Loader2, MapPinned } from "lucide-react";
import { toast } from "sonner";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import type { DeQuien, PracticaVista, RecorridoVista } from "@/lib/ruta/practicas-servidor";
import { MESES_RECORRIDO } from "@/lib/ruta/practica-reglas";
import { decodificarRecorrido, type PuntoRecorrido } from "@/lib/ruta/recorrido";
import { practicasAccion, recorridoAccion } from "./acciones";

const VisorRecorrido = dynamic(() => import("./visor-recorrido"), { ssr: false, loading: () => <div className="h-[60vh] animate-pulse rounded-lg bg-[#E2E8F0]" /> });

const km = (m: number) => (m / 1000).toLocaleString("es-CO", { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const fecha = (iso: string) => new Date(iso).toLocaleString("es-CO", { timeZone: "America/Bogota", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });
const hora = (iso: string) => new Date(iso).toLocaleTimeString("es-CO", { timeZone: "America/Bogota", hour: "numeric", minute: "2-digit" });
const duracion = (p: PracticaVista) => {
  const min = Math.round((Date.parse(p.fin) - Date.parse(p.inicio)) / 60_000);
  return min >= 60 ? `${Math.floor(min / 60)} h ${min % 60} min` : `${min} min`;
};
const tiempo = (n: number) => (n === 0 ? "a tiempo" : `${Math.abs(n)} min ${n > 0 ? "tarde" : "adelantado"}`);

/** Reconocimiento monta la ficha dos veces (celular y pantalla ancha): las dos comparten la consulta. */
const pidiendo = new Map<string, ReturnType<typeof practicasAccion>>();
function pedir(clave: string) {
  let p = pidiendo.get(clave);
  if (!p) {
    p = practicasAccion(JSON.parse(clave) as DeQuien).finally(() => pidiendo.delete(clave));
    pidiendo.set(clave, p);
  }
  return p;
}

/**
 * Las prácticas de una persona con la tableta. Solo informan: registrar la
 * ruta como aprendida es decisión del coordinador. Sin prácticas no ocupa
 * sitio, salvo que se diga qué poner en `vacio`.
 */
export function Practicas({ de, vacio }: { de: DeQuien; vacio?: string }) {
  const clave = JSON.stringify(de);
  const [estado, setEstado] = useState<{ de: string; practicas: PracticaVista[]; error: string | null } | null>(null);
  const [abriendo, setAbriendo] = useState<string | null>(null);
  const [visto, setVisto] = useState<{ practica: PracticaVista; puntos: PuntoRecorrido[]; ruta: RecorridoVista["ruta"] } | null>(null);

  useEffect(() => {
    let sigue = true;
    pedir(clave)
      .then((r) => sigue && setEstado({ de: clave, practicas: r.success ? r.data : [], error: r.success ? null : r.error }))
      .catch((e: Error) => sigue && setEstado({ de: clave, practicas: [], error: e.message }));
    return () => {
      sigue = false;
    };
  }, [clave]);

  const ver = async (practica: PracticaVista) => {
    setAbriendo(practica.id);
    try {
      const r = await recorridoAccion(practica.id);
      if (!r.success) throw new Error(r.error);
      const archivo = await fetch(r.data.url);
      if (!archivo.ok) throw new Error("No se pudo bajar el recorrido.");
      setVisto({ practica, puntos: await decodificarRecorrido(new Uint8Array(await archivo.arrayBuffer())), ruta: r.data.ruta });
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    } finally {
      setAbriendo(null);
    }
  };

  const datos = estado?.de === clave ? estado : null;
  if (datos?.error) return <p className="text-sm text-red-700">No se pudieron leer las prácticas: {datos.error}</p>;
  if (!datos?.practicas.length) return vacio ? <p className="text-sm text-gray-600">{datos ? vacio : "Buscando las prácticas…"}</p> : null;

  return (
    <div>
      <p className="mb-1 text-sm font-medium text-gray-700">Prácticas con la tableta</p>
      <ul className="divide-y divide-[#F1F5F9] rounded-lg border border-[#F1F5F9]">
        {datos.practicas.map((p) => (
          <li key={p.id} className="px-3 py-2 text-sm text-gray-700">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <div className="min-w-0 flex-1 basis-56">
                <p className="font-medium text-gray-900">{p.ruta}</p>
                <p className="text-xs text-gray-500">
                  {fecha(p.inicio)} · {p.modo === "calle" ? "En la calle" : "Estudiando"} · {duracion(p)}
                  {p.distanciaM != null && ` · ${km(p.distanciaM)} km`}
                </p>
              </div>
              <span className={p.termino ? "text-emerald-700" : "text-amber-700"}>{p.termino ? "Completa" : `Llegó al ${p.porcentaje} %`}</span>
              {p.tieneRecorrido && (
                <button type="button" disabled={abriendo != null} onClick={() => void ver(p)} className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-[#E2E8F0] bg-white px-2.5 text-sm font-medium text-gray-700 hover:bg-[#F8FAFC] disabled:opacity-50">
                  {abriendo === p.id ? <Loader2 className="h-4 w-4 animate-spin" /> : <MapPinned className="h-4 w-4" />} Ver recorrido
                </button>
              )}
              {p.recorridoBorrado && <span className="text-xs text-gray-500">El recorrido se borró a los {MESES_RECORRIDO} meses</span>}
            </div>
            {p.modo === "calle" && (
              <details className="mt-1">
                <summary className="cursor-pointer text-xs text-gray-600">
                  {p.salidas.length ? `Se salió ${p.salidas.length} ${p.salidas.length === 1 ? "vez" : "veces"}` : "No se salió de la ruta"} · {p.puntos.filter((x) => !x.saltado).length} marcaciones
                </summary>
                <Detalle p={p} />
              </details>
            )}
          </li>
        ))}
      </ul>

      <Dialog open={visto != null} onOpenChange={(o) => !o && setVisto(null)}>
        <DialogContent className="max-h-[95vh] overflow-y-auto sm:max-w-5xl">
          {visto && (
            <>
              <DialogHeader>
                <DialogTitle>{visto.practica.ruta}</DialogTitle>
                <DialogDescription>
                  {fecha(visto.practica.inicio)} · {duracion(visto.practica)}
                  {visto.practica.equipo && ` · Equipo ${visto.practica.equipo}`}
                </DialogDescription>
              </DialogHeader>
              <VisorRecorrido puntos={visto.puntos} ruta={visto.ruta} practica={visto.practica} />
            </>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}

function Detalle({ p }: { p: PracticaVista }) {
  const ganado = new Map(p.tramos.map((t) => [t.hasta, t.ganadoMin]));
  return (
    <div className="mt-2 space-y-2 text-xs">
      {p.puntos.length > 0 && (
        <div className="overflow-x-auto">
          <table className="w-full">
            <thead className="text-gray-500">
              <tr>
                {["Marcación", "Hora", "Minuto", "Llegó", "En el tramo"].map((t) => <th key={t} className="py-1 pr-3 text-left font-medium">{t}</th>)}
              </tr>
            </thead>
            <tbody>
              {p.puntos.map((x) => {
                const g = ganado.get(x.nombre);
                return (
                  <tr key={x.orden}>
                    <td className="py-0.5 pr-3">{x.nombre}</td>
                    <td className="whitespace-nowrap py-0.5 pr-3">{x.hora ? hora(x.hora) : "—"}</td>
                    <td className="py-0.5 pr-3">{x.programado ?? "—"}</td>
                    <td className="whitespace-nowrap py-0.5 pr-3">{x.saltado ? <span className="text-red-700">quedó atrás</span> : x.diferencia == null ? "marcado" : tiempo(x.diferencia)}</td>
                    <td className="whitespace-nowrap py-0.5">{g == null ? "—" : g === 0 ? "igual" : `${g > 0 ? "perdió" : "ganó"} ${Math.abs(g)} min`}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {p.salidas.length > 0 && (
        <p>
          Se salió en{" "}
          {p.salidas.map((s) => `km ${km(s.avanceM)} (${hora(s.hora)}${s.vuelveM == null ? ", no volvió" : s.vuelveM - s.avanceM > 100 ? `, volvió en el ${km(s.vuelveM)}` : ""})`).join("; ")}.
        </p>
      )}
      <p className="text-gray-500">
        {p.hora && `Despacho de las ${p.hora}. `}
        {p.llovia != null && (p.llovia ? "Llovía. " : "No llovía. ")}
        Practicó con la versión {p.version} de la ruta.
      </p>
    </div>
  );
}
