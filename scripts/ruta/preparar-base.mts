/**
 * Gestivo Ruta: prepara el mapa sin internet y la red de calles de la zona, y
 * los deja como versión nueva en `ruta_base` (bucket privado `ruta-paquetes`).
 * Sin `guardar` solo prepara, comprueba e imprime.
 *
 * 1. Recortar el mapa (herramienta oficial: github.com/protomaps/go-pmtiles):
 *      pmtiles extract https://build.protomaps.com/AAAAMMDD.pmtiles mapa.pmtiles \
 *        --bbox=-74.99,10.78,-74.70,11.12 --maxzoom=15
 * 2. npx tsx --env-file=.env.local --tsconfig tsconfig.json scripts/ruta/preparar-base.mts mapa.pmtiles [zona.json] [guardar]
 *
 * Con zona.json: si existe se lee de ahí; si no, se baja de OpenStreetMap y se
 * guarda ahí. A OpenStreetMap solo se le envía el rectángulo de la zona.
 */
import { createHash } from "node:crypto";
import fs from "node:fs";
import { createAdminClient } from "@/lib/supabase/admin";
import { indexarLinea } from "@/lib/operativo/rutas-gps-reglas";
import type { Coord } from "@/lib/operativo/rutas-kml-reglas";
import { asignarCalles, calleDeOsm } from "@/lib/ruta/calles-reglas";
import { bajarZona, type ElementoOsm } from "@/lib/ruta/osm-servidor";
import { armarRed, codificarRed, leerRed, type ElementoRed } from "@/lib/ruta/red-reglas";

const args = process.argv.slice(2).filter((a) => a !== "guardar");
const guardar = process.argv.includes("guardar");
const [archivoMapa, archivoZona] = args;
if (!archivoMapa) throw new Error("Indique el mapa recortado (.pmtiles).");
const db = createAdminClient();

// ── Mapa: la cabecera de PMTiles v3 trae el rectángulo y los acercamientos ──
const mapa = fs.readFileSync(archivoMapa);
if (mapa.toString("latin1", 0, 7) !== "PMTiles" || mapa[7] !== 3) throw new Error("El archivo no es un mapa PMTiles versión 3.");
const zona = [102, 106, 110, 114].map((i) => mapa.readInt32LE(i) / 1e7) as [number, number, number, number];
console.log(`Mapa: ${(mapa.length / 1e6).toFixed(1)} MB, zoom ${mapa[100]} a ${mapa[101]}, zona ${zona.join(", ")}`);
if (mapa[101] < 15) throw new Error("El mapa debe llegar al zoom 15.");

// ── Red de calles ──
const bajado: { elements: ElementoOsm[]; osm3s?: { timestamp_osm_base?: string } } =
  archivoZona && fs.existsSync(archivoZona) ? JSON.parse(fs.readFileSync(archivoZona, "utf8")) : await bajarZona(zona);
if (archivoZona && !fs.existsSync(archivoZona)) fs.writeFileSync(archivoZona, JSON.stringify(bajado));
const osmAt = bajado.osm3s?.timestamp_osm_base;
if (!osmAt) throw new Error("OpenStreetMap no dijo de cuándo son los datos.");

