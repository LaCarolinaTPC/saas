import { ETIQUETAS_SIMIT, type EtiquetaSimit } from "@/lib/conductores/simit";

const COLOR: Record<EtiquetaSimit, string> = {
  sin_consultar: "bg-slate-100 text-slate-600",
  ok: "bg-[#DCFCE7] text-[#166534]",
  hallazgo: "bg-[#FEE2E2] text-[#991B1B]",
  pendiente: "bg-[#FEF3C7] text-[#92400E]",
  error: "bg-slate-100 text-slate-700",
};

/** Resultado del SIMIT de un conductor (ficha y reporte). */
export function EtiquetaSimitChip({ etiqueta }: { etiqueta: EtiquetaSimit }) {
  return <span className={`whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-semibold ${COLOR[etiqueta]}`}>{ETIQUETAS_SIMIT[etiqueta]}</span>;
}
