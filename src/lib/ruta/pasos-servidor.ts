/**
 * Gestivo Ruta: trae de GEMA el recorrido GPS de unos viajes de la ruta y los
 * compara con el trazado. Solo servidor.
 *
 * `pa_ext_get_RecorridoByFecha(fecha, hora1, hora2, código del bus)` se
 * consulta en vivo, un viaje a la vez. De los recorridos solo se guarda por
 * dónde pasaron, sin bus, conductor ni hora: las diferencias en
 * `ruta_guias.pasos_diferencias` y las celdas en el bucket `ruta-paquetes`.
 */
import { createHash } from "crypto";
import { callProc } from "@/lib/gema/client";
import { hoyBogota } from "@/lib/operativo/constants";
import { indexarLinea } from "@/lib/operativo/rutas-gps-reglas";
import type { Coord } from "@/lib/operativo/rutas-kml-reglas";
import { createAdminClient } from "@/lib/supabase/admin";
import { PASO_MIN_VIAJES, conRevision, densidadDePasos, diferenciasDePasos, type CeldaPaso, type PasosGuia } from "./pasos-reglas";

const BUCKET = "ruta-paquetes";
export const VIAJES_POR_CONSULTA = 20;
/** Con menos lecturas el GPS del bus estuvo caído. */
const LECTURAS_MIN = 60;
const PAUSA_MS = 200;
const ESPERA_VIAJE_MS = 25_000;
/** Pasado esto se compara con los viajes que ya llegaron (la página tiene 120 s). */
const PRESUPUESTO_MS = 75_000;

const archivoDe = (ruta: string) => `pasos/${createHash("sha256").update(ruta).digest("hex").slice(0, 32)}.json`;

export interface RecorridoGema {
  fecha: string;
  bus: string;
  despacho: string;
  puntos: Coord[];
}

function conLimite<T>(p: Promise<T>, ms: number): Promise<T> {
  let reloj: ReturnType<typeof setTimeout>;
  return Promise.race([
    p,
    new Promise<never>((_, no) => {
      reloj = setTimeout(() => no(new Error("no respondió a tiempo")), ms);
    }),
  ]).finally(() => clearTimeout(reloj));
}

export async function traerRecorridos(ruta: string, cuantos = VIAJES_POR_CONSULTA): Promise<RecorridoGema[]> {
  const { data, error } = await createAdminClient()
    .from("historico_despacho")
    .select("fecha_viaje, codigo, hora_despacho, hora_llegada")
    // La reprogramada es la que hizo el bus.
    .eq("ruta_reprogramada", ruta)
    .eq("estado", "DESPACHADO")
    .gt("hora_llegada", "00:00:00")
    .lt("fecha_viaje", hoyBogota())
    .order("fecha_viaje", { ascending: false })
    .order("hora_despacho")
    .limit(600);
  if (error) throw new Error(`historico_despacho: ${error.message}`);
  const buenos = (data ?? []).filter((v) => v.codigo && v.hora_despacho && v.hora_llegada > v.hora_despacho);
  if (buenos.length < PASO_MIN_VIAJES) throw new Error("Esta ruta no tiene viajes terminados suficientes para comparar.");
  // Repartidos entre días, horas y buses.
  const paso = Math.max(1, buenos.length / cuantos);
  const escogidos = Array.from({ length: Math.min(cuantos, buenos.length) }, (_, i) => buenos[Math.floor(i * paso)]);

  const out: RecorridoGema[] = [];
  const t0 = Date.now();
  let fallo: string | null = null;
  for (const v of escogidos) {
    if (Date.now() - t0 > PRESUPUESTO_MS) break;
    try {
      const filas = await conLimite(callProc("pa_ext_get_RecorridoByFecha", [v.fecha_viaje, v.hora_despacho, v.hora_llegada, v.codigo]), ESPERA_VIAJE_MS);
      const puntos = filas
        // Las filas del contador de pasajeros traen otra ubicación, sin rumbo.
        .filter((f) => f.Registradora == null || f.Registradora === "")
        .sort((a, b) => String(a.FechaHora).localeCompare(String(b.FechaHora)))
        .map((f): Coord => [Number(f.longitud), Number(f.latitud)])
        .filter(([lon, lat]) => lon < -74 && lon > -76 && lat > 10 && lat < 12);
      if (puntos.length >= LECTURAS_MIN) out.push({ fecha: v.fecha_viaje, bus: String(v.codigo), despacho: v.hora_despacho, puntos });
    } catch (e) {
      fallo = e instanceof Error ? e.message : String(e);
      console.error("pa_ext_get_RecorridoByFecha:", fallo);
      // Sin conexión, los demás viajes tampoco van a llegar.
      if (!out.length) break;
    }
    await new Promise((r) => setTimeout(r, PAUSA_MS));
  }
  if (out.length < PASO_MIN_VIAJES) {
    throw new Error(fallo ? "GEMA no respondió: intente de nuevo en unos minutos." : "GEMA no trae recorridos suficientes de esta ruta.");
  }
  return out;
}

