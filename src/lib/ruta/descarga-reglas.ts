/**
 * Gestivo Ruta: qué baja y qué borra la tableta al actualizar las rutas. Los
 * archivos se guardan con su sha256 por nombre: uno nuevo nunca pisa al que
 * está en uso, y lo que ya bajó antes de un corte no se vuelve a bajar. Pura.
 */
import type { AspiranteLista } from "./practica-reglas";
import type { PrestamoEquipo } from "./prestamos-reglas";

/** Un archivo de la lista que manda Gestivo (`GET /api/ruta/paquete`). */
export interface ArchivoLista {
  url: string;
  sha256: string;
  tamano?: number;
}
export type MedioLista = ArchivoLista & { id: string };
export interface RutaLista extends ArchivoLista {
  ruta: string;
  version: number;
  publicado?: string;
  fotos: MedioLista[];
  audios: MedioLista[];
}
/** El mapa de la ciudad y la red de calles para el regreso, los mismos para todas las rutas. */
export interface BaseLista {
  version: number;
  mapa: ArchivoLista;
  red: ArchivoLista;
}
export interface ListaRutas {
  generado: string;
  rutas: RutaLista[];
  base?: BaseLista | null;
  /** Quiénes están aprendiendo rutas. */
  aspirantes?: AspiranteLista[];
  /** A quién se le entregó este equipo. */
  prestamo?: PrestamoEquipo | null;
}

/** Lo que la tableta tiene de una ruta. */
export interface RutaGuardada {
  ruta: string;
  /** 0: borrador sin publicar. */
  version: number;
  publicado: string | null;
  archivo: string;
  /** Archivo de cada foto o grabación, por su id. */
  medios: Record<string, string>;
  /** Fotos y grabaciones que no se pudieron bajar. */
  faltan: number;
}

/** El mapa y la red que usa la tableta: el sha256 de cada archivo. */
export interface BaseGuardada {
  version: number;
  mapa: string;
  red: string;
}

const esArchivo = (x: unknown): x is ArchivoLista => {
  const a = x as ArchivoLista | null;
  return typeof a?.url === "string" && /^[0-9a-f]{64}$/.test(a.sha256);
};

/** La respuesta como lista, o null: un wifi con página de entrada contesta 200 con otra cosa. */
export function leerLista(x: unknown): ListaRutas | null {
  const l = x as ListaRutas | null;
  if (!Array.isArray(l?.rutas)) return null;
  const bien = l.rutas.every(
    (r) => esArchivo(r) && typeof r.ruta === "string" && Number.isInteger(r.version) && [r.fotos, r.audios].every((m) => Array.isArray(m) && m.every((y) => esArchivo(y) && typeof y.id === "string"))
  );
  const b = l.base;
  return bien && (b == null || (Number.isInteger(b.version) && esArchivo(b.mapa) && esArchivo(b.red))) ? l : null;
}

export const mediosDe = (r: RutaLista): MedioLista[] => [...r.fotos, ...r.audios];

/** Los archivos que no están, una vez cada uno: primero las rutas, después las fotos y al final el mapa, que es lo más pesado. */
export function porBajar(l: ListaRutas, tiene: ReadonlySet<string>): ArchivoLista[] {
  const vistos = new Set(tiene);
  return [...l.rutas, ...l.rutas.flatMap(mediosDe), ...(l.base ? [l.base.red, l.base.mapa] : [])].filter((a) => !vistos.has(a.sha256) && Boolean(vistos.add(a.sha256)));
}

/**
 * Las rutas que quedan después de bajar. Una que no bajó sigue con la versión
 * que tenía; si le falta una foto, se usa igual.
 */
export function rutasDespues(l: ListaRutas, tiene: ReadonlySet<string>, antes: RutaGuardada[]): RutaGuardada[] {
  return l.rutas.flatMap((r): RutaGuardada[] => {
    if (!tiene.has(r.sha256)) return antes.filter((x) => x.ruta === r.ruta);
    const medios = mediosDe(r);
    const hay = medios.filter((m) => tiene.has(m.sha256));
    return [{
      ruta: r.ruta, version: r.version, publicado: r.publicado ?? null, archivo: r.sha256,
      medios: Object.fromEntries(hay.map((m) => [m.id, m.sha256])), faltan: medios.length - hay.length,
    }];
  });
}

/** El mapa y la red cambian juntos: si falta uno, sigue la versión anterior. */
export function baseDespues(l: ListaRutas, tiene: ReadonlySet<string>, antes: BaseGuardada | null): BaseGuardada | null {
  const b = l.base;
  return b && tiene.has(b.mapa.sha256) && tiene.has(b.red.sha256) ? { version: b.version, mapa: b.mapa.sha256, red: b.red.sha256 } : antes;
}

/** Lo que ya no usa ninguna ruta. Del mapa nuevo se deja lo que alcanzó a bajar. */
export function porBorrar(rutas: RutaGuardada[], base: BaseGuardada | null, l: ListaRutas, tiene: Iterable<string>): string[] {
  const usa = new Set([
    ...rutas.flatMap((r) => [r.archivo, ...Object.values(r.medios)]),
    ...(base ? [base.mapa, base.red] : []),
    ...(l.base ? [l.base.mapa.sha256, l.base.red.sha256] : []),
  ]);
  return [...tiene].filter((x) => !usa.has(x));
}
