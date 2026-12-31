import type { GeoJSONSource, Map as Mapa, MapMouseEvent, MapTouchEvent } from "maplibre-gl";
import { Marker } from "maplibre-gl";
import { indexarLinea, type LineaIndexada } from "../../src/lib/operativo/rutas-gps-reglas";
import type { Coord } from "../../src/lib/operativo/rutas-kml-reglas";
import { longitudDe, puntoEnAvance, tramoDeLinea } from "../../src/lib/ruta/avance-reglas";
import { COLOR_TIPO } from "../../src/lib/ruta/avisos-reglas";
import type { PaqueteRuta } from "../../src/lib/ruta/paquete";
import type { Camara } from "../../src/lib/ruta/vista-reglas";
import { crearMapa } from "./mapa-base";

/** Lo que viene se resalta y lleva flechas: donde la ida y la vuelta se montan, se ve el sentido en curso. */
const ADELANTE_M = 1200;
/** Si alguien mueve el mapa, vuelve solo a seguir el bus. */
const VOLVER_MS = 8000;

const lineaGeo = (coords: Coord[]): GeoJSON.Feature => ({ type: "Feature", properties: {}, geometry: { type: "LineString", coordinates: coords } });

/** Una punta de flecha blanca hacia la derecha: MapLibre la gira con la línea. */
function flecha(): ImageData {
  const c = document.createElement("canvas");
  c.width = c.height = 32;
  const x = c.getContext("2d")!;
  x.fillStyle = "#fff";
  x.beginPath();
  x.moveTo(8, 5);
  x.lineTo(26, 16);
  x.lineTo(8, 27);
  x.lineTo(13, 16);
  x.closePath();
  x.fill();
  return x.getImageData(0, 0, 32, 32);
}

export class MapaGuia {
  private bus: Marker;
  private tocado = -1e9;
  private pintado = -1e9;
  private resto = -1e9;
  private regreso = false;

  private constructor(private mapa: Mapa, private linea: LineaIndexada) {
    const div = document.createElement("div");
    div.className = "bus";
    div.innerHTML = '<svg viewBox="0 0 40 40"><path d="M20 3 L35 35 Q36 38 33 37 L20 31 L7 37 Q4 38 5 35 Z"/><path class="sombra" d="M20 3 L35 35 Q36 38 33 37 L20 31 Z"/></svg>';
    this.bus = new Marker({ element: div, rotationAlignment: "map", pitchAlignment: "map" }).setLngLat(puntoEnAvance(linea, 0)).addTo(mapa);
    // Con la cámara detrás, el bus va siempre en el mismo sitio de la pantalla.
    mapa.on("move", () => {
      if (this.siguiendo) this.bus.setLngLat(mapa.getCenter());
    });
    const nota = (e: MapMouseEvent | MapTouchEvent | { originalEvent?: unknown }) => {
      if (e.originalEvent) this.tocado = performance.now();
    };
    mapa.on("dragstart", nota);
    mapa.on("drag", nota);
    mapa.on("zoomstart", nota);
    mapa.on("rotatestart", nota);
    mapa.on("pitchstart", nota);
  }

