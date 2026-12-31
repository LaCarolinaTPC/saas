import { CapacitorHttp } from "@capacitor/core";
import { Directory, Encoding, Filesystem } from "@capacitor/filesystem";
import type { AspiranteLista, Practica } from "../../src/lib/ruta/practica-reglas";
import { leerPrestamo, type PrestamoEquipo } from "../../src/lib/ruta/prestamos-reglas";
import { codificarRecorrido, leerLineas, lineaDePunto, type PuntoRecorrido } from "../../src/lib/ruta/recorrido";
import { enBase64, type Servidor } from "./actualizar";

/** Aparte de las rutas: si el equipo pierde el permiso, las prácticas se conservan hasta poder subirlas. */
const CARPETA = { path: "practicas", directory: Directory.Data } as const;
const archivo = (nombre: string) => ({ ...CARPETA, path: `${CARPETA.path}/${nombre}` });
const mensaje = (e: unknown) => (e instanceof Error ? e.message : String(e));

// ── Quiénes practican ──

const CLAVE_PERSONAS = "personas";
export const personas = () => JSON.parse(localStorage.getItem(CLAVE_PERSONAS) ?? "[]") as AspiranteLista[];
export function guardarPersonas(x: unknown): void {
  const bien = Array.isArray(x) ? (x as AspiranteLista[]).filter((p) => typeof p?.procesoId === "string" && typeof p.nombre === "string") : [];
  localStorage.setItem(CLAVE_PERSONAS, JSON.stringify(bien));
}
/** A quién se le entregó este equipo. */
const CLAVE_PRESTAMO = "prestamo";
export const prestamo = (): PrestamoEquipo | null => leerPrestamo(JSON.parse(localStorage.getItem(CLAVE_PRESTAMO) ?? "null"));
export const guardarPrestamo = (x: unknown) => localStorage.setItem(CLAVE_PRESTAMO, JSON.stringify(leerPrestamo(x)));
export function borrarPersonas() {
  localStorage.removeItem(CLAVE_PERSONAS);
  localStorage.removeItem(CLAVE_PRESTAMO);
}

// ── Mientras anda ──

/** Escribe las lecturas a medida que llegan: si la app se cierra, se pierden solo los últimos segundos. */
export class Grabadora {
  private lineas = "";
  private escribiendo: Promise<void>;

  constructor(private id: string) {
    const f = archivo(`${id}.txt`);
    // Al retomar sigue en el mismo archivo.
    this.escribiendo = Filesystem.stat(f).then(() => {}, () => Filesystem.writeFile({ ...f, data: "", encoding: Encoding.UTF8, recursive: true }).then(() => {}, (e) => console.log(`[practica] ${mensaje(e)}`)));
  }
  agregar(p: PuntoRecorrido) {
    this.lineas += lineaDePunto(p);
  }
  /** Lo que no se pudo escribir queda para la próxima. */
  escribir(): Promise<void> {
    return (this.escribiendo = this.escribiendo.then(async () => {
      const data = this.lineas;
      if (!data) return;
      try {
        await Filesystem.appendFile({ ...archivo(`${this.id}.txt`), data, encoding: Encoding.UTF8 });
        this.lineas = this.lineas.slice(data.length);
      } catch (e) {
        console.log(`[practica] no se pudo escribir: ${mensaje(e)}`);
      }
    }));
  }
}

export const leerRecorrido = (id: string): Promise<PuntoRecorrido[]> =>
  Filesystem.readFile({ ...archivo(`${id}.txt`), encoding: Encoding.UTF8 }).then((r) => leerLineas(r.data as string), () => []);

// ── Por subir ──

const nombres = async () => (await Filesystem.readdir(CARPETA).catch(() => ({ files: [] }))).files.map((f) => f.name);
export const porSubir = async () => (await nombres()).filter((n) => n.endsWith(".json")).length;
const borrar = (nombre: string) => Filesystem.deleteFile(archivo(nombre)).catch(() => {});

/** La deja en la cola con su recorrido. */
export async function encolar(practica: Practica, puntos: PuntoRecorrido[]): Promise<void> {
  const recorrido = puntos.length ? await enBase64((await codificarRecorrido(puntos)).buffer) : null;
  const nuevo = archivo(`${practica.id}.nuevo`);
  await Filesystem.writeFile({ ...nuevo, data: JSON.stringify({ practica, recorrido }), encoding: Encoding.UTF8, recursive: true });
  await Filesystem.rename({ from: nuevo.path, to: archivo(`${practica.id}.json`).path, directory: CARPETA.directory, toDirectory: CARPETA.directory });
}

/** Quita los recorridos que ya están en la cola o que no alcanzaron a ser práctica. */
export async function limpiar(enCurso: string | null): Promise<void> {
  for (const n of await nombres()) if (!n.endsWith(".json") && n !== `${enCurso}.txt`) await borrar(n);
}

/** Con esto Gestivo ya la tiene, o no la va a recibir nunca. */
const RESUELTA = [200, 400, 410];
/** Sube las que haya; la que no se pueda queda para la próxima vez. */
export async function subir(s: Servidor, seguir: () => boolean): Promise<void> {
  for (const n of (await nombres()).filter((x) => x.endsWith(".json"))) {
    if (!seguir()) return;
    const texto = (await Filesystem.readFile({ ...archivo(n), encoding: Encoding.UTF8 })).data as string;
    let data: object;
    try {
      data = JSON.parse(texto) as object;
    } catch {
      console.log(`[practica] ${n}: archivo dañado`);
      await borrar(n);
      continue;
    }
    const r = await CapacitorHttp.post({
      url: new URL("/api/ruta/practicas", s.url).href, headers: { "x-ruta-key": s.clave, "content-type": "application/json" }, data, connectTimeout: 10_000, readTimeout: 60_000,
    }).catch(() => null);
    // Un wifi con página de entrada contesta 200 con otra cosa.
    const resuelta = r != null && RESUELTA.includes(r.status) && typeof r.data === "object" && r.data !== null && ("ok" in r.data || "error" in r.data);
    if (r?.status !== 200 || !resuelta) console.log(`[practica] ${n}: ${r?.status ?? "sin conexión"}`);
    if (resuelta) await borrar(n);
    else if (r?.status !== 422 && r?.status !== 500) return;
  }
}
