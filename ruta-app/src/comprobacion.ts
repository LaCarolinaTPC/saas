import { TextToSpeech } from "@capacitor-community/text-to-speech";
import * as maplibregl from "maplibre-gl";
import "./comprobacion.css";
import { Gps, type Lectura } from "./gps";
import { crearMapa } from "./mapa-base";

const el = (id: string) => document.getElementById(id)!;
/** Muestra el resultado y lo deja en el registro, para leerlo por cable. */
function decir(id: string, texto: string, clase = "") {
  el(id).textContent = texto;
  el(id).className = clase;
  console.log(`[prueba] ${id}: ${texto}`);
}
const mensaje = (e: unknown) => (e instanceof Error ? e.message : String(e));

const red = () => decir("red", navigator.onLine ? "Con internet" : "Sin internet");
addEventListener("online", red);
addEventListener("offline", red);
red();

// ── 1. Mapa ──
let mapa: maplibregl.Map | undefined;
async function abrirMapa() {
  const t0 = performance.now();
  mapa = await crearMapa("mapa", { pitch: 45 });
  const errores = new Set<string>();
  mapa.on("error", (e) => {
    errores.add(e.error.message);
    decir("mapa-estado", `Con errores: ${[...errores].join(" · ")}`, "mal");
  });
  mapa.once("idle", () => {
    const calles = mapa!.queryRenderedFeatures().filter((f) => f.sourceLayer === "roads").length;
    if (errores.size) return;
    const s = ((performance.now() - t0) / 1000).toFixed(1);
    decir("mapa-estado", calles ? `Sí: abrió en ${s} s, con ${calles} calles a la vista.` : "Abrió, pero sin calles.", calles ? "bien" : "mal");
  });
}
abrirMapa().catch((e) => decir("mapa-estado", `No abrió: ${mensaje(e)}`, "mal"));

// ── 2. Voz ──
/** Al abrir, el motor de voz tarda en estar listo: se intenta hasta 10 veces. */
async function leerVoces() {
  for (let i = 1; ; i++) {
    try {
      const { voices } = await TextToSpeech.getSupportedVoices();
      if (voices.length || i === 10) return voices;
    } catch (e) {
      if (i === 10) throw e;
    }
    await new Promise((r) => setTimeout(r, 1000));
  }
}
async function revisarVoz() {
  const voices = await leerVoces();
  const es = voices.filter((v) => v.lang.toLowerCase().startsWith("es"));
  const locales = es.filter((v) => v.localService);
  decir("voz-estado", `${es.length} voces en español; ${locales.length} dicen funcionar sin internet (${[...new Set(locales.map((v) => v.lang))].join(", ")}).`);
}
revisarVoz().catch((e) => decir("voz-estado", `No se pudieron leer las voces: ${mensaje(e)}`, "mal"));
el("hablar").onclick = async () => {
  const t0 = performance.now();
  try {
    await TextToSpeech.speak({ text: "En doscientos metros, gire a la derecha por la carrera cuarenta y seis.", lang: "es-US" });
    decir("voz-estado", `Terminó de hablar en ${((performance.now() - t0) / 1000).toFixed(1)} s, ${navigator.onLine ? "con" : "sin"} internet. ¿Se oyó bien?`, "bien");
  } catch (e) {
    decir("voz-estado", `No habló: ${mensaje(e)}`, "mal");
  }
};

// ── 3. GPS ──
const CLAVE = "pruebas-gps";
const historia = (): string[] => JSON.parse(localStorage.getItem(CLAVE) ?? "[]");
const verHistoria = () => {
  const h = historia();
  if (h.length) decir("gps-historia", `Pruebas anteriores:\n${h.join("\n")}`);
};
verHistoria();

let inicio = 0;
let primera: number | null = null;
let satelites = "";
let punto: maplibregl.Marker | undefined;
const segundos = () => ((performance.now() - inicio) / 1000).toFixed(0);

function alLeer(l: Lectura) {
  const desfase = ((l.horaReloj - l.horaGps) / 1000).toFixed(1);
  if (primera == null) {
    primera = performance.now() - inicio;
    botonGps.disabled = false;
    const linea = `${new Date().toLocaleString("es-CO")}: ${(primera / 1000).toFixed(1)} s, ±${l.precisionM.toFixed(0)} m, ${navigator.onLine ? "con" : "sin"} internet, reloj − GPS ${desfase} s`;
    localStorage.setItem(CLAVE, JSON.stringify([linea, ...historia()].slice(0, 20)));
    verHistoria();
    mapa?.jumpTo({ center: [l.lon, l.lat], zoom: 16 });
  }
  decir(
    "gps-estado",
    `Primera ubicación en ${(primera / 1000).toFixed(1)} s. Precisión ±${l.precisionM.toFixed(0)} m. ${satelites}\nHora de los satélites: ${new Date(l.horaGps).toLocaleTimeString("es-CO")} (reloj − GPS: ${desfase} s).`,
    "bien",
  );
  if (mapa) (punto ??= new maplibregl.Marker().setLngLat([l.lon, l.lat]).addTo(mapa)).setLngLat([l.lon, l.lat]);
}
const escuchando = Promise.all([
  Gps.addListener("lectura", alLeer),
  Gps.addListener("satelites", (s) => {
    satelites = `Satélites: ${s.usados} en uso, ${s.conSenal} con señal (la mejor, ${s.mejorSenal.toFixed(0)} dB) de ${s.visibles} esperados.`;
    if (inicio && primera == null) decir("gps-estado", `Buscando… ${segundos()} s. ${satelites}`);
  }),
]);
const botonGps = el("gps") as HTMLButtonElement;
botonGps.onclick = async () => {
  // Volver a tocar reiniciaría la búsqueda desde cero.
  botonGps.disabled = true;
  try {
    await escuchando;
    await Gps.detener();
    primera = null;
    satelites = "";
    decir("gps-estado", "Buscando…");
    // Se cuenta desde que hay permiso, no desde el toque.
    await Gps.iniciar();
    inicio = performance.now();
  } catch (e) {
    botonGps.disabled = false;
    decir("gps-estado", `No se pudo: ${mensaje(e)}`, "mal");
  }
};
