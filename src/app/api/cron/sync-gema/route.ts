import { NextRequest, NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { runSync } from "@/lib/gema/sync";
import { abrirCorridaGema, cerrarCorridaGema, CorridaEnCurso } from "@/lib/gema/corridas";
import { consolidarAbiertos } from "@/lib/financiera/consolidacion";
import { evaluarHitos } from "@/lib/padrino/servidor";
import { avisarHitosAprobados, avisarHitosPorAprobar } from "@/lib/padrino/aviso-aprobacion-servidor";
import { hoyBogota } from "@/lib/padrino/datos";
import { sincronizarControlExamenes } from "@/lib/sst/examenes-sincronizar";
import { registrarPasosGema } from "@/lib/sincronizacion/servidor";

// El sync se ejecuta en Node (mysql2 no corre en edge) y puede tardar en el
// backfill inicial. 300s es el máximo del plan Hobby de Vercel; por eso
// puntos_virtuales (~90.000 filas/día) limita los días por corrida
// (GEMA_PV_MAX_DIAS) en vez de alargar la función: cada corrida persiste su
// avance y la siguiente continúa donde quedó.
export const runtime = "nodejs";
export const maxDuration = 300;
export const dynamic = "force-dynamic";

// Fecha desde la que se carga el histórico operacional (decisión: 2026+).
const BACKFILL_DESDE = "2026-01-01";

// Los datos operacionales de GEMA se modifican después de creados (recaudos
// extemporáneos, ajustes de liquidación), así que cada corrida re-sincroniza
// siempre esta ventana hacia atrás. Los upserts hacen que reprocesar sea
// idempotente: actualiza lo que cambió sin duplicar ni borrar.
const LOOKBACK_DIAS = Number(process.env.GEMA_SYNC_LOOKBACK_DIAS ?? 45);

function hoyISO(): string {
  return new Date().toISOString().slice(0, 10);
}

function isoHaceDias(dias: number): string {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() - dias);
  return d.toISOString().slice(0, 10);
}

/**
 * Cron diario (Vercel, en vercel.json; ver docs/crons.md). Se llama
 * con el header `Authorization: Bearer <CRON_SECRET>`. También se puede invocar a mano con
 * ?from=YYYY-MM-DD&to=YYYY-MM-DD para forzar un rango concreto.
 */
export async function GET(request: NextRequest) {
  const secret = process.env.CRON_SECRET;
  const auth = request.headers.get("authorization");
  // Falla cerrado: sin CRON_SECRET configurado nadie puede dispararlo.
  if (!secret || auth !== `Bearer ${secret}`) {
    return NextResponse.json({ error: "No autorizado" }, { status: 401 });
  }

  const url = request.nextUrl.searchParams;
  const to = url.get("to") ?? hoyISO();

  // Rango operacional: siempre re-sincroniza los últimos LOOKBACK_DIAS (los
  // recaudos e históricos se modifican después de creados), y más atrás si
  // los cierres de GEMA van más atrasados que eso. Backfill si nunca corrió.
  let from = url.get("from");
  if (!from) {
    const db = createAdminClient();
    const { data } = await db
      .from("gema_sync_state")
      .select("last_synced_date")
      .eq("dataset", "cierres")
      .maybeSingle();
    const marcador = (data?.last_synced_date as string | null) ?? BACKFILL_DESDE;
    const lookback = isoHaceDias(LOOKBACK_DIAS);
    from = marcador < lookback ? marcador : lookback;
    if (from < BACKFILL_DESDE) from = BACKFILL_DESDE;
  }
  const fromDate: string = from;

  // Bitácora y candado: si alguien está sincronizando a mano en este momento,
  // el cron no corre encima (dos corridas reemplazando los mismos días podían
  // duplicar filas). Queda anotado y la de la mano trae lo mismo.
  const db = createAdminClient();
  let corridaId: number | null;
  try {
    corridaId = await abrirCorridaGema(db, { origen: "cron", desde: fromDate, hasta: to });
  } catch (e) {
    if (e instanceof CorridaEnCurso) {
      return NextResponse.json({ ok: false, omitida: true, motivo: e.message }, { status: 409 });
    }
    throw e;
  }
  const arranque = Date.now();

  try {
    let results;
    try {
      results = await runSync(fromDate, to, undefined, { corridaId });
    } catch (e) {
      await cerrarCorridaGema(db, corridaId, { error: e instanceof Error ? e.message : String(e), duracionMs: Date.now() - arranque });
      throw e;
    }
    await cerrarCorridaGema(db, corridaId, { resultados: results, duracionMs: Date.now() - arranque });
    const errores = results.filter((r) => r.error);

    // Financiera se consolida justo después del sync, porque el ingreso de
    // tercero es el cierre del día de GEMA y esta corrida es la que lo trae.
    // Va aquí y no en un cron propio para que corra justo DESPUÉS del sync: en
    // el plan Hobby un cron se dispara en algún momento de su hora (±59 min) y
    // podría adelantarse. Un fallo suyo no oculta el resultado del sync.
    let financiera: Record<string, unknown>;
    try {
      const r = await consolidarAbiertos("cron");
      financiera = {
        ok: true,
        marcaGema: r.marcaGema,
        consolidados: r.periodos.filter((p) => !p.omitido).map((p) => p.periodo),
        cerrados: r.cerrados,
        duracionMs: r.duracionMs,
      };
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      console.error("[cron sync-gema] consolidación de Financiera:", e);
      financiera = { ok: false, error: msg };
    }

    // Plan Padrino: los hitos se evalúan con el estado de conductores y
    // empleados que acaba de traer el sync (spec RQ-05). Mismo motivo que
    // Financiera para ir aquí; un fallo suyo no oculta el resultado del sync.
    let planPadrino: Record<string, unknown>;
    try {
      const actor = { userId: null, userEmail: "cron" };
      planPadrino = { ok: true, ...(await evaluarHitos(hoyBogota(), actor)) };
      // Correo a quien aprueba, con lo que quedó por aprobar y no se ha avisado. No lanza.
      planPadrino.aviso = await avisarHitosPorAprobar(actor);
      // Reintenta los avisos de «ya se aprobó» que no salieron en su momento.
      planPadrino.avisoAprobados = await avisarHitosAprobados(actor);
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      console.error("[cron sync-gema] hitos del Plan Padrino:", e);
      planPadrino = { ok: false, error: msg };
    }

    // Exámenes periódicos (SST): el control refleja los ingresos y retiros
    // que acaba de traer el sync. Mismo motivo que los anteriores para ir
    // aquí; un fallo suyo no oculta el resultado del sync.
    let examenesPeriodicos: Record<string, unknown>;
    try {
      const r = await sincronizarControlExamenes(db, { origen: "cron" });
      examenesPeriodicos = { ...r, plan: undefined };
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      console.error("[cron sync-gema] control de exámenes periódicos:", e);
      examenesPeriodicos = { ok: false, error: msg };
    }

    // Deja dicho cómo terminaron, para avisar por correo si alguno falló
    // (Tesorería › Parámetros): antes solo quedaba en los registros de Vercel.
    const fallo = (r: Record<string, unknown>) => (typeof r.error === "string" ? r.error : undefined);
    await registrarPasosGema({ financiera: fallo(financiera), padrino: fallo(planPadrino), examenes: fallo(examenesPeriodicos) });

    return NextResponse.json(
      { ok: errores.length === 0, rango: { from: fromDate, to }, results, financiera, planPadrino, examenesPeriodicos },
      { status: errores.length ? 207 : 200 }
    );
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    return NextResponse.json({ ok: false, error: msg }, { status: 500 });
  }
}
