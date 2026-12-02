import { type NextRequest, NextResponse } from "next/server";
import { canAccess, getCurrentPermissions, tienePermiso } from "@/lib/permissions";
import { construirExcelSimit, filtroDeParametros, type FiltroReporteSimit } from "@/lib/conductores/simit-servidor";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Reporte del SIMIT de los conductores activos en Excel (2-dic-2026): cada
 * conductor con su última consulta, sus comparendos, acuerdos de pago y cursos.
 * Filtros: ?estado=hallazgo|ok|error|pendiente|sin_consultar&q=texto&dias=N
 * (los mismos de Conductores › SIMIT). Pide el permiso de exportar Conductores.
 */
export async function GET(req: NextRequest) {
  return responder(filtroDeParametros(req.nextUrl.searchParams));
}

/**
 * Desde la pantalla: exporta exactamente lo que se ve en la tabla (con sus
 * filtros de columna), en el campo `cedulas` separado por comas.
 */
export async function POST(req: NextRequest) {
  const form = await req.formData();
  const cedulas = String(form.get("cedulas") ?? "")
    .split(",")
    .map((c) => c.replace(/\D/g, ""))
    .filter(Boolean)
    .slice(0, 5000);
  return responder({ cedulas });
}

async function responder(filtro: FiltroReporteSimit) {
  const perms = await getCurrentPermissions();
  if (!perms.isAdmin && (!canAccess(perms, "conductores") || !tienePermiso(perms, "conductores.exportar"))) {
    return NextResponse.json({ ok: false, error: "Sin permiso para exportar Conductores." }, { status: 403 });
  }
  const buffer = await construirExcelSimit(filtro);
  const hoy = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Bogota" }).format(new Date());
  return new NextResponse(new Uint8Array(buffer), {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="simit-conductores-${hoy}.xlsx"`,
      "Cache-Control": "no-store",
    },
  });
}
