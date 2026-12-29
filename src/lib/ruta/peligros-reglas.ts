/**
 * Gestivo Ruta: avisos que salen solos de OpenStreetMap y de la forma del
 * trazado. Son propuestas: una persona los revisa y apaga los falsos. Pura.
 */
import type { LineaIndexada } from "../operativo/rutas-gps-reglas";
import type { Coord } from "../operativo/rutas-kml-reglas";
import { candidatos } from "./avance-reglas";
import type { IconoAviso, TipoAviso } from "./avisos-reglas";
import type { TramoCalle } from "./calles-reglas";
import { quiebres, tramosGlorieta } from "./giros-reglas";

export const FUENTES_AUTO = ["osm_colegio", "osm_camara", "osm_reductor", "osm_glorieta", "osm_puente", "osm_angosta", "geo_giro_cerrado", "vel_zona"] as const;
export type FuenteAuto = (typeof FUENTES_AUTO)[number];

/** Un colegio, una cámara o un reductor de OSM. */
export interface SitioOsm {
  /** «node/123»: para no duplicar al volver a preparar. */
  ref: string;
  clase: "colegio" | "camara" | "reductor";
  punto: Coord;
}

export interface AvisoPropuesto {
  fuente: FuenteAuto;
  ref: string;
  tipo: TipoAviso;
  icono: IconoAviso;
  texto: string;
  critico: boolean;
  /** Sale apagado: hay que mirarlo antes de encenderlo. */
  apagado: boolean;
  /** Cada pasada de la ruta donde suena. */
  avancesM: number[];
  /** Solo en los tramos: dónde termina (van en una sola pasada). */
  finM?: number;
}

const RADIO_M = { colegio: 70, camara: 15, reductor: 15 } as const;
export const GIRO_CERRADO_GRADOS = 100;
export const COMBINADO_M = 150;
const ANGOSTA_M = 6;
/** Varios colegios seguidos se avisan una sola vez. */
const COLEGIOS_JUNTOS_M = 150;

const POR_CLASE = {
  colegio: { fuente: "osm_colegio", tipo: "advertencia", texto: "Zona escolar: baje a 30" },
  camara: { fuente: "osm_camara", tipo: "advertencia", texto: "Cámara de velocidad" },
  reductor: { fuente: "osm_reductor", tipo: "advertencia", texto: "Reductor de velocidad" },
} as const;

/** Tramos del trazado que son zona escolar, para el límite de 30. */
export function zonasEscolares(linea: LineaIndexada, sitios: SitioOsm[], margenM = 100): { desdeM: number; hastaM: number }[] {
  const zonas = sitios
    .filter((s) => s.clase === "colegio")
    .flatMap((s) => candidatos(linea, s.punto, RADIO_M.colegio))
    .map((c) => ({ desdeM: Math.max(0, c.avanceM - margenM), hastaM: c.avanceM + margenM }))
    .sort((a, b) => a.desdeM - b.desdeM);
  const out: typeof zonas = [];
  for (const z of zonas) {
    const u = out[out.length - 1];
    if (u && z.desdeM <= u.hastaM) u.hastaM = Math.max(u.hastaM, z.hastaM);
    else out.push({ ...z });
  }
  return out;
}

export function proponerAvisos(linea: LineaIndexada, tramos: TramoCalle[], sitios: SitioOsm[]): AvisoPropuesto[] {
  const out: AvisoPropuesto[] = [];
  const anotar = (a: Omit<AvisoPropuesto, "critico" | "apagado" | "avancesM">, m: number, extra: { critico?: boolean; apagado?: boolean } = {}) => {
    const avanceM = Math.round(m);
    const ya = out.find((x) => x.fuente === a.fuente && x.ref === a.ref);
    if (ya) ya.avancesM.push(avanceM);
    else out.push({ ...a, critico: extra.critico ?? false, apagado: extra.apagado ?? false, avancesM: [avanceM] });
  };

  // Colegios, en orden de la ruta: el segundo de dos vecinos no repite el aviso.
  const pasadas = sitios
    .flatMap((s) => candidatos(linea, s.punto, RADIO_M[s.clase]).map((c) => ({ s, m: c.avanceM })))
    .sort((a, b) => a.m - b.m);
  let ultimoColegio = -Infinity;
  for (const { s, m } of pasadas) {
    if (s.clase === "colegio") {
      const repetido = m - ultimoColegio < COLEGIOS_JUNTOS_M;
      ultimoColegio = m;
      if (repetido) continue;
    }
    const c = POR_CLASE[s.clase];
    anotar({ fuente: c.fuente, ref: s.ref, tipo: c.tipo, icono: s.clase, texto: c.texto }, m);
  }

  for (const g of tramosGlorieta(tramos)) {
    anotar({ fuente: "osm_glorieta", ref: `way/${g.id}`, tipo: "advertencia", icono: "glorieta", texto: "Glorieta: ceda el paso" }, g.desdeM);
  }
  let finPuente = -Infinity;
  let finAngosta = -Infinity;
  for (const t of tramos) {
    if (!t.calle) continue;
    if (t.calle.puente) {
      if (t.desdeM - finPuente > 50) anotar({ fuente: "osm_puente", ref: `way/${t.calle.id}`, tipo: "advertencia", icono: "puente", texto: "Puente" }, t.desdeM);
      finPuente = t.hastaM;
    }
    const porAncho = t.calle.anchoM != null && t.calle.anchoM < ANGOSTA_M;
    // Un carril no siempre es angosta (enlaces, glorietas, calzadas): sale apagada.
    const porCarril = t.calle.carriles === 1 && !t.calle.glorieta && !t.calle.clase.endsWith("_link");
    if (porAncho || porCarril) {
      if (t.desdeM - finAngosta > 50) {
        anotar({ fuente: "osm_angosta", ref: `way/${t.calle.id}`, tipo: "advertencia", icono: "angosta", texto: "Calle angosta" }, t.desdeM, { apagado: !porAncho });
      }
      finAngosta = t.hastaM;
    }
  }

  // Giro cerrado; crítico si tiene cerca una glorieta, un puente o una angosta.
  const cerca = tramos.filter(
    (t) => t.calle && (t.calle.glorieta || t.calle.puente || (t.calle.anchoM != null && t.calle.anchoM < ANGOSTA_M))
  );
  for (const q of quiebres(linea, GIRO_CERRADO_GRADOS)) {
    const dentro = cerca.some((t) => t.calle!.glorieta && q.avanceM >= t.desdeM - 30 && q.avanceM <= t.hastaM + 30);
    if (dentro) continue;
    const critico = cerca.some((t) => q.avanceM >= t.desdeM - COMBINADO_M && q.avanceM <= t.hastaM + COMBINADO_M);
    const lado = q.anguloGrados < 0 ? "izquierda" : "derecha";
    anotar(
      { fuente: "geo_giro_cerrado", ref: `${lado}/${Math.round(q.avanceM / 50) * 50}`, tipo: critico ? "peligro" : "advertencia", icono: "curva", texto: `Giro cerrado a la ${lado}` },
      q.avanceM,
      { critico }
    );
  }
  return out.sort((a, b) => a.avancesM[0] - b.avancesM[0]);
}
