"use server";

/**
 * Apagar y encender una fuente de Croma desde la barra de estado (10-dic-2026).
 * Mismo permiso que «Pausar Croma» (configuración de la selección).
 */
import { revalidatePath } from "next/cache";
import { getCurrentPermissions, puedeEditarEn } from "@/lib/permissions";
import { apagarFuente, encenderFuente } from "@/lib/verificacion/fuentes-apagadas-servidor";

export async function cambiarFuenteApagada(fuente: string, apagar: boolean): Promise<{ ok: true } | { ok: false; error: string }> {
  const perms = await getCurrentPermissions();
  if (!puedeEditarEn(perms, "candidatos.seleccion_config")) {
    return { ok: false, error: "Para apagar o encender una fuente hace falta poder cambiar la configuración de la selección (Candidatos › Selección). Pídaselo a quien administra los permisos." };
  }
  const r = apagar ? await apagarFuente(fuente, perms.userEmail ?? null) : await encenderFuente(fuente, perms.userEmail ?? null);
  if (r.ok) {
    revalidatePath("/candidatos");
    revalidatePath("/comunicaciones");
  }
  return r;
}
