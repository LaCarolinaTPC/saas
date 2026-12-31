/**
 * Gestivo Ruta: entregar y recibir los equipos. Solo servidor; quien llama
 * revisa los permisos. Tabla `ruta_prestamos` (migración gestivo_ruta_prestamos).
 */
import { createAdminClient } from "@/lib/supabase/admin";
import { notificarLista, urlApp } from "@/lib/seleccion/notificaciones-servidor";
import { horaDeAvisar, sinDevolver, ultimoCorte, type PrestamoEquipo } from "./prestamos-reglas";

const falla = (tabla: string, e: { message: string }) => new Error(`${tabla}: ${e.message}`);
/** Sin la migración no hay préstamos, y lo demás sigue sirviendo. */
const sinTabla = (e: { code?: string }) => e.code === "42P01" || e.code === "42703" || e.code === "PGRST205";

export type EstadoRecibido = "bien" | "con_problema";
export interface Prestamo extends PrestamoEquipo {
  tabletaId: string;
  esConductor: boolean;
  entregadoPor: string | null;
  entregadoAt: string;
  recibidoPor: string | null;
  recibidoAt: string | null;
  estadoEquipo: EstadoRecibido | null;
  nota: string | null;
  /** Prácticas de esa persona que el equipo ha subido desde que se entregó. Solo en los abiertos. */
  practicas: number;
}

/** Los abiertos y los últimos que volvieron. */
export async function listarPrestamos(): Promise<Prestamo[]> {
  const db = createAdminClient();
  const { data, error } = await db
    .from("ruta_prestamos").select("id, tableta_id, persona_tipo, proceso_id, nombre, ruta, entregado_por, entregado_at, recibido_por, recibido_at, estado_equipo, nota")
    .order("recibido_at", { ascending: false, nullsFirst: true }).limit(60);
  if (error) {
    if (sinTabla(error)) return [];
    throw falla("ruta_prestamos", error);
  }
  const abiertos = data.filter((x) => !x.recibido_at);
  let subidas: { tableta_id: string | null; proceso_id: string | null; prestamo_id: string | null; recibido_at: string }[] = [];
  if (abiertos.length) {
    const r = await db
      .from("ruta_practicas").select("tableta_id, proceso_id, prestamo_id, recibido_at")
      .in("tableta_id", abiertos.map((x) => x.tableta_id)).gte("recibido_at", abiertos.map((x) => x.entregado_at as string).sort()[0]);
    if (r.error && !sinTabla(r.error)) throw falla("ruta_practicas", r.error);
    subidas = r.data ?? [];
  }
  // De un aspirante cuentan las que subió este equipo desde que se le entregó.
  const suya = (x: (typeof data)[number], s: (typeof subidas)[number]) =>
    s.prestamo_id === x.id || (x.proceso_id != null && s.proceso_id === x.proceso_id && s.tableta_id === x.tableta_id && Date.parse(s.recibido_at) >= Date.parse(x.entregado_at));
  return data.map((x) => ({
    id: x.id, tabletaId: x.tableta_id, procesoId: x.proceso_id, esConductor: x.persona_tipo === "conductor", nombre: x.nombre, ruta: x.ruta, entregadoPor: x.entregado_por, entregadoAt: x.entregado_at,
    recibidoPor: x.recibido_por, recibidoAt: x.recibido_at, estadoEquipo: x.estado_equipo as EstadoRecibido | null, nota: x.nota,
    practicas: x.recibido_at ? 0 : subidas.filter((s) => suya(x, s)).length,
  }));
}

/** Quién tiene este equipo, para la app. */
export async function prestamoDeEquipo(tabletaId: string): Promise<PrestamoEquipo | null> {
  const { data, error } = await createAdminClient().from("ruta_prestamos").select("id, proceso_id, nombre, ruta").eq("tableta_id", tabletaId).is("recibido_at", null).maybeSingle();
  if (error) {
    if (sinTabla(error)) return null;
    throw falla("ruta_prestamos", error);
  }
  return data && { id: data.id, procesoId: data.proceso_id, nombre: data.nombre, ruta: data.ruta };
}

