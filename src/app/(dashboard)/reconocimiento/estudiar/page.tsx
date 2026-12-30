import Link from "next/link";
import { redirect } from "next/navigation";
import { GraduationCap } from "lucide-react";
import { HojaRuta } from "@/components/ruta/hoja-ruta";
import { PageHeader } from "@/components/layout/page-header";
import { canAccess, getCurrentPermissions, tienePermiso } from "@/lib/permissions";
import { COLOR_NIVEL, ETIQUETA_NIVEL, textosDeFicha } from "@/lib/ruta/dificultad-reglas";
import { getRutaParaEstudiar, getRutasPublicadas, type RutaParaEstudiar, type RutaPublicada } from "@/lib/ruta/publicadas-servidor";
import { EstudiarClient } from "./client";

export const dynamic = "force-dynamic";

/**
 * Estudiar la ruta (Gestivo Ruta, 29-dic-2026): las rutas publicadas, para que
 * un aspirante o un conductor las repase en un computador de la oficina. Solo
 * lectura. Sin `ruta` muestra la lista.
 */
export default async function EstudiarPage({ searchParams }: { searchParams: Promise<{ ruta?: string }> }) {
  const perms = await getCurrentPermissions();
  if (!tienePermiso(perms, "reconocimiento.ver") && !tienePermiso(perms, "guia_rutas.ver") && !canAccess(perms, "candidatos")) redirect("/");
  const ruta = ((await searchParams).ruta ?? "").trim();

  let datos: RutaParaEstudiar | null = null;
  let rutas: RutaPublicada[] = [];
  let error: string | null = null;
  try {
    if (ruta) datos = await getRutaParaEstudiar(ruta);
    else rutas = await getRutasPublicadas();
  } catch (e) {
    error = e instanceof Error ? e.message : String(e);
  }

  return (
    <div className="min-h-screen bg-[#F8FAFC]">
      <PageHeader
        titulo={ruta || "Estudiar las rutas"}
        icono={GraduationCap}
        volver={ruta ? { href: "/reconocimiento/estudiar", label: "Estudiar las rutas" } : { href: tienePermiso(perms, "reconocimiento.ver") ? "/reconocimiento" : canAccess(perms, "candidatos") ? "/candidatos/reconocimiento" : "/guia-rutas", label: "Volver" }}
      />
      <div className="space-y-4 p-4 md:p-6">
        {error ? (
          <p className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-800">No se pudieron leer las rutas: {error}</p>
        ) : datos ? (
          <EstudiarClient datos={datos} />
        ) : rutas.length ? (
          <ul className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
            {rutas.map((r) => (
              <li key={r.ruta} className="flex flex-col gap-3 rounded-xl border border-[#E2E8F0] bg-white p-4">
                <div className="flex items-start justify-between gap-2">
                  <h2 className="font-semibold text-gray-900">{r.ruta}</h2>
                  <span className="shrink-0 rounded-full px-2.5 py-0.5 text-xs font-semibold" style={{ background: COLOR_NIVEL[r.ficha.nivel], color: "#fff" }}>{ETIQUETA_NIVEL[r.ficha.nivel]}</span>
                </div>
                <p className="text-sm text-gray-600">{textosDeFicha(r.ficha).join(" · ")}</p>
                <div className="mt-auto flex flex-wrap gap-2">
                  <Link href={`/reconocimiento/estudiar?ruta=${encodeURIComponent(r.ruta)}`} className="inline-flex items-center gap-1.5 rounded-lg bg-[#4F46E5] px-3 py-2 text-sm font-medium text-white hover:bg-[#4338CA]">
                    <GraduationCap className="h-4 w-4" /> Estudiar la ruta
                  </Link>
                  <HojaRuta ruta={r.ruta} />
                </div>
              </li>
            ))}
          </ul>
        ) : (
          <p className="rounded-xl border border-[#E2E8F0] bg-white p-4 text-sm text-gray-600">
            {ruta ? "Esta ruta no se ha publicado." : "Todavía no hay rutas publicadas. Se publican en Operativo › Guía de rutas."}
          </p>
        )}
      </div>
    </div>
  );
}
