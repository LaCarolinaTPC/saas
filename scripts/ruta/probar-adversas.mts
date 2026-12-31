/**
 * Gestivo Ruta: lo que puede salir mal en la calle, sobre las rutas que lleva
 * la app (ruta-app/public/datos). No toca la base ni internet.
 *
 *   npx tsx --tsconfig tsconfig.json scripts/ruta/probar-adversas.mts [n.º de ruta]
 *
 * Con número corre solo esa ruta: las cinco a la vez, en procesos aparte, tardan
 * lo que la más larga.
 */
import fs from "node:fs";
import type { Coord } from "@/lib/operativo/rutas-kml-reglas";
import { distanciaM } from "@/lib/operativo/rutas-kml-reglas";
import { longitudDe, puntoEnAvance, rumboEnAvance } from "@/lib/ruta/avance-reglas";
import { recorrerCompleta } from "@/lib/ruta/estudio-reglas";
import { avanzar, estadoInicial, prepararGuia, type EstadoGuia, type GuiaLista } from "@/lib/ruta/guia-reglas";
import type { Lectura } from "@/lib/ruta/lectura-reglas";
import type { PaqueteRuta } from "@/lib/ruta/paquete";
import { leerRed } from "@/lib/ruta/red-reglas";
import { indexarRed } from "@/lib/ruta/regreso-reglas";
import { salirse, simulacionInicial, simular } from "@/lib/ruta/simulacion-reglas";

const solo = Number(process.argv[2]) || null;
const DATOS = "ruta-app/public/datos";
const T = Date.parse("2026-12-15T12:00:00-05:00");
const indice = JSON.parse(fs.readFileSync(`${DATOS}/indice.json`, "utf8")) as { rutas: { ruta: string; archivo: string }[] };
const red = indexarRed(leerRed(new Uint8Array(fs.readFileSync(`${DATOS}/red.bin`))));

let semilla = 11;
const azar = () => (semilla = (Math.imul(semilla, 1664525) + 1013904223) >>> 0) / 2 ** 32;
const normal = () => Math.sqrt(-2 * Math.log(1 - azar())) * Math.cos(2 * Math.PI * azar());
const mover = ([lon, lat]: Coord, dx: number, dy: number): Coord => [lon + dx / 109_300, lat + dy / 111_320];

/** Un segundo del bus de verdad: dónde va y qué lectura llega (null: ninguna). */
type Segundo = { m: number; kph: number; l: Lectura | null };
type Cambio = (s: number, x: Segundo, g: GuiaLista) => void;
interface Resultado { e: EstadoGuia; peor: number; tarde: number; voces: string[] }

/** Anda la ruta a 25 km/h con el temblor de un GPS, y `cambio` daña lo que quiera de cada segundo. */
function andar(g: GuiaLista, cambio: Cambio = () => {}, desdeM = 0, hastaM = Infinity, inicial = estadoInicial(g)): Resultado {
  const largo = longitudDe(g.linea);
  let [e, m, ex, ey, peor, tarde] = [inicial, desdeM, 0, 0, 0, 0];
  const voces: string[] = [];
  const ultimas: string[] = [];
  let avisadas = 0;
  let llego: number | null = null;
  for (let s = 0; s < 40_000 && e.fase !== "terminada" && m < hastaM; s++) {
    ex = ex * 0.95 + normal() * 2.5;
    ey = ey * 0.95 + normal() * 2.5;
    const parado = m >= largo;
    const x: Segundo = { m, kph: 25, l: null };
    x.l = { t: T + s * 1000, punto: mover(puntoEnAvance(g.linea, m), ex, ey), precisionM: 10, kph: parado ? 0 : 25, rumbo: parado ? null : (rumboEnAvance(g.linea, m) + normal() * 8 + 360) % 360 };
    cambio(s, x, g);
    if (process.env.DETALLE) {
      ultimas.push(`s${s} va ${Math.round(m)} cree ${Math.round(e.avanceM)} ${e.fase} racha ${e.racha} rumbo ${Math.round(x.l?.rumbo ?? -1)}/${Math.round(rumboEnAvance(g.linea, m))} lejos ${x.l && Math.round(distanciaM(x.l.punto, puntoEnAvance(g.linea, m)))}`);
      if (ultimas.length > 9) ultimas.shift();
      if (e.salidas.length > avisadas) {
        avisadas = e.salidas.length;
        console.log("    " + ultimas.join("\n    "));
      }
    }
    if (x.l) {
      const p = avanzar(g, e, x.l);
      e = p.estado;
      if (p.voz) voces.push(p.voz.texto);
      if (e.fase === "en_ruta") peor = Math.max(peor, Math.abs(e.avanceM - x.m));
      else if (s > 5) tarde++;
    }
    // En el terminal se queda parado cinco minutos.
    if (m >= largo) {
      llego ??= s;
      if (s - llego > 300) break;
    }
    m = Math.min(largo, x.m + x.kph / 3.6);
  }
  return { e, peor, tarde, voces };
}

