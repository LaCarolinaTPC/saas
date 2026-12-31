"use server";

import { revalidatePath } from "next/cache";
import { getCurrentPermissions, mensajeSinPermiso, tienePermiso } from "@/lib/permissions";
import {
  TIEMPO_AVISOS, cambiarRadioPunto, cambiarSolAviso, confirmarPuntoMarcacion, guardarAjustesGuia, moverPuntoMarcacion, proponerDesdeGema,
  quitarFotoGuia, type PuntoMarcacion, type ResultadoProponer, type TiempoAviso,
} from "@/lib/ruta/guia-servidor";

import { cambiarEstadoAviso, quitarAviso } from "@/lib/ruta/avisos-servidor";
import { ESTADOS_AVISO, type EstadoAviso } from "@/lib/ruta/avisos-reglas";
import { agregarGiro, calcularConOsm, cambiarGiro, cambiarLimite, quitarGiro, type ResultadoCalculo } from "@/lib/ruta/calculo-servidor";
import { compararConBuses, leerCapaPasos, revisarDiferencia, type ResultadoPasos } from "@/lib/ruta/pasos-servidor";
import type { CeldaPaso } from "@/lib/ruta/pasos-reglas";
import type { Coord } from "@/lib/operativo/rutas-kml-reglas";
import * as practicas from "@/lib/ruta/practicas-servidor";
import type { CualSalida, PracticaSalidas } from "@/lib/ruta/salidas-reglas";
import { MANIOBRAS, type Maniobra } from "@/lib/ruta/giros-reglas";
import { publicarRuta, type ResultadoPublicar } from "@/lib/ruta/publicar-servidor";
import { LIMITES_KPH, type CambiosGiro } from "@/lib/ruta/propuesta-reglas";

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

