"use server";

import { exigirPermiso } from "@/lib/permissions";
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
