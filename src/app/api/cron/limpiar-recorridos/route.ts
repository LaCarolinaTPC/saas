import { NextRequest, NextResponse } from "next/server";
import { limpiarRecorridosViejos } from "@/lib/ruta/practicas-servidor";

export const runtime = "nodejs";
export const maxDuration = 60;
export const dynamic = "force-dynamic";

/**
 * Cada día (docs/crons.md): borra los recorridos de Gestivo Ruta de más de seis
 * meses. La práctica y su resumen quedan.
 */
export async function GET(request: NextRequest) {
  const secret = process.env.CRON_SECRET;
  // Falla cerrado: sin CRON_SECRET configurado nadie puede dispararlo.
  if (!secret || request.headers.get("authorization") !== `Bearer ${secret}`) {
    return NextResponse.json({ error: "No autorizado" }, { status: 401 });
  }
  try {
    return NextResponse.json({ ok: true, borrados: await limpiarRecorridosViejos() });
  } catch (e) {
    console.error("[cron limpiar-recorridos]", e);
    return NextResponse.json({ ok: false, error: e instanceof Error ? e.message : String(e) }, { status: 500 });
  }
}
