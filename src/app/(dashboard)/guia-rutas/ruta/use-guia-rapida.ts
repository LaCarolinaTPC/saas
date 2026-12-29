"use client";

import { startTransition, useCallback, useEffect, useMemo, useOptimistic, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { indexarLinea } from "@/lib/operativo/rutas-gps-reglas";
import type { Coord } from "@/lib/operativo/rutas-kml-reglas";
import type { EstadoAviso } from "@/lib/ruta/avisos-reglas";
import type { AvisoGuia } from "@/lib/ruta/avisos-servidor";
import { aplicarGiro, corregirLimite, type CambiosGiro, type GiroGuia, type LimiteGuia } from "@/lib/ruta/propuesta-reglas";
import { cambiarEstadoDeAviso, eliminarGiro, guardarGiro, guardarLimite, guardarSol } from "./actions";

/** Un cambio de un clic: se ve de inmediato y se guarda por detrás. */
export type CambioRapido =
  | { que: "giro"; id: string; cambios: CambiosGiro }
  | { que: "quitar_giro"; id: string }
  | { que: "limite"; desdeM: number; hastaM: number; kph: number | null }
  | { que: "aviso"; id: string; estado: EstadoAviso }
  | { que: "sol"; encendido: boolean };

export interface GuiaRapida {
  giros: GiroGuia[];
  limites: LimiteGuia[];
  avisos: AvisoGuia[];
  sol: boolean;
  /** `updated_at` de la guía: dice qué copia es más nueva. */
  sello: string | null;
}

const hora = (s: string | null) => (s ? Date.parse(s) : 0);
/** Cuánto se espera sin cambios nuevos para releer la página. */
const RELEER_MS = 3000;

/**
 * Giros, límites y avisos con cambios inmediatos. Antes cada clic esperaba el
 * guardado y dos relecturas de toda la página (unos 3 s). Las acciones salen
 * de a una (Next las encola), así que varios clics seguidos no se pisan.
 */
export function useGuiaRapida(ruta: string, trazado: Coord[] | null, deServidor: GuiaRapida) {
  const router = useRouter();
  const idx = useMemo(() => (trazado ? indexarLinea(trazado) : null), [trazado]);
  const [base, setBase] = useState(deServidor);
  const [vista, setVista] = useState(deServidor);
  if (deServidor !== vista) {
    setVista(deServidor);
    // Una lectura que salió antes del último guardado llega vieja: no se usa.
    if (hora(deServidor.sello) >= hora(base.sello)) setBase(deServidor);
  }

  const aplicar = useCallback(
    (g: GuiaRapida, c: CambioRapido): GuiaRapida => {
      if (c.que === "giro") return { ...g, giros: aplicarGiro(g.giros, c.id, c.cambios) };
      if (c.que === "quitar_giro") return { ...g, giros: g.giros.filter((x) => x.id !== c.id) };
      if (c.que === "limite") return { ...g, limites: (idx && corregirLimite(g.limites, c.desdeM, c.hastaM, c.kph, idx)) || g.limites };
      if (c.que === "sol") return { ...g, sol: c.encendido };
      return { ...g, avisos: g.avisos.map((a) => (a.id === c.id ? { ...a, estado: c.estado } : a)) };
    },
    [idx]
  );
  const [guia, mostrar] = useOptimistic(base, aplicar);
  const [guardando, iniciar] = useTransition();

  // La relectura (contadores, lista de rutas) va una sola vez, al terminar.
  const reloj = useRef<ReturnType<typeof setTimeout> | null>(null);
  const releerLuego = useCallback(() => {
    if (reloj.current) clearTimeout(reloj.current);
    reloj.current = setTimeout(() => {
      reloj.current = null;
      router.refresh();
    }, RELEER_MS);
  }, [router]);
  useEffect(
    () => () => {
      // Se fue antes de releer: que al volver no salga la copia vieja.
      if (!reloj.current) return;
      clearTimeout(reloj.current);
      reloj.current = null;
      router.refresh();
    },
    [router]
  );

  // Cerrar la pestaña con algo por guardar lo perdería.
  useEffect(() => {
    if (!guardando) return;
    const avisar = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", avisar);
    return () => window.removeEventListener("beforeunload", avisar);
  }, [guardando]);

  const cambiar = (c: CambioRapido, exito?: string) =>
    iniciar(async () => {
      mostrar(c);
      let error: string | null = null;
      try {
        const r =
          c.que === "giro" ? await guardarGiro(ruta, c.id, c.cambios)
          : c.que === "quitar_giro" ? await eliminarGiro(ruta, c.id)
          : c.que === "limite" ? await guardarLimite(ruta, c.desdeM, c.hastaM, c.kph)
          : c.que === "sol" ? await guardarSol(ruta, c.encendido)
          : await cambiarEstadoDeAviso(c.id, ruta, c.estado);
        if (r.success) {
          const sello = r.data ?? null;
          startTransition(() => setBase((b) => ({ ...aplicar(b, c), sello: hora(sello) > hora(b.sello) ? sello : b.sello })));
          if (exito) toast.success(exito);
          releerLuego();
        } else error = r.error;
      } catch (e) {
        error = e instanceof Error ? e.message : String(e);
      }
      if (error) {
        // Lo mostrado vuelve solo a lo guardado.
        toast.error(`No se guardó: ${error}`);
        router.refresh();
      }
    });

  return { ...guia, guardando, cambiar };
}
