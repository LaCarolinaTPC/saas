/**
 * Gestivo Ruta, fase 1: propone los puntos de marcación de una ruta con los
 * datos de la base de .env.local y los imprime. Solo lee: no guarda nada.
 * Sirve para revisar una ruta antes de «Proponer desde GEMA» en la pantalla.
 *
 *   npx tsx --env-file=.env.local --tsconfig tsconfig.json scripts/ruta/probar-marcacion.mts "A -- 16 MIRAMAR"
 *
 * Si la migración 20261228162150 no está aplicada (falta ruta_marcacion_gema),
 * agrupa `cumplimientos` aquí mismo, por páginas.
 */
import { createAdminClient } from "@/lib/supabase/admin";
import { indexarLinea } from "@/lib/operativo/rutas-gps-reglas";
import type { Coord } from "@/lib/operativo/rutas-kml-reglas";
import { longitudDe } from "@/lib/ruta/avance-reglas";
import { planillaDesdeGema, ubicarEnOrden, validarOrden, type FilaGema, type Geocerca } from "@/lib/ruta/marcacion-reglas";

const ruta = process.argv[2] ?? "A -- 16 MIRAMAR";
const db = createAdminClient();
const hace = (dias: number) => new Date(Date.now() - dias * 86_400_000).toISOString().slice(0, 10);
const aMin = (h: string) => Number(h.slice(0, 2)) * 60 + Number(h.slice(3, 5));

async function filasGema(): Promise<FilaGema[]> {
  const rpc = await db.rpc("ruta_marcacion_gema", { p_ruta: ruta, p_desde: hace(30) });
  if (!rpc.error) {
    console.log("minutos: de ruta_marcacion_gema");
    return rpc.data as FilaGema[];
  }
  console.log("minutos: agrupando cumplimientos aquí (falta la migración:", rpc.error.message, ")");
  const conteo = new Map<string, FilaGema>();
  for (let desde = 0; ; desde += 1000) {
    const { data, error } = await db
      .from("cumplimientos")
      .select("abreviatura, punto_control, hora_despacho, hora_cumplimiento")
      .eq("ruta", ruta)
      .gte("fecha_viaje", hace(30))
      .order("id")
      .range(desde, desde + 999);
    if (error) throw new Error(error.message);
    for (const f of data ?? []) {
      if (!f.abreviatura || !/^\d{1,2}:\d{2}/.test(f.hora_despacho ?? "") || !/^\d{1,2}:\d{2}/.test(f.hora_cumplimiento ?? "")) continue;
      const hd = f.hora_despacho.padStart(5, "0");
      const hc = f.hora_cumplimiento.padStart(8, "0");
      const minutos = (aMin(hc) - aMin(hd) + 1440) % 1440;
      const hora = Number(hd.slice(0, 2));
      const k = `${f.abreviatura}|${hora}|${minutos}`;
      const a = conteo.get(k) ?? { abreviatura: f.abreviatura.trim(), punto_control: (f.punto_control ?? "").trim(), hora, minutos, viajes: 0 };
      a.viajes++;
      conteo.set(k, a);
    }
    if ((data?.length ?? 0) < 1000) break;
  }
  return [...conteo.values()];
}

const { data: kml, error: eKml } = await db.from("operativo_rutas_kml").select("id, version, linea").eq("ruta", ruta).eq("vigente", true).maybeSingle();
if (eKml) throw new Error(eKml.message);
if (!kml) throw new Error(`La ruta «${ruta}» no tiene trazado vigente.`);
const linea = indexarLinea(kml.linea as Coord[]);
console.log(`trazado v${kml.version}: ${(longitudDe(linea) / 1000).toFixed(2)} km, ${linea.coords.length} puntos`);

const planilla = planillaDesdeGema(await filasGema());
const { data: geo, error: eGeo } = await db.rpc("get_mapa_calor_puntos", { p_desde: hace(14), p_hasta: hace(0) });
if (eGeo) throw new Error(eGeo.message);
const geocercas: Geocerca[] = ((geo ?? []) as { nombre: string; lat: number; lng: number }[]).map((g) => ({ nombre: g.nombre, lat: Number(g.lat), lon: Number(g.lng) }));
console.log("geocercas de GEMA en 14 días:", geocercas.length);

const ubicados = ubicarEnOrden(linea, planilla, geocercas);
console.table(
  ubicados.map((u, i) => ({
    orden: u.orden,
    abreviatura: u.abreviatura,
    nombre: u.nombre,
    minuto: planilla[i].minutos,
    "por hora": Object.entries(planilla[i].minutosPorHora).map(([h, m]) => `${h}h:${m}`).join(" "),
    km: (u.avanceM / 1000).toFixed(2),
    "a la geocerca (m)": u.distanciaM == null ? "—" : Math.round(u.distanciaM),
    origen: u.origen,
    lat: u.lat.toFixed(6),
    lon: u.lon.toFixed(6),
  }))
);
console.log("orden:", validarOrden(ubicados.map((u) => ({ id: u.abreviatura, nombre: u.nombre, orden: u.orden, avanceM: u.avanceM }))) ?? "correcto");