const { data: rutas, error } = await db.from("operativo_rutas_kml").select("ruta, linea").eq("vigente", true).order("ruta");
if (error) throw new Error(error.message);
if (!rutas?.length) throw new Error("No hay trazados vigentes.");
const calles = bajado.elements.map(calleDeOsm).filter((c) => c != null);
const usadas = new Set<number>();
/** Hasta dónde puede mandar el regreso, a cada lado de la ruta. */
const MARGEN_M = 1500;
let faltaZona = false;
for (const r of rutas) {
  const linea = r.linea as Coord[];
  const [xs, ys] = [linea.map((c) => c[0]), linea.map((c) => c[1])];
  const mLat = 111_320;
  const mLon = mLat * Math.cos((ys[0] * Math.PI) / 180);
  const margen = Math.min((Math.min(...xs) - zona[0]) * mLon, (Math.min(...ys) - zona[1]) * mLat, (zona[2] - Math.max(...xs)) * mLon, (zona[3] - Math.max(...ys)) * mLat);
  if (margen < MARGEN_M) faltaZona = true;
  // Solo las calles de su rectángulo: con toda la ciudad tarda de más.
  const G = 0.003;
  const [x0, x1, y0, y1] = [Math.min(...xs) - G, Math.max(...xs) + G, Math.min(...ys) - G, Math.max(...ys) + G];
  const cerca = calles.filter((c) => c.linea.some(([x, y]) => x >= x0 && x <= x1 && y >= y0 && y <= y1));
  const tramos = asignarCalles(indexarLinea(linea), cerca);
  const total = tramos.reduce((s, t) => s + t.hastaM - t.desdeM, 0);
  const con = tramos.reduce((s, t) => s + (t.calle ? t.hastaM - t.desdeM : 0), 0);
  for (const t of tramos) if (t.calle) usadas.add(t.calle.id);
  console.log(`  ${r.ruta}: ${((con / total) * 100).toFixed(1)} % sobre calles del mapa; al borde de la zona, ${Math.round(margen)} m${margen < MARGEN_M ? "  ← MUY CERCA" : ""}`);
}
const { red, prohibicionesSinUbicar } = armarRed(bajado.elements as ElementoRed[], usadas);
const bytes = Buffer.from(codificarRed(red));
const t0 = performance.now();
const leida = leerRed(bytes);
const lectura = performance.now() - t0;
if (leida.aristas.length !== red.aristas.length || leida.nodos.length !== red.nodos.length) throw new Error("La red no se lee igual que se escribió.");
const km = red.aristas.reduce((s, a) => s + a.largoM, 0) / 1000;
console.log(
  `Red: ${red.nodos.length} cruces, ${red.aristas.length} tramos, ${Math.round(km)} km, ${red.prohibiciones.length} giros prohibidos (${prohibicionesSinUbicar} sin ubicar), ${(bytes.length / 1e6).toFixed(1)} MB; se lee en ${Math.round(lectura)} ms`
);
console.log(`Datos de OpenStreetMap: ${osmAt}`);
if (faltaZona) throw new Error(`Una ruta queda a menos de ${MARGEN_M} m del borde del mapa: recorte una zona más grande.`);
if (!guardar) {
  console.log("Sin guardar. Agregue «guardar» para dejarlo como versión nueva.");
  process.exit(0);
}

// ── Guardar: primero los archivos, después la fila, y al final se activa ──
const ultima = await db.from("ruta_base").select("version").order("version", { ascending: false }).limit(1).maybeSingle();
if (ultima.error) throw new Error(`ruta_base: ${ultima.error.message}`);
const version = ((ultima.data?.version as number | undefined) ?? 0) + 1;
const sha = (b: Buffer) => createHash("sha256").update(b).digest("hex");
const subir = async (nombre: string, b: Buffer) => {
  const { error: e } = await db.storage.from("ruta-paquetes").upload(nombre, b, { contentType: "application/octet-stream", upsert: true });
  if (e) throw new Error(`No se pudo subir ${nombre}: ${e.message}`);
};
const [mapaArchivo, redArchivo] = [`base/v${version}/mapa.pmtiles`, `base/v${version}/red.bin`];
await Promise.all([subir(mapaArchivo, mapa), subir(redArchivo, bytes)]);
const fila = await db.from("ruta_base").insert({
  version, zona, osm_at: osmAt,
  mapa_archivo: mapaArchivo, mapa_sha256: sha(mapa), mapa_tamano: mapa.length,
  red_archivo: redArchivo, red_sha256: sha(bytes), red_tamano: bytes.length,
});
if (fila.error) throw new Error(`ruta_base: ${fila.error.message}`);
// Se baja de vuelta: lo que quedó guardado tiene que ser lo mismo.
for (const [nombre, b] of [[mapaArchivo, mapa], [redArchivo, bytes]] as const) {
  const { data, error: e } = await db.storage.from("ruta-paquetes").download(nombre);
  if (e || !data || sha(Buffer.from(await data.arrayBuffer())) !== sha(b)) throw new Error(`${nombre} no quedó bien guardado: la versión ${version} no se activó.`);
}
const activar = await db.rpc("ruta_base_activar", { p_version: version });
if (activar.error) throw new Error(`ruta_base_activar: ${activar.error.message}`);
console.log(`Versión ${version} guardada y vigente en ${new URL(process.env.NEXT_PUBLIC_SUPABASE_URL!).host}.`);
