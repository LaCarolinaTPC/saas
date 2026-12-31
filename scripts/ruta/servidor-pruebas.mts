/**
 * Gestivo Ruta: hace de Gestivo para probar la carga de rutas en la app. Sirve
 * lo que hay en ruta-app/public/datos, con las fallas que se le pidan. Solo en
 * este computador; no toca la base.
 *
 *   npx tsx --tsconfig tsconfig.json scripts/ruta/servidor-pruebas.mts
 *   adb reverse tcp:8787 tcp:8787
 *   La app, compilada con VITE_GESTIVO_URL=http://localhost:8787; se vincula sola a los 10 s.
 *
 * Fallas: GET /falla?es=ninguna|caido|clave|pagina|danado|corte|lento|sinfoto|vencido
 * Mapa: GET /falla?base=1 (el que trae la app)|2 (otro igual, con otro sha)|3 (llega bien pero no es un mapa)|0 (sin base).
 *   Fallas del mapa: cortamapa (se corta a la mitad), mapalento (unos 20 s).
 * Prácticas: con «caido» responde 500; GET /practicas dice lo que ha recibido.
 * Versión: GET /falla?version=2 (cambia una ruta y le quita otra a la lista).
 */
import { createHash } from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import type { ListaRutas, RutaGuardada } from "@/lib/ruta/descarga-reglas";
import { leerPractica, type Practica } from "@/lib/ruta/practica-reglas";
import { decodificarRecorrido } from "@/lib/ruta/recorrido";

const DATOS = "ruta-app/public/datos";
const sha = (b: Buffer) => createHash("sha256").update(b).digest("hex");
const { rutas } = JSON.parse(fs.readFileSync(`${DATOS}/indice.json`, "utf8")) as { rutas: RutaGuardada[] };
let falla = "ninguna";
let version = 1;
let base = 1;
let pedidos: string[] = [];
let primeraFoto = "";
let preguntas = 0;
let prestamo: ListaRutas["prestamo"] = null;
const practicas = new Map<string, { veces: number; puntos: number; practica: Practica }>();
const ASPIRANTES = ["Aspirante Uno", "Aspirante Dos"].map((nombre, i) => ({ procesoId: `00000000-0000-4000-8000-00000000000${i + 1}`, nombre }));

const archivos = new Map<string, Buffer>();
const servir = (b: Buffer, tipo: string) => {
  const s = sha(b);
  archivos.set(s, b);
  return { url: `/${tipo}/${s}`, sha256: s, tamano: b.length };
};
function lista(): ListaRutas {
  const de = version === 1 ? rutas : rutas.slice(0, -1);
  // Un byte de más al final no le estorba al mapa y le cambia el sha256.
  const mapa = fs.readFileSync("ruta-app/public/mapa.pmtiles");
  const bytes = base === 3 ? Buffer.alloc(2e6, 7) : base === 2 ? Buffer.concat([mapa, Buffer.from([0])]) : mapa;
  return {
    base: base ? { version: base, mapa: servir(bytes, "base"), red: servir(fs.readFileSync(`${DATOS}/red.bin`), "base") } : null,
    generado: new Date().toISOString(),
    aspirantes: ASPIRANTES,
    prestamo,
    rutas: de.map((r, i) => {
      const p = JSON.parse(fs.readFileSync(`${DATOS}/${r.archivo}`, "utf8"));
      const v = (r.version || 1) + (i === 0 ? version - 1 : 0);
      const fotos = Object.entries(r.medios).map(([id, f]) => ({ id, ...servir(fs.readFileSync(`${DATOS}/${f}`), "foto") }));
      primeraFoto ||= fotos[0]?.sha256 ?? "";
      return { ruta: r.ruta, version: v, publicado: new Date().toISOString(), ...servir(Buffer.from(JSON.stringify({ ...p, version: v })), "ruta"), fotos, audios: [] };
    }),
  };
}

