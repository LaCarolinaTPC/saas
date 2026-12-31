"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import type * as LType from "leaflet";
import "leaflet/dist/leaflet.css";
import { Pause, Play } from "lucide-react";
import { indexarLinea } from "@/lib/operativo/rutas-gps-reglas";
import { distanciaM, type Coord } from "@/lib/operativo/rutas-kml-reglas";
import { puntoEnAvance } from "@/lib/ruta/avance-reglas";
import type { PracticaVista, RecorridoVista } from "@/lib/ruta/practicas-servidor";
import { paradas, type EstadoPunto, type PuntoRecorrido } from "@/lib/ruta/recorrido";

/** Colores fijos: van sobre el mapa, igual en claro y en oscuro. */
const COLOR: Record<EstadoPunto, string> = { 0: "#4F46E5", 1: "#DC2626", 2: "#64748B", 3: "#D97706" };
const NOMBRE: Record<EstadoPunto, string> = { 0: "En la ruta", 1: "Por fuera de la ruta", 2: "Antes de llegar a la ruta", 3: "Por encima del límite" };
const RITMOS = [1, 4, 16, 60];
const ll = ([lon, lat]: Coord): [number, number] => [lat, lon];
const hora = (t: number) => new Date(t).toLocaleTimeString("es-CO", { timeZone: "America/Bogota", hour: "numeric", minute: "2-digit", second: "2-digit" });
const escapar = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

