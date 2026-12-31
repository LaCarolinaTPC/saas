/**
 * Gestivo Ruta: copia a la app de la tableta las rutas publicadas, con sus
 * fotos y grabaciones, el mapa y la red de calles. Solo lee la base; escribe
 * en ruta-app/public/. La app baja después por wifi lo que cambie; el mapa que
 * va aquí es el que usa mientras tanto, y el respaldo si el bajado se daña.
 *
 *   npx tsx --env-file=.env.local --tsconfig tsconfig.json scripts/ruta/preparar-app.mts [--borradores] [--fotos-prueba]
 *
 * --borradores: también las rutas con guía que no se han publicado. La app las marca.
 * --fotos-prueba: donde no hay foto pone una inventada, que lo dice. Solo para
 *   probar la app: no van a la base.
 */
import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import sharp from "sharp";
import { createAdminClient } from "@/lib/supabase/admin";
import { getAvisosRuta } from "@/lib/ruta/avisos-servidor";
import type { BaseGuardada, RutaGuardada } from "@/lib/ruta/descarga-reglas";
import { getDatosGuia } from "@/lib/ruta/guia-servidor";
import { armarPaquete, FORMATO_PAQUETE, type PaqueteRuta } from "@/lib/ruta/paquete";

const PUBLICO = "ruta-app/public";
const DATOS = path.join(PUBLICO, "datos");
const BORRADORES = process.argv.includes("--borradores");
const FOTOS_PRUEBA = process.argv.includes("--fotos-prueba");
const db = createAdminClient();
const sha = (b: Buffer) => createHash("sha256").update(b).digest("hex");

/** Baja un archivo y comprueba que llegó completo; si ya está igual, no lo baja. */
async function bajar(archivo: string, sha256: string, destino: string): Promise<Buffer> {
  if (fs.existsSync(destino)) {
    const ya = fs.readFileSync(destino);
    if (sha(ya) === sha256) return ya;
  }
  const { data, error } = await db.storage.from("ruta-paquetes").download(archivo);
  if (error || !data) throw new Error(`${archivo}: ${error?.message ?? "vacío"}`);
  const b = Buffer.from(await data.arrayBuffer());
  if (sha(b) !== sha256) throw new Error(`${archivo}: llegó dañado`);
  fs.mkdirSync(path.dirname(destino), { recursive: true });
  fs.writeFileSync(destino, b);
  return b;
}

const [pub, base] = await Promise.all([
  db.from("ruta_publicaciones").select("ruta, version, publicado_at, archivo, sha256").eq("vigente", true).order("ruta"),
  db.from("ruta_base").select("version, mapa_archivo, mapa_sha256, red_archivo, red_sha256").eq("vigente", true).single(),
]);
if (pub.error) throw new Error(pub.error.message);
if (base.error) throw new Error(base.error.message);

await Promise.all([
  bajar(base.data.mapa_archivo, base.data.mapa_sha256, path.join(PUBLICO, "mapa.pmtiles")),
  bajar(base.data.red_archivo, base.data.red_sha256, path.join(DATOS, "red.bin")),
]);
fs.writeFileSync(path.join(DATOS, "base.json"), JSON.stringify({ version: base.data.version, mapa: base.data.mapa_sha256, red: base.data.red_sha256 } satisfies BaseGuardada));
let medios: Record<string, string> = {};
const rutas: RutaGuardada[] = [];

