"use server";

import { revalidatePath } from "next/cache";
import { canAccess, getCurrentPermissions, puedeEditarEn } from "@/lib/permissions";
import { consultarSimitConductor, type ResultadoConsultaConductor } from "@/lib/conductores/simit-servidor";

/**
 * Consulta el SIMIT de un conductor en Croma y la guarda (2-dic-2026). La usan
 * la ficha del conductor y la consulta masiva de Conductores › SIMIT (que la
 * llama una vez por conductor). Cada consulta se cobra: pide poder editar Conductores.
 */
export async function consultarSimitAccion(cedula: string): Promise<ResultadoConsultaConductor> {
  const perms = await getCurrentPermissions();
  if (!perms.isAdmin && !canAccess(perms, "conductores")) return { ok: false, error: "No tienes acceso al módulo Conductores." };
  if (!puedeEditarEn(perms, "conductores")) return { ok: false, error: "Tu tipo de usuario es de solo consulta." };
  const r = await consultarSimitConductor(cedula, perms.userEmail);
  const limpia = String(cedula ?? "").replace(/\D/g, "");
  revalidatePath(`/conductores/${limpia}`);
  return r;
}
