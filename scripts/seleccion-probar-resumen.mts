/**
 * Candidatos › Resumen contra la ficha: el mismo texto para cada persona en curso.
 * Lee la base de .env.local; no crea ni envía nada. Muestra solo el id, sin datos de personas.
 *
 *   npx tsx --conditions=react-server --env-file=.env.local scripts/seleccion-probar-resumen.mts [AAAA-MM | todos]
 */
import { isDeepStrictEqual } from "node:util";

const { leerResumenMes } = await import("@/lib/seleccion/resumen-mes-servidor");
const { enQueVaProceso } = await import("@/lib/seleccion/en-que-va-servidor");
const { contar, terminado } = await import("@/lib/seleccion/resumen-mes");

const ahora = new Date();
const t0 = Date.now();
const r = await leerResumenMes(process.argv[2] || undefined, ahora);
console.log(`${r.mes}: ${r.filas.length} personas en ${Date.now() - t0} ms · en curso de otros meses: ${r.enCursoDeOtrosMeses}`);
const c = contar(r.filas);
console.log(c.etapas.filter((e) => e.n).map((e) => `${e.etiqueta}: ${e.n}`).join(" · "));
console.log(c.deQuien.map((e) => `${e.etiqueta}: ${e.n}`).join(" · "));

// Las terminadas no tienen nada que calcular: basta una muestra.
const comparar = [...r.filas.filter((f) => !terminado(f.estado)), ...r.filas.filter((f) => terminado(f.estado)).slice(0, 10)];
let iguales = 0;
const distintas: string[] = [];
const cola = [...comparar];
await Promise.all(
  Array.from({ length: 4 }, async () => {
    for (let f = cola.shift(); f; f = cola.shift()) {
      const v = await enQueVaProceso(f.id, ahora);
      const a = { titulo: f.titulo, detalle: f.detalle, deQuien: f.deQuien, antecedentes: f.antecedentes, estado: f.estado, desde: f.desde };
      if (isDeepStrictEqual(a, v)) iguales++;
      else distintas.push(`${f.id}\n   resumen: ${JSON.stringify(a)}\n   ficha:   ${JSON.stringify(v)}`);
    }
  })
);
console.log(`Iguales a la ficha: ${iguales} de ${comparar.length}`);
for (const d of distintas.slice(0, 15)) console.log("✗", d);
process.exit(distintas.length ? 1 : 0);
