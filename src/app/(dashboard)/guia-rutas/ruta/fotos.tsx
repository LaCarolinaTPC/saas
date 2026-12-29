"use client";

import { useRef, useState } from "react";
import { toast } from "sonner";
import { Camera, Loader2, Trash2 } from "lucide-react";
import { confirmar } from "@/components/ui/confirmar";
import { reducirFoto } from "@/lib/ruta/fotos-navegador";
import type { FotoGuia } from "@/lib/ruta/guia-servidor";
import { quitarFoto } from "./actions";

const fecha = (iso: string | null) =>
  iso ? new Date(iso).toLocaleDateString("es-CO", { timeZone: "America/Bogota", dateStyle: "medium" }) : "sin fecha";

/** Fotos de un punto, de la salida o de un aviso: ver, subir (se reducen aquí) y quitar. */
export function Fotos({ fotos, destino, maximo, puedeEditar, alCambiar }: {
  fotos: FotoGuia[];
  destino: { puntoId: string } | { salidaRuta: string } | { avisoId: string };
  maximo: number;
  puedeEditar: boolean;
  alCambiar: () => void;
}) {
  const entrada = useRef<HTMLInputElement>(null);
  const [ocupado, setOcupado] = useState(false);

  const subir = async (archivo: File) => {
    setOcupado(true);
    try {
      const f = await reducirFoto(archivo);
      const form = new FormData();
      form.set("archivo", f.blob, "foto");
      form.set("ancho", String(f.ancho));
      form.set("alto", String(f.alto));
      if (f.tomadaAt) form.set("tomada_at", f.tomadaAt);
      if ("puntoId" in destino) form.set("punto_id", destino.puntoId);
      else if ("avisoId" in destino) form.set("aviso_id", destino.avisoId);
      else form.set("salida_ruta", destino.salidaRuta);
      const res = await fetch("/api/guia-rutas/fotos", { method: "POST", body: form });
      const json = (await res.json().catch(() => null)) as { ok: boolean; error?: string } | null;
      if (!res.ok || !json?.ok) throw new Error(json?.error ?? "No se pudo subir la foto.");
      toast.success("Foto guardada");
      alCambiar();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    } finally {
      setOcupado(false);
      if (entrada.current) entrada.current.value = "";
    }
  };

  const quitar = async (id: string) => {
    if (!(await confirmar("¿Quitar esta foto? Se borra de Gestivo."))) return;
    setOcupado(true);
    const r = await quitarFoto(id);
    setOcupado(false);
    if (!r.success) toast.error(r.error);
    else alCambiar();
  };

  return (
    <div className="flex flex-wrap items-start gap-2">
      {fotos.map((f) => (
        <figure key={f.id} className="w-36">
          <div className="relative overflow-hidden rounded-lg border border-[#E2E8F0] bg-[#F1F5F9]">
            {f.url ? (
              // URL firmada de Storage, de una hora: no pasa por el optimizador de imágenes.
              // eslint-disable-next-line @next/next/no-img-element
              <img src={f.url} alt="Foto del sitio" className="h-24 w-36 object-cover" />
            ) : (
              <div className="flex h-24 w-36 items-center justify-center text-xs text-gray-500">No se pudo cargar</div>
            )}
            {puedeEditar && (
              <button
                type="button"
                onClick={() => quitar(f.id)}
                disabled={ocupado}
                className="absolute top-1 right-1 rounded-md bg-white/90 p-1 text-red-600 hover:bg-white disabled:opacity-50"
                title="Quitar la foto"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
          <figcaption className="mt-0.5 text-[11px] text-gray-500">{fecha(f.tomada_at)}</figcaption>
        </figure>
      ))}
      {puedeEditar && fotos.length < maximo && (
        <>
          <input
            ref={entrada}
            type="file"
            accept="image/*"
            className="hidden"
            onChange={(e) => {
              const a = e.target.files?.[0];
              if (a) void subir(a);
            }}
          />
          <button
            type="button"
            onClick={() => entrada.current?.click()}
            disabled={ocupado}
            className="flex h-24 w-36 flex-col items-center justify-center gap-1 rounded-lg border border-dashed border-[#CBD5E1] bg-white text-xs text-gray-600 hover:bg-[#F8FAFC] disabled:opacity-50"
          >
            {ocupado ? <Loader2 className="h-4 w-4 animate-spin" /> : <Camera className="h-4 w-4" />}
            {ocupado ? "Subiendo…" : "Subir foto"}
          </button>
        </>
      )}
      {!fotos.length && !puedeEditar && <p className="text-xs text-gray-500">Sin fotos.</p>}
    </div>
  );
}
