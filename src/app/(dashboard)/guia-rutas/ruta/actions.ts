"use server";

import { revalidatePath } from "next/cache";
import { getCurrentPermissions, mensajeSinPermiso, tienePermiso } from "@/lib/permissions";
import {
  TIEMPO_AVISOS, cambiarRadioPunto, confirmarPuntoMarcacion, guardarAjustesGuia, moverPuntoMarcacion, proponerDesdeGema,
  quitarFotoGuia, type PuntoMarcacion, type ResultadoProponer, type TiempoAviso,
} from "@/lib/ruta/guia-servidor";

import { cambiarEstadoAviso, quitarAviso } from "@/lib/ruta/avisos-servidor";
import { ESTADOS_AVISO, type EstadoAviso } from "@/lib/ruta/avisos-reglas";

type Resultado<T = undefined> = { success: true; data?: T } | { success: false; error: string };

const PERMISO = "guia_rutas.editar";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Editar la guía exige su permiso, en el servidor. */
async function exigirGuia() {
  const perms = await getCurrentPermissions();
  if (!perms.isAdmin && !tienePermiso(perms, PERMISO)) {
    throw new Error(mensajeSinPermiso(perms, "No tienes permiso para editar la guía de las rutas."));
  }
  return perms;
}

const idValido = (id: string) => {
  if (!UUID.test(id ?? "")) throw new Error("Identificador no válido.");
  return id;
};
const rutaValida = (ruta: string) => {
  const r = (ruta ?? "").trim();
  if (!r || r.length > 120) throw new Error("Ruta no válida.");
  return r;
};

async function correr<T>(fn: () => Promise<T>): Promise<Resultado<T>> {
  try {
    const data = await fn();
    revalidatePath("/guia-rutas", "layout");
    return { success: true, data };
  } catch (e) {
    return { success: false, error: e instanceof Error ? e.message : String(e) };
  }
}

export async function proponerPuntosDesdeGema(ruta: string): Promise<Resultado<ResultadoProponer>> {
  return correr(async () => {
    const perms = await exigirGuia();
    return proponerDesdeGema(rutaValida(ruta), perms.userEmail);
  });
}

export async function moverPunto(id: string, lat: number, lon: number): Promise<Resultado<PuntoMarcacion>> {
  return correr(async () => {
    const perms = await exigirGuia();
    if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) throw new Error("Ubicación no válida.");
    return moverPuntoMarcacion(idValido(id), lat, lon, perms.userEmail);
  });
}

export async function confirmarPunto(id: string, confirmado: boolean): Promise<Resultado> {
  return correr(async () => {
    const perms = await exigirGuia();
    await confirmarPuntoMarcacion(idValido(id), Boolean(confirmado), perms.userEmail);
    return undefined;
  });
}

export async function cambiarRadio(id: string, radioM: number): Promise<Resultado> {
  return correr(async () => {
    const perms = await exigirGuia();
    const m = Math.trunc(Number(radioM));
    if (!Number.isFinite(m) || m < 15 || m > 150) throw new Error("El radio debe estar entre 15 y 150 metros.");
    await cambiarRadioPunto(idValido(id), m, perms.userEmail);
    return undefined;
  });
}

export async function guardarAjustes(
  ruta: string,
  ajustes: { salidaTexto: string; tiempoAviso: TiempoAviso; tiempoMargenMin: number }
): Promise<Resultado> {
  return correr(async () => {
    const perms = await exigirGuia();
    const texto = (ajustes.salidaTexto ?? "").trim();
    if (texto.length > 300) throw new Error("El texto de la salida no puede pasar de 300 letras.");
    if (!TIEMPO_AVISOS.includes(ajustes.tiempoAviso)) throw new Error("Aviso de tiempo no válido.");
    const margen = Math.trunc(Number(ajustes.tiempoMargenMin));
    if (!Number.isFinite(margen) || margen < 1 || margen > 15) throw new Error("El margen debe estar entre 1 y 15 minutos.");
    await guardarAjustesGuia(rutaValida(ruta), { salidaTexto: texto || null, tiempoAviso: ajustes.tiempoAviso, tiempoMargenMin: margen }, perms.userEmail);
    return undefined;
  });
}

export async function quitarFoto(id: string): Promise<Resultado> {
  return correr(async () => {
    const perms = await exigirGuia();
    await quitarFotoGuia(idValido(id), perms.userEmail);
    return undefined;
  });
}

export async function cambiarEstadoDeAviso(id: string, ruta: string, estado: EstadoAviso): Promise<Resultado> {
  return correr(async () => {
    const perms = await exigirGuia();
    if (!ESTADOS_AVISO.includes(estado)) throw new Error("Estado no válido.");
    await cambiarEstadoAviso(idValido(id), rutaValida(ruta), estado, perms.userEmail);
    return undefined;
  });
}

export async function quitarAvisoDeRuta(id: string, ruta: string): Promise<Resultado> {
  return correr(async () => {
    const perms = await exigirGuia();
    await quitarAviso(idValido(id), rutaValida(ruta), perms.userEmail);
    return undefined;
  });
}