http.createServer((q, r) => {
  const u = new URL(q.url!, "http://x");
  if (u.pathname === "/falla") {
    falla = u.searchParams.get("es") ?? falla;
    version = Number(u.searchParams.get("version") ?? version);
    base = Number(u.searchParams.get("base") ?? base);
    const n = pedidos.length;
    pedidos = [];
    return void r.end(`falla ${falla}, versión ${version}, base ${base}; ${n} pedidos desde la vez anterior\n`);
  }
  // GET /prestamo?persona=0&ruta=1 (persona=x: un conductor); sin nada, se recibe.
  if (u.pathname === "/prestamo") {
    const a = ASPIRANTES[Number(u.searchParams.get("persona"))];
    prestamo = u.search ? { id: crypto.randomUUID(), procesoId: a?.procesoId ?? null, nombre: a?.nombre ?? "Conductor de Prueba", ruta: rutas[Number(u.searchParams.get("ruta") ?? 0)].ruta } : null;
    return void r.end(JSON.stringify(prestamo));
  }
  if (u.pathname === "/practicas") return void r.end(JSON.stringify([...practicas.values()]));
  pedidos.push(u.pathname);
  if (falla === "caido") return void r.writeHead(500).end();
  const json = (x: object, estado = 200) => void r.writeHead(estado, { "content-type": "application/json" }).end(JSON.stringify(x));
  // Vincular: el código se da por escrito en Gestivo a la segunda pregunta.
  if (u.pathname === "/api/ruta/vincular/iniciar") {
    preguntas = 0;
    return json({ codigo: "048213", token: "x".repeat(43), expiraEnSeg: 600 });
  }
  if (u.pathname === "/api/ruta/vincular/estado") {
    if (falla === "vencido") return json({ estado: "desconocida" }, 404);
    return json(++preguntas < 2 ? { estado: "pendiente", expiraEnSeg: 590 } : { estado: "completada", clave: "rta_prueba", equipo: { numero: 2, nombre: "Tableta 2" } });
  }
  if (u.pathname === "/api/ruta/informe") {
    q.on("data", (b) => console.log(`informe ${b}`));
    return void q.on("end", () => json({ ok: true }));
  }
  if (u.pathname === "/api/ruta/practicas") {
    if (falla === "clave" || q.headers["x-ruta-key"] !== "rta_prueba") return json({ error: "Equipo no autorizado." }, 401);
    if (falla === "pagina") return void r.writeHead(200, { "content-type": "text/html" }).end("<html>Bienvenido al wifi</html>");
    const partes: Buffer[] = [];
    q.on("data", (b: Buffer) => partes.push(b));
    return void q.on("end", async () => {
      const c = JSON.parse(Buffer.concat(partes).toString()) as { practica: unknown; recorrido: string | null };
      const practica = leerPractica(c.practica);
      if (!practica) return json({ error: "Práctica no válida." }, 400);
      const puntos = c.recorrido ? (await decodificarRecorrido(new Uint8Array(Buffer.from(c.recorrido, "base64")))).length : 0;
      practicas.set(practica.id, { veces: (practicas.get(practica.id)?.veces ?? 0) + 1, puntos, practica });
      json({ ok: true });
    });
  }
  if (u.pathname === "/api/ruta/paquete") {
    if (falla === "clave" || q.headers["x-ruta-key"] !== "rta_prueba") return void r.writeHead(401).end();
    if (falla === "pagina") return void r.writeHead(200, { "content-type": "text/html" }).end("<html>Bienvenido al wifi</html>");
    return void r.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(lista()));
  }
  const s = u.pathname.split("/").pop()!;
  const b = archivos.get(s);
  if (!b || (falla === "sinfoto" && s === primeraFoto)) return void r.writeHead(404).end();
  // Como el almacenamiento de verdad: las rutas llegan como JSON y se pueden leer desde otro origen.
  const tipo = u.pathname.startsWith("/ruta/") ? "application/json" : "application/octet-stream";
  const cabeza = { "content-type": tipo, "content-length": b.length, "access-control-allow-origin": "*" };
  // Todo lo que pase del sexto archivo se corta a la mitad.
  if ((falla === "corte" && pedidos.length > 7) || (falla === "cortamapa" && b.length > 1.9e6)) {
    r.writeHead(200, cabeza);
    r.write(b.subarray(0, b.length >> 1), () => q.socket.destroy());
    return;
  }
  if (falla === "danado" && u.pathname.startsWith("/ruta/")) {
    const x = Buffer.from(b);
    x[x.length >> 1] ^= 1;
    return void r.writeHead(200, cabeza).end(x);
  }
  if (falla === "mapalento" && b.length > 1.9e6) {
    r.writeHead(200, cabeza);
    const paso = Math.ceil(b.length / 40);
    let i = 0;
    const cada = setInterval(() => {
      r.write(b.subarray(i, (i += paso)));
      if (i >= b.length || q.socket.destroyed) r.end(void clearInterval(cada));
    }, 500);
    return;
  }
  setTimeout(() => r.writeHead(200, cabeza).end(b), falla === "lento" ? 700 : 0);
}).listen(8787, "127.0.0.1", () => console.log("http://127.0.0.1:8787"));
