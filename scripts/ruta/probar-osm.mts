/**
 * Gestivo Ruta, fase 3: giros, límites y avisos automáticos de una ruta con
 * datos de OpenStreetMap. Solo lee e imprime: no guarda nada en la base.
 *
 *   npx tsx --env-file=.env.local --tsconfig tsconfig.json scripts/ruta/probar-osm.mts "A - 16 MIRAMAR" [osm.json]
 *
 * Con [osm.json]: si existe se lee de ahí; si no, se baja y se guarda ahí,
 * para no repetir la descarga.
 */
import fs from "node:fs";
import { createAdminClient } from "@/lib/supabase/admin";
import { indexarLinea } from "@/lib/operativo/rutas-gps-reglas";
import type { Coord } from "@/lib/operativo/rutas-kml-reglas";
import { longitudDe, puntoEnAvance } from "@/lib/ruta/avance-reglas";
import { asignarCalles, limitesDeTramos } from "@/lib/ruta/calles-reglas";
import { proponerGiros } from "@/lib/ruta/giros-reglas";
import { bajarOsm, leerOsm, type ElementoOsm } from "@/lib/ruta/osm-servidor";
import { proponerAvisos, zonasEscolares } from "@/lib/ruta/peligros-reglas";
import { streetViewEnAvance } from "@/lib/ruta/street-view";

const ruta = process.argv[2] ?? "A - 16 MIRAMAR";
const archivo = process.argv[3];
const { data: kml, error } = await createAdminClient().from("operativo_rutas_kml").select("version, linea").eq("ruta", ruta).eq("vigente", true).maybeSingle();
if (error) throw new Error(error.message);
if (!kml) throw new Error(`La ruta «${ruta}» no tiene trazado vigente.`);
const coords = kml.linea as Coord[];
const linea = indexarLinea(coords);

let elementos: ElementoOsm[];
if (archivo && fs.existsSync(archivo)) elementos = JSON.parse(fs.readFileSync(archivo, "utf8")).elements;
else {
  elementos = await bajarOsm(coords);
  if (archivo) fs.writeFileSync(archivo, JSON.stringify({ elements: elementos }));
}
const { calles, sitios } = leerOsm(elementos);

const t0 = Date.now();
const tramos = asignarCalles(linea, calles);
const giros = proponerGiros(linea, tramos, calles);
const limites = limitesDeTramos(tramos, zonasEscolares(linea, sitios));
const avisos = proponerAvisos(linea, tramos, sitios);
const largo = longitudDe(linea);
const parte = (f: (t: (typeof tramos)[number]) => boolean) => `${((100 * tramos.filter(f).reduce((s, t) => s + t.hastaM - t.desdeM, 0)) / largo).toFixed(1)} %`;
const cuenta = (xs: string[]) => Object.entries(xs.reduce<Record<string, number>>((c, x) => ({ ...c, [x]: (c[x] ?? 0) + 1 }), {})).map(([k, n]) => `${k} ${n}`).join(", ");

console.log(`${ruta} v${kml.version}: ${(largo / 1000).toFixed(1)} km · calculado en ${Date.now() - t0} ms`);
console.log(`sobre una calle ${parte((t) => t.calle != null)} · con nombre ${parte((t) => t.calle?.nombre != null)} · con límite en OSM ${parte((t) => t.calle?.maxKph != null)}`);
console.log(`giros ${giros.length}: ${cuenta(giros.map((g) => g.maniobra))} · sin nombre de calle ${giros.filter((g) => !g.calle).length}`);
console.log(`límites ${limites.length} tramos: ${[...new Set(limites.map((l) => l.kph))].sort((a, b) => a - b).map((k) => `${k} km/h ${(limites.filter((l) => l.kph === k).reduce((s, l) => s + l.hasta_m - l.desde_m, 0) / 1000).toFixed(1)} km`).join(", ")}`);
console.log(`avisos ${avisos.length}: ${cuenta(avisos.map((a) => a.fuente))} · críticos ${avisos.filter((a) => a.critico).length} · salen apagados ${avisos.filter((a) => a.apagado).length}`);
if (process.argv.includes("--detalle")) {
  const km = (m: number) => (m / 1000).toFixed(2);
  for (const t of tramos.filter((x) => !x.calle)) console.log(`sin calle: km ${km(t.desdeM)} a ${km(t.hastaM)} · ${puntoEnAvance(linea, t.desdeM).slice().reverse().map((x) => x.toFixed(5)).join(",")}`);
  for (const g of giros) console.log(`giro km ${km(g.avanceM)} ${g.maniobra} (${g.anguloGrados}°) → ${g.calle ?? "sin nombre"}`);
  for (const a of avisos) console.log(`aviso ${a.avancesM.map(km).join(" y ")} ${a.critico ? "CRÍTICO " : ""}${a.apagado ? "(apagado) " : ""}${a.texto} · ${a.fuente} ${a.ref} · ${streetViewEnAvance(linea, a.avancesM[0])}`);
}
