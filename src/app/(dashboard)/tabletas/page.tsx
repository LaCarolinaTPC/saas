import { redirect } from "next/navigation";
import { TabletSmartphone, TriangleAlert } from "lucide-react";
import { PageHeader } from "@/components/layout/page-header";
import { getCurrentPermissions, tienePermiso } from "@/lib/permissions";
import { aspirantesParaEquipo } from "@/lib/ruta/practicas-servidor";
import { listarPrestamos } from "@/lib/ruta/prestamos-servidor";
import { listarEquipos } from "@/lib/ruta/tabletas-servidor";
import { TabletasClient } from "./tabletas-client";

export const dynamic = "force-dynamic";

/** Tabletas (Gestivo Ruta, 31-dic-2026): los equipos que bajan las rutas publicadas y a quién se le prestan. */
export default async function TabletasPage() {
  const perms = await getCurrentPermissions();
  if (!perms.isAdmin && !tienePermiso(perms, "tabletas.ver")) redirect("/");
  const puedePrestar = perms.isAdmin || tienePermiso(perms, "tabletas.prestar");
  const r = await Promise.all([listarEquipos(), listarPrestamos(), puedePrestar ? aspirantesParaEquipo() : []]).catch((e: unknown) => (e instanceof Error ? e.message : String(e)));

  return (
    <div className="min-h-screen bg-[#F8FAFC]">
      <PageHeader titulo="Tabletas" icono={TabletSmartphone} />
      <div className="space-y-4 p-4 md:p-6">
        {typeof r === "string" ? (
          <div className="flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-800">
            <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" />
            <span className="min-w-0 break-words">
              No se pudieron leer los equipos: {r}. Si dice que falta una tabla, falta aplicar la migración
              20261231201142_gestivo_ruta_tabletas_y_vinculaciones.sql.
            </span>
          </div>
        ) : (
          <TabletasClient {...r[0]} prestamos={r[1]} aspirantes={r[2]} ahora={new Date().getTime()} puedePrestar={puedePrestar} puedeEditar={perms.isAdmin || tienePermiso(perms, "tabletas.editar")} />
        )}
      </div>
    </div>
  );
}
