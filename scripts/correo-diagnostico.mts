// Diagnóstico del correo de salida (30-nov-2026), lo mismo que Selección ›
// Tiempos y reglas › «Probar el correo» (src/lib/correo/diagnostico.ts).
//
//   npm run correo:diagnostico                                (no envía nada)
//   npm run correo:diagnostico -- --para=yo@empresa.com       (envía un correo de prueba)
//   npx tsx --env-file=.env.produccion --tsconfig tsconfig.json scripts/correo-diagnostico.mts
//
// Con --para en desarrollo, esa dirección se agrega a los correos de prueba
// solo para esta corrida, para que el envío salga.
import { diagnosticarCorreo, type NivelDiagnostico } from "@/lib/correo/diagnostico";

const para = process.argv.find((a) => a.startsWith("--para="))?.slice(7).trim() || null;
if (para) process.env.CORREO_PERMITIDOS_DESARROLLO = [process.env.CORREO_PERMITIDOS_DESARROLLO, para].filter(Boolean).join(",");

const MARCA: Record<NivelDiagnostico, string> = { ok: "✔", aviso: "⚠", error: "✖", info: " " };
const d = await diagnosticarCorreo({ para });
for (const p of d.pasos) {
  console.log(`\n▸ ${p.titulo}`);
  for (const l of p.lineas) console.log(`  ${MARCA[l.nivel]} ${l.texto}`);
}
console.log("\n▸ Resumen");
if (!d.problemas.length) console.log("  ✔ Todo bien en lo que se puede revisar desde aquí.");
for (const p of d.problemas) console.log(`  ✖ ${p}`);
if (!para) console.log("\n  (No se envió nada. Con --para=<correo> se manda uno de prueba.)");
console.log("");
process.exit(d.problemas.length ? 1 : 0);