/** Una foto inventada: horizontal o vertical, con el nombre del sitio. */
async function fotoPrueba(id: string, sitio: string, vertical: boolean): Promise<string> {
  const [w, h] = vertical ? [960, 1280] : [1280, 960];
  const color = `hsl(${parseInt(createHash("md5").update(id).digest("hex").slice(0, 4), 16) % 360} 45% 38%)`;
  const limpio = sitio.replace(/[<>&]/g, " ").slice(0, 34);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><rect width="100%" height="100%" fill="${color}"/><rect x="24" y="24" width="${w - 48}" height="${h - 48}" fill="none" stroke="#fff" stroke-width="8"/><g fill="#fff" font-family="Arial" text-anchor="middle"><text x="50%" y="45%" font-size="72" font-weight="bold">FOTO DE PRUEBA</text><text x="50%" y="56%" font-size="46">${limpio}</text></g></svg>`;
  const nombre = `medios/${id}.jpg`;
  fs.mkdirSync(path.join(DATOS, "medios"), { recursive: true });
  await sharp(Buffer.from(svg)).jpeg({ quality: 80 }).toFile(path.join(DATOS, nombre));
  medios[id] = nombre;
  return id;
}
async function ponerFotos(p: PaqueteRuta, k: number) {
  if (!p.salida.fotos.length) p.salida.fotos = [await fotoPrueba(`prueba-${k}-salida`, "Salida", false)];
  for (const x of p.puntos) if (!x.fotos.length) x.fotos = [await fotoPrueba(`prueba-${k}-p${x.orden}`, x.nombre, x.orden % 2 === 0)];
  // Uno de cada cuatro avisos.
  for (const [i, a] of p.avisos.entries()) if (i % 4 === 0 && !a.fotos.length) a.fotos = [await fotoPrueba(`prueba-${k}-a${i}`, a.texto, false)];
}

async function agregar(p: PaqueteRuta, publicado: string | null) {
  const archivo = `ruta-${rutas.length + 1}.json`;
  if (FOTOS_PRUEBA) await ponerFotos(p, rutas.length + 1);
  fs.writeFileSync(path.join(DATOS, archivo), JSON.stringify(p));
  rutas.push({ ruta: p.ruta, version: p.version, publicado, archivo, medios, faltan: 0 });
  medios = {};
  console.log(`${p.ruta}: ${p.version ? `versión ${p.version}` : "borrador"}, ${p.giros.length} giros, ${p.puntos.length} relojes, ${p.avisos.length} avisos, ${p.medios.length} fotos y grabaciones`);
}

for (const r of pub.data) {
  const p = JSON.parse((await bajar(r.archivo, r.sha256, path.join(DATOS, "bajadas", path.basename(r.archivo)))).toString()) as PaqueteRuta;
  if (p.formato !== FORMATO_PAQUETE) throw new Error(`${r.ruta}: publíquela de nuevo, es de otro formato.`);
  for (const m of p.medios) {
    const nombre = `medios/${m.id}${path.extname(m.archivo)}`;
    await bajar(m.archivo, m.sha256, path.join(DATOS, nombre));
    medios[m.id] = nombre;
  }
  await agregar(p, r.publicado_at);
}
if (BORRADORES) {
  const { data, error } = await db.from("operativo_rutas_kml").select("ruta").eq("vigente", true).order("ruta");
  if (error) throw new Error(error.message);
  for (const { ruta } of data.filter((k) => !pub.data.some((p) => p.ruta === k.ruta))) {
    const [d, avisos] = await Promise.all([getDatosGuia(ruta), getAvisosRuta(ruta)]);
    if (!d.trazado || !d.guia?.giros.length || !d.puntos.length) {
      console.log(`${ruta}: no tiene la guía armada, no va`);
      continue;
    }
    // Las fotos y grabaciones se copian al publicar: el borrador va sin ellas.
    await agregar(armarPaquete({ ruta, trazado: d.trazado, guia: d.guia, puntos: d.puntos, planilla: d.planilla, fotos: [], avisos: avisos.map((a) => ({ ...a, fotos: [] })) }, new Date().toISOString()), null);
  }
}
if (!rutas.length) throw new Error("No hay rutas publicadas.");
fs.rmSync(path.join(DATOS, "bajadas"), { recursive: true, force: true });
fs.writeFileSync(path.join(DATOS, "indice.json"), JSON.stringify({ rutas }));
console.log("Listo. Ahora, en ruta-app/: npm run android");
