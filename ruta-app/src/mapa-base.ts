import { layers, namedFlavor } from "@protomaps/basemaps";
import * as maplibregl from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import procesoMapa from "maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url";
import { FileSource, PMTiles, Protocol } from "pmtiles";

let archivo: Promise<PMTiles> | null = null;
/** El mapa de la zona, guardado en la app: se abre una sola vez. */
function abrirArchivo(): Promise<PMTiles> {
  return (archivo ??= (async () => {
    maplibregl.setWorkerUrl(procesoMapa);
    const r = await fetch("/mapa.pmtiles");
    if (!r.ok) throw new Error(`no se encontró el mapa (${r.status})`);
    const pm = new PMTiles(new FileSource(new File([await r.blob()], "zona")));
    const protocolo = new Protocol();
    protocolo.add(pm);
    maplibregl.addProtocol("pmtiles", protocolo.tile);
    return pm;
  })());
}

export async function crearMapa(contenedor: string, opciones: Partial<maplibregl.MapOptions> = {}): Promise<maplibregl.Map> {
  const cab = await (await abrirArchivo()).getHeader();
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
      sources: { protomaps: { type: "vector", url: "pmtiles://zona" } },
      // Sin negocios ni sitios: distraen de la ruta.
      layers: layers("protomaps", namedFlavor("light"), { lang: "es" }).filter((l) => l.id !== "pois"),
    },
    ...opciones,
  });
}
