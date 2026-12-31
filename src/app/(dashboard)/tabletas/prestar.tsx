"use client";

import { useState, useTransition } from "react";
import { TriangleAlert } from "lucide-react";
import { toast } from "sonner";
import { Practicas } from "@/components/ruta/practicas";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import type { AspiranteLista } from "@/lib/ruta/practica-reglas";
import { avisoAlRecibir } from "@/lib/ruta/prestamos-reglas";
import type { Prestamo } from "@/lib/ruta/prestamos-servidor";
import type { Equipo } from "@/lib/ruta/tabletas-servidor";
import { entregar, recibir } from "./actions";

const CAMPO = "h-10 w-full rounded-md border border-[#E2E8F0] bg-white px-3 text-sm text-gray-900";
const CONDUCTOR = "conductor";

export function Entregar({ equipo, aspirantes, rutas, onCerrar }: { equipo: Equipo; aspirantes: AspiranteLista[]; rutas: string[]; onCerrar: () => void }) {
  const [pendiente, start] = useTransition();
  const [quien, setQuien] = useState("");
  const [cedula, setCedula] = useState("");
  const [ruta, setRuta] = useState("");
  const [error, setError] = useState<string | null>(null);
  const guardar = () =>
    start(async () => {
      const r = await entregar(equipo.id, quien === CONDUCTOR ? { cedula } : { procesoId: quien }, ruta);
      if (!r.ok) return setError(r.error);
      toast.success(`Entregada a ${r.nombre}. En la tableta, con wifi, toque «Actualizar» para que abra con esa persona y esa ruta.`);
      onCerrar();
    });
  return (
    <Dialog open onOpenChange={(o) => !o && onCerrar()}>
      <DialogContent>
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            guardar();
          }}
        >
          <DialogHeader>
            <DialogTitle>Entregar «{equipo.numero}. {equipo.nombre}»</DialogTitle>
            <DialogDescription>Queda a nombre de esa persona hasta que se reciba.</DialogDescription>
          </DialogHeader>
          {equipo.estado === "por_actualizar" && (
            <p className="flex gap-2 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-800">
              <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" /> No tiene la última versión de las rutas. Ábrala con wifi antes de entregarla.
            </p>
          )}
          <div className="space-y-1.5">
            <Label htmlFor="quien">A quién</Label>
            <select id="quien" required className={CAMPO} value={quien} onChange={(e) => setQuien(e.target.value)}>
              <option value="">Escoja</option>
              <optgroup label="Aspirantes en reconocimiento de ruta">
                {aspirantes.map((a) => <option key={a.procesoId} value={a.procesoId}>{a.nombre}</option>)}
              </optgroup>
              <option value={CONDUCTOR}>Un conductor (con su cédula)</option>
            </select>
          </div>
          {quien === CONDUCTOR && (
            <div className="space-y-1.5">
              <Label htmlFor="cedula">Cédula del conductor</Label>
              <Input id="cedula" required inputMode="numeric" autoComplete="off" maxLength={15} value={cedula} onChange={(e) => setCedula(e.target.value)} />
              <p className="text-xs text-gray-500">Sus prácticas quedan en su ficha de Conductores.</p>
            </div>
          )}
          <div className="space-y-1.5">
            <Label htmlFor="ruta">Para qué ruta</Label>
            <select id="ruta" required className={CAMPO} value={ruta} onChange={(e) => setRuta(e.target.value)}>
              <option value="">Escoja</option>
              {rutas.map((r) => <option key={r}>{r}</option>)}
            </select>
          </div>
          {error && <p role="alert" className="text-sm font-medium text-red-600">{error}</p>}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onCerrar}>Cancelar</Button>
            <Button type="submit" disabled={pendiente}>Entregar</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function Recibir({ equipo, prestamo, onCerrar }: { equipo: Equipo; prestamo: Prestamo; onCerrar: () => void }) {
  const [pendiente, start] = useTransition();
  const [estado, setEstado] = useState<"bien" | "con_problema">("bien");
  const [nota, setNota] = useState("");
  const [error, setError] = useState<string | null>(null);
  const aviso = avisoAlRecibir({ entregadoAt: prestamo.entregadoAt, vistoAt: equipo.vistoAt, practicas: prestamo.practicas });
  const guardar = () =>
    start(async () => {
      const r = await recibir(prestamo.id, estado, nota);
      if (!r.ok) return setError(r.error);
      toast.success(estado === "bien" ? "Tableta recibida." : "Tableta recibida. Quedó con Sistemas.");
      onCerrar();
    });
  return (
    <Dialog open onOpenChange={(o) => !o && onCerrar()}>
      <DialogContent>
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            guardar();
          }}
        >
          <DialogHeader>
            <DialogTitle>Recibir «{equipo.numero}. {equipo.nombre}»</DialogTitle>
            <DialogDescription>
              La tiene {prestamo.nombre}, para la ruta {prestamo.ruta}.
              {prestamo.practicas > 0 && ` Subió ${prestamo.practicas === 1 ? "1 práctica" : `${prestamo.practicas} prácticas`}.`}
            </DialogDescription>
          </DialogHeader>
          {aviso && (
            <p className="flex gap-2 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-800">
              <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" /> {aviso}
            </p>
          )}
          <fieldset className="space-y-2 text-sm text-gray-900">
            <legend className="mb-1.5 font-medium">Cómo volvió</legend>
            {([["bien", "Bien"], ["con_problema", "Con un problema: pasa a Sistemas"]] as const).map(([v, t]) => (
              <label key={v} className="flex min-h-9 items-center gap-2">
                <input type="radio" name="estado" checked={estado === v} onChange={() => setEstado(v)} /> {t}
              </label>
            ))}
          </fieldset>
          <div className="space-y-1.5">
            <Label htmlFor="nota">{estado === "bien" ? "Nota (opcional)" : "Qué le pasó"}</Label>
            <Input id="nota" required={estado === "con_problema"} maxLength={300} value={nota} onChange={(e) => setNota(e.target.value)} />
          </div>
          {error && <p role="alert" className="text-sm font-medium text-red-600">{error}</p>}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onCerrar}>Cancelar</Button>
            <Button type="submit" disabled={pendiente}>Recibir</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

