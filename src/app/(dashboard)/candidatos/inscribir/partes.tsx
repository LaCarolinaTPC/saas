"use client";

/**
 * Piezas comunes de «Inscribir a mano» (5-dic-2026): en cada revisión primero se elige
 * de dónde sale el resultado (Croma, el laboratorio, o escribirlo a mano) y solo se
 * muestran los campos de esa opción; lo recibido queda en una tarjeta a la vista, con
 * todos sus datos.
 */
import type { ReactNode } from "react";

/** Elegir una opción entre pocas (de dónde sale el resultado). */
export function Segmentos<T extends string>({ valor, onChange, opciones, nombre }: { valor: T; onChange: (v: T) => void; opciones: readonly { id: T; texto: string }[]; nombre: string }) {
  return (
    <div className="inline-flex flex-wrap gap-1 rounded-lg border border-[#E2E8F0] bg-gray-50 p-1" role="radiogroup" aria-label={nombre}>
      {opciones.map((o) => (
        <button
          key={o.id}
          type="button"
          role="radio"
          aria-checked={valor === o.id}
          onClick={() => onChange(o.id)}
          className={`h-8 rounded-md px-3 text-sm font-medium ${valor === o.id ? "bg-white text-[#4338CA] shadow-sm ring-1 ring-[#C7D2FE]" : "text-gray-600 hover:text-gray-900"}`}
        >
          {o.texto}
        </button>
      ))}
    </div>
  );
}

export type TonoTarjeta = "neutro" | "bien" | "mal" | "espera";
const TONO: Record<TonoTarjeta, string> = {
  neutro: "border-[#C7D2FE] bg-[#F5F7FF]",
  bien: "border-emerald-200 bg-emerald-50",
  mal: "border-red-200 bg-red-50",
  espera: "border-amber-200 bg-amber-50",
};

/** Lo recibido o registrado de una revisión: título, de dónde vino, cuándo, y sus datos. */
export function Tarjeta({ titulo, origen, cuando, tono = "neutro", children }: { titulo: string; origen?: string | null; cuando?: string | null; tono?: TonoTarjeta; children?: ReactNode }) {
  return (
    <div className={`space-y-3 rounded-xl border p-4 ${TONO[tono]}`}>
      <div className="flex flex-wrap items-center gap-2">
        <p className="text-sm font-semibold text-gray-900">{titulo}</p>
        {origen && <span className="rounded-full bg-white px-2.5 py-0.5 text-xs font-medium text-[#4338CA] ring-1 ring-[#C7D2FE]">{origen}</span>}
        {cuando && <span className="text-xs text-gray-500">{cuando}</span>}
      </div>
      {children}
    </div>
  );
}

/** Un dato recibido: la etiqueta pequeña y el valor grande. */
export function Dato({ etiqueta, children, ancho = false }: { etiqueta: string; children: ReactNode; ancho?: boolean }) {
  return (
    <div className={ancho ? "sm:col-span-2" : ""}>
      <dt className="text-xs font-medium uppercase tracking-wide text-gray-500">{etiqueta}</dt>
      <dd className="mt-0.5 text-base font-semibold text-gray-900">{children}</dd>
    </div>
  );
}
