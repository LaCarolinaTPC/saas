/**
 * Gestivo Ruta: enlace de Google Maps a nivel de calle para revisar un sitio
 * de la ruta sin salir. Es una URL pública de Maps: sin llave ni costo, y solo
 * lleva la coordenada y el rumbo. Lógica pura.
 */
import type { LineaIndexada } from "../operativo/rutas-gps-reglas";
import type { Coord } from "../operativo/rutas-kml-reglas";
import { puntoEnAvance, rumboEnAvance } from "./avance-reglas";

export function urlStreetView([lon, lat]: Coord, rumboGrados: number): string {
  const rumbo = ((Math.round(rumboGrados) % 360) + 360) % 360;
  return `https://www.google.com/maps/@?api=1&map_action=pano&viewpoint=${lat.toFixed(6)},${lon.toFixed(6)}&heading=${rumbo}`;
}

/** Street View en ese avance, mirando en el sentido de la ruta. */
export const streetViewEnAvance = (linea: LineaIndexada, avanceM: number): string =>
  urlStreetView(puntoEnAvance(linea, avanceM), rumboEnAvance(linea, avanceM));
