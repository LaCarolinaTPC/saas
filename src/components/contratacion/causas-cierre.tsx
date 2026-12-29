"use client";

/**
 * Las causas de cierre, iguales en las tres pantallas donde se cierra un proceso
 * (28-dic-2026). Mientras se leen las que agregó Gestión Humana, salen las del catálogo.
 */
import { useEffect, useState } from "react";
import { AYUDA_CAUSA, CAUSAS_NO_CONTRATO } from "@/lib/contratacion/constants";
import { leerCausasDeCierre } from "@/lib/contratacion/causas-cierre-actions";

/** `activo`: se leen al abrir el cierre, no al pintar el tablero. */
export function useCausasDeCierre(activo: boolean): readonly string[] {
  const [causas, setCausas] = useState<readonly string[]>(CAUSAS_NO_CONTRATO);
  useEffect(() => {
    if (!activo) return;
    let vigente = true;
    leerCausasDeCierre()
      .then((c) => vigente && setCausas(c))
      .catch(() => {});
    return () => {
      vigente = false;
    };
  }, [activo]);
  return causas;
}

/** Las opciones de un campo donde también se puede escribir otra causa. */
export function ListaCausas({ id, causas }: { id: string; causas: readonly string[] }) {
  return (
    <datalist id={id}>
      {causas.map((c) => (
        <option key={c} value={c} />
      ))}
    </datalist>
  );
}

/** Qué quiere decir la causa elegida, si se confunde con otra. */
export function AyudaCausa({ causa }: { causa: string | null | undefined }) {
  const ayuda = AYUDA_CAUSA[(causa ?? "").trim()];
  return ayuda ? <p className="mt-1 text-xs text-gray-500">{ayuda}</p> : null;
}
