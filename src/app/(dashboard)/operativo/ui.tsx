// Piezas visuales compartidas por las pantallas de Operativo. Sin hooks ni
// "use client": sirven igual en Server Components y en los clientes.
import Link from "next/link";
import { Bus } from "lucide-react";
import { NIVEL_ACCION, NIVEL_COLOR, NIVEL_LABEL, type NivelVencimiento } from "@/lib/operativo/constants";
import { PageHeader } from "@/components/layout/page-header";
import { colores } from "@/lib/tema-color";

/** Chip del nivel con su color; `accion` añade debajo qué debe hacer Operativo. */
export function ChipNivel({ nivel, accion = false, pequeno = false }: {
  nivel: NivelVencimiento;
  accion?: boolean;
  pequeno?: boolean;
}) {
  const c = NIVEL_COLOR[nivel];
  return (
    <span className="inline-flex flex-col items-start gap-0.5">
      <span
        className={`inline-flex items-center whitespace-nowrap rounded-full font-semibold text-white ${pequeno ? "px-1.5 py-0 text-[10px]" : "px-2 py-0.5 text-xs"}`}
        style={colores({ backgroundColor: c.fuerte })}
        title={NIVEL_ACCION[nivel]}
      >
        {NIVEL_LABEL[nivel]}
      </span>
      {accion && <span className="text-[11px] leading-tight" style={colores({ color: c.texto })}>{NIVEL_ACCION[nivel]}</span>}
    </span>
  );
}

/** Tarjeta de indicador del tablero, como las de Mantenimiento. */
export function Indicador({ nivel, valor, activo, onClick }: {
  nivel: NivelVencimiento;
  valor: number;
  activo?: boolean;
  onClick?: () => void;
}) {
  const c = NIVEL_COLOR[nivel];
  return (
    <button
      type="button"
      onClick={onClick}
      className={`rounded-xl border bg-white p-4 text-left transition hover:bg-[#F8FAFC] ${activo ? "ring-2" : "border-[#E2E8F0]"}`}
      style={activo ? { borderColor: c.fuerte, boxShadow: `0 0 0 2px ${c.fuerte}` } : undefined}
    >
      <div className="flex items-center gap-2 text-sm font-medium" style={colores({ color: c.texto })}>
        <span className="inline-block h-2.5 w-2.5 rounded-full" style={colores({ backgroundColor: c.fuerte })} />
        {NIVEL_LABEL[nivel]}
      </div>
      <div className="mt-2 text-3xl font-bold text-gray-900">{valor}</div>
    </button>
  );
}

/** Encabezado pegajoso del módulo, igual al de Mantenimiento y Ausentismo. */
export function EncabezadoOperativo({ titulo, children }: { titulo: string; children?: React.ReactNode }) {
  return (
    <PageHeader titulo={titulo} icono={Bus}>
      {children}
    </PageHeader>
  );
}

/** Pestañas del módulo (Preoperacional · Novedades · Vencimientos · Vehículos · Exceso velocidad · Movilidad · GPS · Rutas). */
export function PestanasOperativo({ activa }: { activa: "preoperacional" | "vencimientos" | "vehiculos" | "velocidad" | "movilidad" | "gps" | "rutas" | "descuentos" | "novedades" }) {
  const cls = (a: boolean) =>
    `inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap px-3 py-2 text-sm font-medium ${a ? "bg-[#4F46E5] text-white" : "bg-white text-gray-600 hover:bg-[#F8FAFC]"}`;
  return (
    <div className="flex max-w-full overflow-x-auto rounded-lg border border-[#E2E8F0]">
      <Link href="/operativo/preoperacional" className={cls(activa === "preoperacional")}>Preoperacional</Link>
      <Link href="/operativo/novedades" className={cls(activa === "novedades")}>Novedades</Link>
      <Link href="/operativo" className={cls(activa === "vencimientos")}>Vencimientos</Link>
      <Link href="/operativo/vehiculos" className={cls(activa === "vehiculos")}>Vehículos</Link>
      <Link href="/operativo/velocidad" className={cls(activa === "velocidad")}>Exceso velocidad</Link>
      <Link href="/operativo/movilidad" className={cls(activa === "movilidad")}>Movilidad</Link>
      <Link href="/operativo/gps" className={cls(activa === "gps")}>GPS de la flota</Link>
      <Link href="/operativo/rutas" className={cls(activa === "rutas")}>Rutas</Link>
      <Link href="/operativo/descuentos-conductores" className={cls(activa === "descuentos")}>Descuentos conductores</Link>
    </div>
  );
}
