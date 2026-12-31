"use client";

import { useEffect, useRef, useState } from "react";
import type * as LType from "leaflet";
import "leaflet/dist/leaflet.css";
import { distanciaM, type Coord } from "@/lib/operativo/rutas-kml-reglas";
import { rumbo } from "@/lib/operativo/rutas-gps-reglas";
import { COLOR_TIPO } from "@/lib/ruta/avisos-reglas";
import type { CeldaPaso } from "@/lib/ruta/pasos-reglas";

export interface PuntoMapa {
  id: string;
  orden: number;
  nombre: string;
  lat: number;
  lon: number;
  radioM: number;
  confirmado: boolean;
}

/** Un aviso de la ruta en el mapa. */
export interface AvisoMapa {
  id: string;
  tipo: "peligro" | "advertencia" | "recomendacion";
  texto: string;
  /** Dónde suena: una posición por cada pasada. */
  puntos: Coord[];
  /** Si dura un tramo, su pedazo de trazado. */
  tramo: Coord[] | null;
  apagado: boolean;
}

/** Un giro en el mapa. */
export interface MarcaMapa {
  id: string;
  pos: Coord;
  simbolo: string;
  color: string;
  titulo: string;
}

/** Un pedazo de la ruta pintado de un color (límites de velocidad). */
export interface TramoMapa {
  id: string;
  linea: Coord[];
  color: string;
  titulo: string;
}

export const COLOR_AVISO = COLOR_TIPO;
const COLOR_APAGADO = "#94A3B8";
const COLOR_LINEA = "#4F46E5";
const COLOR_CONFIRMADO = "#059669";
const COLOR_PENDIENTE = "#D97706";

const ll = ([lon, lat]: Coord): [number, number] => [lat, lon];
const escapar = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

/** Flechas de sentido cada tantos metros (más juntas que en el mapa general: aquí importa la ida y la vuelta). */
function flechas(linea: Coord[]): { pos: Coord; grados: number }[] {
  let total = 0;
  for (let i = 1; i < linea.length; i++) total += distanciaM(linea[i - 1], linea[i]);
  const cada = Math.max(200, total / 80);
  const out: { pos: Coord; grados: number }[] = [];
  let siguiente = cada / 2;
  let acum = 0;
  for (let i = 1; i < linea.length; i++) {
    const d = distanciaM(linea[i - 1], linea[i]);
    while (d > 0 && acum + d >= siguiente) {
      const t = (siguiente - acum) / d;
      const [a, b] = [linea[i - 1], linea[i]];
      out.push({ pos: [a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1])], grados: rumbo(a, b) });
      siguiente += cada;
    }
    acum += d;
  }
  return out;
}

/**
 * Mapa de la guía de una ruta: el trazado con flechas de sentido y los puntos
 * de marcación numerados. Con `onMover`, los puntos se arrastran; el que
 * recibe el aviso decide si el sitio sirve (si no, al redibujar vuelve a su
 * lugar: cambie `redibujar`).
 */
