import { Capacitor } from "@capacitor/core";
import { Directory, Encoding, Filesystem } from "@capacitor/filesystem";
import type { BaseGuardada, RutaGuardada } from "../../src/lib/ruta/descarga-reglas";
import { FORMATO_PAQUETE, type PaqueteRuta } from "../../src/lib/ruta/paquete";
import { leerRed } from "../../src/lib/ruta/red-reglas";
import { indexarRed, type RedIndexada } from "../../src/lib/ruta/regreso-reglas";

export interface Indice {
  rutas: RutaGuardada[];
  /** Cuándo se actualizaron por internet; null: las que venían con la app. */
  actualizado: string | null;
  /** El mapa y la red que bajaron; sin esto, los que trae la app. */
  base?: BaseGuardada | null;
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
    return { ...(JSON.parse(data as string) as Omit<Indice, "url">), url: (a) => `${carpeta}/${a}` };
  } catch {
    // La app que se reparte no trae rutas: las baja al vincularse.
    const r = await fetch("/datos/indice.json").catch(() => null);
    const { rutas } = r?.ok ? ((await r.json()) as Pick<Indice, "rutas">) : { rutas: [] };
    return { rutas, actualizado: null, url: (a) => `/datos/${a}` };
  }
}
/** Se escribe aparte y se cambia de una vez: un apagón a la mitad deja el anterior. */
export async function guardarIndice(rutas: RutaGuardada[], base: BaseGuardada | null): Promise<void> {
  const nuevo = guardado("indice.nuevo");
  await Filesystem.writeFile({ ...nuevo, data: JSON.stringify({ rutas, base, actualizado: new Date().toISOString() } satisfies Omit<Indice, "url">), encoding: Encoding.UTF8, recursive: true });
  await Filesystem.rename({ from: nuevo.path, to: INDICE.path, directory: CARPETA.directory, toDirectory: CARPETA.directory });
}

export async function leerPaquete(url: string): Promise<PaqueteRuta> {
  const p = (await (await pedir(url)).json()) as PaqueteRuta;
  if (p.formato !== FORMATO_PAQUETE) throw new Error("es de otra versión de la app");
  return p;
}
/** Un archivo que no se pudo leer se quita, para que la próxima vez se baje de nuevo. */
export const quitarDanado = (archivo: string) => Filesystem.deleteFile(guardado(archivo)).catch(() => {});

// ── Mapa y red de calles ──
const INCLUIDO = { mapa: "/mapa.pmtiles", red: "/datos/red.bin" } as const;
type DeBase = keyof typeof INCLUIDO;
/** La versión que trae la app; null si se armó sin decirlo. */
export const baseIncluida = (): Promise<BaseGuardada | null> => fetch("/datos/base.json").then((r) => (r.ok ? (r.json() as Promise<BaseGuardada>) : null), () => null).catch(() => null);

const abiertos = new Map<DeBase, { url: string; valor: Promise<unknown> }>();
/** Cada uno se abre una vez, porque pesa, y otra cuando cambia de versión. */
function unaVez<T>(cual: DeBase, url: string, leer: (r: Response) => Promise<T>): Promise<T> {
  const ya = abiertos.get(cual);
  if (ya?.url === url) return ya.valor as Promise<T>;
  const valor = pedir(url).then(leer);
  abiertos.set(cual, { url, valor });
  valor.catch(() => abiertos.delete(cual));
  return valor;
}
/** El que bajó; si falta o está dañado, el que trae la app: sin mapa no se puede salir. */
export async function abrirDeBase<T>(cual: DeBase, leer: (r: Response) => Promise<T>): Promise<T> {
  const [{ base, url }, incluida] = await Promise.all([leerIndice(), baseIncluida()]);
  if (base && base[cual] !== incluida?.[cual]) {
    try {
      return await unaVez(cual, url(base[cual]), leer);
    } catch (e) {
      console.log(`[base] ${cual}, versión ${base.version}: ${e instanceof Error ? e.message : e}. Se usa el de la app.`);
      await quitarDanado(base[cual]);
    }
  }
  return unaVez(cual, INCLUIDO[cual], leer);
}
export const leerRedCalles = (): Promise<RedIndexada> => abrirDeBase("red", async (r) => indexarRed(leerRed(new Uint8Array(await r.arrayBuffer()))));
