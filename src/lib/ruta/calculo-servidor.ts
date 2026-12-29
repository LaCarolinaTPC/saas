/**
 * Gestivo Ruta: calcula y guarda los giros, los límites y los avisos
 * automáticos de una ruta con OpenStreetMap, y guarda las correcciones de una
 * persona. Solo servidor.
 *
 * Giros y límites van en `ruta_guias`; los avisos, en `ruta_avisos` con
 * origen «auto». Un mismo aviso (un colegio) sirve a varias rutas: cada una
 * tiene sus anclas. `updated_by` vacío en un aviso automático quiere decir que
 * nadie lo ha tocado; lo que una persona tocó no se cambia.
 */
import { randomUUID } from "crypto";
import { createAdminClient } from "@/lib/supabase/admin";
import { indexarLinea, type LineaIndexada } from "@/lib/operativo/rutas-gps-reglas";
import type { Coord } from "@/lib/operativo/rutas-kml-reglas";
import { longitudDe, puntoEnAvance } from "./avance-reglas";
import { asignarCalles, limitesDeTramos } from "./calles-reglas";
import { proponerGiros, type Maniobra } from "./giros-reglas";
import { bajarOsm, leerOsm } from "./osm-servidor";
import { proponerAvisos, zonasEscolares, type AvisoPropuesto } from "./peligros-reglas";
import { avisosDeVelocidad, zonasVelocidad, type ExcesoSitio } from "./velocidad-zonas-reglas";
import { aplicarGiro, corregirLimite, unirGiros, unirLimites, type CambiosGiro, type GiroGuia, type LimiteGuia } from "./propuesta-reglas";

export interface ResultadoCalculo {
  giros: number;
  limites: number;
  avisos: number;
  avisosNuevos: number;
  /** Correcciones a mano que ya no caben en el trazado. */
  perdidos: number;
}

interface Estado {
  linea: LineaIndexada;
  kmlId: number;
  giros: GiroGuia[];
  limites: LimiteGuia[];
  /** null: la guía todavía no tiene fila. */
  updatedAt: string | null;
}

async function leerEstado(ruta: string): Promise<Estado> {
  const db = createAdminClient();
  const [kml, guia] = await Promise.all([
    db.from("operativo_rutas_kml").select("id, linea").eq("ruta", ruta).eq("vigente", true).maybeSingle(),
    db.from("ruta_guias").select("giros, limites, updated_at").eq("ruta", ruta).maybeSingle(),
  ]);
  if (kml.error) throw new Error(`operativo_rutas_kml: ${kml.error.message}`);
  if (guia.error) throw new Error(`ruta_guias: ${guia.error.message}`);
  if (!kml.data) throw new Error("La ruta no tiene trazado vigente: cárguelo primero en Operativo › Rutas.");
  return {
    linea: indexarLinea(kml.data.linea as Coord[]),
    kmlId: kml.data.id as number,
    giros: (guia.data?.giros as GiroGuia[] | null) ?? [],
    limites: (guia.data?.limites as LimiteGuia[] | null) ?? [],
    updatedAt: (guia.data?.updated_at as string | undefined) ?? null,
  };
}

/** Guarda solo si nadie cambió la guía desde que se leyó: son listas completas. Devuelve su nuevo `updated_at`. */
async function guardarListas(ruta: string, e: Estado, cambios: { giros?: GiroGuia[]; limites?: LimiteGuia[] }, email: string | null): Promise<string> {
  const db = createAdminClient();
  const fila = { ...cambios, updated_by: email, updated_at: new Date().toISOString() };
  const r = e.updatedAt
    ? await db.from("ruta_guias").update(fila).eq("ruta", ruta).eq("updated_at", e.updatedAt).select("ruta")
    : await db.from("ruta_guias").insert({ ruta, ...fila }).select("ruta");
  if (r.error && r.error.code !== "23505") throw new Error(`ruta_guias: ${r.error.message}`);
  if (r.error || !r.data?.length) throw new Error("Otra persona cambió esta guía al mismo tiempo. Recargue la página e intente de nuevo.");
  return fila.updated_at;
}

const llave = (a: { fuente: string; ref: string }) => `${a.fuente}|${a.ref}`;

