"use server";

import { exigirPermiso } from "@/lib/permissions";
import { practicasDeProceso, recorridoDePractica, type PracticaVista, type RecorridoVista } from "@/lib/ruta/practicas-servidor";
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

/** Las prácticas de un aspirante con la tableta, de la más nueva a la más vieja. */
export async function practicasAccion(procesoId: string): Promise<{ success: true; data: PracticaVista[] } | { success: false; error: string }> {
  try {
    await exigirPermiso("reconocimiento.ver", "candidatos.ver");
    return { success: true, data: await practicasDeProceso(String(procesoId ?? "").slice(0, 36)) };
  } catch (e) {
    return { success: false, error: e instanceof Error ? e.message : String(e) };
  }
}

export async function recorridoAccion(practicaId: string): Promise<{ success: true; data: RecorridoVista } | { success: false; error: string }> {
  try {
    await exigirPermiso("reconocimiento.ver", "candidatos.ver");
    const data = await recorridoDePractica(String(practicaId ?? "").slice(0, 36));
    return data ? { success: true, data } : { success: false, error: "Esta práctica no tiene recorrido." };
  } catch (e) {
    return { success: false, error: e instanceof Error ? e.message : String(e) };
  }
}
