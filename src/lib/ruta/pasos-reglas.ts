/**
 * Gestivo Ruta: por dónde pasan de verdad los buses. Compara el recorrido GPS
 * de varios viajes con el trazado y dice en qué tramos la mayoría va por otra
 * parte, para corregir el trazado antes de enseñarlo. Lógica pura.
 *
 * Un viaje suelto no prueba nada (un desvío por un cierre, un GPS malo): cada
 * viaje vota por celdas del trazado y solo cuenta lo que hace la mayoría.
 */
import { DIF_RUMBO_MAX_GRADOS, difAngular, proyectar, rumbo, type LineaIndexada } from "../operativo/rutas-gps-reglas";
import { distanciaM, proyector, type Coord } from "../operativo/rutas-kml-reglas";
import { candidatos, longitudDe, proyectarEnVentana, rumboEnAvance } from "./avance-reglas";

/** Más lejos que esto del trazado, el bus va por otra parte (GPS y ancho de la vía incluidos). */
export const PASO_TOLERANCIA_M = 40;
/** Tamaño de las celdas en que votan los viajes. */
export const PASO_CELDA_M = 50;
/** Viajes con datos en una celda para poder decir algo de ella. */
export const PASO_MIN_VIAJES = 3;
/** Parte de los viajes que debe ir por fuera. */
export const PASO_PROPORCION = 0.5;
/** Dos diferencias separadas por menos de esto son la misma. */
const UNIR_M = 100;
/** Sin lecturas en más de esto del trazado no se sabe por dónde pasó. */
const HUECO_MAX_M = 1000;
/** El rumbo entre dos lecturas solo vale si están cerca: más lejos hay curvas de por medio. */
const RUMBO_DESDE_M = 15;
const RUMBO_HASTA_M = 150;
/** Lecturas seguidas por fuera antes de buscar si volvió mucho más adelante. */
const FUERA_PARA_BUSCAR = 3;
/** Lo más que se acepta que se salte de la ruta, además de lo que anduvo. */
const SALTO_MAX_M = 6000;

/** Un pedazo del trazado y lo que hizo un viaje en él. */
export interface TramoViaje {
  desdeM: number;
  hastaM: number;
  /** null: pasó por el trazado; si no, lo más lejos que estuvo, en metros. */
  fueraM: number | null;
}

/**
 * Sigue un viaje sobre el trazado. `lecturas` va en orden de hora y solo con
 * el viaje (del despacho a la llegada). Lo anterior a tomar la ruta y lo
 * posterior a dejarla no se juzga; un hueco largo sin lecturas, tampoco.
 */
export function seguirViaje(linea: LineaIndexada, lecturas: Coord[], toleranciaM = PASO_TOLERANCIA_M): TramoViaje[] {
  const out: TramoViaje[] = [];
  let avance: number | null = null;
  let fuera: number[] = [];
  let caminadoM = 0;
  let previa: Coord | null = null;

  for (const punto of lecturas) {
    const paso = previa ? distanciaM(previa, punto) : 0;
    const r = previa && paso >= RUMBO_DESDE_M && paso <= RUMBO_HASTA_M ? rumbo(previa, punto) : null;
    previa = punto;
    caminadoM += paso;

    /** Primera pasada de la ruta por aquí, en el sentido del bus, entre esos avances. */
    const primeraEntre = (desdeM: number, hastaM: number): number | null =>
      candidatos(linea, punto, toleranciaM).find(
        (c) => c.avanceM >= desdeM && c.avanceM <= hastaM && (r == null || difAngular(r, rumboEnAvance(linea, c.avanceM)) <= DIF_RUMBO_MAX_GRADOS)
      )?.avanceM ?? null;

    if (avance == null) {
      // Muchas rutas salen y llegan al mismo sitio: el viaje arranca en la
      // primera mitad, para no tomar la llegada por la salida.
      avance = primeraEntre(0, longitudDe(linea) / 2);
      caminadoM = 0;
      continue;
    }

    // La ventana crece con lo que el bus anduvo desde la última vez en la ruta.
    const p = proyectarEnVentana(linea, punto, avance, {
      adelanteM: 500 + 1.5 * caminadoM,
      rumbo: r,
      velocidadKph: r == null ? null : 99,
    });
    let nuevo = p && p.distanciaM <= toleranciaM ? p.avanceM : null;
    // Se saltó una vuelta larga: anduvo poco y la ruta mucho.
    if (nuevo == null && fuera.length >= FUERA_PARA_BUSCAR) nuevo = primeraEntre(avance, avance + SALTO_MAX_M + 1.5 * caminadoM);
    if (nuevo == null) {
      fuera.push(p?.distanciaM ?? toleranciaM);
      continue;
    }
    if (nuevo > avance) {
      if (fuera.length) out.push({ desdeM: avance, hastaM: nuevo, fueraM: Math.max(...fuera) });
      else if (nuevo - avance <= HUECO_MAX_M) out.push({ desdeM: avance, hastaM: nuevo, fueraM: null });
    }
    avance = Math.max(avance, nuevo);
    fuera = [];
    caminadoM = 0;
  }
  return out;
}

