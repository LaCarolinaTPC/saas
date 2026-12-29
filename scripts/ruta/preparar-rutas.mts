/**
 * Gestivo Ruta: prepara la guía de todas las rutas con trazado vigente. Trae
 * de GEMA los puntos de marcación y por dónde pasan los buses, y calcula con el
 * mapa los giros, los límites y los avisos. Solo hace lo que le falta a cada
 * ruta; lo que una persona ya corrigió no se toca.
 *
 *   npx tsx --env-file=.env.local --tsconfig tsconfig.json scripts/ruta/preparar-rutas.mts [ruta]
 *
 * GEMA solo acepta la IP de Coolify: desde otro equipo va por el puente
 * (GEMA_DB_HOST y GEMA_DB_PORT).
 */
import { calcularConOsm } from "../../src/lib/ruta/calculo-servidor";
import { proponerDesdeGema } from "../../src/lib/ruta/guia-servidor";
import { compararConBuses } from "../../src/lib/ruta/pasos-servidor";
import { createAdminClient } from "../../src/lib/supabase/admin";

const db = createAdminClient();
const sola = process.argv[2];
const [kml, guias, puntos] = await Promise.all([
  db.from("operativo_rutas_kml").select("id, ruta").eq("vigente", true).order("ruta"),
  db.from("ruta_guias").select("ruta, giros, limites, pasos_diferencias"),
  db.from("ruta_puntos_marcacion").select("ruta"),
]);
for (const r of [kml, guias, puntos]) if (r.error) throw new Error(r.error.message);

let fallas = 0;
async function paso(nombre: string, falta: boolean, hacer: () => Promise<object>) {
  if (!falta) return console.log(`  ${nombre}: ya estaba`);
  const t = Date.now();
  try {
    console.log(`  ${nombre}: ${JSON.stringify(await hacer())} (${Math.round((Date.now() - t) / 1000)} s)`);
  } catch (e) {
    fallas++;
    console.log(`  ${nombre}: FALLÓ, ${e instanceof Error ? e.message : e}`);
  }
}

for (const { id, ruta } of (kml.data ?? []).filter((k) => !sola || k.ruta === sola)) {
  console.log(ruta);
  const g = guias.data?.find((x) => x.ruta === ruta);
  await paso("puntos de marcación", !puntos.data?.some((p) => p.ruta === ruta), () => proponerDesdeGema(ruta, null));
  await paso("giros, límites y avisos", !(g?.giros as unknown[] | null)?.length, () => calcularConOsm(ruta, null));
  await paso("por dónde pasan", (g?.pasos_diferencias as { kml_id?: number } | null)?.kml_id !== id, () => compararConBuses(ruta, null));
}
process.exit(fallas ? 1 : 0);