let fallas = 0;
const limpio = (r: Resultado, g: GuiaLista, peorM: number): string | null =>
  r.e.fase !== "terminada" ? `quedó en ${r.e.fase}, km ${(r.e.avanceM / 1000).toFixed(1)}`
    : r.e.salidas.length ? `${r.e.salidas.length} desvíos falsos (km ${r.e.salidas.map((s) => (s.avanceM / 1000).toFixed(1)).join(", ")})`
      : r.e.pasados.filter((p) => !p.saltado).length !== g.paquete.puntos.length ? `${r.e.pasados.filter((p) => !p.saltado).length} de ${g.paquete.puntos.length} relojes`
        : r.peor > peorM ? `se corrió ${Math.round(r.peor)} m` : null;

type Prueba = [string, (g: GuiaLista) => string | null];
const PRUEBAS: Prueba[] = [
  ["recorrido completo", (g) => limpio(andar(g), g, 60)],
  ["GPS débil un minuto de cada cinco", (g) => limpio(andar(g, (s, x) => { if (s % 300 > 240) { x.l!.precisionM = 80; x.l!.punto = mover(x.l!.punto, 35 * Math.sin(s / 9), 35 * Math.cos(s / 7)); } }), g, 150)],
  ["sin señal dos minutos de cada diez", (g) => limpio(andar(g, (s, x) => { if (s % 600 > 480) x.l = null; }), g, 60)],
  ["una lectura loca a 300 m cada minuto", (g) => limpio(andar(g, (s, x) => { if (s % 60 === 59) x.l!.punto = mover(x.l!.punto, 212, -212); }), g, 60)],
  ["GPS congelado 45 segundos", (g) => { let fijo: Coord | null = null; return limpio(andar(g, (s, x) => { if (s % 500 > 455) { fijo ??= x.l!.punto; x.l = { ...x.l!, punto: fijo, kph: 0, rumbo: null }; } else fijo = null; }), g, 340); }],
  ["trancón: quieto diez minutos", (g) => limpio(andar(g, (s, x) => { if (s > 1000 && s < 1600) { x.kph = 0; x.l = { ...x.l!, kph: 0, rumbo: null }; } }), g, 60)],
  ["el GPS no da rumbo ni velocidad", (g) => limpio(andar(g, (_s, x) => { x.l = { ...x.l!, kph: null, rumbo: null }; }), g, 60)],
  ["rumbo al revés por ratos", (g) => limpio(andar(g, (s, x) => { if (s % 90 > 87) x.l!.rumbo = ((x.l!.rumbo ?? 0) + 180) % 360; }), g, 60)],
  ["lecturas repetidas y con la hora atrás", (g) => { let antes: Lectura | null = null; return limpio(andar(g, (s, x) => { if (s % 40 === 39 && antes) x.l = antes; antes = x.l; }), g, 60); }],
  ["arranca en la mitad", (g) => {
    const mitad = longitudDe(g.linea) * 0.4;
    const r = andar(g, undefined, mitad, mitad + 3000);
    return r.e.fase !== "en_ruta" || r.peor > 60 ? `${r.e.fase}, corrido ${Math.round(r.peor)} m` : null;
  }],
  ["se cierra la app y se reabre en cada cuarto", (g) => {
    for (const f of [0.25, 0.5, 0.75]) {
      const m = longitudDe(g.linea) * f;
      const r = andar(g, undefined, m + 60, m + 2500, estadoInicial(g, m));
      if (r.e.fase !== "en_ruta" || r.e.salidas.length || r.peor > 70) return `al ${f * 100} %: ${r.e.fase}, ${r.e.salidas.length} desvíos, corrido ${Math.round(r.peor)} m`;
    }
    return null;
  }],
  ["va en sentido contrario", (g) => {
    let [malos, n] = [0, 0];
    for (const f of [0.15, 0.35, 0.65]) {
      const m = longitudDe(g.linea) * f;
      let e = estadoInicial(g, m);
      for (let s = 0; s < 60; s++) {
        const x = m - s * 7;
        e = avanzar(g, e, { t: T + s * 1000, punto: puntoEnAvance(g.linea, x), precisionM: 8, kph: 25, rumbo: (rumboEnAvance(g.linea, x) + 180) % 360 }).estado;
      }
      n++;
      if (e.fase !== "fuera") malos++;
    }
    return malos ? `no lo notó en ${malos} de ${n} sitios` : null;
  }],
  ["se sale y sigue el regreso", (g) => {
    let [veces, sin] = [0, 0];
    for (let k = 1; k <= 8; k++) {
      const m = (longitudDe(g.linea) * k) / 10;
      let e = estadoInicial(g, m);
      let s = salirse(simulacionInicial(T, m), red, g.linea);
      if (!s) continue;
      veces++;
      for (let i = 0; i < 1800; i++) {
        const r = simular(g, s, e);
        s = r.sim;
        e = avanzar(g, e, r.lectura).estado;
        if (e.salidas[0]?.vuelveM != null) break;
      }
      if (e.salidas[0]?.vuelveM == null) {
        sin++;
        if (process.env.DETALLE) console.log("   ", k, e.fase, "km", (m / 1000).toFixed(1), JSON.stringify(e.salidas), "regreso", e.regreso && [e.regreso.numero, Math.round(e.regreso.avanceM), Math.round(longitudDe({ ...g.linea, acumM: [0, e.regreso.largoM ?? 0] }))], e.posicion);
      }
    }
    return !veces ? "no hubo cruces para salirse" : sin ? `no volvió ${sin} de ${veces} veces` : null;
  }],
  ["se sale con un GPS sin rumbo ni velocidad", (g) => {
    let [veces, sin] = [0, 0];
    for (let k = 1; k <= 8; k++) {
      const m = (longitudDe(g.linea) * k) / 10;
      let e = estadoInicial(g, m);
      let s = salirse(simulacionInicial(T, m), red, g.linea);
      if (!s) continue;
      veces++;
      for (let i = 0; i < 1800; i++) {
        const r = simular(g, s, e);
        s = r.sim;
        e = avanzar(g, e, { ...r.lectura, rumbo: null, kph: null }).estado;
        if (e.salidas[0]?.vuelveM != null) break;
      }
      if (e.salidas[0]?.vuelveM == null) {
        sin++;
        if (process.env.DETALLE) console.log("   ", k, e.fase, "km", (m / 1000).toFixed(1), JSON.stringify(e.salidas), "regreso", e.regreso && [e.regreso.numero, Math.round(e.regreso.avanceM), Math.round(longitudDe({ ...g.linea, acumM: [0, e.regreso.largoM ?? 0] }))], e.posicion);
      }
    }
    return sin ? `no volvió ${sin} de ${veces} veces` : null;
  }],
  ["calle cerrada: vuelve por otro lado, 1,5 km después", (g) => {
    const p = g.paquete.puntos[1];
    const [a, b] = [Math.max(0, p.avanceM - 700), p.avanceM + 800];
    const [pa, pb] = [puntoEnAvance(g.linea, a), puntoEnAvance(g.linea, b)];
    // Da la vuelta por fuera, a unos 250 m.
    const medio = mover([(pa[0] + pb[0]) / 2, (pa[1] + pb[1]) / 2], 250, 250);
    let e = estadoInicial(g, a);
    const camino = [pa, medio, pb];
    let t = T;
    const voces: string[] = [];
    for (let i = 0; i < 2; i++) {
      const d = distanciaM(camino[i], camino[i + 1]);
      for (let m = 0; m < d; m += 7) {
        const f = m / d;
        const r = avanzar(g, e, { t: (t += 1000), punto: [camino[i][0] + (camino[i + 1][0] - camino[i][0]) * f, camino[i][1] + (camino[i + 1][1] - camino[i][1]) * f], precisionM: 8, kph: 25, rumbo: null });
        e = r.estado;
        if (r.voz) voces.push(r.voz.texto);
      }
    }
    for (let m = b; m < b + 700; m += 7) {
      const r = avanzar(g, e, { t: (t += 1000), punto: puntoEnAvance(g.linea, m), precisionM: 8, kph: 25, rumbo: rumboEnAvance(g.linea, m) });
      e = r.estado;
      if (r.voz) voces.push(r.voz.texto);
    }
    if (e.fase !== "en_ruta") return `quedó en ${e.fase}`;
    if (Math.abs(e.avanceM - (b + 700)) > 80) return `cree que va en el km ${(e.avanceM / 1000).toFixed(1)} y va en el ${((b + 700) / 1000).toFixed(1)}`;
    return e.salidas.length ? null : "no notó que se salió";
  }],
  ["estudio completo", (g) => { const r = recorrerCompleta(prepararGuia(g.paquete, { ...g.opciones, modo: "estudio" })); return r.termino ? null : `se quedó en el km ${(r.avanceM / 1000).toFixed(1)}`; }],
];

const t0 = performance.now();
const rutas = indice.rutas.filter((_, i) => !solo || i === solo - 1);
for (const { ruta, archivo } of rutas) {
  const paquete = JSON.parse(fs.readFileSync(`${DATOS}/${archivo}`, "utf8")) as PaqueteRuta;
  const g = prepararGuia(paquete, { modo: "calle", llueve: true, despachoT: T, red });
  console.log(`\n${ruta} (${(paquete.longitudM / 1000).toFixed(1)} km)`);
  for (const [nombre, probar] of PRUEBAS) {
    const mal = probar(g);
    if (mal) fallas++;
    console.log(`  ${mal ? "FALLA" : "bien "} ${nombre}${mal ? `: ${mal}` : ""}`);
  }
}
console.log(`\n${fallas} fallas en ${rutas.length * PRUEBAS.length} pruebas, ${Math.round((performance.now() - t0) / 1000)} s`);
process.exit(fallas ? 1 : 0);
