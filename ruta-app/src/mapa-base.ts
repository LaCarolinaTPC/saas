import { layers, namedFlavor } from "@protomaps/basemaps";
import * as maplibregl from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import procesoMapa from "maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url";
import { FileSource, PMTiles, Protocol } from "pmtiles";
import { abrirDeBase } from "./datos";

maplibregl.setWorkerUrl(procesoMapa);
const protocolo = new Protocol();
maplibregl.addProtocol("pmtiles", protocolo.tile);

/** Colores de navegador: fondo claro y tranquilo, y las vías bien marcadas; las principales, en amarillo. */
const COLORES = {
  ...namedFlavor("light"),
  background: "#e8edf3", earth: "#e8edf3", buildings: "#dbe2ea", industrial: "#e1e7ee", school: "#e6e8ec", hospital: "#efe3e6", pedestrian: "#e4e9ee", aerodrome: "#dde3ea",
  park_a: "#cdebd0", park_b: "#b9e3bf", wood_a: "#cdebd0", wood_b: "#b9e3bf", scrub_a: "#d6eed8", scrub_b: "#c6e8cb", water: "#9bd3f2",
  minor_service: "#f6f8fa", minor_a: "#ffffff", minor_b: "#ffffff", other: "#f3f5f8", minor_casing: "#c3ccd7", minor_service_casing: "#d3dae2",
  link: "#ffeaa6", link_casing: "#d9b75a", major: "#ffeaa6", major_casing_early: "#d9b75a", major_casing_late: "#d9b75a", highway: "#ffd978", highway_casing_early: "#cf9f35", highway_casing_late: "#cf9f35",
  bridges_minor: "#ffffff", bridges_minor_casing: "#c3ccd7", bridges_link: "#ffeaa6", bridges_link_casing: "#d9b75a", bridges_major: "#ffeaa6", bridges_major_casing: "#d9b75a", bridges_highway: "#ffd978", bridges_highway_casing: "#cf9f35",
  roads_label_minor: "#4b5768", roads_label_major: "#2f3a4a", subplace_label: "#7b8797", subplace_label_halo: "#ffffff",
};

let abiertos = 0;
/** El mapa de la ciudad, guardado en la tableta. Cada versión lleva otro nombre, para que no se mezclen. */
const abrirArchivo = () =>
  abrirDeBase("mapa", async (r) => {
    const pm = new PMTiles(new FileSource(new File([await r.blob()], `zona-${++abiertos}`)));
    const cab = await pm.getHeader();
    protocolo.add(pm);
    return { cab, url: `pmtiles://${pm.source.getKey()}` };
  });

export async function crearMapa(contenedor: string, opciones: Partial<maplibregl.MapOptions> = {}): Promise<maplibregl.Map> {
  const { cab, url } = await abrirArchivo();
  return new maplibregl.Map({
    container: contenedor,
    center: [-74.8, 10.98],
    zoom: 14,
    maxBounds: [cab.minLon, cab.minLat, cab.maxLon, cab.maxLat],
    attributionControl: { customAttribution: "© OpenStreetMap" },
    style: {
      version: 8,
      glyphs: `${location.origin}/fuentes/{fontstack}/{range}.pbf`,
      sprite: `${location.origin}/iconos/light`,
      sources: { protomaps: { type: "vector", url } },
      // Sin negocios ni sitios: distraen de la ruta.
      layers: layers("protomaps", COLORES, { lang: "es" }).filter((l) => l.id !== "pois"),
    },
    ...opciones,
  });
}
