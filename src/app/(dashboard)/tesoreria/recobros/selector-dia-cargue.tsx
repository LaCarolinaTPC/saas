"use client";

import { useState } from "react";
import { CalendarDays, ChevronLeft, ChevronRight, Loader2 } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";

const DIAS_SEMANA = ["L", "M", "M", "J", "V", "S", "D"];
const fmtMes = new Intl.DateTimeFormat("es-CO", { month: "long", year: "numeric", timeZone: "UTC" });
const fmtDia = new Intl.DateTimeFormat("es-CO", { weekday: "short", day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

const aFecha = (iso: string) => new Date(`${iso}T00:00:00Z`);
const mesDe = (iso: string) => iso.slice(0, 7);
const nombreMes = (mes: string) => {
  const t = fmtMes.format(aFecha(`${mes}-01`));
  return t.charAt(0).toUpperCase() + t.slice(1);
};
const sumarMes = (mes: string, n: number) => {
  const d = aFecha(`${mes}-01`);
  d.setUTCMonth(d.getUTCMonth() + n);
  return d.toISOString().slice(0, 7);
};

/** Celdas del mes (lunes primero): `null` para los huecos antes del día 1. */
function celdasDelMes(mes: string): (string | null)[] {
  const primero = aFecha(`${mes}-01`);
  const hueco = (primero.getUTCDay() + 6) % 7;
  const ultimo = new Date(Date.UTC(primero.getUTCFullYear(), primero.getUTCMonth() + 1, 0)).getUTCDate();
  const out: (string | null)[] = Array(hueco).fill(null);
  for (let d = 1; d <= ultimo; d++) out.push(`${mes}-${String(d).padStart(2, "0")}`);
  return out;
}

/**
 * Calendario de «Ver viajes del día» en el cargue a otro viaje: solo se pueden
 * tocar los días sin cierre en GEMA (`dias`, que manda el servidor); los demás
 * salen apagados.
 */
export function SelectorDiaCargue({ dias, value, hoy, cargando, onChange }: {
  dias: string[] | null; value: string; hoy: string; cargando: boolean; onChange: (dia: string) => void;
}) {
  const [abierto, setAbierto] = useState(false);
  const [mes, setMes] = useState(mesDe(value));
  const abiertos = new Set(dias ?? []);
  const primero = dias?.length ? [...dias].sort()[0] : value;
  const puedeAtras = mes > mesDe(primero);
  const puedeAdelante = mes < mesDe(hoy);

  return (
    <Popover open={abierto} onOpenChange={(o) => { setAbierto(o); if (o) setMes(mesDe(value)); }}>
      <PopoverTrigger
        disabled={cargando}
        className="inline-flex w-full items-center justify-between gap-2 rounded-lg border border-[#E2E8F0] bg-white px-2.5 py-1.5 text-left text-sm text-gray-800 hover:bg-[#F8FAFC] disabled:opacity-60"
      >
        <span>{value === hoy ? `Hoy · ${fmtDia.format(aFecha(value))}` : fmtDia.format(aFecha(value))}</span>
        {cargando ? <Loader2 className="h-4 w-4 animate-spin text-gray-400" /> : <CalendarDays className="h-4 w-4 text-gray-500" />}
      </PopoverTrigger>
      <PopoverContent align="start" className="w-64 bg-white">
        <div className="flex items-center justify-between">
          <button type="button" onClick={() => setMes(sumarMes(mes, -1))} disabled={!puedeAtras} aria-label="Mes anterior"
            className="rounded p-1 hover:bg-[#F1F5F9] disabled:opacity-30">
            <ChevronLeft className="h-4 w-4" />
          </button>
          <span className="text-sm font-medium text-gray-800">{nombreMes(mes)}</span>
          <button type="button" onClick={() => setMes(sumarMes(mes, 1))} disabled={!puedeAdelante} aria-label="Mes siguiente"
            className="rounded p-1 hover:bg-[#F1F5F9] disabled:opacity-30">
            <ChevronRight className="h-4 w-4" />
          </button>
        </div>
        <div className="grid grid-cols-7 gap-1 text-center text-xs">
          {DIAS_SEMANA.map((d, i) => <span key={i} className="py-1 font-medium text-gray-400">{d}</span>)}
          {celdasDelMes(mes).map((d, i) => {
            if (!d) return <span key={`h${i}`} />;
            const libre = abiertos.has(d);
            const sel = d === value;
            return (
              <button key={d} type="button" disabled={!libre}
                onClick={() => { onChange(d); setAbierto(false); }}
                title={libre ? undefined : d > hoy ? "Día futuro" : "Con cierre en GEMA o antes del viaje del recobro"}
                className={`rounded-md py-1.5 ${sel ? "bg-[#4F46E5] font-semibold text-white"
                  : libre ? "font-medium text-gray-800 hover:bg-[#EEF2FF]" : "cursor-not-allowed text-gray-300 line-through"}
                  ${d === hoy && !sel ? "ring-1 ring-[#4F46E5]" : ""}`}>
                {Number(d.slice(8))}
              </button>
            );
          })}
        </div>
        <p className="text-[11px] leading-snug text-gray-500">
          Solo se pueden elegir los días que el conductor aún no tiene cerrados en GEMA.
        </p>
      </PopoverContent>
    </Popover>
  );
}
