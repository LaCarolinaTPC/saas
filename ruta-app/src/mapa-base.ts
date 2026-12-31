import { layers, namedFlavor } from "@protomaps/basemaps";
import * as maplibregl from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import procesoMapa from "maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url";
import { FileSource, PMTiles, Protocol } from "pmtiles";
import { abrirDeBase } from "./datos";

maplibregl.setWorkerUrl(procesoMapa);
const protocolo = new Protocol();
maplibregl.addProtocol("pmtiles", protocolo.tile);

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
      layers: layers("protomaps", namedFlavor("light"), { lang: "es" }).filter((l) => l.id !== "pois"),
    },
    ...opciones,
  });
}
