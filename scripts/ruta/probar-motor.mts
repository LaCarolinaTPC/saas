/**
 * Gestivo Ruta: comprueba el motor de la guía con lo real de la base. No
 * escribe nada.
 *
 *   npx tsx --env-file=.env.local --tsconfig tsconfig.json scripts/ruta/probar-motor.mts [recorridos.json]
 *
 * 1. Cada ruta de principio a fin, una lectura por segundo con el temblor de
 *    un GPS de tableta: no debe declarar desvíos y debe pasar todos los relojes.
 * 2. Salidas simuladas: toma mal un cruce, avanza unos 120 m y pide el camino
 *    de regreso. No debe bajar del 97 %.
 * 3. Con recorridos.json (`[{viaje, puntos}]`, viajes de GEMA de la A - 16):
 *    dónde declara desvíos el motor con buses de verdad.
 */
import fs from "node:fs";
import { createAdminClient } from "@/lib/supabase/admin";
import { difAngular, indexarLinea, proyectar, rumbo } from "@/lib/operativo/rutas-gps-reglas";
import { distanciaM, type Coord } from "@/lib/operativo/rutas-kml-reglas";
import { longitudDe, puntoEnAvance, rumboEnAvance, tramoDeLinea } from "@/lib/ruta/avance-reglas";
import { getAvisosRuta } from "@/lib/ruta/avisos-servidor";
import { avanzar, estadoInicial, prepararGuia } from "@/lib/ruta/guia-reglas";
import { getDatosGuia } from "@/lib/ruta/guia-servidor";
import { armarPaquete } from "@/lib/ruta/paquete";
import { leerRed } from "@/lib/ruta/red-reglas";
import { buscarRegreso, callesCerca, indexarRed } from "@/lib/ruta/regreso-reglas";

const db = createAdminClient();
const { data: base, error } = await db.from("ruta_base").select("red_archivo").eq("vigente", true).single();
if (error) throw new Error(error.message);
const archivo = await db.storage.from("ruta-paquetes").download(base.red_archivo);
if (archivo.error) throw new Error(archivo.error.message);
const t0 = performance.now();
const red = leerRed(new Uint8Array(await archivo.data.arrayBuffer()));
const idx = indexarRed(red);
console.log(`Red lista en ${Math.round(performance.now() - t0)} ms`);

/** Azar repetible. */
let semilla = 7;
const azar = () => {
  semilla = (semilla * 1664525 + 1013904223) >>> 0;
  return semilla / 2 ** 32;
};
const normal = () => Math.sqrt(-2 * Math.log(1 - azar())) * Math.cos(2 * Math.PI * azar());
const mover = ([lon, lat]: Coord, dx: number, dy: number): Coord => [lon + dx / 109_300, lat + dy / 111_320];
const pct = (v: number[], p: number) => Math.round([...v].sort((a, b) => a - b)[Math.min(v.length - 1, Math.floor(v.length * p))]);

