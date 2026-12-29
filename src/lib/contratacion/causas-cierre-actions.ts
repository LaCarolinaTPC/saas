"use server";

/** Las causas de cierre para elegir en el tablero, la ventana de edición y «Inscribir a mano» (28-dic-2026). */
import { canAccess, getCurrentPermissions, mensajeSinPermiso } from "@/lib/permissions";
import { leerAjustes, valorAjuste } from "@/lib/seleccion/servidor";
import { causasDeCierre } from "./constants";

export async function leerCausasDeCierre(): Promise<string[]> {
  const perms = await getCurrentPermissions();
  if (!canAccess(perms, "candidatos")) throw new Error(mensajeSinPermiso(perms, "No tienes permiso para ver los candidatos."));
  return causasDeCierre(valorAjuste<unknown>(await leerAjustes().catch(() => []), "causas_cierre_propias", []));
}
