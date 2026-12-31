"use client";

import { useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { BatteryMedium, Plus, TabletSmartphone } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { confirmar } from "@/components/ui/confirmar";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ETIQUETA_EQUIPO, type EstadoEquipo, type RutaVersion } from "@/lib/ruta/tabletas-reglas";
import type { AspiranteLista } from "@/lib/ruta/practica-reglas";
import { sinDevolver } from "@/lib/ruta/prestamos-reglas";
import type { Prestamo } from "@/lib/ruta/prestamos-servidor";
import type { Equipo } from "@/lib/ruta/tabletas-servidor";
import { editar, ponerSituacion, vincular, type Resultado } from "./actions";
import { Devueltos, Entregar, PracticasConductor, Recibir } from "./prestar";

const CHIP: Record<EstadoEquipo, string> = {
  esperando: "bg-amber-100 text-amber-800",
  al_dia: "bg-emerald-100 text-emerald-800",
  por_actualizar: "bg-amber-100 text-amber-800",
  con_sistemas: "bg-slate-100 text-slate-600",
  desautorizada: "bg-slate-100 text-slate-600",
};
const cuando = (iso: string | null) => (iso ? new Date(iso).toLocaleString("es-CO", { timeZone: "America/Bogota", dateStyle: "medium", timeStyle: "short" }) : "nunca");

/** `equipo` null: vincular uno nuevo. */
type Formulario = { equipo: Equipo | null; codigo: string; numero: string; nombre: string };

interface Props {
  equipos: Equipo[];
  publicadas: RutaVersion[];
  siguiente: number;
  /** Los abiertos y los últimos que volvieron. */
  prestamos: Prestamo[];
  aspirantes: AspiranteLista[];
  ahora: number;
  puedeEditar: boolean;
  puedePrestar: boolean;
}

