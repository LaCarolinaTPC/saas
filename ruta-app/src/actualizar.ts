import { CapacitorHttp } from "@capacitor/core";
import { Filesystem } from "@capacitor/filesystem";
import { baseDespues, leerLista, porBajar, porBorrar, rutasDespues, type ArchivoLista, type RutaGuardada } from "../../src/lib/ruta/descarga-reglas";
import { version } from "../package.json";
import { baseIncluida, CARPETA, guardado, guardarIndice, type Indice } from "./datos";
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
/** Sin recibir nada en este tiempo, se da por caído. El mapa pesa: con un wifi lento tarda más que esto. */
const QUIETO_MAX_MS = 30_000;
/** El mapa se escribe por partes, para no pasarlo entero en texto. */
const PARTE_BYTES = 1 << 20;
/** De aquí para arriba se dice cuánto va. */
const PESADO_BYTES = 1e6;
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

async function archivos(patron = /^[0-9a-f]{64}$/): Promise<string[]> {
  const { files } = await Filesystem.readdir(CARPETA).catch(() => ({ files: [] }));
  return files.map((f) => f.name).filter((n) => patron.test(n));
}

/** Los bytes a medida que llegan: se suelta si deja de llegar o si alguien va a salir. */
async function recibir(url: URL, seguir: () => boolean, llegaron: (bytes: number) => void): Promise<ArrayBuffer> {
  const corte = new AbortController();
  let ultimo = Date.now();
  const reloj = setInterval(() => {
    if (!seguir()) corte.abort(new Error("se canceló"));
    else if (Date.now() - ultimo > QUIETO_MAX_MS) corte.abort(new Error("dejó de llegar"));
  }, 500);
  try {
    const r = await fetch(url, { cache: "no-store", signal: corte.signal });
    if (!r.ok || !r.body) throw new Error(`respondió ${r.status}`);
    const partes: Uint8Array<ArrayBuffer>[] = [];
    let total = 0;
    for (const lector = r.body.getReader(); ; ) {
      const { done, value } = await lector.read();
      if (done) break;
      ultimo = Date.now();
      partes.push(value);
      llegaron((total += value.length));
    }
    return await new Blob(partes).arrayBuffer();
  } finally {
    clearInterval(reloj);
  }
}

/**
 * Baja un archivo y lo deja solo si está completo. Con fetch y no con
 * CapacitorHttp: ese convierte en objeto todo lo que llega como JSON, y sin los
 * bytes originales la ruta no pasa la comprobación.
 */
async function bajar(a: ArchivoLista, base: string, seguir: () => boolean, llegaron: (bytes: number) => void): Promise<void> {
  const b = await recibir(new URL(a.url, base), seguir, llegaron);
  if ((await sha256(b)) !== a.sha256) throw new Error("llegó dañado");
  const parte = guardado(`${a.sha256}.parte`);
  await Filesystem.writeFile({ ...parte, data: await enBase64(b.slice(0, PARTE_BYTES)), recursive: true });
  for (let i = PARTE_BYTES; i < b.byteLength; i += PARTE_BYTES) {
    if (!seguir()) throw new Error("se canceló");
    await Filesystem.appendFile({ ...parte, data: await enBase64(b.slice(i, i + PARTE_BYTES)) });
  }
  await Filesystem.rename({ from: parte.path, to: guardado(a.sha256).path, directory: CARPETA.directory, toDirectory: CARPETA.directory });
}

/**
 * Trae las rutas nuevas. Lo de antes sirve hasta que lo nuevo está completo, y
 * lo que alcanzó a bajar antes de un corte no se vuelve a bajar. Si `seguir`
 * dice que no (alguien va a salir), para sin cambiar nada: null.
 */
export async function actualizar(s: Servidor, antes: Pick<Indice, "rutas" | "base">, aviso: (texto: string) => void, seguir: () => boolean): Promise<Resultado | null> {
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
  // El mapa que trae la app no se baja otra vez.
  const incluida = await baseIncluida();
  const tiene = new Set([...(await archivos()), ...(incluida ? [incluida.mapa, incluida.red] : [])]);
  const faltan = porBajar(lista, tiene);
  let bajados = 0;
  let seguidos = 0;
  for (const [i, a] of faltan.entries()) {
    if (!seguir()) return null;
    if (seguidos === SEGUIDOS_MAX) break;
    const texto = `Bajando ${i + 1} de ${faltan.length}`;
    aviso(`${texto}…`);
    const llegaron = (n: number) => {
      if (a.tamano && a.tamano > PESADO_BYTES) aviso(`${texto} (${Math.min(100, Math.floor((100 * n) / a.tamano))} %)…`);
    };
    for (let k = 1; k <= INTENTOS; k++) {
      try {
        await bajar(a, s.url, seguir, llegaron);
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
  const rutas = rutasDespues(lista, tiene, antes.rutas);
  const base = baseDespues(lista, tiene, antes.base ?? null);
  // Sin ninguna ruta se queda con las de antes: es una falla, no una orden de quitarlas.
  if (!rutas.length && lista.rutas.length) throw new Error("No se pudieron bajar las rutas. Siguen las que ya tenía.");
  await guardarIndice(rutas, base);
  // También lo que quedó a medio escribir.
  for (const x of [...porBorrar(rutas, base, lista, await archivos()), ...(await archivos(/\.parte$/))]) await Filesystem.deleteFile(guardado(x)).catch(() => {});
  await informar(s, rutas, faltan.length - bajados);
  return { bajados, fallaron: faltan.length - bajados };
}
