"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";

/**
 * Mientras haya una consulta del SIMIT en curso (Croma la dejó pendiente y la
 * termina el cron cada 15 min), vuelve a leer la página cada 30 s para que el
 * resultado aparezca solo (2-dic-2026). No consulta a Croma: solo relee la base.
 * Se detiene cuando ya no hay pendientes (activo = false) o la pestaña está oculta.
 */
export function RefrescoSimitPendiente({ activo, cadaMs = 30_000 }: { activo: boolean; cadaMs?: number }) {
  const router = useRouter();
  useEffect(() => {
    if (!activo) return;
    const id = setInterval(() => {
      if (document.visibilityState === "visible") router.refresh();
    }, cadaMs);
    return () => clearInterval(id);
  }, [activo, cadaMs, router]);
  return null;
}
