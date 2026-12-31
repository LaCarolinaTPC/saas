/**
 * Gestivo Ruta: el resumen de una práctica. Lo arma la tableta al terminar y
 * Gestivo lo revisa al recibirlo. Pura.
 */
import { indexarLinea } from "../operativo/rutas-gps-reglas";
import { puntoEnAvance } from "./avance-reglas";
import type { EstadoGuia } from "./guia-reglas";
import type { PaqueteRuta } from "./paquete";
import { distanciaRecorrida, type PuntoRecorrido } from "./recorrido";
import { horaBogota, minutoDe } from "./tiempo-reglas";

export interface PuntoPractica {
  orden: number;
  nombre: string;
  /** ISO; null si no se sabe. */
  hora: string | null;
  /** Minuto en que le tocaba, desde el despacho. */
  programado: number | null;
  /** Minutos tarde (positivo) o adelantado. */
  diferencia: number | null;
  /** Quedó atrás en un desvío. */
  saltado: boolean;
}
export interface TramoPractica {
  desde: string;
  hasta: string;
  /** Positivo: perdió tiempo; negativo: ganó. */
  ganadoMin: number;
}
export interface SalidaPractica {
  avanceM: number;
  lat: number;
  lon: number;
  hora: string;
  /** Por dónde volvió; null si no volvió. */
  vuelveM: number | null;
}
/** De quién es: un aspirante, por su proceso; o un conductor, por el préstamo del equipo. La tableta no conoce cédulas. */
export type Quien = { procesoId: string; prestamoId: null } | { procesoId: null; prestamoId: string };
export type Practica = Quien & DatosPractica;
interface DatosPractica {
  id: string;
  ruta: string;
  version: number;
  modo: "calle" | "estudio";
  inicio: string;
  fin: string;
  porcentaje: number;
  termino: boolean;
  distanciaM: number | null;
  /** «04:50»; null en estudio. */
  hora: string | null;
  llovia: boolean | null;
  puntos: PuntoPractica[];
  tramos: TramoPractica[];
  salidas: SalidaPractica[];
  app: string;
}
/** Quién practica: lo que baja la tableta, sin cédula ni teléfono. */
export interface AspiranteLista {
  procesoId: string;
  nombre: string;
}

/** Menos de esto es que abrió y se arrepintió. */
const MINIMO_CALLE_M = 500;
const MINIMO_ESTUDIO_PCT = 5;

const iso = (t: number) => new Date(t).toISOString();

type Datos = Pick<Practica, "id" | "version" | "app"> & { quien: Quien; paquete: PaqueteRuta };

/** Null si no alcanzó a ser una práctica. */
export function practicaDeCalle(d: Datos & { estado: EstadoGuia; puntos: PuntoRecorrido[]; hora: string | null; llueve: boolean }): Practica | null {
  const { paquete: p, estado: e, puntos } = d;
  if (e.fase === "buscando" || e.avanceM < MINIMO_CALLE_M || puntos.length < 2) return null;
  const linea = indexarLinea(p.linea);
  const horaDespacho = e.despachoT == null ? null : horaBogota(e.despachoT);
  // Sin hora: ya iba más adelante cuando empezó.
  const pasados = e.pasados.map((x): PuntoPractica => {
    const punto = p.puntos.find((y) => y.orden === x.orden);
    return { orden: x.orden, nombre: punto?.nombre ?? `Marcación ${x.orden}`, hora: x.t ? iso(x.t) : null, programado: punto ? minutoDe(punto, horaDespacho) : null, diferencia: x.difMin, saltado: x.saltado };
  });
  const tramos: TramoPractica[] = [];
  let antes = { nombre: "Salida", dif: 0 };
  for (const x of pasados) {
    if (x.saltado || x.diferencia == null) continue;
    tramos.push({ desde: antes.nombre, hasta: x.nombre, ganadoMin: x.diferencia - antes.dif });
    antes = { nombre: x.nombre, dif: x.diferencia };
  }
  return {
    ...d.quien, id: d.id, ruta: p.ruta, version: d.version, modo: "calle", inicio: iso(puntos[0].t), fin: iso(puntos[puntos.length - 1].t),
    porcentaje: e.fase === "terminada" ? 100 : Math.min(99, Math.round((100 * e.avanceM) / p.longitudM)), termino: e.fase === "terminada",
    distanciaM: distanciaRecorrida(puntos), hora: d.hora, llovia: d.llueve, puntos: pasados, tramos,
    salidas: e.salidas.map((s) => {
      const [lon, lat] = puntoEnAvance(linea, s.avanceM);
      return { avanceM: Math.round(s.avanceM), lat, lon, hora: iso(s.t), vuelveM: s.vuelveM == null ? null : Math.round(s.vuelveM) };
    }),
    app: d.app,
  };
}

