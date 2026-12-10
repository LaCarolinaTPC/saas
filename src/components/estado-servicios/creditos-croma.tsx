/**
 * El saldo de créditos de Croma (10-dic-2026) en la barra y el panel de estado
 * de los servicios: lo que queda, cuántas consultas alcanzan, cuándo se recarga,
 * si al ritmo del mes se acaba antes y cuánto vale una consulta con el plan.
 */
import type { CreditosCroma } from "@/lib/verificacion/creditos-croma";
import { haceCuanto } from "./comun";

const num = (n: number) => n.toLocaleString("es-CO");
const fecha = (iso: string) => new Intl.DateTimeFormat("es-CO", { timeZone: "America/Bogota", day: "numeric", month: "short" }).format(new Date(iso));

/** «1.230 de 1.500 créditos (82 %) · 123 consultas · se recargan el 1 ene · leído hace 5 min». */
export function TextoCreditos({ c, conValor = true }: { c: CreditosCroma; conValor?: boolean }) {
  return (
    <>
      <span className={`font-medium ${c.bajo ? "text-amber-700" : "text-text-secondary"}`}>
        {num(c.restantes)}
        {c.limite ? ` de ${num(c.limite)}` : ""} créditos{c.pct != null ? ` (${String(c.pct).replace(".", ",")} %)` : ""}
      </span>
      {` · alcanzan para ${num(c.consultas)} consulta${c.consultas === 1 ? "" : "s"}`}
      {c.reinicioAt ? ` · se recargan el ${fecha(c.reinicioAt)}` : ""}
      {c.agotaAt ? <span className="text-amber-700">{` · al ritmo del mes se acaban hacia el ${fecha(c.agotaAt)}`}</span> : null}
      {conValor && c.usdConsulta != null
        ? ` · con el plan de US$ ${num(c.planUsd ?? 0)}, cada consulta vale ≈ US$ ${c.usdConsulta.toFixed(3).replace(".", ",")}${c.copConsulta != null ? ` ($${num(c.copConsulta)})` : ""}`
        : ""}
      {` · leído ${haceCuanto(c.at)}`}
    </>
  );
}
