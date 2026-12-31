"use server";

import { exigirPermiso } from "@/lib/permissions";
import { esDeConductor, practicasDe, recorridoDePractica, type DeQuien, type PracticaVista, type RecorridoVista } from "@/lib/ruta/practicas-servidor";
import { getRutaParaEstudiar, type RutaParaEstudiar } from "@/lib/ruta/publicadas-servidor";

/** La versión publicada de una ruta, para armar su hoja. La pueden bajar quienes manejan la guía o el reconocimiento. */
export async function rutaPublicada(ruta: string): Promise<{ success: true; data: RutaParaEstudiar } | { success: false; error: string }> {
  try {
    await exigirPermiso("guia_rutas.ver", "reconocimiento.ver", "candidatos.ver");
    const data = await getRutaParaEstudiar(String(ruta ?? "").slice(0, 120));
    return data ? { success: true, data } : { success: false, error: "Esta ruta no se ha publicado." };
  } catch (e) {
    return { success: false, error: e instanceof Error ? e.message : String(e) };
  }
}

/** Las prácticas de una persona con la tableta, de la más nueva a la más vieja. */
export async function practicasAccion(de: DeQuien): Promise<{ success: true; data: PracticaVista[] } | { success: false; error: string }> {
  try {
    const corto = (x: string) => String(x ?? "").slice(0, 36);
    if ("procesoId" in de) {
      await exigirPermiso("reconocimiento.ver", "candidatos.ver");
      return { success: true, data: await practicasDe({ procesoId: corto(de.procesoId) }) };
    }
    if ("cedula" in de) {
      await exigirPermiso("conductores.ver");
      return { success: true, data: await practicasDe({ cedula: corto(de.cedula) }) };
    }
    await exigirPermiso("tabletas.ver");
    return { success: true, data: await practicasDe({ prestamoId: corto(de.prestamoId) }) };
  } catch (e) {
    return { success: false, error: e instanceof Error ? e.message : String(e) };
  }
}

export async function recorridoAccion(practicaId: string): Promise<{ success: true; data: RecorridoVista } | { success: false; error: string }> {
  try {
    await exigirPermiso("reconocimiento.ver", "candidatos.ver", "conductores.ver", "tabletas.ver");
    const id = String(practicaId ?? "").slice(0, 36);
    await ((await esDeConductor(id)) ? exigirPermiso("conductores.ver", "tabletas.ver") : exigirPermiso("reconocimiento.ver", "candidatos.ver"));
    const data = await recorridoDePractica(id);
    return data ? { success: true, data } : { success: false, error: "Esta práctica no tiene recorrido." };
  } catch (e) {
    return { success: false, error: e instanceof Error ? e.message : String(e) };
  }
}
