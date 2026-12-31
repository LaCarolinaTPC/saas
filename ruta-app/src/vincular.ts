import { CapacitorHttp } from "@capacitor/core";
import { codigoLegible, POLL_TV_MS } from "../../src/lib/pantalla/vinculacion-reglas";
import { GESTIVO, guardarServidor } from "./actualizar";

const el = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const enviar = (ruta: string, data: object) =>
  CapacitorHttp.post({ url: `${GESTIVO}${ruta}`, headers: { "content-type": "application/json" }, data, connectTimeout: 10_000, readTimeout: 20_000 });

let turno = 0;

/** Pide un código, lo muestra y espera a que alguien lo escriba en Gestivo › Tabletas. */
async function pedirCodigo(alVincular: () => void) {
  const mio = ++turno;
  const sigue = () => mio === turno && el<HTMLDialogElement>("vinculo").open;
  const decir = (codigo: string, texto: string, otro = false) => {
    el("vinculo-codigo").textContent = codigo;
    el("vinculo-texto").textContent = texto;
    el("vinculo-otro").hidden = !otro;
  };
  decir("", "Pidiendo un código…");
  try {
    const r = await enviar("/api/ruta/vincular/iniciar", {});
    if (!sigue()) return;
    if (r.status !== 200 || typeof r.data?.codigo !== "string") throw new Error(`respondió ${r.status}`);
    const { codigo, token, expiraEnSeg } = r.data as { codigo: string; token: string; expiraEnSeg: number };
    decir(codigoLegible(codigo), "En Gestivo, abra Operativo › Tabletas, toque «Vincular equipo» y escriba este código.");
    const vence = Date.now() + expiraEnSeg * 1000;
    while (Date.now() < vence) {
      await new Promise((x) => setTimeout(x, POLL_TV_MS));
      if (!sigue()) return;
      // Un corte del wifi mientras espera no daña el código.
      const e = await enviar("/api/ruta/vincular/estado", { token }).catch(() => null);
      if (!sigue()) return;
      if (e?.status === 200 && e.data?.estado === "completada") {
        guardarServidor({ url: GESTIVO, clave: e.data.clave, equipo: `${e.data.equipo.numero}. ${e.data.equipo.nombre}` });
        el<HTMLDialogElement>("vinculo").close();
        return alVincular();
      }
      if (e?.status === 404) break;
    }
    decir("", "Ese código venció.", true);
  } catch (e) {
    console.log(`[vincular] ${e instanceof Error ? e.message : e}`);
    if (sigue()) decir("", "No hay conexión con Gestivo. Revise el wifi e intente de nuevo.", true);
  }
}

export function prepararVinculo(alVincular: () => void) {
  const abrir = () => void pedirCodigo(alVincular);
  el("vincular").onclick = () => {
    el<HTMLDialogElement>("vinculo").showModal();
    abrir();
  };
  el("vinculo-otro").onclick = abrir;
  el("vinculo-cerrar").onclick = () => el<HTMLDialogElement>("vinculo").close();
}
