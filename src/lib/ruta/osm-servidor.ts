/**
 * Gestivo Ruta: baja de OpenStreetMap (Overpass) las calles, los colegios, las
 * cámaras y los reductores de la zona de un trazado. Solo servidor. Solo sale
 * el rectángulo de la zona: ningún dato de la empresa.
 */
import type { Coord } from "@/lib/operativo/rutas-kml-reglas";
import { calleDeOsm, type CalleOsm } from "./calles-reglas";
import type { SitioOsm } from "./peligros-reglas";

const SERVIDORES = ["https://overpass-api.de/api/interpreter", "https://overpass.kumi.systems/api/interpreter"];
const MARGEN_GRADOS = 0.003;
const ESPERA_MS = 45_000;

export type ElementoOsm = Parameters<typeof calleDeOsm>[0] & { lat?: number; lon?: number; center?: { lat: number; lon: number } };

const VIAS = 'way[highway~"^(motorway|trunk|primary|secondary|tertiary|unclassified|residential|living_street|service|busway|road)(_link)?$"];';

interface RespuestaOsm {
  elements: ElementoOsm[];
  osm3s?: { timestamp_osm_base?: string };
}

export async function bajarOsm(linea: Coord[]): Promise<ElementoOsm[]> {
  const [xs, ys] = [linea.map((c) => c[0]), linea.map((c) => c[1])];
  const zona = [Math.min(...ys) - MARGEN_GRADOS, Math.min(...xs) - MARGEN_GRADOS, Math.max(...ys) + MARGEN_GRADOS, Math.max(...xs) + MARGEN_GRADOS]
    .map((x) => x.toFixed(5))
    .join(",");
  const consulta = `[out:json][timeout:40][bbox:${zona}];${VIAS}out body geom;(node[highway=speed_camera];node[traffic_calming];nwr[amenity~"^(school|kindergarten)$"];);out tags center;`;
  return (await consultar(consulta, ESPERA_MS)).elements;
}

/** Calles y giros prohibidos de un rectángulo [oeste, sur, este, norte], para la red de la tableta. */
export function bajarZona([oeste, sur, este, norte]: [number, number, number, number]): Promise<RespuestaOsm> {
  return consultar(`[out:json][timeout:90][bbox:${sur},${oeste},${norte},${este}];(${VIAS}relation[type=restriction];);out body geom;`, 100_000);
}

async function consultar(consulta: string, esperaMs: number): Promise<RespuestaOsm> {
  let fallo = "";
  for (const url of SERVIDORES) {
    try {
      const r = await fetch(url, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded", "user-agent": "osm-route-prep/1.0" },
        body: `data=${encodeURIComponent(consulta)}`,
        cache: "no-store",
        signal: AbortSignal.timeout(esperaMs),
      });
      if (!r.ok) throw new Error(`respondió ${r.status}`);
      const j = (await r.json()) as Partial<RespuestaOsm> & { remark?: string };
      // Con «remark» la respuesta quedó cortada: con calles a medias los giros saldrían mal.
      if (j.remark || !j.elements?.some((e) => e.type === "way")) throw new Error(j.remark ?? "no entregó calles");
      return { elements: j.elements, osm3s: j.osm3s };
    } catch (e) {
      fallo = e instanceof Error ? e.message : String(e);
      console.error(`overpass ${url}:`, fallo);
    }
  }
  throw new Error(`OpenStreetMap no respondió bien (${fallo}). Intente de nuevo en unos minutos.`);
}

export function leerOsm(elementos: ElementoOsm[]): { calles: CalleOsm[]; sitios: SitioOsm[] } {
  const calles = elementos.map(calleDeOsm).filter((c) => c != null);
  const sitios: SitioOsm[] = [];
  for (const e of elementos) {
    const t = e.tags ?? {};
    const [lat, lon] = [e.lat ?? e.center?.lat, e.lon ?? e.center?.lon];
    if (lat == null || lon == null) continue;
    const clase = t.highway === "speed_camera" ? "camara" : t.traffic_calming ? "reductor" : t.amenity ? "colegio" : null;
    if (clase) sitios.push({ ref: `${e.type}/${e.id}`, clase, punto: [lon, lat] });
  }
  return { calles, sitios };
}
