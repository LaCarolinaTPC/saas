import Link from "next/link";
import { BarChart3, HandCoins, ScrollText, Users } from "lucide-react";

const SECCIONES = [
  { id: "referidos", texto: "Referidos", href: "/candidatos/plan-padrino", icono: Users },
  { id: "hitos", texto: "Hitos y pagos", href: "/candidatos/plan-padrino/hitos", icono: HandCoins },
  { id: "tablero", texto: "Tablero", href: "/candidatos/plan-padrino/tablero", icono: BarChart3 },
  { id: "politica", texto: "Política", href: "/candidatos/plan-padrino?seccion=politica", icono: ScrollText },
] as const;

/**
 * Pestañas del Plan Padrino, en el encabezado de todas sus pantallas: se pasa
 * de una a otra sin volver a la lista. «Política» es una sección de la página
 * principal (mismo permiso de consulta), no una pantalla aparte.
 */
export function NavPadrino({ activa }: { activa: (typeof SECCIONES)[number]["id"] | null }) {
  return (
    <nav className="flex flex-wrap gap-0.5" aria-label="Secciones del Plan Padrino">
      {SECCIONES.map(({ id, texto, href, icono: Icono }) => (
        <Link
          key={id}
          href={href}
          aria-current={activa === id ? "page" : undefined}
          className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg px-3 py-1.5 text-sm font-medium ${
            activa === id ? "bg-[#EEF2FF] text-[#4338CA]" : "text-gray-600 hover:bg-gray-100 hover:text-gray-900"
          }`}
        >
          <Icono className="h-4 w-4" /> {texto}
        </Link>
      ))}
    </nav>
  );
}
