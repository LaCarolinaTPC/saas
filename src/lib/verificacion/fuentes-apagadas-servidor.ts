/**
 * Fuentes de Croma apagadas mientras fallan (10-dic-2026): lectura, apagar,
 * encender y el freno de la cola del cron. Reglas en fuentes-apagadas.ts.
 * Se guardan en el ajuste `croma_fuentes_apagadas` (migración 20261210194542),
 * que no se ve en Tiempos y reglas: se maneja desde la barra de estado. Solo servidor.
 */
import { createAdminClient } from "@/lib/supabase/admin";
import {
  CLAVE_FUENTES_APAGADAS,
  NOMBRE_APAGABLE,
  esFuenteApagable,
  leerFuentesApagadas,
  type FuenteApagable,
  type FuentesApagadas,
} from "./fuentes-apagadas";
import { fuenteFrenada, respondioDesde, type ConsultaParaFreno } from "./fuentes-apagadas-freno";

let cache: { hasta: number; valor: Promise<FuentesApagadas> } | null = null;

/** Las apagadas. Unos segundos en memoria: se pregunta antes de cada consulta. */
export async function fuentesApagadas(): Promise<FuentesApagadas> {
  if (cache && cache.hasta > Date.now()) return cache.valor;
  const valor = (async () => {
    // Sin la migración la fila no existe: nada apagado.
    const { data, error } = await createAdminClient().from("seleccion_ajustes").select("valor").eq("clave", CLAVE_FUENTES_APAGADAS).maybeSingle();
    return error ? {} : leerFuentesApagadas(data?.valor);
  })().catch(() => ({}) as FuentesApagadas);
  cache = { hasta: Date.now() + 15_000, valor };
  return valor;
}

export async function fuenteApagada(fuente: FuenteApagable): Promise<boolean> {
  return Boolean((await fuentesApagadas())[fuente]);
}

export function olvidarFuentesApagadas(): void {
  cache = null;
}

/** Texto para quien pide una consulta a una fuente apagada. */
export function mensajeApagada(fuente: FuenteApagable): string {
  return `${NOMBRE_APAGABLE[fuente]} está apagada mientras Croma no responde: el proceso sigue sin ella y se completa sola cuando vuelva.`;
}

async function guardar(valor: FuentesApagadas, por: string | null, anterior: FuentesApagadas): Promise<{ ok: true } | { ok: false; error: string }> {
  const db = createAdminClient();
  const { data, error } = await db
    .from("seleccion_ajustes")
    .update({ valor, actualizado_por: por, updated_at: new Date().toISOString() })
    .eq("clave", CLAVE_FUENTES_APAGADAS)
    .select("clave");
  if (error) return { ok: false, error: error.message };
  if (!data?.length) return { ok: false, error: "Falta aplicar la migración 20261210194542 (fuentes apagadas)." };
  await db
    .from("seleccion_cambios")
    .insert({ tipo: "ajuste", clave: CLAVE_FUENTES_APAGADAS, campo: "valor", valor_anterior: anterior, valor_nuevo: valor, usuario_email: por })
    .then(
      () => null,
      () => null
    );
  olvidarFuentesApagadas();
  (await import("@/lib/estado-servicios")).olvidarEstadoServicios();
  return { ok: true };
}

export async function apagarFuente(fuente: string, por: string | null): Promise<{ ok: true } | { ok: false; error: string }> {
  if (!esFuenteApagable(fuente)) return { ok: false, error: "Esa fuente no se puede apagar." };
  olvidarFuentesApagadas();
  const antes = await fuentesApagadas();
  if (antes[fuente]) return { ok: true };
  return guardar({ ...antes, [fuente]: { desde: new Date().toISOString(), por } }, por, antes);
}

export async function encenderFuente(fuente: string, por: string | null): Promise<{ ok: true } | { ok: false; error: string }> {
  if (!esFuenteApagable(fuente)) return { ok: false, error: "Esa fuente no se puede encender." };
  olvidarFuentesApagadas();
  const antes = await fuentesApagadas();
  if (!antes[fuente]) return { ok: true };
  const despues = { ...antes };
  delete despues[fuente];
  return guardar(despues, por, antes);
}

/** Las últimas consultas a Croma de esa fuente, de cualquier aspirante (la más nueva primero). */
async function ultimasConsultas(fuente: FuenteApagable, limite = 10): Promise<ConsultaParaFreno[]> {
  const { data } = await createAdminClient()
    .from("verificaciones_externas")
    .select("estado, error, created_at")
    .eq("proveedor", "croma")
    .eq("fuente", fuente)
    .in("estado", ["ok", "hallazgo", "error"])
    .order("created_at", { ascending: false })
    .limit(limite);
  return (data ?? []) as ConsultaParaFreno[];
}

/**
 * Freno de la cola del cron: ¿se deja de probar esa fuente por ahora? Se lee de
 * la base en cada vuelta, así que en la misma pasada, apenas falla la consulta
 * de prueba, los demás aspirantes ya no se consultan.
 */
export async function frenada(fuente: FuenteApagable): Promise<boolean> {
  return fuenteFrenada(await ultimasConsultas(fuente));
}

/** Las frenadas de una lista (para no consultar esas en el aspirante que sigue). */
export async function frenadas<F extends FuenteApagable>(fuentes: readonly F[]): Promise<Set<F>> {
  const r = await Promise.all(fuentes.map(async (f) => [f, await frenada(f)] as const));
  return new Set(r.filter(([, x]) => x).map(([f]) => f));
}

/**
 * Enciende solas las fuentes apagadas que ya respondieron (la consulta de prueba
 * del cron). Devuelve las que se encendieron. Lo pendiente lo completa la cola.
 */
export async function encenderLasQueVolvieron(): Promise<FuenteApagable[]> {
  olvidarFuentesApagadas();
  const apagadas = await fuentesApagadas();
  const volvieron: FuenteApagable[] = [];
  for (const [f, a] of Object.entries(apagadas) as [FuenteApagable, NonNullable<FuentesApagadas[FuenteApagable]>][]) {
    if (respondioDesde(await ultimasConsultas(f, 5), a.desde)) volvieron.push(f);
  }
  if (!volvieron.length) return [];
  const despues = { ...apagadas };
  for (const f of volvieron) delete despues[f];
  const r = await guardar(despues, "Gestivo (volvió a responder)", apagadas);
  return r.ok ? volvieron : [];
}