export interface DiferenciaPaso {
  desde_m: number;
  hasta_m: number;
  /** Lo más lejos que van, en el viaje del medio. */
  distancia_m: number;
  /** Viajes que van por otra parte. */
  viajes: number;
  /** Viajes con datos en ese tramo. */
  de: number;
}

const mediana = (xs: number[]): number => {
  const o = [...xs].sort((a, b) => a - b);
  return o[Math.floor(o.length / 2)] ?? 0;
};

/** Tramos del trazado donde la mayoría de los viajes va por otra parte. */
export function diferenciasDePasos(linea: LineaIndexada, viajes: Coord[][], toleranciaM = PASO_TOLERANCIA_M): DiferenciaPaso[] {
  const largo = longitudDe(linea);
  const seguidos = viajes.map((v) => seguirViaje(linea, v, toleranciaM));
  /** Lo que hizo cada viaje en el centro de una celda (undefined: sin datos). */
  const en = (m: number) => seguidos.map((ts) => ts.find((t) => t.desdeM <= m && m < t.hastaM));

  const grupos: { desde: number; hasta: number; celdas: (TramoViaje | undefined)[][] }[] = [];
  for (let desde = 0; desde < largo; desde += PASO_CELDA_M) {
    const hasta = Math.min(desde + PASO_CELDA_M, largo);
    const votos = en((desde + hasta) / 2);
    const con = votos.filter((t) => t != null);
    const fuera = con.filter((t) => t.fueraM != null);
    if (con.length < PASO_MIN_VIAJES || fuera.length / con.length <= PASO_PROPORCION) continue;
    const ultimo = grupos[grupos.length - 1];
    if (ultimo && desde - ultimo.hasta <= UNIR_M) {
      ultimo.hasta = hasta;
      ultimo.celdas.push(votos);
    } else grupos.push({ desde, hasta, celdas: [votos] });
  }

  return grupos.map((g) => {
    const lejos: number[] = [];
    let de = 0;
    for (let v = 0; v < viajes.length; v++) {
      const suyos = g.celdas.map((c) => c[v]).filter((t) => t != null);
      if (suyos.length) de++;
      const fueras = suyos.map((t) => t.fueraM).filter((d) => d != null);
      if (fueras.length) lejos.push(Math.max(...fueras));
    }
    return { desde_m: Math.round(g.desde), hasta_m: Math.round(g.hasta), distancia_m: Math.round(mediana(lejos)), viajes: lejos.length, de };
  });
}

// ── Lo que se guarda y se muestra ───────────────────────────────────────────

/** Un sitio por donde pasaron: longitud, latitud, cuántos viajes, y 1 si queda por fuera del trazado. */
export type CeldaPaso = [number, number, number, 0 | 1];

/** Tamaño de las celdas de la capa. */
const CELDA_CAPA_M = 20;

/** Junta las lecturas de todos los viajes en celdas de 20 m: cada viaje cuenta una vez por celda. */
export function densidadDePasos(linea: LineaIndexada, viajes: Coord[][], toleranciaM = PASO_TOLERANCIA_M): CeldaPaso[] {
  const p = proyector(linea.latRef);
  const celdas = new Map<string, { lon: number; lat: number; n: number; viajes: Set<number> }>();
  viajes.forEach((v, i) => {
    for (const q of v) {
      const [x, y] = p(q);
      const k = `${Math.floor(x / CELDA_CAPA_M)},${Math.floor(y / CELDA_CAPA_M)}`;
      const c = celdas.get(k) ?? { lon: 0, lat: 0, n: 0, viajes: new Set<number>() };
      c.lon += q[0];
      c.lat += q[1];
      c.n++;
      c.viajes.add(i);
      celdas.set(k, c);
    }
  });
  const r5 = (n: number) => Math.round(n * 1e5) / 1e5;
  return [...celdas.values()].map((c) => {
    const en: Coord = [c.lon / c.n, c.lat / c.n];
    return [r5(en[0]), r5(en[1]), c.viajes.size, proyectar(linea, en).distanciaM > toleranciaM ? 1 : 0];
  });
}

export interface DiferenciaGuia extends DiferenciaPaso {
  /** Una persona la miró y el trazado está bien (o es un desvío pasajero). */
  revisada: boolean;
  revisada_por: string | null;
}

/** `ruta_guias.pasos_diferencias`. */
export interface PasosGuia {
  consultado_at: string;
  /** Trazado con el que se comparó. */
  kml_id: number;
  viajes: number;
  buses: number;
  desde: string;
  hasta: string;
  diferencias: DiferenciaGuia[];
}

/** Conserva lo revisado si la diferencia es la misma (se cruzan en más de la mitad) y el trazado no cambió. */
export function conRevision(nuevas: DiferenciaPaso[], previas: DiferenciaGuia[]): DiferenciaGuia[] {
  return nuevas.map((d) => {
    const misma = previas.find((x) => {
      const cruce = Math.min(d.hasta_m, x.hasta_m) - Math.max(d.desde_m, x.desde_m);
      return x.revisada && cruce > 0.5 * Math.max(d.hasta_m - d.desde_m, x.hasta_m - x.desde_m);
    });
    return { ...d, revisada: Boolean(misma), revisada_por: misma?.revisada_por ?? null };
  });
}