async function persona(p: { procesoId: string } | { cedula: string }) {
  const db = createAdminClient();
  if ("procesoId" in p) {
    const { data, error } = await db.from("procesos_contratacion").select("nombre, cedula").eq("id", p.procesoId).maybeSingle();
    if (error) throw falla("procesos_contratacion", error);
    if (!data) throw new Error("Ese aspirante ya no está en Gestivo.");
    return { persona_tipo: "aspirante", proceso_id: p.procesoId, cedula: data.cedula as string | null, nombre: (data.nombre as string | null) ?? "Aspirante sin nombre" };
  }
  const { data, error } = await db.from("conductores").select("nombre, estado").eq("cedula", p.cedula).limit(1).maybeSingle();
  if (error) throw falla("conductores", error);
  if (!data) throw new Error(`No hay ningún conductor con la cédula ${p.cedula}.`);
  if (data.estado !== "ACTIVO") throw new Error(`${data.nombre} no está activo como conductor.`);
  return { persona_tipo: "conductor", proceso_id: null, cedula: p.cedula, nombre: data.nombre as string };
}

/** Devuelve el nombre de quien se lo lleva. */
export async function entregarEquipo(tabletaId: string, quien: { procesoId: string } | { cedula: string }, ruta: string, email: string | null): Promise<string> {
  const db = createAdminClient();
  const [t, pub, p] = await Promise.all([
    db.from("ruta_tabletas").select("situacion, key_prefix").eq("id", tabletaId).maybeSingle(),
    db.from("ruta_publicaciones").select("ruta").eq("ruta", ruta).eq("vigente", true).maybeSingle(),
    persona(quien),
  ]);
  if (t.error) throw falla("ruta_tabletas", t.error);
  if (pub.error) throw falla("ruta_publicaciones", pub.error);
  if (t.data?.situacion !== "activa" || !t.data.key_prefix) throw new Error("Ese equipo no está listo para entregar.");
  if (!pub.data) throw new Error("Esa ruta no está publicada.");
  const { error } = await db.from("ruta_prestamos").insert({ tableta_id: tabletaId, ...p, ruta, entregado_por: email });
  if (error) throw error.code === "23505" ? new Error("Ese equipo ya está prestado.") : falla("ruta_prestamos", error);
  return p.nombre;
}

/** Con un problema, el equipo pasa a Sistemas. */
export async function recibirEquipo(prestamoId: string, estado: EstadoRecibido, nota: string | null, email: string | null): Promise<void> {
  const db = createAdminClient();
  const { data, error } = await db
    .from("ruta_prestamos").update({ recibido_at: new Date().toISOString(), recibido_por: email, estado_equipo: estado, nota })
    .eq("id", prestamoId).is("recibido_at", null).select("tableta_id").maybeSingle();
  if (error) throw falla("ruta_prestamos", error);
  if (!data) throw new Error("Ese equipo ya se había recibido.");
  if (estado === "con_problema") {
    const r = await db.from("ruta_tabletas").update({ situacion: "con_sistemas" }).eq("id", data.tableta_id).eq("situacion", "activa");
    if (r.error) throw falla("ruta_tabletas", r.error);
  }
}

/** Un correo al día, después de las 6 p. m., con los que no han vuelto. Lo llama el cron de seguimiento. */
export async function avisarSinDevolver(ahora = Date.now()): Promise<string> {
  if (!horaDeAvisar(ahora)) return "fuera_de_horario";
  const { data, error } = await createAdminClient().from("ruta_prestamos").select("nombre, ruta, entregado_at, ruta_tabletas(numero, nombre)").is("recibido_at", null).order("entregado_at");
  if (error) {
    if (sinTabla(error)) return "sin_tabla";
    throw falla("ruta_prestamos", error);
  }
  const tarde = data.filter((x) => sinDevolver(x.entregado_at, ahora));
  if (!tarde.length) return "nada";
  const hora = (iso: string) => new Date(iso).toLocaleString("es-CO", { timeZone: "America/Bogota", dateStyle: "medium", timeStyle: "short" });
  return notificarLista("tabletas", {
    clave: `sin-devolver:${new Date(ultimoCorte(ahora)).toISOString().slice(0, 10)}`,
    titulo: tarde.length === 1 ? "1 tableta sin devolver" : `${tarde.length} tabletas sin devolver`,
    detalle: "Si ya volvieron, márquelas como recibidas en Gestivo. Este correo sale una vez al día mientras falte alguna.",
    enlace: `${urlApp()}/tabletas`,
    items: tarde.map((x) => {
      const t = x.ruta_tabletas as unknown as { numero: number; nombre: string } | null;
      return { titulo: `${t ? `${t.numero}. ${t.nombre}` : "Equipo"}: la tiene ${x.nombre}`, detalle: `Desde el ${hora(x.entregado_at)}, para la ruta ${x.ruta}` };
    }),
  });
}