  static async abrir(contenedor: string, linea: LineaIndexada, p: PaqueteRuta): Promise<MapaGuia> {
    const mapa = await crearMapa(contenedor, { center: puntoEnAvance(linea, 0), zoom: 16 });
    mapa.on("error", (e) => console.log(`[mapa] ${e.error?.message}`));
    await new Promise<void>((r) => mapa.once("load", () => r()));
    mapa.addImage("flecha", flecha(), { pixelRatio: 2 });
    const vacia = lineaGeo([]);
    const antes = mapa.getStyle().layers.find((l) => l.type === "symbol")?.id;
    const ancho = (n: number) => ["interpolate", ["exponential", 1.6], ["zoom"], 12, n * 0.35, 16, n, 18, n * 2] as never;
    const capa = (id: string, color: string, grueso: number, opacidad = 1, de = id) => {
      if (de === id) mapa.addSource(id, { type: "geojson", data: vacia });
      mapa.addLayer({ id, type: "line", source: de, layout: { "line-cap": "round", "line-join": "round" }, paint: { "line-color": color, "line-width": ancho(grueso), "line-opacity": opacidad } }, antes);
    };
    capa("hecho", "#9AA3B2", 6, 0.6);
    capa("falta", "#818CF8", 6, 0.5);
    // El borde separa la ruta de las vías claras.
    capa("viene", "#3730A3", 19);
    capa("viene-dentro", "#6D5DF6", 14, 1, "viene");
    capa("regreso", "#7C2D12", 19);
    capa("regreso-dentro", "#EA580C", 14, 1, "regreso");
    for (const id of ["viene", "regreso"]) {
      mapa.addLayer({
        id: `${id}-flechas`, type: "symbol", source: id,
        layout: { "symbol-placement": "line", "symbol-spacing": 80, "icon-image": "flecha", "icon-allow-overlap": true, "icon-ignore-placement": true, "icon-rotation-alignment": "map" },
      });
    }
    const sitio = (avanceM: number, properties: Record<string, unknown>): GeoJSON.Feature => ({ type: "Feature", properties, geometry: { type: "Point", coordinates: puntoEnAvance(linea, avanceM) } });
    mapa.addSource("sitios", {
      type: "geojson",
      data: {
        type: "FeatureCollection",
        features: [
          ...p.avisos.map((a) => sitio(a.avanceM, { color: COLOR_TIPO[a.tipo], simbolo: "!", nombre: "", radio: 11 })),
          ...p.puntos.map((x) => sitio(x.avanceM, { color: "#0F172A", simbolo: String(x.orden), nombre: x.nombre, radio: 15 })),
        ],
      },
    });
    mapa.addLayer({ id: "sitios", type: "circle", source: "sitios", minzoom: 13, paint: { "circle-radius": ["get", "radio"], "circle-color": ["get", "color"], "circle-stroke-color": "#fff", "circle-stroke-width": 2 } });
    mapa.addLayer({
      id: "sitios-simbolo", type: "symbol", source: "sitios", minzoom: 13,
      layout: { "text-field": ["get", "simbolo"], "text-font": ["Noto Sans Medium"], "text-size": 16, "text-allow-overlap": true, "text-ignore-placement": true },
      paint: { "text-color": "#fff" },
    });
    mapa.addLayer({
      id: "sitios-nombre", type: "symbol", source: "sitios", minzoom: 13, filter: ["!=", ["get", "nombre"], ""],
      layout: { "text-field": ["get", "nombre"], "text-font": ["Noto Sans Medium"], "text-size": 18, "text-anchor": "bottom", "text-offset": [0, -1.1], "text-allow-overlap": true },
      paint: { "text-color": "#0F172A", "text-halo-color": "#fff", "text-halo-width": 2.5 },
    });
    return new MapaGuia(mapa, linea);
  }

  private get siguiendo() {
    return performance.now() - this.tocado > VOLVER_MS;
  }
  private poner(id: string, coords: Coord[]) {
    (this.mapa.getSource(id) as GeoJSONSource).setData(lineaGeo(coords));
  }

  /** Lleva el bus a ese sitio en `ms`; 0: de una vez. */
  mover(posicion: Coord, rumbo: number | null, camara: Camara, ms: number) {
    if (rumbo != null) this.bus.setRotation(rumbo);
    if (!this.siguiendo) {
      this.bus.setLngLat(posicion);
      return;
    }
    // El bus va abajo del centro, para ver más calle por delante, y donde no lo tapan los tableros.
    const { clientHeight: alto, clientWidth: ancho } = this.mapa.getContainer();
    const padding = ancho > alto ? { top: alto * 0.5, bottom: 0, left: Math.min(340, ancho * 0.3), right: 0 } : { top: alto * 0.4, bottom: alto * 0.2, left: 0, right: 0 };
    const a = { center: posicion, ...camara, padding };
    if (ms <= 0) this.mapa.jumpTo(a);
    else this.mapa.easeTo({ ...a, duration: ms, easing: (x) => x, essential: true });
  }

  /** Lo recorrido, lo que viene y lo que falta. Partir la línea cuesta: no en cada lectura. */
  avance(m: number) {
    const largo = longitudDe(this.linea);
    if (Math.abs(m - this.pintado) >= 8) {
      this.pintado = m;
      this.poner("viene", tramoDeLinea(this.linea, m, Math.min(largo, m + ADELANTE_M)));
    }
    if (Math.abs(m - this.resto) >= 100) {
      this.resto = m;
      this.poner("hecho", tramoDeLinea(this.linea, 0, m));
      this.poner("falta", tramoDeLinea(this.linea, m, largo));
    }
  }

  /** Lo que falta del camino para volver; null lo quita. */
  volver(r: { linea: Coord[]; avanceM: number } | null) {
    if (!r && !this.regreso) return;
    this.regreso = r != null;
    const l = indexarLinea(r?.linea ?? []);
    this.poner("regreso", r ? tramoDeLinea(l, r.avanceM, longitudDe(l)) : []);
  }

  cerrar() {
    this.bus.remove();
    this.mapa.remove();
  }
}
