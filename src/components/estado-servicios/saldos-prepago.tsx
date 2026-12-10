/**
 * Saldo de Claude y de OpenRouter en la barra y el panel de servicios (10-dic-2026): una línea por
 * proveedor y el aviso cuando baja del porcentaje configurado en Tiempos y reglas › Proveedores.
 */
import Link from "next/link";
import { ExternalLink, TriangleAlert } from "lucide-react";
import type { EstadoServicio } from "@/lib/estado-servicios";
import { textoSaldo, type IdSaldo, type SaldoPrepago } from "@/lib/servicios/saldos";
import { textoSaldoOpenRouter } from "@/lib/ia/saldo-openrouter";

export const URL_RECARGA: Record<IdSaldo, string> = {
  claude: "https://platform.claude.com/settings/billing",
  openrouter: "https://openrouter.ai/settings/credits",
};

const CONSECUENCIA: Record<IdSaldo, string> = {
  claude: "sin saldo, el asistente de Selección y la lectura de documentos dejan de responder",
  openrouter: "sin saldo, las notas de voz dejan de transcribirse",
};

/** Las líneas de saldo de la IA (dentro del detalle de la IA). */
export function LineasSaldos({ s }: { s: EstadoServicio }) {
  if (s.id !== "ia") return null;
  const saldos = s.saldos ?? [];
  const conOpenRouter = saldos.some((x) => x.id === "openrouter");
  return (
    <>
      {saldos.map((x) => (
        <p key={x.id} className="mt-0.5 pl-4 text-text-tertiary">
          Saldo de {x.nombre}: <span className={x.bajo ? "font-medium text-amber-700" : ""}>{textoSaldo(x)}</span>
          {x.id === "claude" ? " (lo escrito menos lo que registró la IA)" : x.baseUsd > 0 ? " desde la última recarga" : ""} · avisa bajo el {x.avisoPct} %.
        </p>
      ))}
      {!conOpenRouter && s.saldoOpenRouter && <p className="mt-0.5 pl-4 text-text-tertiary">Saldo de OpenRouter: {textoSaldoOpenRouter(s.saldoOpenRouter)}.</p>}
      {!saldos.some((x) => x.id === "claude") && (
        <p className="mt-0.5 pl-4 text-text-tertiary">
          Saldo de Claude: no se ha escrito.{" "}
          <Link href="/candidatos/seleccion?pestana=tiempos#proveedores" className="font-medium text-primary hover:underline">
            Escribirlo
          </Link>
        </p>
      )}
    </>
  );
}

/** Los saldos que bajaron del porcentaje de aviso. */
export function saldosBajos(estados: EstadoServicio[]): SaldoPrepago[] {
  return (estados.find((e) => e.id === "ia")?.saldos ?? []).filter((x) => x.bajo);
}

/** El aviso ámbar, uno por proveedor con poco saldo. */
export function AvisoSaldoBajo({ x }: { x: SaldoPrepago }) {
  const sinNada = x.restanteUsd <= 0;
  return (
    <div className="flex flex-wrap items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800">
      <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" />
      <div className="min-w-0 flex-1">
        <p className="font-medium">{sinNada ? `${x.nombre} se quedó sin saldo.` : `A ${x.nombre} le queda poco saldo: ${textoSaldo(x)}.`}</p>
        <p className="text-xs">
          Avisa por debajo del {x.avisoPct} % ({CONSECUENCIA[x.id]}). Recárguelo en {x.recarga}
          {x.id === "claude" ? " y escriba el saldo nuevo en Tiempos y reglas › Proveedores" : "; Gestivo nota la recarga solo"}.
        </p>
      </div>
      <a href={URL_RECARGA[x.id]} target="_blank" rel="noreferrer" className="inline-flex shrink-0 items-center gap-1 text-xs font-medium underline">
        Recargar <ExternalLink className="h-3 w-3" />
      </a>
    </div>
  );
}