export function TabletasClient({ equipos, publicadas, siguiente, prestamos, aspirantes, ahora, puedeEditar, puedePrestar }: Props) {
  const router = useRouter();
  const [pendiente, start] = useTransition();
  const [f, setF] = useState<Formulario | null>(null);
  const [error, setError] = useState<string | null>(null);
  /** El equipo que se está entregando o recibiendo. */
  const [mano, setMano] = useState<{ equipo: Equipo; prestamo: Prestamo | null } | null>(null);
  /** El conductor del que se ven las prácticas. */
  const [conductor, setConductor] = useState<Prestamo | null>(null);

  // El equipo recoge su clave y baja las rutas en segundos: se ve sin recargar.
  const cambiando = equipos.some((e) => e.estado === "esperando" || (e.estado === "por_actualizar" && !e.actualizadoAt));
  useEffect(() => {
    if (!cambiando) return;
    const t = window.setInterval(() => router.refresh(), 5000);
    const fin = window.setTimeout(() => window.clearInterval(t), 120_000);
    return () => {
      window.clearInterval(t);
      window.clearTimeout(fin);
    };
  }, [cambiando, router]);

  const abrir = (x: Formulario) => {
    setError(null);
    setF(x);
  };
  const guardar = () =>
    start(async () => {
      if (!f) return;
      const r = f.equipo ? await editar(f.equipo.id, Number(f.numero), f.nombre) : await vincular(f.codigo, Number(f.numero), f.nombre);
      if (!r.ok) return setError(r.error);
      toast.success(f.equipo ? "Equipo guardado." : "Equipo vinculado. En unos segundos empieza a bajar las rutas.");
      setF(null);
    });
  const cambiar = (accion: () => Promise<Resultado>, listo: string) =>
    start(async () => {
      const r = await accion();
      if (r.ok) toast.success(listo);
      else toast.error(r.error);
    });
  const desautorizar = async (e: Equipo) => {
    if (!(await confirmar(`¿Desautorizar «${e.nombre}»? Cuando se conecte, borra las rutas que bajó. Para volver a usarlo hay que vincularlo de nuevo.`, { aceptar: "Desautorizar", peligro: true }))) return;
    cambiar(() => ponerSituacion(e.id, "desautorizada"), "Equipo desautorizado.");
  };

  return (
    <>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <p className="max-w-3xl text-sm text-gray-600">
          Las tabletas y los celulares con la app Gestivo Ruta. Cada uno baja por wifi las rutas publicadas en Guía de rutas
          ({publicadas.length === 1 ? "hoy hay 1" : `hoy hay ${publicadas.length}`}) y después funciona sin internet.
        </p>
        {puedeEditar && (
          <Button onClick={() => abrir({ equipo: null, codigo: "", numero: String(siguiente), nombre: "" })}>
            <Plus className="h-4 w-4" /> Vincular equipo
          </Button>
        )}
      </div>

      {!equipos.length ? (
        <div className="flex flex-col items-center gap-2 rounded-xl border border-[#E2E8F0] bg-white p-10 text-center text-sm text-gray-600">
          <TabletSmartphone className="h-8 w-8 text-gray-400" />
          <p>Todavía no hay equipos. En la app, toque «Vincular» y escriba aquí el código que muestra.</p>
        </div>
      ) : (
        <ul className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {equipos.map((e) => {
            const fuera = e.estado === "desautorizada";
            const p = prestamos.find((x) => x.tabletaId === e.id && !x.recibidoAt) ?? null;
            const tarde = p != null && sinDevolver(p.entregadoAt, ahora);
            const lista = e.estado === "al_dia" || e.estado === "por_actualizar";
            return (
              <li key={e.id} className="flex flex-col rounded-xl border border-[#E2E8F0] bg-white p-4 text-sm">
                <div className="flex items-start justify-between gap-2">
                  <h2 className="font-semibold text-gray-900">{e.numero}. {e.nombre}</h2>
                  <div className="flex shrink-0 flex-wrap justify-end gap-1">
                    {(p || lista) && (
                      <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${tarde ? "bg-red-100 text-red-800" : p ? "bg-indigo-100 text-indigo-800" : "bg-slate-100 text-slate-600"}`}>
                        {tarde ? "Sin devolver" : p ? "Prestada" : "Disponible"}
                      </span>
                    )}
                    <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${CHIP[e.estado]}`}>{ETIQUETA_EQUIPO[e.estado]}</span>
                  </div>
                </div>
                {p && (
                  <p className="mt-2 text-gray-900">
                    La tiene <strong className="font-medium">{p.nombre}</strong>{p.esConductor && " (conductor)"} desde el {cuando(p.entregadoAt)}, para la ruta {p.ruta}.
                    {p.esConductor && <> <button type="button" onClick={() => setConductor(p)} className="font-medium text-[#4F46E5] hover:underline">Ver prácticas</button></>}
                  </p>
                )}
                <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 text-gray-600">
                  <dt>Se conectó</dt>
                  <dd className="text-right">{cuando(e.vistoAt)}</dd>
                  <dt>Actualizó las rutas</dt>
                  <dd className="text-right">{cuando(e.actualizadoAt)}</dd>
                  {e.appVersion && (
                    <>
                      <dt>App {e.appVersion}</dt>
                      <dd className="flex items-center justify-end gap-1">{e.bateria != null && <><BatteryMedium className="h-4 w-4" aria-label="Batería" /> {e.bateria} %</>}</dd>
                    </>
                  )}
                </dl>
                {e.estado === "por_actualizar" && (
                  <p className="mt-2 text-amber-800">
                    {e.atrasadas.length ? `Le falta la última versión de: ${e.atrasadas.join(", ")}. ` : ""}
                    {e.mapaAtrasado ? "Le falta el mapa nuevo de la ciudad. " : ""}
                    {e.faltan ? `No le bajaron ${e.faltan === 1 ? "1 archivo" : `${e.faltan} archivos`}. ` : ""}
                    Se actualiza al abrir la app con wifi.
                  </p>
                )}
                <div className="mt-auto flex flex-wrap items-center justify-end gap-2 pt-3">
                  {puedePrestar && (p || lista) && (
                    <Button size="sm" variant={p ? "outline" : "default"} disabled={pendiente} onClick={() => setMano({ equipo: e, prestamo: p })}>{p ? "Recibir" : "Entregar"}</Button>
                  )}
                  {puedeEditar && !fuera && (
                    <>
                      <Button size="sm" variant="outline" disabled={pendiente} onClick={() => abrir({ equipo: e, codigo: "", numero: String(e.numero), nombre: e.nombre })}>Editar</Button>
                      <Button
                        size="sm" variant="outline" disabled={pendiente || p != null} title={p ? "Está prestada: primero recíbala" : undefined}
                        onClick={() => cambiar(() => ponerSituacion(e.id, e.estado === "con_sistemas" ? "activa" : "con_sistemas"), e.estado === "con_sistemas" ? "Equipo activo." : "Equipo con Sistemas.")}
                      >
                        {e.estado === "con_sistemas" ? "Volver a activar" : "Pasar a Sistemas"}
                      </Button>
                      <Button size="sm" variant="destructive" disabled={pendiente} onClick={() => void desautorizar(e)}>Desautorizar</Button>
                    </>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}

      <Devueltos prestamos={prestamos.filter((x) => x.recibidoAt)} equipos={equipos} onPracticas={setConductor} />
      {conductor && <PracticasConductor prestamo={conductor} onCerrar={() => setConductor(null)} />}

      {mano?.prestamo && <Recibir equipo={mano.equipo} prestamo={mano.prestamo} onCerrar={() => setMano(null)} />}
      {mano && !mano.prestamo && <Entregar equipo={mano.equipo} aspirantes={aspirantes} rutas={publicadas.map((x) => x.ruta)} onCerrar={() => setMano(null)} />}

      <Dialog open={f != null} onOpenChange={(o) => !o && setF(null)}>
        <DialogContent>
          {f && (
            <form
              className="space-y-4"
              onSubmit={(ev) => {
                ev.preventDefault();
                guardar();
              }}
            >
              <DialogHeader>
                <DialogTitle>{f.equipo ? "Editar equipo" : "Vincular equipo"}</DialogTitle>
                <DialogDescription>{f.equipo ? "El número es el que va pegado en el equipo." : "En la app, toque «Vincular». Escriba aquí el código que muestra; vale 10 minutos."}</DialogDescription>
              </DialogHeader>
              {!f.equipo && (
                <div className="space-y-1.5">
                  <Label htmlFor="codigo">Código</Label>
                  <Input id="codigo" autoFocus inputMode="numeric" autoComplete="off" maxLength={7} placeholder="048 213" value={f.codigo} onChange={(ev) => setF({ ...f, codigo: ev.target.value })} />
                </div>
              )}
              <div className="grid grid-cols-[6rem_1fr] gap-3">
                <div className="space-y-1.5">
                  <Label htmlFor="numero">Número</Label>
                  <Input id="numero" type="number" min={1} max={999} required value={f.numero} onChange={(ev) => setF({ ...f, numero: ev.target.value })} />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="nombre">Nombre</Label>
                  <Input id="nombre" maxLength={80} placeholder={`Tableta ${f.numero}`} value={f.nombre} onChange={(ev) => setF({ ...f, nombre: ev.target.value })} />
                </div>
              </div>
              {error && <p role="alert" className="text-sm font-medium text-red-600">{error}</p>}
              <DialogFooter>
                <Button type="button" variant="outline" onClick={() => setF(null)}>Cancelar</Button>
                <Button type="submit" disabled={pendiente}>{f.equipo ? "Guardar" : "Vincular"}</Button>
              </DialogFooter>
            </form>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}
