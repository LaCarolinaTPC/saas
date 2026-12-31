import { registerPlugin, type PluginListenerHandle } from "@capacitor/core";

/** Lectura directa del GPS (GpsPlugin.java), sin los servicios de Google ni el wifi. */
export type Lectura = {
  lat: number;
  lon: number;
  precisionM: number;
  /** Hora de los satélites, en milisegundos. */
  horaGps: number;
  /** Reloj de la tableta al recibirla. */
  horaReloj: number;
  velocidadMs: number | null;
  rumbo: number | null;
};
type GpsPlugin = {
  iniciar(): Promise<void>;
  detener(): Promise<void>;
  addListener(evento: "lectura", f: (l: Lectura) => void): Promise<PluginListenerHandle>;
  addListener(evento: "satelites", f: (s: { visibles: number; conSenal: number; usados: number; /** dB-Hz */ mejorSenal: number }) => void): Promise<PluginListenerHandle>;
};
export const Gps = registerPlugin<GpsPlugin>("Gps");