async function exigirVerGuia() {
  const perms = await getCurrentPermissions();
  if (!perms.isAdmin && !tienePermiso(perms, "guia_rutas.ver")) throw new Error(mensajeSinPermiso(perms, "No tienes permiso para ver la guía de las rutas."));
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

/**
 * Con `releer` en false la respuesta no trae la página de nuevo: es para los
 * cambios de un clic, que la pantalla ya muestra (use-guia-rapida.ts).
 */
async function correr<T>(fn: () => Promise<T>, releer = true): Promise<Resultado<T>> {
  try {
    const data = await fn();
    if (releer) revalidatePath("/guia-rutas", "layout");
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

export async function cambiarEstadoDeAviso(id: string, ruta: string, estado: EstadoAviso): Promise<Resultado<string>> {
  return correr(async () => {
    const perms = await exigirGuia();
    if (!ESTADOS_AVISO.includes(estado)) throw new Error("Estado no válido.");
    return cambiarEstadoAviso(idValido(id), rutaValida(ruta), estado, perms.userEmail);
  }, false);
}

export async function guardarSol(ruta: string, encendido: boolean): Promise<Resultado<string>> {
  return correr(async () => {
    const perms = await exigirGuia();
    return cambiarSolAviso(rutaValida(ruta), Boolean(encendido), perms.userEmail);
  }, false);
}

export async function quitarAvisoDeRuta(id: string, ruta: string): Promise<Resultado> {
  return correr(async () => {
    const perms = await exigirGuia();
    await quitarAviso(idValido(id), rutaValida(ruta), perms.userEmail);
    return undefined;
  });
}

const maniobraValida = (m: Maniobra) => {
  if (!MANIOBRAS.includes(m)) throw new Error("Maniobra no válida.");
  return m;
};
const calleValida = (c: string | null) => {
  const t = (c ?? "").replace(/\s+/g, " ").trim();
  if (t.length > 60) throw new Error("El nombre de la calle no puede pasar de 60 letras.");
  return t || null;
};
const metros = (m: number) => {
  if (!Number.isFinite(m) || m < 0) throw new Error("Ubicación no válida.");
  return m;
};

/** Giros, límites y avisos automáticos con OpenStreetMap; respeta lo corregido a mano. */
export async function calcularGuiaConMapa(ruta: string): Promise<Resultado<ResultadoCalculo>> {
  return correr(async () => {
    const perms = await exigirGuia();
    return calcularConOsm(rutaValida(ruta), perms.userEmail);
  });
}

export async function guardarGiro(
  ruta: string,
  id: string,
  cambios: CambiosGiro
): Promise<Resultado<string>> {
  return correr(async () => {
    const perms = await exigirGuia();
    const c: CambiosGiro = {};
    if (cambios.maniobra !== undefined) c.maniobra = maniobraValida(cambios.maniobra);
    if (cambios.calle !== undefined) c.calle = calleValida(cambios.calle);
    if (cambios.apagado !== undefined) c.apagado = Boolean(cambios.apagado);
    if (cambios.dificil !== undefined) c.dificil = Boolean(cambios.dificil);
    return cambiarGiro(rutaValida(ruta), idValido(id), c, perms.userEmail);
  }, false);
}

export async function nuevoGiro(ruta: string, avanceM: number, maniobra: Maniobra, calle: string | null): Promise<Resultado<string>> {
  return correr(async () => {
    const perms = await exigirGuia();
    return agregarGiro(rutaValida(ruta), metros(avanceM), maniobraValida(maniobra), calleValida(calle), perms.userEmail);
  });
}

export async function eliminarGiro(ruta: string, id: string): Promise<Resultado<string>> {
  return correr(async () => {
    const perms = await exigirGuia();
    return quitarGiro(rutaValida(ruta), idValido(id), perms.userEmail);
  }, false);
}

/** `kph` null: vuelve al límite propuesto. */
export async function guardarLimite(ruta: string, desdeM: number, hastaM: number, kph: number | null): Promise<Resultado<string>> {
  return correr(async () => {
    const perms = await exigirGuia();
    if (kph !== null && !(LIMITES_KPH as readonly number[]).includes(kph)) throw new Error("Límite no válido.");
    return cambiarLimite(rutaValida(ruta), metros(desdeM), metros(hastaM), kph, perms.userEmail);
  }, false);
}

/** Trae de GEMA el recorrido de unos viajes y los compara con el trazado (hasta un minuto). */
export async function traerPasosDeGema(ruta: string): Promise<Resultado<ResultadoPasos>> {
  return correr(async () => {
    const perms = await exigirGuia();
    return compararConBuses(rutaValida(ruta), perms.userEmail);
  });
}

export async function capaDePasos(ruta: string): Promise<Resultado<CeldaPaso[]>> {
  return correr(async () => {
    await exigirVerGuia();
    return leerCapaPasos(rutaValida(ruta));
  }, false);
}

/** Las prácticas en la calle, sin nombres, para ver dónde se salen. */
export async function practicasDeRuta(ruta: string): Promise<Resultado<PracticaSalidas[]>> {
  return correr(async () => {
    await exigirVerGuia();
    return practicas.practicasDeRuta(rutaValida(ruta));
  }, false);
}
export async function caminosDeSalidas(ruta: string, cuales: CualSalida[]): Promise<Resultado<Coord[][]>> {
  return correr(async () => {
    await exigirVerGuia();
    if (!Array.isArray(cuales)) throw new Error("Salidas no válidas.");
    return practicas.caminosDeSalidas(rutaValida(ruta), cuales.slice(0, 100).map((x) => ({ practicaId: idValido(x?.practicaId), hora: String(x?.hora ?? "").slice(0, 30) })));
  }, false);
}

export async function marcarDiferencia(ruta: string, desdeM: number, hastaM: number, revisada: boolean): Promise<Resultado> {
  return correr(async () => {
    const perms = await exigirGuia();
    await revisarDiferencia(rutaValida(ruta), metros(desdeM), metros(hastaM), Boolean(revisada), perms.userEmail);
    return undefined;
  });
}

/** `huella`: de lo que se recorrió en la vista previa; si ya cambió, no se publica. */
export async function publicarGuia(ruta: string, huella: string): Promise<Resultado<ResultadoPublicar>> {
  return correr(async () => {
    const perms = await exigirGuia();
    return publicarRuta(rutaValida(ruta), String(huella ?? ""), perms.userEmail);
  });
}
