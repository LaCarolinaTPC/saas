import { Capacitor } from "@capacitor/core";
import { Directory, Encoding, Filesystem } from "@capacitor/filesystem";
import type { RutaGuardada } from "../../src/lib/ruta/descarga-reglas";
import { FORMATO_PAQUETE, type PaqueteRuta } from "../../src/lib/ruta/paquete";
import { leerRed } from "../../src/lib/ruta/red-reglas";
import { indexarRed, type RedIndexada } from "../../src/lib/ruta/regreso-reglas";

export interface Indice {
  rutas: RutaGuardada[];
  /** Cuándo se actualizaron por internet; null: las que venían con la app. */
  actualizado: string | null;
  /** Dirección de un archivo de ruta, foto o grabación. */
  url: (archivo: string) => string;
}

/** Lo que se baja, en el espacio privado de la app. */
export const CARPETA = { path: "rutas", directory: Directory.Data } as const;
export const guardado = (nombre: string) => ({ ...CARPETA, path: `${CARPETA.path}/${nombre}` });
const INDICE = guardado("indice.json");

async function pedir(url: string): Promise<Response> {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`falta ${url.split("/").pop()}`);
  return r;
}

/** Las rutas bajadas; si no hay, las que trae la app (scripts/ruta/preparar-app.mts). */
export async function leerIndice(): Promise<Indice> {
  try {
    const { data } = await Filesystem.readFile({ ...INDICE, encoding: Encoding.UTF8 });
    const carpeta = Capacitor.convertFileSrc((await Filesystem.getUri(CARPETA)).uri);
    return { ...(JSON.parse(data as string) as Pick<Indice, "rutas" | "actualizado">), url: (a) => `${carpeta}/${a}` };
  } catch {
    // La app que se reparte no trae rutas: las baja al vincularse.
    const r = await fetch("/datos/indice.json").catch(() => null);
    const { rutas } = r?.ok ? ((await r.json()) as Pick<Indice, "rutas">) : { rutas: [] };
    return { rutas, actualizado: null, url: (a) => `/datos/${a}` };
  }
}
/** Se escribe aparte y se cambia de una vez: un apagón a la mitad deja el anterior. */
export async function guardarIndice(rutas: RutaGuardada[]): Promise<void> {
  const nuevo = guardado("indice.nuevo");
  await Filesystem.writeFile({ ...nuevo, data: JSON.stringify({ rutas, actualizado: new Date().toISOString() }), encoding: Encoding.UTF8, recursive: true });
  await Filesystem.rename({ from: nuevo.path, to: INDICE.path, directory: CARPETA.directory, toDirectory: CARPETA.directory });
}

export async function leerPaquete(url: string): Promise<PaqueteRuta> {
  const p = (await (await pedir(url)).json()) as PaqueteRuta;
  if (p.formato !== FORMATO_PAQUETE) throw new Error("es de otra versión de la app");
  return p;
}
let red: Promise<RedIndexada> | null = null;
/** La red de calles se lee una vez: pesa y se demora. */
export const leerRedCalles = () => (red ??= pedir("/datos/red.bin").then(async (r) => indexarRed(leerRed(new Uint8Array(await r.arrayBuffer())))));