/** Avisos automáticos de la ruta: crea los que faltan y vuelve a ubicar los suyos. */
async function guardarAvisosAuto(ruta: string, linea: LineaIndexada, kmlId: number, propuestos: AvisoPropuesto[]): Promise<{ nuevos: number; total: number }> {
  const db = createAdminClient();
  const [ya, mias] = await Promise.all([
    propuestos.length
      ? db.from("ruta_avisos").select("id, fuente, fuente_ref, updated_by").eq("origen", "auto").in("fuente_ref", propuestos.map((a) => a.ref))
      : Promise.resolve({ data: [], error: null }),
    db.from("ruta_avisos_anclas").select("id, aviso_id, kml_id, ruta_avisos!inner(origen, updated_by)").eq("ruta", ruta).eq("ruta_avisos.origen", "auto"),
  ]);
  if (ya.error) throw new Error(`ruta_avisos: ${ya.error.message}`);
  if (mias.error) throw new Error(`ruta_avisos_anclas: ${mias.error.message}`);
  const idDe = new Map((ya.data ?? []).map((a) => [llave({ fuente: a.fuente as string, ref: a.fuente_ref as string }), a.id as string]));
  const tocados = new Set((ya.data ?? []).filter((a) => a.updated_by).map((a) => a.id as string));

  const nuevos = propuestos.filter((a) => !idDe.has(llave(a)));
  if (nuevos.length) {
    const { data, error } = await db
      .from("ruta_avisos")
      .insert(
        nuevos.map((a) => {
          const [lon, lat] = puntoEnAvance(linea, a.avancesM[0]);
          const fin = a.finM == null ? null : puntoEnAvance(linea, a.finM);
          return {
            origen: "auto", fuente: a.fuente, fuente_ref: a.ref, critico: a.critico, tipo: a.tipo, icono: a.icono, texto: a.texto, lat, lon,
            lat_fin: fin ? fin[1] : null, lon_fin: fin ? fin[0] : null,
            limite_kph: a.fuente === "osm_colegio" ? 30 : null, estado: a.apagado ? "apagado" : "publicado",
          };
        })
      )
      .select("id, fuente, fuente_ref");
    if (error) throw new Error(`ruta_avisos: ${error.message}`);
    for (const a of data ?? []) idDe.set(llave({ fuente: a.fuente, ref: a.fuente_ref }), a.id);
  }

  // Lo que una persona tocó y sigue en el mismo trazado se queda donde está.
  type Mia = { id: string; aviso_id: string; kml_id: number | null; ruta_avisos: { updated_by: string | null } };
  const anclas = (mias.data ?? []) as unknown as Mia[];
  const quietos = new Set(anclas.filter((x) => x.ruta_avisos.updated_by && x.kml_id === kmlId).map((x) => x.aviso_id));
  const vigentes = new Set(propuestos.map((a) => idDe.get(llave(a))!));
  // Tocado y sin propuesta en el trazado nuevo: no se borra, se marca para revisar.
  const revisar = anclas.filter((x) => x.ruta_avisos.updated_by && !quietos.has(x.aviso_id) && !vigentes.has(x.aviso_id));
  const enRevision = new Set(revisar.map((x) => x.id));
  const quitar = anclas.filter((x) => !quietos.has(x.aviso_id) && !enRevision.has(x.id));
  const poner = propuestos.flatMap((a) => {
    const aviso_id = idDe.get(llave(a))!;
    return quietos.has(aviso_id) ? [] : a.avancesM.map((avance_m) => ({ aviso_id, ruta, avance_m, avance_fin_m: a.finM ?? null, kml_id: kmlId }));
  });
  // Primero se ponen las nuevas: si algo falla, no queda la ruta sin avisos.
  if (poner.length) {
    const { error } = await db.from("ruta_avisos_anclas").insert(poner);
    if (error) throw new Error(`ruta_avisos_anclas: ${error.message}`);
  }
  if (quitar.length) {
    const { error } = await db.from("ruta_avisos_anclas").delete().in("id", quitar.map((x) => x.id));
    if (error) throw new Error(`ruta_avisos_anclas: ${error.message}`);
  }
  if (revisar.length) {
    const { error } = await db.from("ruta_avisos_anclas").update({ por_revisar: true }).in("id", [...enRevision]);
    if (error) throw new Error(`ruta_avisos_anclas: ${error.message}`);
  }
  // Los que dejaron de proponerse, nadie tocó y ya no suenan en ninguna ruta.
  const sueltos = [...new Set(quitar.map((x) => x.aviso_id))].filter((id) => !vigentes.has(id) && !tocados.has(id));
  if (sueltos.length) {
    const { data: usados, error } = await db.from("ruta_avisos_anclas").select("aviso_id").in("aviso_id", sueltos);
    if (error) throw new Error(`ruta_avisos_anclas: ${error.message}`);
    const enUso = new Set((usados ?? []).map((x) => x.aviso_id as string));
    const borrar = sueltos.filter((id) => !enUso.has(id));
    if (borrar.length) {
      const r = await db.from("ruta_avisos").delete().in("id", borrar).eq("origen", "auto").is("updated_by", null);
      if (r.error) throw new Error(`ruta_avisos: ${r.error.message}`);
    }
  }
  return { nuevos: nuevos.length, total: propuestos.length };
}

