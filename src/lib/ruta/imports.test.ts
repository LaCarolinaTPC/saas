/**
 * La app de la tableta (ruta-app/) importa la lógica de `src/lib/ruta/` y de
 * las reglas de rutas de Operativo. Por eso esos archivos no pueden traer
 * nada de Next, Supabase ni Node: solo se importan entre ellos.
 *
 * Quedan por fuera los que son de un solo lado: `*-servidor.ts` (Gestivo) y
 * `*-navegador.ts` (DOM), y las pruebas.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const DIR = path.join(process.cwd(), "src/lib/ruta");
/** Lo único de fuera de la carpeta que se puede importar. */
const PERMITIDOS = new Set(["../operativo/rutas-gps-reglas", "../operativo/rutas-kml-reglas"]);
const deUnLado = (f: string) => /(-servidor|-navegador|\.test)\.ts$/.test(f);

function importsDe(archivo: string): string[] {
  const texto = fs.readFileSync(archivo, "utf8");
  return [...texto.matchAll(/(?:^|\n)\s*(?:import|export)\s[^;]*?from\s+["']([^"']+)["']/g)].map((m) => m[1]);
}

test("la lógica compartida de Gestivo Ruta solo importa archivos puros", () => {
  const puros = fs.readdirSync(DIR).filter((f) => f.endsWith(".ts") && !deUnLado(f));
  assert.ok(puros.length >= 2);
  for (const f of puros) {
    for (const imp of importsDe(path.join(DIR, f))) {
      const local = imp.startsWith("./") && !deUnLado(`${imp}.ts`);
      assert.ok(local || PERMITIDOS.has(imp), `${f} importa «${imp}», que la tableta no puede cargar`);
    }
  }
});

test("las reglas de Operativo que usa la tableta tampoco importan nada de fuera", () => {
  for (const f of ["rutas-gps-reglas.ts", "rutas-kml-reglas.ts"]) {
    for (const imp of importsDe(path.join(process.cwd(), "src/lib/operativo", f))) {
      assert.ok(/^\.\/rutas-(gps|kml)-reglas$/.test(imp), `${f} importa «${imp}»`);
    }
  }
});
