/**
 * Gestivo Ruta, fase 2: por dónde pasan de verdad los buses de una ruta frente
 * a su trazado. Consulta GEMA en vivo, un viaje a la vez, y solo lee e imprime.
 *
 *   npx tsx --env-file=.env.local --tsconfig tsconfig.json scripts/ruta/probar-pasos.mts "A - 16 MIRAMAR" [viajes=20] [recorridos.json]
 *
 * GEMA solo acepta la IP del servidor de Coolify: GEMA_DB_HOST y GEMA_DB_PORT
 * deben apuntar al puente `gema-relay`. Correr fuera de horas pico. Con
 * [recorridos.json] los viajes se guardan ahí y no se vuelven a pedir.
 */
import fs from "node:fs";
import { createAdminClient } from "@/lib/supabase/admin";
import { callProc, closeGemaPool } from "@/lib/gema/client";
import { indexarLinea } from "@/lib/operativo/rutas-gps-reglas";
import type { Coord } from "@/lib/operativo/rutas-kml-reglas";
import { longitudDe } from "@/lib/ruta/avance-reglas";
import { diferenciasDePasos, seguirViaje } from "@/lib/ruta/pasos-reglas";
import { streetViewEnAvance } from "@/lib/ruta/street-view";

const ruta = process.argv[2] ?? "A - 16 MIRAMAR";
const cuantos = Math.min(40, Math.max(3, Number(process.argv[3]) || 20));
const archivo = process.argv[4];
const db = createAdminClient();

interface Recorrido { viaje: string; puntos: Coord[] }

async function bajar(): Promise<Recorrido[]> {
  if (archivo && fs.existsSync(archivo)) return JSON.parse(fs.readFileSync(archivo, "utf8"));
  const { data, error } = await db
    .from("historico_despacho")
    .select("fecha_viaje, codigo, hora_despacho, hora_llegada")
    .eq("ruta_reprogramada", ruta)
    .eq("estado", "DESPACHADO")
    .gt("hora_llegada", "00:00:00")
    .order("fecha_viaje", { ascending: false })
    .order("hora_despacho")
    .limit(600);
  if (error) throw new Error(error.message);
  const buenos = (data ?? []).filter((v) => v.codigo && v.hora_despacho && v.hora_llegada > v.hora_despacho);
  // Repartidos entre días, horas y buses.
  const paso = Math.max(1, buenos.length / cuantos);
  const escogidos = Array.from({ length: Math.min(cuantos, buenos.length) }, (_, i) => buenos[Math.floor(i * paso)]);
  const out: Recorrido[] = [];
  for (const v of escogidos) {
    const filas = await callProc("pa_ext_get_RecorridoByFecha", [v.fecha_viaje, v.hora_despacho, v.hora_llegada, v.codigo]);
    const puntos = filas
      // Las filas del contador de pasajeros traen otra ubicación, sin rumbo.
      .filter((f) => f.Registradora == null || f.Registradora === "")
      .sort((a, b) => String(a.FechaHora).localeCompare(String(b.FechaHora)))
      .map((f): Coord => [Number(f.longitud), Number(f.latitud)])
      .filter(([lon, lat]) => lon < -74 && lon > -76 && lat > 10 && lat < 12);
    out.push({ viaje: `${v.fecha_viaje} ${v.hora_despacho} bus ${v.codigo}`, puntos });
    await new Promise((r) => setTimeout(r, 300));
  }
  if (archivo) fs.writeFileSync(archivo, JSON.stringify(out));
  return out;
}

try {
  const { data: kml, error } = await db.from("operativo_rutas_kml").select("version, linea").eq("ruta", ruta).eq("vigente", true).maybeSingle();
  if (error) throw new Error(error.message);
  if (!kml) throw new Error(`La ruta «${ruta}» no tiene trazado vigente.`);
  const linea = indexarLinea(kml.linea as Coord[]);
  const largo = longitudDe(linea);
  const km = (m: number) => (m / 1000).toFixed(2);
  const viajes = await bajar();
  console.log(`${ruta} v${kml.version}: ${km(largo)} km, ${viajes.length} viajes`);
  for (const v of viajes) {
    const t = seguirViaje(linea, v.puntos);
    const suma = (f: boolean) => t.filter((x) => (x.fueraM != null) === f).reduce((s, x) => s + x.hastaM - x.desdeM, 0);
    console.log(`${v.viaje}: ${v.puntos.length} lecturas · por el trazado ${((100 * suma(false)) / largo).toFixed(0)} % · por fuera ${((100 * suma(true)) / largo).toFixed(0)} % · llegó al km ${km(t.at(-1)?.hastaM ?? 0)}`);
  }
  for (const tol of [30, 40, 60]) {
    const d = diferenciasDePasos(linea, viajes.map((v) => v.puntos), tol);
    console.log(`\ntolerancia ${tol} m: ${d.length} diferencias, ${km(d.reduce((s, x) => s + x.hasta_m - x.desde_m, 0))} km`);
    for (const x of d) console.log(`  km ${km(x.desde_m)} a ${km(x.hasta_m)}: a ${x.distancia_m} m, ${x.viajes} de ${x.de} viajes${tol === 40 ? ` · ${streetViewEnAvance(linea, (x.desde_m + x.hasta_m) / 2)}` : ""}`);
  }
} finally {
  await closeGemaPool();
}