const cuando = (iso: string) => new Date(iso).toLocaleString("es-CO", { timeZone: "America/Bogota", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });

/** Todas las del conductor, no solo las de este préstamo. Las de un aspirante se ven en Reconocimiento. */
export function PracticasConductor({ prestamo, onCerrar }: { prestamo: Prestamo; onCerrar: () => void }) {
  return (
    <Dialog open onOpenChange={(o) => !o && onCerrar()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{prestamo.nombre}</DialogTitle>
          <DialogDescription>Lo que ha practicado con las tabletas, en esta y otras entregas.</DialogDescription>
        </DialogHeader>
        <Practicas de={{ prestamoId: prestamo.id }} vacio="Todavía no hay prácticas. Suben solas cuando la tableta vuelve al wifi." />
      </DialogContent>
    </Dialog>
  );
}

/** Los últimos que volvieron: quién tuvo cada equipo. */
export function Devueltos({ prestamos, equipos, onPracticas }: { prestamos: Prestamo[]; equipos: Equipo[]; onPracticas: (p: Prestamo) => void }) {
  if (!prestamos.length) return null;
  return (
    <section className="rounded-xl border border-[#E2E8F0] bg-white p-4">
      <h2 className="mb-2 font-semibold text-gray-900">Últimos préstamos devueltos</h2>
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="text-xs text-gray-500">
            <tr>{["Equipo", "Quién", "Ruta", "Salió", "Volvió", "Cómo volvió"].map((t) => <th key={t} className="py-1.5 pr-4 text-left font-medium">{t}</th>)}</tr>
          </thead>
          <tbody className="divide-y divide-[#F1F5F9] text-gray-700">
            {prestamos.map((p) => {
              const e = equipos.find((x) => x.id === p.tabletaId);
              return (
                <tr key={p.id}>
                  <td className="whitespace-nowrap py-1.5 pr-4">{e ? `${e.numero}. ${e.nombre}` : "—"}</td>
                  <td className="py-1.5 pr-4">{p.nombre}{p.esConductor && <> (conductor) <button type="button" onClick={() => onPracticas(p)} className="whitespace-nowrap font-medium text-[#4F46E5] hover:underline">Ver prácticas</button></>}</td>
                  <td className="py-1.5 pr-4">{p.ruta}</td>
                  <td className="whitespace-nowrap py-1.5 pr-4" title={p.entregadoPor ? `Entregó ${p.entregadoPor}` : undefined}>{cuando(p.entregadoAt)}</td>
                  <td className="whitespace-nowrap py-1.5 pr-4" title={p.recibidoPor ? `Recibió ${p.recibidoPor}` : undefined}>{p.recibidoAt ? cuando(p.recibidoAt) : "—"}</td>
                  <td className={`py-1.5 ${p.estadoEquipo === "con_problema" ? "text-red-700" : ""}`}>{p.estadoEquipo === "con_problema" ? "Con un problema" : "Bien"}{p.nota && `: ${p.nota}`}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}
