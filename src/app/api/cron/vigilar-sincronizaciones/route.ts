import { NextRequest, NextResponse } from "next/server";
import { revisarYAvisar } from "@/lib/sincronizacion/servidor";

export const runtime = "nodejs";
export const maxDuration = 60;
export const dynamic = "force-dynamic";

/**
 * Cada hora, al minuto 40 (docs/crons.md): mira si las sincronizaciones están al
 * día (GEMA, MGX, GPS, biométrico…) y, si no, escribe a los correos de
 * Tesorería › Parámetros. A cada corrida diaria la juzga 30 minutos después de
 * su hora.
 */
export async function GET(request: NextRequest) {
  const secret = process.env.CRON_SECRET;
  // Falla cerrado: sin CRON_SECRET configurado nadie puede dispararlo.
  if (!secret || request.headers.get("authorization") !== `Bearer ${secret}`) {
    return NextResponse.json({ error: "No autorizado" }, { status: 401 });
  }
  try {
    return NextResponse.json({ ok: true, ...(await revisarYAvisar()) });
  } catch (e) {
    console.error("[cron vigilar-sincronizaciones]", e);
    return NextResponse.json({ ok: false, error: e instanceof Error ? e.message : String(e) }, { status: 500 });
  }
}
