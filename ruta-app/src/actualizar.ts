import { CapacitorHttp } from "@capacitor/core";
import { Filesystem } from "@capacitor/filesystem";
import { leerLista, porBajar, porBorrar, rutasDespues, type ArchivoLista, type RutaGuardada } from "../../src/lib/ruta/descarga-reglas";
import { version } from "../package.json";
import { CARPETA, guardado, guardarIndice } from "./datos";
import { borrarPersonas, guardarPersonas, guardarPrestamo } from "./practicas";

/** Se cambia al compilar para probar contra otro Gestivo. */
export const GESTIVO = (import.meta.env.VITE_GESTIVO_URL as string | undefined) ?? "https://gestivo.lacarolina.com.co";

/** De dónde baja las rutas y con qué clave. Lo deja la vinculación (vincular.ts). */
export interface Servidor {
  url: string;
  clave: string;
  /** «2. Tableta 2», como está en Gestivo. */
  equipo?: string;
}
const CLAVE_SERVIDOR = "servidor";
export const servidor = (): Servidor | null => JSON.parse(localStorage.getItem(CLAVE_SERVIDOR) ?? "null") as Servidor | null;
export const guardarServidor = (s: Servidor) => localStorage.setItem(CLAVE_SERVIDOR, JSON.stringify(s));

/** Le cuenta a Gestivo con qué quedó, para la pantalla Tabletas. Si no se puede, será en la próxima. */
async function informar(s: Servidor, rutas: RutaGuardada[], faltan: number): Promise<void> {
  const nav = navigator as Navigator & { getBattery?: () => Promise<{ level: number }> };
  const bateria = await nav.getBattery?.().then((b) => Math.round(b.level * 100), () => null);
  const data = { app: version, bateria: bateria ?? null, faltan, rutas: rutas.map((r) => ({ ruta: r.ruta, version: r.version })) };
  const r = await CapacitorHttp.post({ url: new URL("/api/ruta/informe", s.url).href, headers: { "x-ruta-key": s.clave, "content-type": "application/json" }, data, connectTimeout: 10_000, readTimeout: 20_000 }).catch(() => null);
  if (r?.status !== 200) console.log(`[rutas] el informe no llegó: ${r?.status ?? "sin conexión"}`);
}

export interface Resultado {
  /** Archivos nuevos que bajaron. */
  bajados: number;
  /** Archivos que no se pudieron bajar. */
  fallaron: number;
}

const INTENTOS = 3;
const BAJAR_MAX_MS = 30_000;
/** Tantos archivos seguidos sin bajar: se cayó la red, no vale la pena esperar por los demás. */
const SEGUIDOS_MAX = 3;
const esperar = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function sha256(b: ArrayBuffer): Promise<string> {
  return [...new Uint8Array(await crypto.subtle.digest("SHA-256", b))].map((x) => x.toString(16).padStart(2, "0")).join("");
}
export const enBase64 = (b: ArrayBuffer) =>
  new Promise<string>((ok, mal) => {
    const l = new FileReader();
    l.onload = () => ok((l.result as string).split(",")[1] ?? "");
    l.onerror = () => mal(l.error);
    l.readAsDataURL(new Blob([b]));
  });

async function archivos(): Promise<string[]> {
  const { files } = await Filesystem.readdir(CARPETA).catch(() => ({ files: [] }));
  return files.map((f) => f.name).filter((n) => /^[0-9a-f]{64}$/.test(n));
}

/**
 * Baja un archivo y lo deja solo si está completo. Con fetch y no con
 * CapacitorHttp: ese convierte en objeto todo lo que llega como JSON, y sin los
 * bytes originales la ruta no pasa la comprobación.
 */
async function bajar(a: ArchivoLista, base: string): Promise<void> {
  const r = await fetch(new URL(a.url, base), { cache: "no-store", signal: AbortSignal.timeout(BAJAR_MAX_MS) });
  if (!r.ok) throw new Error(`respondió ${r.status}`);
  const b = await r.arrayBuffer();
  if ((await sha256(b)) !== a.sha256) throw new Error("llegó dañado");
  const parte = guardado(`${a.sha256}.parte`);
  await Filesystem.writeFile({ ...parte, data: await enBase64(b), recursive: true });
  await Filesystem.rename({ from: parte.path, to: guardado(a.sha256).path, directory: CARPETA.directory, toDirectory: CARPETA.directory });
}

/**
 * Trae las rutas nuevas. Lo de antes sirve hasta que lo nuevo está completo, y
 * lo que alcanzó a bajar antes de un corte no se vuelve a bajar. Si `seguir`
 * dice que no (alguien va a salir), para sin cambiar nada: null.
 */
export async function actualizar(s: Servidor, antes: RutaGuardada[], aviso: (texto: string) => void, seguir: () => boolean): Promise<Resultado | null> {
  aviso("Buscando rutas nuevas…");
  const r = await CapacitorHttp.get({ url: new URL("/api/ruta/paquete", s.url).href, headers: { "x-ruta-key": s.clave }, connectTimeout: 10_000, readTimeout: 20_000 }).catch(() => {
    throw new Error("No hay conexión con Gestivo. Siguen las rutas que ya tenía.");
  });
  if (r.status === 401) {
    localStorage.removeItem(CLAVE_SERVIDOR);
    borrarPersonas();
    await Filesystem.rmdir({ ...CARPETA, recursive: true }).catch(() => {});
    throw new Error("Este equipo ya no está autorizado. Se borraron las rutas bajadas.");
  }
  const lista = r.status === 200 ? leerLista(r.data) : null;
  if (!lista) throw new Error("Gestivo no respondió bien. Siguen las rutas que ya tenía.");

  guardarPersonas(lista.aspirantes);
  guardarPrestamo(lista.prestamo);
  const tiene = new Set(await archivos());
  const faltan = porBajar(lista, tiene);
  let bajados = 0;
  let seguidos = 0;
  for (const [i, a] of faltan.entries()) {
    if (!seguir()) return null;
    if (seguidos === SEGUIDOS_MAX) break;
    aviso(`Bajando ${i + 1} de ${faltan.length}…`);
    for (let k = 1; k <= INTENTOS; k++) {
      try {
        await bajar(a, s.url);
        tiene.add(a.sha256);
        bajados++;
        seguidos = 0;
        break;
      } catch (e) {
        if (!seguir()) return null;
        console.log(`[rutas] ${a.url.split("?")[0]}, intento ${k}: ${e instanceof Error ? e.message : e}`);
        if (k === INTENTOS) seguidos++;
        else await esperar(1000 * k);
      }
    }
  }
  if (!seguir()) return null;
  const rutas = rutasDespues(lista, tiene, antes);
  // Sin ninguna ruta se queda con las de antes: es una falla, no una orden de quitarlas.
  if (!rutas.length && lista.rutas.length) throw new Error("No se pudieron bajar las rutas. Siguen las que ya tenía.");
  await guardarIndice(rutas);
  for (const x of porBorrar(rutas, await archivos())) await Filesystem.deleteFile(guardado(x)).catch(() => {});
  await informar(s, rutas, faltan.length - bajados);
  return { bajados, fallaron: faltan.length - bajados };
}

/** Un archivo que no se pudo leer se quita, para que la próxima vez se baje de nuevo. */
export const quitarDanado = (archivo: string) => Filesystem.deleteFile(guardado(archivo)).catch(() => {});
