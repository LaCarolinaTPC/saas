import Link from "next/link";
import { Receipt } from "lucide-react";
import { formatDateBogota, formatDateTimeBogota } from "@/lib/utils";
import { historialSimit } from "@/lib/conductores/simit-servidor";
import type { EtiquetaSimit } from "@/lib/conductores/simit";
import { BotonConsultarSimit } from "./boton-consultar-simit";
import { EtiquetaSimitChip } from "./etiqueta-simit";
import { RefrescoSimitPendiente } from "./refresco-simit";

const pesos = (n: number | null | undefined) => (n == null ? "—" : n.toLocaleString("es-CO", { style: "currency", currency: "COP", maximumFractionDigits: 0 }));

function Th({ children }: { children: React.ReactNode }) {
  return <th className="px-2 py-1.5 text-left text-xs font-medium uppercase tracking-wide text-gray-400">{children}</th>;
}
function Td({ children, className = "" }: { children: React.ReactNode; className?: string }) {
  return <td className={`px-2 py-1.5 align-top text-sm text-gray-800 ${className}`}>{children ?? "—"}</td>;
}
const fecha = (f: string | null) => (f && /^\d{4}-\d{2}-\d{2}$/.test(f) ? formatDateBogota(f) : (f ?? "—"));

/**
 * SIMIT del conductor (2-dic-2026): la última consulta terminada con sus
 * comparendos, acuerdos de pago y cursos, el historial y «Consultar SIMIT».
 */
