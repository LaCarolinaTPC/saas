"use server";

/**
 * Acciones de Operativo › Novedades (30-nov-2026): crear una novedad con su
 * primer detalle, agregar detalles (cada uno con su hora), corregir la
 * novedad, quitar un detalle y anular la novedad. Exigen el módulo Operativo
 * con edición.
 */
import { revalidatePath } from "next/cache";
import { createAdminClient } from "@/lib/supabase/admin";
import { canAccess, getCurrentPermissions, puedeEditarEn } from "@/lib/permissions";
import { hoyBogota } from "@/lib/operativo/constants";
import { separarRutas, validarDetalle, validarNovedad, type DatosDetalle, type DatosNovedad } from "@/lib/operativo/novedades-reglas";
import { MIGRACIONES_NOVEDADES, getRutasGema } from "@/lib/operativo/novedades";

const RUTA = "/operativo/novedades";
type Resultado = { ok: true } | { ok: false; error: string };

async function exigirEdicion() {
  const perms = await getCurrentPermissions();
  if (!perms.isAdmin && !canAccess(perms, "operativo")) throw new Error("No tienes acceso al módulo Operativo.");
  if (!perms.isAdmin && !puedeEditarEn(perms, "operativo")) throw new Error("Tu tipo de usuario es de solo consulta.");
  return perms;
}

const fallo = (e: unknown): Resultado => {
  const msg = e instanceof Error ? e.message : String(e);
  if (/operativo_novedades|ciudad|direccion/.test(msg) && /(does not exist|schema cache|Could not find)/i.test(msg)) {
    return { ok: false, error: MIGRACIONES_NOVEDADES };
  }
  return { ok: false, error: msg };
};

/** Crea la novedad con su primer detalle (la hora es obligatoria). */
export async function crearNovedad(input: DatosNovedad & DatosDetalle): Promise<Resultado> {
  try {
    const perms = await exigirEdicion();
    const hoy = hoyBogota();
    // Las rutas se validan contra las de GEMA (3-dic-2026).
    const n = validarNovedad(input, hoy, await getRutasGema(hoy));
    if (!n.ok) throw new Error(n.error);
    const d = validarDetalle(input);
    if (!d.ok) throw new Error(d.error);
    const db = createAdminClient();
    const { data: nueva, error } = await db
      .from("operativo_novedades")
      .insert({ ...n.valor, creado_por: perms.userId, creado_por_email: perms.userEmail })
      .select("id")
      .single();
    if (error || !nueva) throw new Error(error?.message ?? "No se pudo guardar la novedad.");
    const { error: e2 } = await db
      .from("operativo_novedades_detalles")
      .insert({ novedad_id: nueva.id, ...d.valor, creado_por: perms.userId, creado_por_email: perms.userEmail });
    if (e2) {
      // Sin su primer detalle la novedad no queda a medias: se anula (no se borra).
      await db
        .from("operativo_novedades")
        .update({ anulada_at: new Date().toISOString(), anulada_por_email: perms.userEmail, anulada_motivo: "No se pudo guardar el primer detalle." })
        .eq("id", nueva.id);
      throw new Error(e2.message);
    }
    revalidatePath(RUTA);
    return { ok: true };
  } catch (e) {
    return fallo(e);
  }
}

/** Agrega un detalle adicional, con su hora, a una novedad vigente. */
export async function agregarDetalle(novedadId: string, input: DatosDetalle): Promise<Resultado> {
  try {
    const perms = await exigirEdicion();
    const d = validarDetalle(input);
    if (!d.ok) throw new Error(d.error);
    const db = createAdminClient();
    const { data: n } = await db.from("operativo_novedades").select("id, anulada_at").eq("id", novedadId).maybeSingle();
    if (!n) throw new Error("La novedad no existe.");
    if (n.anulada_at) throw new Error("La novedad está anulada: no se le agregan detalles.");
    const { error } = await db
      .from("operativo_novedades_detalles")
      .insert({ novedad_id: novedadId, ...d.valor, creado_por: perms.userId, creado_por_email: perms.userEmail });
    if (error) throw new Error(error.message);
    await db.from("operativo_novedades").update({ updated_at: new Date().toISOString(), actualizado_por_email: perms.userEmail }).eq("id", novedadId);
    revalidatePath(RUTA);
    return { ok: true };
  } catch (e) {
    return fallo(e);
  }
}

/** Corrige la novedad: fecha, novedad principal, lugar y rutas. */
export async function editarNovedad(novedadId: string, input: DatosNovedad): Promise<Resultado> {
  try {
    const perms = await exigirEdicion();
    const hoy = hoyBogota();
    const db = createAdminClient();
    // Las de GEMA, más las que la novedad ya tenía: corregir otra cosa no obliga a quitar
    // una ruta que GEMA dejó de usar.
    const { data: actual } = await db.from("operativo_novedades").select("rutas").eq("id", novedadId).maybeSingle();
    const n = validarNovedad(input, hoy, [...(await getRutasGema(hoy)), ...separarRutas(actual?.rutas as string | null)]);
    if (!n.ok) throw new Error(n.error);
    const { data, error } = await db
      .from("operativo_novedades")
      .update({ ...n.valor, updated_at: new Date().toISOString(), actualizado_por_email: perms.userEmail })
      .eq("id", novedadId)
      .is("anulada_at", null)
      .select("id");
    if (error) throw new Error(error.message);
    if (!data?.length) throw new Error("La novedad no existe o está anulada.");
    revalidatePath(RUTA);
    return { ok: true };
  } catch (e) {
    return fallo(e);
  }
}

/** Quita un detalle mal anotado. La novedad debe conservar al menos uno. */
export async function quitarDetalle(detalleId: string): Promise<Resultado> {
  try {
    const perms = await exigirEdicion();
    const db = createAdminClient();
    const { data: d } = await db.from("operativo_novedades_detalles").select("id, novedad_id").eq("id", detalleId).maybeSingle();
    if (!d) throw new Error("El detalle no existe.");
    const { count } = await db.from("operativo_novedades_detalles").select("id", { count: "exact", head: true }).eq("novedad_id", d.novedad_id);
    if ((count ?? 0) <= 1) throw new Error("Es el único detalle de la novedad: agregue otro antes de quitarlo, o anule la novedad.");
    const { error } = await db.from("operativo_novedades_detalles").delete().eq("id", detalleId);
    if (error) throw new Error(error.message);
    await db.from("operativo_novedades").update({ updated_at: new Date().toISOString(), actualizado_por_email: perms.userEmail }).eq("id", d.novedad_id);
    revalidatePath(RUTA);
    return { ok: true };
  } catch (e) {
    return fallo(e);
  }
}

/** Anula la novedad (no se borra): queda con el motivo, quién y cuándo. */
export async function anularNovedad(novedadId: string, motivo: string): Promise<Resultado> {
  try {
    const perms = await exigirEdicion();
    const m = String(motivo ?? "").trim();
    if (!m) throw new Error("Escriba por qué se anula la novedad.");
    if (m.length > 300) throw new Error("El motivo no puede pasar de 300 caracteres.");
    const { data, error } = await createAdminClient()
      .from("operativo_novedades")
      .update({ anulada_at: new Date().toISOString(), anulada_por_email: perms.userEmail, anulada_motivo: m })
      .eq("id", novedadId)
      .is("anulada_at", null)
      .select("id");
    if (error) throw new Error(error.message);
    if (!data?.length) throw new Error("La novedad no existe o ya estaba anulada.");
    revalidatePath(RUTA);
    return { ok: true };
  } catch (e) {
    return fallo(e);
  }
}