/** Dónde corren de más los buses, en el rectángulo del trazado, y las zonas que la ruta ya tenía. */
async function propuestasDeVelocidad(ruta: string, linea: LineaIndexada): Promise<AvisoPropuesto[]> {
  const db = createAdminClient();
  const [xs, ys] = [linea.coords.map((c) => c[0]), linea.coords.map((c) => c[1])];
  const [excesos, previas] = await Promise.all([
    db.rpc("ruta_excesos_velocidad", {
      p_lon_min: Math.min(...xs) - 0.001, p_lat_min: Math.min(...ys) - 0.001, p_lon_max: Math.max(...xs) + 0.001, p_lat_max: Math.max(...ys) + 0.001,
    }),
    db.from("ruta_avisos_anclas").select("avance_m, ruta_avisos!inner(fuente, fuente_ref)").eq("ruta", ruta).eq("ruta_avisos.fuente", "vel_zona"),
  ]);
  if (excesos.error) throw new Error(`ruta_excesos_velocidad: ${excesos.error.message}`);
  if (previas.error) throw new Error(`ruta_avisos_anclas: ${previas.error.message}`);
  const previos = ((previas.data ?? []) as unknown as { avance_m: number | string; ruta_avisos: { fuente_ref: string } }[]).map((x) => ({
    ref: x.ruta_avisos.fuente_ref,
    avanceM: Number(x.avance_m),
  }));
  return avisosDeVelocidad(ruta, zonasVelocidad(linea, (excesos.data ?? []) as ExcesoSitio[]), previos);
}

export async function calcularConOsm(ruta: string, email: string | null): Promise<ResultadoCalculo> {
  const antes = await leerEstado(ruta);
  const { linea, kmlId } = antes;
  const [osm, velocidad] = await Promise.all([bajarOsm(linea.coords), propuestasDeVelocidad(ruta, linea)]);
  const { calles, sitios } = leerOsm(osm);
  const tramos = asignarCalles(linea, calles);
  const g = unirGiros(antes.giros, proponerGiros(linea, tramos, calles), linea, kmlId, randomUUID);
  const l = unirLimites(antes.limites, limitesDeTramos(tramos, zonasEscolares(linea, sitios)), linea);
  // El giro cerrado sale del trazado de esta ruta: su llave lleva la ruta.
  const propuestos = [
    ...proponerAvisos(linea, tramos, sitios).map((a) => (a.fuente === "geo_giro_cerrado" ? { ...a, ref: `${ruta}|${a.ref}` } : a)),
    ...velocidad,
  ];
  await guardarListas(ruta, antes, { giros: g.giros, limites: l.limites }, email);
  const a = await guardarAvisosAuto(ruta, linea, kmlId, propuestos);
  return { giros: g.giros.length, limites: l.limites.length, avisos: a.total, avisosNuevos: a.nuevos, perdidos: g.perdidos + l.perdidos };
}

export async function cambiarGiro(ruta: string, id: string, cambios: CambiosGiro, email: string | null): Promise<string> {
  const e = await leerEstado(ruta);
  if (!e.giros.some((g) => g.id === id)) throw new Error("Ese giro ya no existe: recargue la página.");
  return guardarListas(ruta, e, { giros: aplicarGiro(e.giros, id, cambios) }, email);
}

export async function agregarGiro(ruta: string, avanceM: number, maniobra: Maniobra, calle: string | null, email: string | null): Promise<string> {
  const e = await leerEstado(ruta);
  if (avanceM < 0 || avanceM > longitudDe(e.linea)) throw new Error("El giro quedó por fuera del trazado.");
  const [lon, lat] = puntoEnAvance(e.linea, avanceM);
  const giro: GiroGuia = {
    id: randomUUID(), avance_m: Math.round(avanceM * 10) / 10, lat, lon, maniobra, calle, origen: "manual", corregido: false, apagado: false, dificil: false, kml_id: e.kmlId,
  };
  await guardarListas(ruta, e, { giros: [...e.giros, giro].sort((a, b) => a.avance_m - b.avance_m) }, email);
  return giro.id;
}

/** Solo los agregados a mano se quitan; los calculados se apagan. */
export async function quitarGiro(ruta: string, id: string, email: string | null): Promise<string> {
  const e = await leerEstado(ruta);
  const g = e.giros.find((x) => x.id === id);
  if (!g) throw new Error("Ese giro ya no existe: recargue la página.");
  if (g.origen !== "manual") throw new Error("Este giro sale del mapa: apáguelo en vez de quitarlo.");
  return guardarListas(ruta, e, { giros: e.giros.filter((x) => x.id !== id) }, email);
}

export async function cambiarLimite(ruta: string, desdeM: number, hastaM: number, kph: number | null, email: string | null): Promise<string> {
  const e = await leerEstado(ruta);
  const limites = corregirLimite(e.limites, desdeM, hastaM, kph, e.linea);
  if (!limites) throw new Error("Ese tramo cambió: recargue la página.");
  return guardarListas(ruta, e, { limites }, email);
}
