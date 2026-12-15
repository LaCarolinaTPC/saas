/**
 * Una sola consulta a la vez por fuente y aspirante (15-dic-2026).
 *
 * Cada mensaje del aspirante es un turno aparte, en otra instancia del
 * servidor. Mientras Croma responde (de 20 a 90 segundos) no hay nada guardado,
 * así que el «👍» siguiente volvía a lanzar las mismas consultas: se pagó de más
 * casi una de cada cinco. La tabla `seleccion_consultas_en_curso` (clave única
 * por proceso y fuente) hace de candado entre instancias. Solo servidor.
 *
 * Si la tabla no existe o falla, se consulta igual: es preferible pagar dos
 * veces que dejar a alguien sin revisar.
 */
import { createAdminClient } from "@/lib/supabase/admin";

const TABLA = "seleccion_consultas_en_curso";
/** Más que esto y el turno que la tomó ya no existe (Vercel lo corta a los 5 minutos). */
export const CANDADO_VENCE_MS = 5 * 60_000;

type Db = ReturnType<typeof createAdminClient>;

/** Devuelve cómo soltarlo, o null si otro turno ya está consultando esa fuente. */
export async function tomarConsulta(procesoId: string, fuente: string, db: Db = createAdminClient()): Promise<(() => Promise<void>) | null> {
  const desde = new Date().toISOString();
  const soltar = async () => {
    const { error } = await db.from(TABLA).delete().eq("proceso_id", procesoId).eq("fuente", fuente).eq("desde", desde);
    if (error) console.error("[consultas en curso] no se pudo soltar:", error.message);
  };
  const { error } = await db.from(TABLA).insert({ proceso_id: procesoId, fuente, desde });
  if (!error) return soltar;
  if (error.code !== "23505") return async () => {};
  const { data } = await db
    .from(TABLA)
    .update({ desde })
    .eq("proceso_id", procesoId)
    .eq("fuente", fuente)
    .lt("desde", new Date(Date.now() - CANDADO_VENCE_MS).toISOString())
    .select("fuente");
  return data?.length ? soltar : null;
}

/** Hace la consulta si nadie más la está haciendo; si no, devuelve `ocupada`. */
export async function unaALaVez<T>(procesoId: string, fuente: string, consultar: () => Promise<T>, ocupada: T, db?: Db): Promise<T> {
  const soltar = await tomarConsulta(procesoId, fuente, db);
  if (!soltar) return ocupada;
  try {
    return await consultar();
  } finally {
    await soltar();
  }
}

/** ¿Alguna fuente de este aspirante se está consultando ahora mismo? */
export async function hayConsultaEnCurso(procesoId: string, fuentes: readonly string[], db: Db = createAdminClient()): Promise<boolean> {
  const { data } = await db
    .from(TABLA)
    .select("fuente")
    .eq("proceso_id", procesoId)
    .in("fuente", [...fuentes])
    .gte("desde", new Date(Date.now() - CANDADO_VENCE_MS).toISOString())
    .limit(1);
  return !!data?.length;
}

/** Espera a que termine la que está en curso. true si terminó dentro del plazo. */
export async function esperarConsulta(procesoId: string, fuente: string, ms: number, db: Db = createAdminClient(), cada = 3_000): Promise<boolean> {
  const fin = Date.now() + ms;
  while (Date.now() + cada <= fin) {
    await new Promise((ok) => setTimeout(ok, cada));
    if (!(await hayConsultaEnCurso(procesoId, [fuente], db))) return true;
  }
  return false;
}