export default function MapaGuia({
  linea, puntos, seleccionado, redibujar, onSeleccionar, onMover, avisosRuta, avisoSel, onAviso, borrador, onClicMapa,
  marcas, tramos, marcaSel, onMarca, pasos, className = "h-[620px]",
}: {
  linea: Coord[];
  puntos: PuntoMapa[];
  seleccionado: string | null;
  /** Cambia para volver a pintar los puntos desde los datos. */
  redibujar: number;
  onSeleccionar: (id: string) => void;
  onMover?: (id: string, lat: number, lon: number) => void;
  /** Avisos de la ruta (pestaña Avisos). */
  avisosRuta?: AvisoMapa[];
  avisoSel?: string | null;
  onAviso?: (id: string) => void;
  /** El aviso que se está poniendo o cambiando: se pinta encima. */
  borrador?: Omit<AvisoMapa, "id" | "apagado"> | null;
  /** Con esto el mapa espera un clic (cursor de cruz) y avisa dónde fue. */
  onClicMapa?: (lat: number, lon: number) => void;
  /** Giros (pestaña Giros). */
  marcas?: MarcaMapa[];
  /** Límites (pestaña Límites). */
  tramos?: TramoMapa[];
  /** La marca o el tramo escogido. */
  marcaSel?: string | null;
  onMarca?: (id: string) => void;
  /** Por dónde pasaron los buses. */
  pasos?: CeldaPaso[];
  className?: string;
}) {
  const divRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<LType.Map | null>(null);
  const lineaRef = useRef<LType.LayerGroup | null>(null);
  const puntosRef = useRef<LType.LayerGroup | null>(null);
  const avisosRef = useRef<LType.LayerGroup | null>(null);
  const focoAvisoRef = useRef<string | null>(null);
  const marcasRef = useRef<LType.LayerGroup | null>(null);
  const pasosRef = useRef<LType.LayerGroup | null>(null);
  const focoMarcaRef = useRef<string | null>(null);
  const encuadradoRef = useRef(false);
  const focoRef = useRef<string | null>(null);
  const [L, setL] = useState<typeof LType | null>(null);
  // Los avisos cambian en cada render: se leen de una referencia para no rehacer los marcadores.
  const avisos = useRef({ onSeleccionar, onMover, onAviso, onClicMapa, onMarca });
  useEffect(() => {
    avisos.current = { onSeleccionar, onMover, onAviso, onClicMapa, onMarca };
  });

  useEffect(() => {
    let cancelado = false;
    import("leaflet").then((m) => {
      if (!cancelado) setL(m.default);
    });
    return () => {
      cancelado = true;
    };
  }, []);

  useEffect(() => {
    if (!L || !divRef.current || mapRef.current) return;
    const map = L.map(divRef.current, { zoomControl: true }).setView([10.94, -74.8], 12);
    L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
      maxZoom: 19,
    }).addTo(map);
    mapRef.current = map;
    lineaRef.current = L.layerGroup().addTo(map);
    puntosRef.current = L.layerGroup().addTo(map);
    avisosRef.current = L.layerGroup().addTo(map);
    marcasRef.current = L.layerGroup().addTo(map);
    // Encima de la línea y sin recibir clics: son miles de puntos.
    const panel = map.createPane("pasos");
    panel.style.zIndex = "450";
    panel.style.pointerEvents = "none";
    pasosRef.current = L.layerGroup().addTo(map);
    map.on("click", (e) => avisos.current.onClicMapa?.(e.latlng.lat, e.latlng.lng));
    const obs = new ResizeObserver(() => map.invalidateSize());
    obs.observe(divRef.current);
    return () => {
      obs.disconnect();
      map.remove();
      mapRef.current = null;
      lineaRef.current = null;
      puntosRef.current = null;
      avisosRef.current = null;
      marcasRef.current = null;
      pasosRef.current = null;
      encuadradoRef.current = false;
    };
  }, [L]);

  // Trazado: se pinta una vez por línea.
  useEffect(() => {
    const map = mapRef.current;
    const grupo = lineaRef.current;
    if (!L || !map || !grupo) return;
    grupo.clearLayers();
    if (linea.length < 2) return;
    const pts = linea.map(ll);
    L.polyline(pts, { color: COLOR_LINEA, weight: 5, opacity: 0.85 }).addTo(grupo);
    for (const f of flechas(linea)) {
      L.marker(ll(f.pos), {
        interactive: false,
        icon: L.divIcon({
          className: "",
          iconSize: [14, 14],
          iconAnchor: [7, 7],
          html: `<div style="transform:rotate(${f.grados}deg);color:${COLOR_LINEA};font-size:13px;line-height:14px;text-align:center;font-weight:900;text-shadow:0 0 2px #fff">▲</div>`,
        }),
      }).addTo(grupo);
    }
    L.circleMarker(pts[0], { radius: 7, color: "#fff", weight: 2, fillColor: COLOR_LINEA, fillOpacity: 1 }).bindTooltip("Salida").addTo(grupo);
    if (!encuadradoRef.current) {
      // Sin animación: mientras dura, Leaflet no atiende otro encuadre.
      map.fitBounds(L.latLngBounds(pts), { padding: [24, 24], animate: false });
      encuadradoRef.current = true;
    }
  }, [L, linea]);

  // Puntos de marcación.
  useEffect(() => {
    const grupo = puntosRef.current;
    if (!L || !grupo) return;
    grupo.clearLayers();
    for (const p of puntos) {
      const color = p.confirmado ? COLOR_CONFIRMADO : COLOR_PENDIENTE;
      const sel = p.id === seleccionado;
      const t = sel ? 30 : 24;
      L.circle([p.lat, p.lon], { radius: p.radioM, color, weight: 1, fillColor: color, fillOpacity: 0.12, interactive: false }).addTo(grupo);
      const marcador = L.marker([p.lat, p.lon], {
        draggable: Boolean(avisos.current.onMover),
        zIndexOffset: sel ? 1000 : 0,
        icon: L.divIcon({
          className: "",
          iconSize: [t, t],
          iconAnchor: [t / 2, t / 2],
          html: `<div style="width:${t}px;height:${t}px;border-radius:50%;background:${color};border:2px solid #fff;box-shadow:0 0 0 ${sel ? 3 : 1}px ${color};color:#fff;font-size:${sel ? 14 : 12}px;font-weight:700;display:flex;align-items:center;justify-content:center">${p.orden}</div>`,
        }),
      })
        .bindTooltip(`<b>${p.orden}. ${escapar(p.nombre)}</b>${p.confirmado ? "" : "<br>Sin confirmar"}`, { direction: "top", offset: [0, -t / 2] })
        .addTo(grupo);
      marcador.on("click", () => avisos.current.onSeleccionar(p.id));
      marcador.on("dragend", () => {
        const { lat, lng } = marcador.getLatLng();
        avisos.current.onMover?.(p.id, lat, lng);
      });
    }
  }, [L, puntos, seleccionado, redibujar]);

  // Avisos de la ruta y el que se está editando.
  useEffect(() => {
    const grupo = avisosRef.current;
    if (!L || !grupo) return;
    grupo.clearLayers();
    const pintar = (a: Omit<AvisoMapa, "id" | "apagado">, color: string, grande: boolean, id: string | null) => {
      if (a.tramo && a.tramo.length > 1) {
        L.polyline(a.tramo.map(ll), { color: "#fff", weight: grande ? 12 : 10, opacity: 0.9, interactive: false }).addTo(grupo);
        L.polyline(a.tramo.map(ll), { color, weight: grande ? 8 : 6, opacity: 0.95, interactive: false }).addTo(grupo);
      }
      const t = grande ? 28 : 22;
      for (const pos of a.puntos) {
        const m = L.marker(ll(pos), {
          interactive: id !== null,
          zIndexOffset: grande ? 2000 : 500,
          icon: L.divIcon({
            className: "",
            iconSize: [t, t],
            iconAnchor: [t / 2, t / 2],
            html: `<div style="width:${t}px;height:${t}px;border-radius:6px;transform:rotate(45deg);background:${color};border:2px solid #fff;box-shadow:0 0 0 ${grande ? 3 : 1}px ${color};display:flex;align-items:center;justify-content:center"><span style="transform:rotate(-45deg);color:#fff;font-size:${grande ? 15 : 12}px;font-weight:800">!</span></div>`,
          }),
        }).addTo(grupo);
        if (a.texto) m.bindTooltip(escapar(a.texto), { direction: "top", offset: [0, -t / 2] });
        if (id) {
          m.on("click", (e) => {
            L.DomEvent.stopPropagation(e);
            avisos.current.onAviso?.(id);
          });
        }
      }
    };
    // El que se edita se pinta desde el borrador, no desde lo guardado.
    for (const a of avisosRuta ?? []) {
      if (borrador && a.id === avisoSel) continue;
      pintar(a, a.apagado ? COLOR_APAGADO : COLOR_AVISO[a.tipo], a.id === avisoSel, a.id);
    }
    if (borrador) pintar(borrador, COLOR_AVISO[borrador.tipo], true, null);
  }, [L, avisosRuta, avisoSel, borrador]);

  // Por dónde pasaron los buses: más fuerte donde pasaron más viajes.
  useEffect(() => {
    const grupo = pasosRef.current;
    if (!L || !grupo) return;
    grupo.clearLayers();
    if (!pasos?.length) return;
    const renderer = L.canvas({ pane: "pasos", padding: 0.3 });
    for (const [lon, lat, n, fuera] of pasos) {
      L.circleMarker([lat, lon], {
        renderer,
        pane: "pasos",
        interactive: false,
        stroke: false,
        radius: fuera ? 4 : 2.5,
        fillColor: fuera ? "#EA580C" : "#0891B2",
        fillOpacity: Math.min(0.9, 0.35 + n * 0.15),
      }).addTo(grupo);
    }
  }, [L, pasos]);

  // Giros y tramos de límite.
  useEffect(() => {
    const grupo = marcasRef.current;
    if (!L || !grupo) return;
    grupo.clearLayers();
    const alClic = (id: string) => (e: LType.LeafletMouseEvent) => {
      // Sin quien lo reciba, el clic es del mapa (se está agregando un giro).
      if (!avisos.current.onMarca) return;
      L.DomEvent.stopPropagation(e);
      avisos.current.onMarca(id);
    };
    for (const t of tramos ?? []) {
      if (t.linea.length < 2) continue;
      const sel = t.id === marcaSel;
      if (sel) L.polyline(t.linea.map(ll), { color: "#0F172A", weight: 14, opacity: 0.9, interactive: false }).addTo(grupo);
      L.polyline(t.linea.map(ll), { color: t.color, weight: sel ? 9 : 7, opacity: 0.95 }).bindTooltip(escapar(t.titulo), { sticky: true }).on("click", alClic(t.id)).addTo(grupo);
    }
    for (const m of marcas ?? []) {
      const sel = m.id === marcaSel;
      const t = sel ? 32 : 22;
      L.marker(ll(m.pos), {
        zIndexOffset: sel ? 2000 : 500,
        icon: L.divIcon({
          className: "",
          iconSize: [t, t],
          iconAnchor: [t / 2, t / 2],
          html: `<div style="width:${t}px;height:${t}px;border-radius:7px;background:${m.color};border:2px solid #fff;box-shadow:0 0 0 ${sel ? 3 : 1}px ${m.color};color:#fff;font-size:${sel ? 18 : 13}px;font-weight:700;display:flex;align-items:center;justify-content:center">${escapar(m.simbolo)}</div>`,
        }),
      }).bindTooltip(escapar(m.titulo), { direction: "top", offset: [0, -t / 2] }).on("click", alClic(m.id)).addTo(grupo);
    }
  }, [L, marcas, tramos, marcaSel]);

  // Al escoger un giro o un tramo en la lista, el mapa va a él.
  useEffect(() => {
    const map = mapRef.current;
    if (!L || !map) return;
    if (!marcaSel) {
      focoMarcaRef.current = null;
      return;
    }
    if (marcaSel === focoMarcaRef.current) return;
    const m = marcas?.find((x) => x.id === marcaSel);
    const t = tramos?.find((x) => x.id === marcaSel);
    if (m) map.setView(ll(m.pos), Math.max(map.getZoom(), 17));
    else if (t && t.linea.length > 1) map.fitBounds(L.latLngBounds(t.linea.map(ll)), { padding: [60, 60], maxZoom: 17 });
    // Recién agregado todavía no llega en los datos: se espera.
    else return;
    focoMarcaRef.current = marcaSel;
  }, [L, marcaSel, marcas, tramos]);

  // Mientras espera un clic, el cursor es una cruz.
  const esperaClic = Boolean(onClicMapa);
  useEffect(() => {
    const cont = mapRef.current?.getContainer();
    if (cont) cont.style.cursor = esperaClic ? "crosshair" : "";
  }, [L, esperaClic]);

  // Al escoger un aviso en la lista, el mapa va a él.
  useEffect(() => {
    const map = mapRef.current;
    if (!L || !map) return;
    if (!avisoSel) {
      focoAvisoRef.current = null;
      return;
    }
    if (avisoSel === focoAvisoRef.current) return;
    focoAvisoRef.current = avisoSel;
    const a = avisosRuta?.find((x) => x.id === avisoSel);
    if (a?.puntos[0]) map.setView(ll(a.puntos[0]), Math.max(map.getZoom(), 16));
  }, [L, avisoSel, avisosRuta]);

  // Uno nuevo que llega ya ubicado: el mapa abre ahí.
  const nuevoRef = useRef(!avisoSel && borrador?.puntos[0] ? borrador.puntos[0] : null);
  useEffect(() => {
    const map = mapRef.current;
    if (!L || !map || !nuevoRef.current) return;
    map.setView(ll(nuevoRef.current), 17, { animate: false });
    nuevoRef.current = null;
  }, [L]);

  // Al escoger un punto en la lista, el mapa va a él.
  useEffect(() => {
    const map = mapRef.current;
    if (!L || !map || !seleccionado || seleccionado === focoRef.current) return;
    focoRef.current = seleccionado;
    const p = puntos.find((x) => x.id === seleccionado);
    if (p) map.setView([p.lat, p.lon], Math.max(map.getZoom(), 17));
  }, [L, seleccionado, puntos]);

  return <div ref={divRef} className={`relative z-0 isolate w-full rounded-xl border border-[#E2E8F0] ${className}`} />;
}