/** El recorrido de una práctica sobre el trazado, con una barra para verlo en el tiempo. */
export default function VisorRecorrido({ puntos, ruta, practica }: { puntos: PuntoRecorrido[]; ruta: RecorridoVista["ruta"]; practica: PracticaVista }) {
  const divRef = useRef<HTMLDivElement>(null);
  const busRef = useRef<LType.Marker | null>(null);
  const mapaRef = useRef<LType.Map | null>(null);
  const [i, setI] = useState(0);
  const [andando, setAndando] = useState(false);
  const [ritmo, setRitmo] = useState(16);
  const quietos = useMemo(() => paradas(puntos), [puntos]);
  const usados = useMemo(() => ([0, 3, 1, 2] as const).filter((e) => puntos.some((p) => p.estado === e)), [puntos]);

  useEffect(() => {
    let quitar = () => {};
    let cancelado = false;
    void import("leaflet").then(({ default: L }) => {
      if (cancelado || !divRef.current || !puntos.length) return;
      const map = L.map(divRef.current, { preferCanvas: true });
      L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", { attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>', maxZoom: 19 }).addTo(map);
      const coord = (p: PuntoRecorrido): [number, number] => [p.lat, p.lon];
      map.fitBounds(L.latLngBounds(puntos.map(coord)), { padding: [24, 24] });
      if (ruta) {
        L.polyline(ruta.linea.map(ll), { color: "#94A3B8", weight: 9, opacity: 0.55, interactive: false }).addTo(map);
        const linea = indexarLinea(ruta.linea);
        for (const p of ruta.puntos) {
          const x = practica.puntos.find((y) => y.orden === p.orden);
          const como = !x ? "sin llegar" : x.saltado ? "quedó atrás" : x.diferencia == null ? "marcado" : x.diferencia === 0 ? "a tiempo" : `${Math.abs(x.diferencia)} min ${x.diferencia > 0 ? "tarde" : "adelantado"}`;
          L.circleMarker(ll(puntoEnAvance(linea, p.avanceM)), { radius: 8, color: "#fff", weight: 2, fillColor: "#0F172A", fillOpacity: 1 }).bindTooltip(`${escapar(p.nombre)}: ${como}`).addTo(map);
        }
      }
      // Un trazo por cada parte seguida con el mismo estado. Los problemas van encima: la ida y la vuelta pueden ir por la misma calle.
      const partes: { estado: EstadoPunto; coords: [number, number][] }[] = [];
      for (let a = 0; a < puntos.length - 1; ) {
        let b = a + 1;
        while (b < puntos.length - 1 && puntos[b].estado === puntos[a].estado) b++;
        partes.push({ estado: puntos[a].estado, coords: puntos.slice(a, b + 1).map(coord) });
        a = b;
      }
      for (const e of [2, 0, 3, 1]) for (const x of partes) if (x.estado === e) L.polyline(x.coords, { color: COLOR[x.estado], weight: 4, interactive: false }).addTo(map);
      for (const p of quietos) {
        L.circleMarker([p.lat, p.lon], { radius: 7, color: "#fff", weight: 2, fillColor: "#7C3AED", fillOpacity: 1 })
          .bindTooltip(`Quieto ${Math.round((p.hastaT - p.desdeT) / 60_000)} min, desde las ${hora(p.desdeT)}`).addTo(map);
      }
      busRef.current = L.marker(coord(puntos[0]), {
        interactive: false, zIndexOffset: 5000,
        icon: L.divIcon({ className: "", iconSize: [22, 22], iconAnchor: [11, 11], html: '<div style="width:22px;height:22px;border-radius:50%;background:#059669;border:3px solid #fff;box-shadow:0 1px 6px rgba(0,0,0,.5)"></div>' }),
      }).addTo(map);
      mapaRef.current = map;
      // Tocar cerca del recorrido lleva a ese momento.
      map.on("click", (e) => {
        let mejor = -1;
        let d = 60 * 2 ** Math.max(0, 15 - map.getZoom());
        puntos.forEach((p, k) => {
          const x = distanciaM([p.lon, p.lat], [e.latlng.lng, e.latlng.lat]);
          if (x < d) [mejor, d] = [k, x];
        });
        if (mejor >= 0) setI(mejor);
      });
      const obs = new ResizeObserver(() => map.invalidateSize());
      obs.observe(divRef.current);
      quitar = () => {
        obs.disconnect();
        map.remove();
        busRef.current = mapaRef.current = null;
      };
    });
    return () => {
      cancelado = true;
      quitar();
    };
  }, [puntos, ruta, practica, quietos]);

  const p = puntos[Math.min(i, puntos.length - 1)];
  useEffect(() => {
    if (!p || !busRef.current) return;
    busRef.current.setLatLng([p.lat, p.lon]);
    const m = mapaRef.current;
    if (andando && m && !m.getBounds().pad(-0.1).contains([p.lat, p.lon])) m.panTo([p.lat, p.lon]);
  }, [p, andando]);

  useEffect(() => {
    if (!andando) return;
    const cada = 100;
    const reloj = window.setInterval(() => {
      setI((k) => {
        const hasta = puntos[k].t + cada * ritmo;
        let n = k;
        while (n < puntos.length - 1 && puntos[n].t < hasta) n++;
        return n;
      });
    }, Math.max(cada, 1000 / ritmo));
    return () => window.clearInterval(reloj);
  }, [andando, ritmo, puntos]);

  if (!p) return <p className="text-sm text-gray-600">El recorrido no tiene lecturas.</p>;
  const alFinal = i >= puntos.length - 1;
  return (
    <div className="space-y-3">
      <div ref={divRef} className="relative z-0 isolate h-[55vh] w-full rounded-lg" />
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button" onClick={() => {
            if (alFinal) setI(0);
            setAndando(alFinal || !andando);
          }}
          className="inline-flex min-h-10 items-center gap-1.5 rounded-lg bg-[#4F46E5] px-3 text-sm font-medium text-white hover:bg-[#4338CA]"
        >
          {andando && !alFinal ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4" />} {andando && !alFinal ? "Pausar" : "Ver"}
        </button>
        <div className="flex overflow-hidden rounded-lg border border-[#E2E8F0]" role="group" aria-label="Velocidad">
          {RITMOS.map((r) => (
            <button key={r} type="button" aria-pressed={ritmo === r} onClick={() => setRitmo(r)} className={`min-h-10 px-3 text-sm font-medium ${ritmo === r ? "bg-[#4F46E5] text-white" : "bg-white text-gray-700 hover:bg-[#F8FAFC]"}`}>{r}×</button>
          ))}
        </div>
        <input type="range" min={0} max={puntos.length - 1} value={i} onChange={(e) => setI(Number(e.target.value))} aria-label="Momento del recorrido" aria-valuetext={hora(p.t)} className="min-w-40 flex-1" />
        <p className="w-full text-sm text-gray-700 sm:w-auto">
          {hora(p.t)} · {p.kph == null ? "– km/h" : `${p.kph} km/h`} · {NOMBRE[p.estado]}
        </p>
      </div>
      <ul className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-gray-600">
        {usados.map((e) => (
          <li key={e} className="flex items-center gap-1.5"><span className="h-1.5 w-4 rounded" style={{ background: COLOR[e] }} /> {NOMBRE[e]}</li>
        ))}
        {ruta && <li className="flex items-center gap-1.5"><span className="h-2 w-4 rounded" style={{ background: "#94A3B8" }} /> La ruta</li>}
        {quietos.length > 0 && <li className="flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-full" style={{ background: "#7C3AED" }} /> Quieto más de 3 minutos</li>}
      </ul>
    </div>
  );
}
