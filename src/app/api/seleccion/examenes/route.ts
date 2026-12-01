import { NextRequest, NextResponse } from "next/server";
import { canAccess, getCurrentPermissions } from "@/lib/permissions";
import { resolverPeriodoReporte } from "@/lib/seleccion/reporte-examenes";
import { construirExcelExamenes } from "@/lib/seleccion/reporte-examenes-servidor";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Excel de exámenes médicos por periodo (1-dic-2026), para revisar la prefactura
 * de los laboratorios: ?desde=AAAA-MM-DD&hasta=AAAA-MM-DD&laboratorio=RESCATE&estado=contratado
 * (sin fechas, el mes en curso; sin laboratorio ni estado, todos).
 */
export async function GET(req: NextRequest) {
  const perms = await getCurrentPermissions();
  if (!canAccess(perms, "candidatos")) {
    return NextResponse.json({ ok: false, error: "Sin permiso para el módulo Candidatos." }, { status: 403 });
  }
  const sp = req.nextUrl.searchParams;
  const hoy = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Bogota" }).format(new Date());
  const periodo = resolverPeriodoReporte(sp.get("desde"), sp.get("hasta"), hoy);
  const laboratorio = (sp.get("laboratorio") ?? "").trim().slice(0, 80) || null;
  const estado = (sp.get("estado") ?? "").trim().slice(0, 40) || null;
  const buffer = await construirExcelExamenes(periodo, { laboratorio, estado });
  const sufijo = laboratorio ? `_${laboratorio.toLowerCase().replace(/[^a-z0-9]+/g, "-")}` : "";
  return new NextResponse(new Uint8Array(buffer), {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="examenes_medicos_${periodo.desde}_a_${periodo.hasta}${sufijo}.xlsx"`,
      "Cache-Control": "no-store",
    },
  });
}
