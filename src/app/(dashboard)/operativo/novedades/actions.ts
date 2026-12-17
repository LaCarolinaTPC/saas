"use server";

/**
 * Acciones de Operativo › Novedades (30-nov-2026): crear una novedad con su
 * primer detalle, agregar detalles (cada uno con su hora), corregir la
 * novedad, quitar un detalle y anular la novedad; y buscarlas en la web para
 * verificarlas (4-dic-2026). Exigen el módulo Operativo con edición.
 */
import { revalidatePath } from "next/cache";
import { createAdminClient } from "@/lib/supabase/admin";
import { canAccess, getCurrentPermissions, puedeEditarEn } from "@/lib/permissions";
import { hoyBogota } from "@/lib/operativo/constants";
import { separarRutas, validarDetalle, validarNovedad, type DatosDetalle, type DatosNovedad } from "@/lib/operativo/novedades-reglas";
import { MIGRACIONES_NOVEDADES, MIGRACION_VERIFICACION, faltaVerificacion, getNovedades, getRutasGema } from "@/lib/operativo/novedades";
import { MAX_POR_CLIC, esVerificable } from "@/lib/operativo/novedades-verificacion";
import { buscarNovedadEnWeb } from "@/lib/operativo/novedades-verificacion-servidor";
import { MIGRACION_DIRECCION_GOOGLE, faltaDireccionGoogle, type DireccionGoogle } from "@/lib/operativo/novedades-direccion";
import { verificarDireccionEnGoogle } from "@/lib/operativo/novedades-direccion-servidor";
import { normalizarDireccion, validarDireccion, type DireccionCo } from "@/lib/direccion-colombia";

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
  if (faltaDireccionGoogle(msg)) return { ok: false, error: MIGRACION_DIRECCION_GOOGLE };
  if (/operativo_novedades|ciudad|direccion/.test(msg) && /(does not exist|schema cache|Could not find)/i.test(msg)) {
    return { ok: false, error: MIGRACIONES_NOVEDADES };
  }
  return { ok: false, error: msg };
};

/**
 * La dirección verificada con Google, lista para guardar (17-dic-2026). Se comprueba siempre al
 * guardar, se haya pulsado o no «Comprobar», y solo se guarda si queda «confirmada»: con «no
 * encontrada» o «aproximada» (conoce la vía pero no confirma el número, la corrigió o la ubica
 * en otro municipio) NO se guarda y se dice por qué. Solo si Google no responde o no hay llave se guarda sin verificar (null), para
 * no parar a Operativo por una caída de Google; se verifica después con el botón.
 */
async function direccionEnGoogle(v: { direccion: DireccionCo | null; lugar: string | null; ciudad: string | null }, por: string | null): Promise<DireccionGoogle | null> {
  const r = await verificarDireccionEnGoogle(v, por);
  if (!r.ok) return null;
  if (r.resultado.estado !== "confirmada") {
    throw new Error(`${r.resultado.nota ?? "Google no confirmó la dirección."} Corrija la dirección (o la ciudad) para poder guardar.`);
  }
  return r.resultado;
}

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
    const fila = { ...n.valor, creado_por: perms.userId, creado_por_email: perms.userEmail };
    const insertar = (f: Record<string, unknown>) => db.from("operativo_novedades").insert(f).select("id").single();
    const google = await direccionEnGoogle(n.valor, perms.userEmail);
    let { data: nueva, error } = await insertar(google ? { ...fila, direccion_google: google } : fila);
    // Sin la migración de la dirección en Google, la novedad se guarda igual, sin verificar.
    if (error && google && faltaDireccionGoogle(error.message)) ({ data: nueva, error } = await insertar(fila));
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
    const { data: actual } = await db.from("operativo_novedades").select("rutas, fecha, categoria, lugar, ciudad").eq("id", novedadId).maybeSingle();
    const n = validarNovedad(input, hoy, [...(await getRutasGema(hoy)), ...separarRutas(actual?.rutas as string | null)]);
    if (!n.ok) throw new Error(n.error);
    const actualizar = (cambios: Record<string, unknown>) =>
      db.from("operativo_novedades").update(cambios).eq("id", novedadId).is("anulada_at", null).select("id");
    const cambios = { ...n.valor, updated_at: new Date().toISOString(), actualizado_por_email: perms.userEmail };
    // Si cambió lo que se buscó en la web (fecha, tipo, lugar o ciudad), la verificación ya no
    // corresponde: se borra y se puede volver a buscar. Las rutas no salen en noticias.
    const cambioLoBuscado =
      !!actual && (actual.fecha !== n.valor.fecha || actual.categoria !== n.valor.categoria || (actual.lugar ?? null) !== n.valor.lugar || (actual.ciudad ?? null) !== n.valor.ciudad);
    const sinVerificar = { verificacion_estado: null, verificacion_fuentes: [], verificacion_resumen: null, verificada_at: null, verificada_por_email: null };
    // Si cambió el lugar o la ciudad, lo que dijo Google ya no corresponde: se vuelve a consultar
    // (y si Google no responde queda sin verificar, no con lo de la dirección anterior).
    const cambioDireccion = !!actual && ((actual.lugar ?? null) !== n.valor.lugar || (actual.ciudad ?? null) !== n.valor.ciudad);
    const conGoogle = cambioDireccion ? { direccion_google: await direccionEnGoogle(n.valor, perms.userEmail) } : {};
    const conWeb = cambioLoBuscado ? sinVerificar : {};
    let { data, error } = await actualizar({ ...cambios, ...conWeb, ...conGoogle });
    if (error && faltaDireccionGoogle(error.message)) ({ data, error } = await actualizar({ ...cambios, ...conWeb }));
    if (error && faltaVerificacion(error.message)) ({ data, error } = await actualizar(cambios));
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

