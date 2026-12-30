"use client";

import { useEffect, useRef, useState } from "react";
import type * as LType from "leaflet";
import "leaflet/dist/leaflet.css";
import { distanciaM, type Coord } from "@/lib/operativo/rutas-kml-reglas";
import type { LineaIndexada } from "@/lib/operativo/rutas-gps-reglas";
import { longitudDe, puntoEnAvance, rumboEnAvance, tramoDeLinea } from "@/lib/ruta/avance-reglas";
import { COLOR_TIPO } from "@/lib/ruta/avisos-reglas";
import type { PaqueteRuta } from "@/lib/ruta/paquete";

/** Lo que viene se resalta y lleva flechas: donde la ida y la vuelta se montan, solo se ve el sentido en curso. */
const ADELANTE_M = 1200;
const FLECHA_CADA_M = 60;
/** Si alguien mueve el mapa, vuelve solo a seguir el bus. */
const VOLVER_MS = 8000;
const ll = ([lon, lat]: Coord): [number, number] => [lat, lon];
const escapar = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

/** Mapa de la vista previa: sigue al bus y muestra lo recorrido más claro que lo que falta. */
export default function MapaVista({ linea, paquete, avanceM }: { linea: LineaIndexada; paquete: PaqueteRuta; avanceM: number }) {
  const divRef = useRef<HTMLDivElement>(null);
  const [mapa, setMapa] = useState<{ L: typeof LType; map: LType.Map } | null>(null);
  const capas = useRef<{ hecho: LType.Polyline; falta: LType.Polyline; viene: LType.Polyline; flechas: LType.LayerGroup; sitios: LType.LayerGroup; bus: LType.Marker } | null>(null);
  const tocadoRef = useRef(0);
  const pintadoRef = useRef(-1e9);

  useEffect(() => {
    let quitar = () => {};
    let cancelado = false;
    void import("leaflet").then(({ default: L }) => {
      if (cancelado || !divRef.current) return;
      const map = L.map(divRef.current, { zoomControl: true, preferCanvas: true }).setView([10.94, -74.8], 17);
      L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
        attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
        maxZoom: 19,
      }).addTo(map);
      const nota = (e: Event) => {
        if (e.isTrusted) tocadoRef.current = Date.now();
      };
      const cont = map.getContainer();
      for (const t of ["pointerdown", "wheel", "keydown"]) cont.addEventListener(t, nota, { passive: true });
      map.on("drag", () => (tocadoRef.current = Date.now()));
      capas.current = {
        hecho: L.polyline([], { color: "#94A3B8", weight: 5, opacity: 0.6, interactive: false }).addTo(map),
        falta: L.polyline([], { color: "#818CF8", weight: 4, opacity: 0.45, interactive: false }).addTo(map),
        viene: L.polyline([], { color: "#4F46E5", weight: 9, opacity: 0.9, interactive: false }).addTo(map),
        flechas: L.layerGroup().addTo(map),
        sitios: L.layerGroup().addTo(map),
        bus: L.marker([10.94, -74.8], { interactive: false, zIndexOffset: 5000 }).addTo(map),
      };
      pintadoRef.current = -1e9;
      const obs = new ResizeObserver(() => map.invalidateSize());
      obs.observe(divRef.current);
      quitar = () => {
        obs.disconnect();
        map.remove();
        capas.current = null;
      };
      setMapa({ L, map });
    });
    return () => {
      cancelado = true;
      quitar();
    };
  }, []);

  // Relojes y avisos: los relojes y los avisos con foto llevan el nombre a la vista.
  useEffect(() => {
    const c = capas.current;
    if (!mapa || !c) return;
    const { L } = mapa;
    c.sitios.clearLayers();
    const poner = (avance: number, texto: string, color: string, simbolo: string, fijo: boolean) => {
      L.marker(ll(puntoEnAvance(linea, avance)), {
        zIndexOffset: fijo ? 1000 : 500,
        icon: L.divIcon({
          className: "", iconSize: [24, 24], iconAnchor: [12, 12],
          html: `<div style="width:24px;height:24px;border-radius:50%;background:${color};border:2px solid #fff;box-shadow:0 0 0 1px ${color};color:#fff;font-size:12px;font-weight:700;display:flex;align-items:center;justify-content:center">${simbolo}</div>`,
        }),
      }).bindTooltip(escapar(texto), { permanent: fijo, direction: "top", offset: [0, -12] }).addTo(c.sitios);
    };
    for (const a of paquete.avisos) poner(a.avanceM, a.texto, COLOR_TIPO[a.tipo], "!", a.fotos.length > 0);
    for (const p of paquete.puntos) poner(p.avanceM, p.nombre, "#0F172A", String(p.orden), true);
  }, [mapa, paquete, linea]);

  useEffect(() => {
    const c = capas.current;
    if (!mapa || !c) return;
    const { L, map } = mapa;
    const pos = ll(puntoEnAvance(linea, avanceM));
    const largo = longitudDe(linea);
    c.bus.setLatLng(pos);
    c.bus.setIcon(L.divIcon({
      className: "", iconSize: [34, 34], iconAnchor: [17, 17],
      html: `<div style="width:34px;height:34px;border-radius:50%;background:#059669;border:3px solid #fff;box-shadow:0 1px 6px rgba(0,0,0,.5);color:#fff;display:flex;align-items:center;justify-content:center"><span style="transform:rotate(${rumboEnAvance(linea, avanceM)}deg);font-size:17px;line-height:1">▲</span></div>`,
    }));
    // Partir la línea cuesta: basta cada 15 metros.
    if (Math.abs(avanceM - pintadoRef.current) >= 15) {
      pintadoRef.current = avanceM;
      const hasta = Math.min(largo, avanceM + ADELANTE_M);
      c.hecho.setLatLngs(tramoDeLinea(linea, 0, avanceM).map(ll));
      c.falta.setLatLngs(tramoDeLinea(linea, hasta, largo).map(ll));
      c.viene.setLatLngs(tramoDeLinea(linea, avanceM, hasta).map(ll));
      c.flechas.clearLayers();
      for (let m = Math.ceil((avanceM + 30) / FLECHA_CADA_M) * FLECHA_CADA_M; m < hasta; m += FLECHA_CADA_M) {
        L.marker(ll(puntoEnAvance(linea, m)), {
          interactive: false,
          icon: L.divIcon({
            className: "", iconSize: [12, 12], iconAnchor: [6, 6],
            html: `<div style="transform:rotate(${rumboEnAvance(linea, m)}deg);color:#fff;font-size:10px;line-height:12px;text-align:center">▲</div>`,
          }),
        }).addTo(c.flechas);
      }
    }
    if (Date.now() - tocadoRef.current > VOLVER_MS) {
      const centro = map.getCenter();
      const lejos = distanciaM([centro.lng, centro.lat], [pos[1], pos[0]]) > 1500;
      if (lejos) map.setView(pos, 17, { animate: false });
      else map.panTo(pos, { animate: false });
    }
  }, [mapa, linea, avanceM]);

  return <div ref={divRef} className="relative z-0 isolate h-[560px] w-full" />;
}
