import { Suspense } from "react";
import Link from "next/link";
import { redirect } from "next/navigation";
import { ArrowLeft, ListChecks } from "lucide-react";
import { getActiveVacancies } from "@/lib/actions";
import { mesActualBogota } from "@/lib/contratacion/tablero-servidor";
import { canAccess, getCurrentPermissions, tienePermiso } from "@/lib/permissions";
import { mesesParaElegir } from "@/lib/seleccion/resumen-mes";
import { leerResumenMes } from "@/lib/seleccion/resumen-mes-servidor";
import { ResumenClient } from "./resumen-client";

export const dynamic = "force-dynamic";

/**
 * Candidatos › Resumen (pedido de GH del 16-dic-2026): en qué va cada persona del
 * mes sin abrir su ficha. Cantidades arriba, personas por etapa debajo, Excel y PDF.
 * El mes va en la URL: `?mes=AAAA-MM` o `todos` (los que siguen en curso, de cualquier mes).
 */
export default async function ResumenCandidatosPage({ searchParams }: { searchParams: Promise<{ mes?: string | string[] }> }) {
  const perms = await getCurrentPermissions();
  if (!canAccess(perms, "candidatos")) redirect("/");
  if (!tienePermiso(perms, "candidatos.resumen")) redirect("/candidatos");
  const { mes } = await searchParams;
  const pedido = Array.isArray(mes) ? mes[0] : mes;
  const meses = mesesParaElegir();
  const elegido = meses.some((m) => m.valor === pedido) ? pedido! : mesActualBogota();

  return (
    <div className="mx-auto w-full max-w-[1500px] p-4 pb-20 md:pb-6 lg:px-6 lg:py-5">
      <div className="mb-3 flex flex-wrap items-center gap-x-4 gap-y-1">
        <Link href="/candidatos" className="inline-flex items-center gap-1 text-xs text-text-tertiary hover:text-text-primary">
          <ArrowLeft className="h-3.5 w-3.5" /> Candidatos
        </Link>
        <h1 className="flex items-center gap-2 text-xl font-bold tracking-tight text-text-primary">
          <ListChecks className="h-5 w-5 text-primary" /> Resumen
        </h1>
        <p className="min-w-0 flex-1 basis-72 text-xs text-text-tertiary">En qué va cada persona, qué le falta y de quién depende. Toque a alguien para abrir su ficha.</p>
      </div>
      <Suspense fallback={<p className="rounded-xl border border-border bg-white p-10 text-center text-sm text-text-tertiary">Leyendo en qué va cada persona…</p>}>
        <Contenido mes={elegido} meses={meses} />
      </Suspense>
    </div>
  );
}

async function Contenido({ mes, meses }: { mes: string; meses: { valor: string; texto: string }[] }) {
  const [resumen, vacantes] = await Promise.all([
    leerResumenMes(mes).catch((e) => {
      console.error("[candidatos] resumen:", e);
      return null;
    }),
    getActiveVacancies(),
  ]);
  return <ResumenClient resumen={resumen} mes={mes} meses={meses} vacantes={(vacantes as { id: string; title: string }[]).map((v) => ({ id: v.id, title: v.title }))} />;
}