export type ResultadoVerificar =
  | { ok: true; revisadas: number; verificadas: number; noEncontradas: number; errores: string[]; quedan: number }
  | { ok: false; error: string };

/**
 * Busca en la web las novedades (4-dic-2026) y las marca verificadas con su fuente, o «no
 * encontrada». Con `id`, solo esa (aunque ya estuviera verificada). Sin él, las del periodo que
 * se pueden verificar y todavía no lo están (las «no encontradas» se vuelven a buscar: las
 * noticias a veces salen después), de a MAX_POR_CLIC por clic, las más recientes primero.
 */
export async function verificarNovedades(p: { id?: string; desde: string; hasta: string }): Promise<ResultadoVerificar> {
  try {
    const perms = await exigirEdicion();
    const { novedades, error, sinVerificacion } = await getNovedades(p.desde, p.hasta);
    if (error) throw new Error(error);
    if (sinVerificacion) throw new Error(MIGRACION_VERIFICACION);
    const candidatas = p.id
      ? novedades.filter((n) => n.id === p.id)
      : novedades.filter((n) => esVerificable(n.categoria) && n.verificacion?.estado !== "verificada");
    if (p.id && !candidatas.length) throw new Error("La novedad no existe, está anulada o no está en el periodo.");
    if (p.id && !esVerificable(candidatas[0].categoria)) throw new Error("Esta novedad es interna (flota, personal o fallas): no sale en noticias.");
    const lote = candidatas.slice(0, MAX_POR_CLIC);
    const db = createAdminClient();
    let verificadas = 0;
    let noEncontradas = 0;
    const errores: string[] = [];
    // De a tres a la vez: cada búsqueda tarda unos segundos.
    for (let i = 0; i < lote.length; i += 3) {
      await Promise.all(
        lote.slice(i, i + 3).map(async (n) => {
          try {
            const r = await buscarNovedadEnWeb(n);
            const { error: e } = await db
              .from("operativo_novedades")
              .update({
                verificacion_estado: r.estado,
                verificacion_fuentes: r.fuentes,
                verificacion_resumen: r.resumen,
                verificada_at: new Date().toISOString(),
                verificada_por_email: perms.userEmail,
              })
              .eq("id", n.id);
            if (e) throw new Error(e.message);
            if (r.estado === "verificada") verificadas++;
            else noEncontradas++;
          } catch (e) {
            errores.push(`${n.fecha} ${n.lugar ?? ""}: ${e instanceof Error ? e.message : String(e)}`.trim());
          }
        })
      );
    }
    revalidatePath(RUTA);
    return { ok: true, revisadas: lote.length, verificadas, noEncontradas, errores, quedan: candidatas.length - lote.length };
  } catch (e) {
    const f = fallo(e);
    return { ok: false, error: f.ok ? "No se pudo verificar." : f.error };
  }
}

export type ResultadoDireccion = { ok: true; google: DireccionGoogle } | { ok: false; error: string };

/**
 * Comprueba en Google la dirección que se está escribiendo en el formulario, antes de guardar
 * (17-dic-2026). No guarda nada.
 */
export async function comprobarDireccion(direccion: Partial<DireccionCo>): Promise<ResultadoDireccion> {
  try {
    const perms = await exigirEdicion();
    const d = validarDireccion(direccion);
    if (!d.ok) throw new Error(d.error);
    if (!d.valor) throw new Error("Escriba primero la dirección.");
    const r = await verificarDireccionEnGoogle({ direccion: d.valor.direccion, lugar: d.valor.texto, ciudad: d.valor.ciudad }, perms.userEmail);
    return r.ok ? { ok: true, google: r.resultado } : { ok: false, error: r.error };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

/** Verifica (o vuelve a verificar) en Google la dirección de una novedad ya guardada y deja el resultado. */
export async function verificarDireccionNovedad(novedadId: string): Promise<ResultadoDireccion> {
  try {
    const perms = await exigirEdicion();
    const db = createAdminClient();
    const { data: n, error } = await db.from("operativo_novedades").select("id, lugar, ciudad, direccion, anulada_at").eq("id", novedadId).maybeSingle();
    if (error) throw new Error(error.message);
    if (!n) throw new Error("La novedad no existe.");
    if (n.anulada_at) throw new Error("La novedad está anulada.");
    const r = await verificarDireccionEnGoogle(
      { direccion: n.direccion ? normalizarDireccion(n.direccion as Partial<DireccionCo>) : null, lugar: n.lugar as string | null, ciudad: n.ciudad as string | null },
      perms.userEmail
    );
    if (!r.ok) throw new Error(r.error);
    const { error: e2 } = await db.from("operativo_novedades").update({ direccion_google: r.resultado }).eq("id", novedadId);
    if (e2) throw new Error(e2.message);
    revalidatePath(RUTA);
    return { ok: true, google: r.resultado };
  } catch (e) {
    const f = fallo(e);
    return { ok: false, error: f.ok ? "No se pudo verificar la dirección." : f.error };
  }
}