export interface ResultadoPasos {
  viajes: number;
  diferencias: number;
}

export async function compararConBuses(ruta: string, email: string | null): Promise<ResultadoPasos> {
  const db = createAdminClient();
  const [kml, guia] = await Promise.all([
    db.from("operativo_rutas_kml").select("id, linea").eq("ruta", ruta).eq("vigente", true).maybeSingle(),
    db.from("ruta_guias").select("pasos_diferencias").eq("ruta", ruta).maybeSingle(),
  ]);
  if (kml.error) throw new Error(`operativo_rutas_kml: ${kml.error.message}`);
  if (guia.error) throw new Error(`ruta_guias: ${guia.error.message}`);
  if (!kml.data) throw new Error("La ruta no tiene trazado vigente: cárguelo primero en Operativo › Rutas.");
  const linea = indexarLinea(kml.data.linea as Coord[]);
  const previo = guia.data?.pasos_diferencias as PasosGuia | null | undefined;

  const recorridos = await traerRecorridos(ruta);
  const viajes = recorridos.map((r) => r.puntos);
  const fechas = recorridos.map((r) => r.fecha).sort();
  const ahora = new Date().toISOString();
  const pasos: PasosGuia = {
    consultado_at: ahora,
    kml_id: kml.data.id as number,
    viajes: viajes.length,
    buses: new Set(recorridos.map((r) => r.bus)).size,
    desde: fechas[0],
    hasta: fechas[fechas.length - 1],
    diferencias: conRevision(diferenciasDePasos(linea, viajes), previo?.kml_id === kml.data.id ? previo!.diferencias : []),
  };

  const { error: eSubir } = await db.storage
    .from(BUCKET)
    .upload(archivoDe(ruta), Buffer.from(JSON.stringify(densidadDePasos(linea, viajes))), { contentType: "application/json", upsert: true });
  if (eSubir) throw new Error(`No se pudo guardar la capa: ${eSubir.message}`);
  const { error } = await db.from("ruta_guias").upsert({ ruta, pasos_diferencias: pasos, updated_by: email, updated_at: ahora }, { onConflict: "ruta" });
  if (error) throw new Error(`ruta_guias: ${error.message}`);
  return { viajes: viajes.length, diferencias: pasos.diferencias.length };
}

/** Las celdas de la capa; va aparte de la página porque pesa. */
export async function leerCapaPasos(ruta: string): Promise<CeldaPaso[]> {
  const { data, error } = await createAdminClient().storage.from(BUCKET).download(archivoDe(ruta));
  if (error || !data) throw new Error("No se pudo cargar por dónde pasan los buses. Traiga los recorridos de nuevo.");
  return JSON.parse(await data.text()) as CeldaPaso[];
}

export async function revisarDiferencia(ruta: string, desdeM: number, hastaM: number, revisada: boolean, email: string | null): Promise<void> {
  const db = createAdminClient();
  const { data, error } = await db.from("ruta_guias").select("pasos_diferencias, updated_at").eq("ruta", ruta).maybeSingle();
  if (error) throw new Error(`ruta_guias: ${error.message}`);
  const pasos = data?.pasos_diferencias as PasosGuia | null | undefined;
  const cual = pasos?.diferencias.find((d) => d.desde_m === desdeM && d.hasta_m === hastaM);
  if (!data || !pasos || !cual) throw new Error("Esa diferencia ya no existe: recargue la página.");
  const diferencias = pasos.diferencias.map((d) => (d === cual ? { ...d, revisada, revisada_por: revisada ? email : null } : d));
  const r = await db
    .from("ruta_guias")
    .update({ pasos_diferencias: { ...pasos, diferencias }, updated_by: email, updated_at: new Date().toISOString() })
    .eq("ruta", ruta)
    .eq("updated_at", data.updated_at)
    .select("ruta");
  if (r.error) throw new Error(`ruta_guias: ${r.error.message}`);
  if (!r.data?.length) throw new Error("Otra persona cambió esta guía al mismo tiempo. Intente de nuevo.");
}
