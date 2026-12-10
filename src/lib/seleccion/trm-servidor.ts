/**
 * TRM del día: lectura y actualización en la base (10-dic-2026). Solo servidor:
 * va aparte de ./trm (puro) porque costos.ts, que puede llegar al navegador,
 * usa el conversor de allá. Explicación completa en ./trm. Nunca lanza.
 */
import { AUTOR_TRM, interpretarTrms, type TrmDia } from "./trm";

/** Dataset 32sa-8pi3 de la Superfinanciera: una fila por TRM, con desde/hasta. */
const URL_DATASET = "https://www.datos.gov.co/resource/32sa-8pi3.json";

/** Desde cuándo se trae el histórico la primera vez (Selección empezó en nov-2026). */
const HISTORICO_DESDE = "2025-01-01";

/** ¿La TRM automática está encendida? (Sin el ajuste, sí.) */
async function trmAutomatica(): Promise<boolean> {
  const { createAdminClient } = await import("@/lib/supabase/admin");
  const { data } = await createAdminClient().from("seleccion_ajustes").select("valor").eq("clave", "trm_automatica").maybeSingle();
  return !data || data.valor === true || data.valor === "true";
}

/**
 * Las TRM guardadas desde un poco antes de `desdeIso` (para el primer día del rango, la del viernes
 * anterior si cae en fin de semana). Vacío si la TRM automática está apagada (vale el ajuste para
 * todo) o falta la migración.
 */
export async function leerTrmDias(desdeIso: string): Promise<TrmDia[]> {
  try {
    if (!(await trmAutomatica())) return [];
    const { createAdminClient } = await import("@/lib/supabase/admin");
    const desde = new Date(new Date(desdeIso).getTime() - 15 * 24 * 3600_000).toISOString().slice(0, 10);
    const { data, error } = await createAdminClient().from("trm_diaria").select("desde, valor").gte("desde", desde).order("desde").limit(5000);
    if (error) return [];
    return (data ?? []).map((f) => ({ desde: String(f.desde).slice(0, 10), valor: Number(f.valor) })).filter((f) => f.valor > 0);
  } catch {
    return [];
  }
}

export type ResultadoTrm =
  | { ok: true; valor: number; anterior: number | null; cambio: boolean; desde: string; guardadas: number }
  | { ok: false; omitida?: string; error?: string };

/**
 * Trae las TRM oficiales (todo el histórico si la tabla está casi vacía; si no, las del último mes),
 * las guarda en `trm_diaria` y deja la de hoy en el ajuste `trm`, con su registro en el historial.
 */
export async function actualizarTrm(opciones: { fetch?: typeof fetch } = {}): Promise<ResultadoTrm> {
  try {
    const { createAdminClient } = await import("@/lib/supabase/admin");
    const db = createAdminClient();
    if (!(await trmAutomatica())) return { ok: false, omitida: "TRM automática apagada" };
    const { data: ajuste } = await db.from("seleccion_ajustes").select("valor").eq("clave", "trm").maybeSingle();
    if (!ajuste) return { ok: false, omitida: "no existe el ajuste trm" };

    const { count, error: sinTabla } = await db.from("trm_diaria").select("desde", { count: "exact", head: true });
    const historico = !sinTabla && (count ?? 0) < 30;
    const params = new URLSearchParams({ $order: "vigenciadesde DESC", $limit: historico ? "2000" : "40" });
    if (historico) params.set("$where", `vigenciadesde >= '${HISTORICO_DESDE}T00:00:00'`);
    const res = await (opciones.fetch ?? fetch)(`${URL_DATASET}?${params}`, { cache: "no-store", signal: AbortSignal.timeout(15_000) });
    if (!res.ok) return { ok: false, error: `datos.gov.co respondió ${res.status}` };
    const trms = interpretarTrms(await res.json().catch(() => null));
    if (!trms.length) return { ok: false, error: "datos.gov.co no trajo una TRM válida" };

    // El histórico, para convertir cada gasto con la TRM de su día. Sin la tabla (migración), solo el ajuste.
    let guardadas = 0;
    if (!sinTabla) {
      const { error } = await db.from("trm_diaria").upsert(trms.map((t) => ({ desde: t.desde, valor: t.valor })), { onConflict: "desde" });
      if (!error) guardadas = trms.length;
      else console.error("[seleccion] TRM diaria:", error.message);
    }

    const hoy = trms[trms.length - 1];
    const anterior = Number(ajuste.valor);
    const previo = Number.isFinite(anterior) ? anterior : null;
    if (previo === hoy.valor) return { ok: true, valor: hoy.valor, anterior: previo, cambio: false, desde: hoy.desde, guardadas };
    const { error } = await db.from("seleccion_ajustes").update({ valor: hoy.valor, actualizado_por: AUTOR_TRM, updated_at: new Date().toISOString() }).eq("clave", "trm");
    if (error) return { ok: false, error: error.message };
    await db.from("seleccion_cambios").insert({ tipo: "ajuste", clave: "trm", campo: "valor", valor_anterior: ajuste.valor ?? null, valor_nuevo: hoy.valor, usuario_email: AUTOR_TRM });
    return { ok: true, valor: hoy.valor, anterior: previo, cambio: true, desde: hoy.desde, guardadas };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}
