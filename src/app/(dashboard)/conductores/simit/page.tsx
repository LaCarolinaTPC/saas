import { redirect } from "next/navigation";
import { PageHeader } from "@/components/layout/page-header";
import { canAccess, getCurrentPermissions, puedeEditarEn, tienePermiso } from "@/lib/permissions";
import { consultasDelMes, filasReporteSimit } from "@/lib/conductores/simit-servidor";
import { SimitConductoresClient } from "./simit-client";

export const dynamic = "force-dynamic";
// La consulta masiva llama a Croma conductor por conductor (hasta ~45 s cada uno).
export const maxDuration = 120;

/**
 * SIMIT de los conductores activos (2-dic-2026): cada conductor con su última
 * consulta, la consulta masiva (marcar y consultar) y el reporte en Excel.
 */
export default async function SimitConductoresPage() {
  const perms = await getCurrentPermissions();
  if (!perms.isAdmin && !canAccess(perms, "conductores")) redirect("/");
  const [{ disponible, filas }, delMes] = await Promise.all([filasReporteSimit(), consultasDelMes().catch(() => 0)]);
  return (
    <div className="min-h-screen bg-[#F8FAFC]">
      <PageHeader volver={{ href: "/conductores", label: "Conductores" }} />
      <div className="mx-auto max-w-7xl space-y-4 px-6 py-6">
        <div>
          <h1 className="text-xl font-semibold text-gray-900">SIMIT de los conductores activos</h1>
          <p className="text-sm text-gray-500">
            Comparendos y acuerdos de pago según el SIMIT (consultado en Croma). Cada consulta se cobra y cuenta aparte del tope de Selección.
          </p>
        </div>
        <SimitConductoresClient
          filas={filas}
          disponible={disponible}
          consultasMes={delMes}
          puedeConsultar={puedeEditarEn(perms, "conductores")}
          puedeExportar={perms.isAdmin || tienePermiso(perms, "conductores.exportar")}
        />
      </div>
    </div>
  );
}
