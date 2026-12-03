import { entornoActual } from "@/lib/entorno";
import { PrefijoTitulo } from "./prefijo-titulo";

/**
 * Aviso visual de entorno: franja rayada arriba, etiqueta flotante abajo,
 * prefijo en el título de la pestaña y su ícono en otro color (ámbar en
 * desarrollo, rojo en local contra producción). El menú, además, muestra la
 * etiqueta junto al logo (sidebar.tsx). No se muestra en un despliegue de
 * producción (ver src/lib/entorno.ts).
 *
 * Todo es `fixed` y `pointer-events-none`: no empuja el layout (el panel usa
 * h-screen) ni tapa clics. No sale al imprimir.
 */
export function IndicadorEntorno() {
  const entorno = entornoActual();
  if (!entorno) return null;

  const desarrollo = entorno.tipo === "desarrollo";
  // Colores fijos en style: iguales en claro y en oscuro (en oscuro la paleta de Tailwind se invierte).
  const color = desarrollo ? { backgroundColor: "#FBBF24", color: "#451A03" } : { backgroundColor: "#DC2626", color: "#FFFFFF" };
  // Rayas diagonales: se notan aunque la franja sea delgada.
  const rayas = desarrollo
    ? "repeating-linear-gradient(135deg,#F59E0B 0 12px,#1C1917 12px 24px)"
    : "repeating-linear-gradient(135deg,#DC2626 0 12px,#FFFFFF 12px 24px)";

  return (
    <>
      {/* Fondo del panel (--fondo-panel, ver el layout del panel) y del menú (--sidebar) fuera de
          producción; html:root.dark para el modo oscuro (gana a :root y a :root.dark del tema generado). */}
      <style>{`:root{--fondo-panel:${entorno.fondo};--sidebar:${entorno.fondoMenu};}html:root.dark{--fondo-panel:${entorno.fondoOscuro};--sidebar:${entorno.fondoMenuOscuro};}`}</style>
      <div aria-hidden className="pointer-events-none fixed inset-x-0 top-0 z-[9999] h-1.5 print:hidden" style={{ backgroundImage: rayas }} />
      <div
        role="status"
        className={`pointer-events-none fixed bottom-3 left-1/2 z-[9999] -translate-x-1/2 rounded-full px-3 py-1 text-xs font-semibold whitespace-nowrap shadow-lg print:hidden`}
        style={color}
      >
        {entorno.etiqueta}
        {entorno.baseDatos && (
          <span className="ml-2 font-normal opacity-80">base: {entorno.baseDatos}</span>
        )}
      </div>
      <PrefijoTitulo prefijo={entorno.prefijoTitulo} icono={desarrollo ? "/icono-dev.svg" : "/icono-prod-local.svg"} />
    </>
  );
}
