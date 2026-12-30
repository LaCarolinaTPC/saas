"use client";

import { useMemo, useState } from "react";
import { FileDown, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { ETIQUETA_FILA, filasDeHoja, hojasPorDefecto } from "@/lib/ruta/hoja-ruta-reglas";
import type { RutaParaEstudiar } from "@/lib/ruta/publicadas-servidor";
import { rutaPublicada } from "./acciones";

const btnCls =
  "inline-flex items-center gap-1.5 rounded-lg border border-[#E2E8F0] bg-white px-2.5 py-2 text-sm font-medium text-gray-700 hover:bg-[#F8FAFC] disabled:opacity-50";
const inputCls = "mt-0.5 block h-10 rounded-lg border border-[#E2E8F0] bg-white px-2 text-sm text-gray-800 outline-none focus:border-[#4F46E5]";
const km = (m: number) => (m / 1000).toLocaleString("es-CO", { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const hoyBogota = () => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Bogota" }).format(new Date());

/** Botón «Hoja de ruta (PDF)»: pregunta cuándo sale y qué sitios llevan mapa ampliado. */
export function HojaRuta({ ruta }: { ruta: string }) {
  const [abierto, setAbierto] = useState(false);
  const [datos, setDatos] = useState<RutaParaEstudiar | null>(null);
  const [cargando, setCargando] = useState(false);

  const abrir = async () => {
    setCargando(true);
    try {
      // Se pide cada vez: las direcciones de las fotos vencen a la hora.
      const r = await rutaPublicada(ruta);
      if (!r.success) toast.error(r.error);
      else {
        setDatos(r.data);
        setAbierto(true);
      }
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    } finally {
      setCargando(false);
    }
  };

  return (
    <>
      <button type="button" className={btnCls} onClick={abrir} disabled={cargando}>
        {cargando ? <Loader2 className="h-4 w-4 animate-spin" /> : <FileDown className="h-4 w-4" />} Hoja de ruta (PDF)
      </button>
      <Dialog open={abierto} onOpenChange={setAbierto}>
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>Hoja de ruta de {ruta}</DialogTitle>
            <DialogDescription>La lista de lo que se encuentra en la ruta, con su mapa. Con la hora de salida se calculan los minutos y dónde da el sol de frente.</DialogDescription>
          </DialogHeader>
          {datos && <Opciones datos={datos} alTerminar={() => setAbierto(false)} />}
        </DialogContent>
      </Dialog>
    </>
  );
}

function Opciones({ datos, alTerminar }: { datos: RutaParaEstudiar; alTerminar: () => void }) {
  const { paquete } = datos;
  const [fecha, setFecha] = useState(hoyBogota);
  const [hora, setHora] = useState("05:30");
  const [armando, setArmando] = useState(false);
  const despachoT = Date.parse(`${fecha}T${hora}:00-05:00`);
  const valida = Number.isFinite(despachoT);
  const filas = useMemo(() => (valida ? filasDeHoja(paquete, despachoT) : []), [paquete, despachoT, valida]);
  // Por sitio y no por número: al cambiar la hora aparecen o se quitan tramos de sol y los números se corren.
  const clave = (f: (typeof filas)[number]) => `${f.tipo}|${f.avanceM}`;
  const [elegidas, setElegidas] = useState<ReadonlySet<string>>(() => {
    const def = hojasPorDefecto(filas);
    return new Set(filas.filter((f) => def.has(f.n)).map(clave));
  });
  const conHoja = filas.filter((f) => f.prioridad != null);
  const hojas = new Set(conHoja.filter((f) => elegidas.has(clave(f))).map((f) => f.n));

  const descargar = async () => {
    setArmando(true);
    try {
      const { descargarHoja } = await import("@/lib/ruta/hoja-pdf-navegador");
      await descargarHoja({ ...datos, despachoT, hojas });
      alTerminar();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    } finally {
      setArmando(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-3">
        <label className="text-xs text-gray-600">Día<input type="date" className={inputCls} value={fecha} onChange={(e) => setFecha(e.target.value)} /></label>
        <label className="text-xs text-gray-600">Hora de salida<input type="time" className={inputCls} value={hora} onChange={(e) => setHora(e.target.value)} /></label>
      </div>
      <div>
        <div className="flex items-center justify-between gap-2">
          <p className="text-sm font-medium text-gray-900">Sitios con mapa ampliado ({hojas.size})</p>
          {elegidas.size > 0 && <button type="button" className="text-xs font-medium text-[#4F46E5] underline" onClick={() => setElegidas(new Set())}>Quitar todos</button>}
        </div>
        <p className="text-xs text-gray-500">Una página cada uno, con las calles y sus fotos.</p>
        <ul className="mt-2 max-h-72 overflow-y-auto rounded-lg border border-[#E2E8F0]">
          {conHoja.map((f) => {
            const k = clave(f);
            return (
              <li key={k} className="border-b border-[#F1F5F9] last:border-0">
                <label className="flex cursor-pointer items-start gap-2 px-3 py-2 text-sm text-gray-700 hover:bg-[#F8FAFC]">
                  <input
                    type="checkbox" className="mt-0.5" checked={elegidas.has(k)}
                    onChange={(e) => setElegidas((v) => { const n = new Set(v); if (e.target.checked) n.add(k); else n.delete(k); return n; })}
                  />
                  <span className="min-w-0 flex-1"><b className="font-medium text-gray-900">{ETIQUETA_FILA[f.tipo]}:</b> {f.texto}{f.fotos.length > 0 && " · con foto"}</span>
                  <span className="shrink-0 text-xs text-gray-500">km {km(f.avanceM)}</span>
                </label>
              </li>
            );
          })}
        </ul>
      </div>
      <button type="button" onClick={descargar} disabled={!valida || armando} className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg bg-[#4F46E5] px-3 py-2.5 text-sm font-medium text-white hover:bg-[#4338CA] disabled:opacity-50">
        {armando ? <Loader2 className="h-4 w-4 animate-spin" /> : <FileDown className="h-4 w-4" />} {armando ? "Armando el PDF…" : "Descargar PDF"}
      </button>
    </div>
  );
}