/** `vistoM`: metros de la ruta que repasó, sin contar lo que se saltó. */
export function practicaDeEstudio(d: Datos & { vistoM: number; inicioT: number; finT: number }): Practica | null {
  const porcentaje = Math.min(100, Math.round((100 * d.vistoM) / d.paquete.longitudM));
  if (porcentaje < MINIMO_ESTUDIO_PCT) return null;
  return {
    ...d.quien, id: d.id, ruta: d.paquete.ruta, version: d.version, modo: "estudio", inicio: iso(d.inicioT), fin: iso(d.finT), porcentaje, termino: porcentaje >= 97,
    distanciaM: null, hora: null, llovia: null, puntos: [], tramos: [], salidas: [], app: d.app,
  };
}

// ── Al recibirla ──

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const uuid = (x: unknown): x is string => typeof x === "string" && UUID.test(x);
const texto = (x: unknown, max: number): x is string => typeof x === "string" && x.length > 0 && x.length <= max;
const numero = (x: unknown, min: number, max: number): x is number => typeof x === "number" && Number.isFinite(x) && x >= min && x <= max;
const fecha = (x: unknown): x is string => texto(x, 30) && Number.isFinite(Date.parse(x));
const o = <T>(bien: (x: unknown) => x is T) => (x: unknown): x is T | null => x === null || bien(x);
const lista = (x: unknown, max: number, bien: (y: Record<string, unknown>) => boolean) => Array.isArray(x) && x.length <= max && x.every((y) => y !== null && typeof y === "object" && bien(y));
const min = (x: unknown): x is number => numero(x, -1440, 1440);
const metros = (x: unknown): x is number => numero(x, 0, 1e6);
const bool = (x: unknown): x is boolean => typeof x === "boolean";

/** La práctica que mandó la tableta, solo con lo que se espera; null si no es válida. */
export function leerPractica(x: unknown): Practica | null {
  const p = x as Practica | null;
  if (p === null || typeof p !== "object") return null;
  // Uno de los dos, no ambos.
  const quien: Quien | null =
    uuid(p.procesoId) && p.prestamoId == null ? { procesoId: p.procesoId.toLowerCase(), prestamoId: null }
    : uuid(p.prestamoId) && p.procesoId == null ? { procesoId: null, prestamoId: p.prestamoId.toLowerCase() }
    : null;
  const bien =
    uuid(p.id) && texto(p.ruta, 120) && Number.isInteger(p.version) && numero(p.version, 0, 1e6) &&
    (p.modo === "calle" || p.modo === "estudio") && fecha(p.inicio) && fecha(p.fin) && Date.parse(p.fin) >= Date.parse(p.inicio) &&
    Number.isInteger(p.porcentaje) && numero(p.porcentaje, 0, 100) && bool(p.termino) && o(metros)(p.distanciaM) && o(bool)(p.llovia) && texto(p.app, 20) &&
    (p.hora === null || (texto(p.hora, 5) && /^[0-2]\d:[0-5]\d$/.test(p.hora))) &&
    lista(p.puntos, 100, (y) => numero(y.orden, 0, 1000) && texto(y.nombre, 120) && o(fecha)(y.hora) && o(min)(y.programado) && o(min)(y.diferencia) && bool(y.saltado)) &&
    lista(p.tramos, 100, (y) => texto(y.desde, 120) && texto(y.hasta, 120) && numero(y.ganadoMin, -2880, 2880)) &&
    lista(p.salidas, 500, (y) => metros(y.avanceM) && numero(y.lat, -90, 90) && numero(y.lon, -180, 180) && fecha(y.hora) && o(metros)(y.vuelveM));
  if (!bien || !quien) return null;
  return {
    ...quien, id: p.id.toLowerCase(), ruta: p.ruta, version: p.version, modo: p.modo, inicio: p.inicio, fin: p.fin, porcentaje: p.porcentaje, termino: p.termino,
    distanciaM: p.distanciaM === null ? null : Math.round(p.distanciaM), hora: p.hora, llovia: p.llovia, app: p.app,
    puntos: p.puntos.map(({ orden, nombre, hora, programado, diferencia, saltado }) => ({ orden, nombre, hora, programado, diferencia, saltado })),
    tramos: p.tramos.map(({ desde, hasta, ganadoMin }) => ({ desde, hasta, ganadoMin })),
    salidas: p.salidas.map(({ avanceM, lat, lon, hora, vuelveM }) => ({ avanceM, lat, lon, hora, vuelveM })),
  };
}

/** Meses que se guarda el recorrido completo; el resumen queda siempre. */
export const MESES_RECORRIDO = 6;
/** Los recorridos de prácticas anteriores a este momento se borran. */
export function corteRecorridos(ahora: number): string {
  const d = new Date(ahora);
  const dia = d.getUTCDate();
  d.setUTCMonth(d.getUTCMonth() - MESES_RECORRIDO);
  // El 31 de agosto menos seis meses es el último de febrero, no el 3 de marzo.
  if (d.getUTCDate() !== dia) d.setUTCDate(0);
  return d.toISOString();
}