export async function SeccionSimitConductor({ cedula, puedeConsultar }: { cedula: string; puedeConsultar: boolean }) {
  const { disponible, consultas } = await historialSimit(cedula);
  const terminada = consultas.find((c) => c.estado !== "pendiente") ?? null;
  const pendiente = consultas.some((c) => c.estado === "pendiente");
  const etiqueta: EtiquetaSimit = terminada ? terminada.estado : pendiente ? "pendiente" : "sin_consultar";
  const r = terminada?.resumen ?? null;

  return (
    <section className="rounded-xl border border-[#E2E8F0] bg-white p-6">
      <RefrescoSimitPendiente activo={pendiente} />
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <Receipt className="h-5 w-5 text-[#4F46E5]" />
        <h2 className="text-base font-semibold text-gray-900">SIMIT</h2>
        <EtiquetaSimitChip etiqueta={etiqueta} />
        {terminada && <span className="text-xs text-gray-500">Consultado el {formatDateTimeBogota(terminada.created_at)}{terminada.consultado_por ? ` por ${terminada.consultado_por}` : ""}</span>}
        <div className="ml-auto flex items-center gap-2">
          <Link href="/conductores/simit" className="text-xs text-[#4F46E5] hover:underline">Reporte de todos</Link>
          {puedeConsultar && disponible && <BotonConsultarSimit cedula={cedula} pendiente={pendiente} />}
        </div>
      </div>

      {!disponible && <p className="text-sm text-amber-700">Falta aplicar la migración 20261202180511 (SIMIT de conductores).</p>}
      {disponible && !consultas.length && <p className="text-sm text-gray-500">Todavía no se ha consultado el SIMIT de este conductor.</p>}
      {pendiente && <p className="mb-3 rounded-lg bg-[#FEF3C7] px-3 py-2 text-sm text-[#92400E]">Croma está consultando el SIMIT; el resultado aparece aquí solo apenas termine (unos minutos).</p>}
      {terminada?.estado === "error" && <p className="text-sm text-gray-600">La última consulta no respondió: {terminada.error ?? "error de Croma"}. Puede volver a consultar.</p>}

      {r && (
        <div className="space-y-5">
          <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
            <div><p className="text-xs font-medium uppercase tracking-wide text-gray-400">Total adeudado</p><p className={`mt-0.5 text-lg font-semibold ${r.total > 0 ? "text-[#991B1B]" : "text-gray-900"}`}>{pesos(r.total)}</p></div>
            <div><p className="text-xs font-medium uppercase tracking-wide text-gray-400">Comparendos</p><p className="mt-0.5 text-sm text-gray-800">{r.comparendos.length} · {pesos(r.totalComparendos)}</p></div>
            <div><p className="text-xs font-medium uppercase tracking-wide text-gray-400">Acuerdos de pago</p><p className="mt-0.5 text-sm text-gray-800">{r.acuerdos.length} · {pesos(r.totalAcuerdos)}</p></div>
            <div><p className="text-xs font-medium uppercase tracking-wide text-gray-400">Cursos</p><p className="mt-0.5 text-sm text-gray-800">{r.cursos.length}</p></div>
          </div>
          {!r.encontrado && <p className="text-sm text-gray-500">El SIMIT no tiene registros para esta cédula.</p>}

          {r.comparendos.length > 0 && (
            <div className="overflow-x-auto">
              <h3 className="mb-1 text-sm font-semibold text-gray-900">Comparendos</h3>
              <table className="w-full min-w-[720px]">
                <thead><tr><Th>Fecha</Th><Th>N.º</Th><Th>Placa</Th><Th>Autoridad</Th><Th>Infracción</Th><Th>Valor a pagar</Th><Th>Estado</Th></tr></thead>
                <tbody className="divide-y divide-slate-100">
                  {r.comparendos.map((m, i) => (
                    <tr key={`${m.numero}-${i}`}>
                      <Td>{fecha(m.fecha)}</Td>
                      <Td className="tabular-nums">{m.numero}</Td>
                      <Td>{m.placa}</Td>
                      <Td>{m.autoridad}</Td>
                      <Td className="max-w-[320px]"><span className="font-medium">{m.codigo}</span>{m.infraccion ? ` · ${m.infraccion}` : ""}</Td>
                      <Td className="tabular-nums">{pesos(m.valorAPagar ?? m.valor)}</Td>
                      <Td>{m.estado}</Td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {r.acuerdos.length > 0 && (
            <div className="overflow-x-auto">
              <h3 className="mb-1 text-sm font-semibold text-gray-900">Acuerdos de pago</h3>
              <table className="w-full min-w-[640px]">
                <thead><tr><Th>Fecha</Th><Th>Resolución</Th><Th>Secretaría</Th><Th>Valor</Th><Th>Abonado</Th><Th>Pendiente</Th><Th>Cuotas</Th><Th>Estado</Th></tr></thead>
                <tbody className="divide-y divide-slate-100">
                  {r.acuerdos.map((a, i) => (
                    <tr key={`${a.resolucion}-${i}`}>
                      <Td>{fecha(a.fecha)}</Td>
                      <Td>{a.resolucion}</Td>
                      <Td>{a.secretaria}</Td>
                      <Td className="tabular-nums">{pesos(a.valorAcuerdo)}</Td>
                      <Td className="tabular-nums">{pesos(a.abonado)}</Td>
                      <Td className="tabular-nums">{pesos(a.pendiente)}</Td>
                      <Td>{a.cuotasAbonadas != null ? `${a.cuotasAbonadas}${a.cuotasTotal != null ? ` de ${a.cuotasTotal}` : ""}` : null}</Td>
                      <Td>{a.estado}</Td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {r.cursos.length > 0 && (
            <details>
              <summary className="cursor-pointer text-sm font-semibold text-gray-900">Cursos de tránsito ({r.cursos.length})</summary>
              <div className="mt-2 overflow-x-auto">
                <table className="w-full min-w-[600px]">
                  <thead><tr><Th>Fecha</Th><Th>Certificado</Th><Th>Centro</Th><Th>Ciudad</Th><Th>Multa</Th><Th>Estado</Th></tr></thead>
                  <tbody className="divide-y divide-slate-100">
                    {r.cursos.map((c, i) => (
                      <tr key={`${c.certificado}-${i}`}>
                        <Td>{fecha(c.fecha)}</Td><Td>{c.certificado}</Td><Td>{c.centro}</Td><Td>{c.ciudad}</Td><Td className="tabular-nums">{c.multa}</Td><Td>{c.estado}</Td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </details>
          )}
        </div>
      )}

      {consultas.length > 1 && (
        <details className="mt-4">
          <summary className="cursor-pointer text-sm text-gray-600">Historial de consultas ({consultas.length})</summary>
          <ul className="mt-2 space-y-1 text-sm text-gray-700">
            {consultas.map((c) => (
              <li key={c.id} className="flex flex-wrap items-center gap-2">
                <span className="tabular-nums text-gray-500">{formatDateTimeBogota(c.created_at)}</span>
                <EtiquetaSimitChip etiqueta={c.estado} />
                {c.total != null && <span className="tabular-nums">{pesos(c.total)}</span>}
                {c.error && <span className="text-gray-500">{c.error}</span>}
                {c.consultado_por && <span className="text-xs text-gray-400">{c.consultado_por}</span>}
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}