const { data: rutas } = await db.from("operativo_rutas_kml").select("ruta").eq("vigente", true).order("ruta");
let sinSalida = 0;
/** A cuántas calles se puede llegar desde un arco sin devolverse (hasta 40). */
function alcanza(arco: number): number {
  const vistos = new Set([arco]);
  for (const a of vistos) {
    if (vistos.size >= 40) break;
    const nodo = a & 1 ? red.aristas[a >> 1].desde : red.aristas[a >> 1].hasta;
    for (const s of idx.salen[nodo]) if (s !== (a ^ 1)) vistos.add(s);
  }
  return vistos.size;
}
let malas = 0;
let total = 0;
const todos: number[] = [];
const tiempos: number[] = [];
for (const { ruta } of rutas!) {
  const [d, avisos] = await Promise.all([getDatosGuia(ruta), getAvisosRuta(ruta)]);
  const paquete = armarPaquete({ ruta, trazado: d.trazado!, guia: d.guia, puntos: d.puntos, planilla: d.planilla, fotos: d.fotos, avisos }, "");
  const linea = indexarLinea(paquete.linea);
  const largo = longitudDe(linea);

  // 1. De principio a fin.
  const T = Date.parse("2026-12-15T12:00:00-05:00");
  const g = prepararGuia(paquete, { modo: "calle", llueve: false, despachoT: T, red: idx });
  let e = estadoInicial(g);
  let [ex, ey, voces, peor] = [0, 0, 0, 0];
  const t1 = performance.now();
  let n = 0;
  for (let m = 0; m <= largo && e.fase !== "terminada"; m += 25 / 3.6, n++) {
    // Error que cambia despacio, como el de un GPS: unos 8 m.
    ex = ex * 0.95 + normal() * 2.5;
    ey = ey * 0.95 + normal() * 2.5;
    const p = avanzar(g, e, { t: T + n * 1000, punto: mover(puntoEnAvance(linea, m), ex, ey), precisionM: 10, kph: 25, rumbo: (rumboEnAvance(linea, m) + normal() * 8 + 360) % 360 });
    e = p.estado;
    if (p.voz) voces++;
    if (e.fase === "en_ruta") peor = Math.max(peor, Math.abs(e.avanceM - m));
  }
  console.log(
    `${ruta}: ${e.fase}, ${e.salidas.length} desvíos falsos${e.salidas.length ? ` (km ${e.salidas.map((s) => (s.avanceM / 1000).toFixed(1)).join(", ")})` : ""}, ${e.pasados.filter((p) => !p.saltado).length} de ${paquete.puntos.length} relojes, ` +
      `peor error de avance ${Math.round(peor)} m, ${voces} voces, ${((performance.now() - t1) / n).toFixed(2)} ms por lectura`
  );

  // 2. Salidas simuladas.
  const largos: number[] = [];
  let sin = 0;
  for (let k = 0, i = 0; k < 400 && i < 8000; i++) {
    const m = azar() * (largo - 400);
    const r = rumboEnAvance(linea, m);
    const c = callesCerca(idx, puntoEnAvance(linea, m), 15).find((x) => difAngular(x.rumbo, r) < 30 || difAngular(x.rumbo, r) > 150);
    if (!c) continue;
    let arco = 2 * c.arista + (difAngular(c.rumbo, r) > 90 ? 1 : 0);
    if (!(arco & 1 ? red.aristas[c.arista].vuelta : red.aristas[c.arista].ida)) continue;
    let anda = 0;
    let coords: Coord[] = [];
    while (anda < 120) {
      const a = red.aristas[arco >> 1];
      const nodo = arco & 1 ? a.desde : a.hasta;
      const [no, solo] = [idx.prohibidos.get(`${arco >> 1}|${nodo}`), idx.obligados.get(`${arco >> 1}|${nodo}`)];
      const sigue = idx.salen[nodo].filter((s) => s !== (arco ^ 1) && !no?.has(s >> 1) && (!solo || solo.has(s >> 1))).filter((s) => {
        const b = red.aristas[s >> 1];
        const pts = [red.nodos[b.desde], ...b.forma, red.nodos[b.hasta]];
        const l = indexarLinea(pts);
        // Una calle que no es de la ruta.
        return coords.length > 0 || (proyectar(linea, puntoEnAvance(l, longitudDe(l) / 2))?.distanciaM ?? 99) > 25;
      });
      if (!sigue.length) break;
      arco = sigue[Math.floor(azar() * sigue.length)];
      const b = red.aristas[arco >> 1];
      const pts = [red.nodos[b.desde], ...b.forma, red.nodos[b.hasta]];
      const l = indexarLinea(arco & 1 ? pts.reverse() : pts);
      const hasta = Math.min(longitudDe(l), 120 - anda);
      coords = tramoDeLinea(l, 0, hasta);
      anda += Math.max(hasta, 1);
    }
    if (anda < 100 || coords.length < 2) continue;
    const donde = coords[coords.length - 1];
    k++;
    const t = performance.now();
    const x = buscarRegreso(idx, linea, donde, rumbo(coords[coords.length - 2], donde), m);
    tiempos.push(performance.now() - t);
    if (x) largos.push(x.largoM);
    else {
      sin++;
      if (alcanza(arco) < 40) sinSalida++;
    }
  }
  malas += sin;
  total += largos.length + sin;
  todos.push(...largos);
  console.log(`  regreso: ${((100 * largos.length) / (largos.length + sin)).toFixed(1)} % de ${largos.length + sin}, mediana ${pct(largos, 0.5)} m, p90 ${pct(largos, 0.9)} m, peor ${pct(largos, 1)} m`);

  // 3. Buses de verdad.
  if (process.argv[2] && ruta === "A - 16 MIRAMAR") {
    const viajes = JSON.parse(fs.readFileSync(process.argv[2], "utf8")) as { viaje: string; puntos: Coord[] }[];
    for (const v of viajes) {
      let s = estadoInicial(g);
      let t = T;
      v.puntos.forEach((p, i) => {
        const [a, b] = [v.puntos[Math.max(0, i - 1)], v.puntos[Math.min(v.puntos.length - 1, i + 1)]];
        const paso = distanciaM(v.puntos[Math.max(0, i - 1)], p);
        t += Math.max(5000, (paso / (25 / 3.6)) * 1000);
        s = avanzar(g, s, { t, punto: p, precisionM: 10, kph: paso > 20 ? 25 : 0, rumbo: rumbo(a, b) }).estado;
      });
      console.log(
        `  ${v.viaje}: ${s.fase} en km ${(s.avanceM / 1000).toFixed(1)}, relojes ${s.pasados.map((p) => (p.saltado ? `(${p.orden})` : p.orden)).join(" ")}, ` +
          `desvíos ${s.salidas.map((x) => `${(x.avanceM / 1000).toFixed(1)}→${x.vuelveM == null ? "?" : (x.vuelveM / 1000).toFixed(1)}`).join(", ") || "ninguno"}`
      );
    }
  }
}
console.log(`Sin camino: ${malas}, de las que ${sinSalida} son calles sin salida`);
console.log(`Total: ${((100 * (total - malas)) / total).toFixed(1)} % de ${total} salidas con camino, mediana ${pct(todos, 0.5)} m, p90 ${pct(todos, 0.9)} m, peor ${pct(todos, 1)} m; búsqueda: mediana ${pct(tiempos, 0.5)} ms, p99 ${pct(tiempos, 0.99)} ms`);
