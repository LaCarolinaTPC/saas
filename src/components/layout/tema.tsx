"use client";

/**
 * Modo oscuro del panel (3-dic-2026). Tres opciones: claro, oscuro o «como el
 * equipo» (sigue al sistema operativo). La elección vive en la cookie
 * `gestivo_tema` (por navegador, un año) y se aplica poniendo la clase `dark`
 * en <html>; los colores oscuros salen de src/app/tema-oscuro.css, generado
 * por scripts/generar-tema-oscuro.mts.
 *
 * Solo el panel la aplica: las páginas de impresión, el portal público y el
 * login se quedan claras, y al salir del panel se quita la clase.
 */
import { useEffect, useSyncExternalStore } from "react";
import { Monitor, Moon, Sun } from "lucide-react";
import { cn } from "@/lib/utils";
import { COOKIE_TEMA, temaValido, type Tema } from "@/lib/tema";

const EVENTO = "gestivo:tema";
const CONSULTA = "(prefers-color-scheme: dark)";

function leerTema(): Tema {
  const m = document.cookie.match(new RegExp(`(?:^|; )${COOKIE_TEMA}=([a-z]+)`));
  return temaValido(m?.[1]);
}

function aplicar(tema: Tema) {
  const oscuro = tema === "oscuro" || (tema === "sistema" && window.matchMedia(CONSULTA).matches);
  document.documentElement.classList.toggle("dark", oscuro);
}

function elegir(tema: Tema) {
  document.cookie = `${COOKIE_TEMA}=${tema}; path=/; max-age=31536000; samesite=lax`;
  window.dispatchEvent(new CustomEvent(EVENTO));
}

function suscribir(avisar: () => void) {
  window.addEventListener(EVENTO, avisar);
  return () => window.removeEventListener(EVENTO, avisar);
}

/**
 * Va en el layout del panel. El script pone la clase antes de pintar (sin
 * destello claro al cargar); el efecto la mantiene al día con el botón y con
 * el sistema operativo, y la quita al salir del panel.
 */
export function AplicarTema({ inicial }: { inicial: Tema }) {
  useEffect(() => {
    const mq = window.matchMedia(CONSULTA);
    const alCambiar = () => aplicar(leerTema());
    alCambiar();
    mq.addEventListener("change", alCambiar);
    window.addEventListener(EVENTO, alCambiar);
    return () => {
      mq.removeEventListener("change", alCambiar);
      window.removeEventListener(EVENTO, alCambiar);
      document.documentElement.classList.remove("dark");
    };
  }, []);

  const js = `(function(){try{var t=${JSON.stringify(inicial)};if(t==="oscuro"||(t==="sistema"&&matchMedia(${JSON.stringify(CONSULTA)}).matches))document.documentElement.classList.add("dark")}catch(e){}})()`;
  return <script dangerouslySetInnerHTML={{ __html: js }} />;
}

const SIGUIENTE: Record<Tema, Tema> = { claro: "oscuro", oscuro: "sistema", sistema: "claro" };
const ETIQUETA: Record<Tema, string> = { claro: "Tema: claro", oscuro: "Tema: oscuro", sistema: "Tema: como el equipo" };
const ICONO = { claro: Sun, oscuro: Moon, sistema: Monitor } as const;

/** Botón del pie del menú: cada clic pasa a la siguiente opción. */
export function BotonTema({ className, claseIcono, soloIcono = false }: { className?: string; claseIcono?: string; soloIcono?: boolean }) {
  // null en el servidor: allí no hay cookie del navegador a mano; se pinta claro y se corrige al hidratar.
  const tema = useSyncExternalStore(suscribir, leerTema, () => null) ?? "claro";
  const Icono = ICONO[tema];
  return (
    <button
      type="button"
      onClick={() => elegir(SIGUIENTE[tema])}
      aria-label={`${ETIQUETA[tema]}. Cambiar a ${ETIQUETA[SIGUIENTE[tema]].replace("Tema: ", "")}`}
      title="Cambiar entre claro, oscuro y como el equipo"
      className={className}
    >
      <Icono className={cn("h-5 w-5 shrink-0", claseIcono)} />
      {!soloIcono && <span className="truncate">{ETIQUETA[tema]}</span>}
    </button>
  );
}
