"use server";

import { revalidatePath } from "next/cache";
import { getCurrentPermissions } from "@/lib/permissions";
import { getModoMantenimiento, guardarModoMantenimiento } from "./servidor";
import { MAX_MENSAJE, MENSAJE_POR_DEFECTO, bogotaAInstante } from "./reglas";

type Resultado = { ok: true } | { ok: false; error: string };

/**
 * Prende, apaga o cambia el aviso de mantenimiento. Solo el administrador.
 * `hastaLocal` es hora de Bogotá ("2026-12-19T15:30") o vacío.
 */
export async function guardarModo(input: { activo: boolean; mensaje: string; hastaLocal: string }): Promise<Resultado> {
  const perms = await getCurrentPermissions();
  if (!perms.isAdmin) return { ok: false, error: "Solo el administrador puede cambiar el modo mantenimiento." };

  const mensaje = input.mensaje.trim() || MENSAJE_POR_DEFECTO;
  if (mensaje.length > MAX_MENSAJE) return { ok: false, error: `El mensaje admite hasta ${MAX_MENSAJE} caracteres.` };

  let hasta: string | null = null;
  if (input.hastaLocal.trim()) {
    hasta = bogotaAInstante(input.hastaLocal);
    if (!hasta) return { ok: false, error: "La hora de regreso no es válida." };
    if (input.activo && Date.parse(hasta) <= Date.now()) {
      return { ok: false, error: "La hora de regreso ya pasó. Pon una hora futura o déjala vacía." };
    }
  }

  const antes = await getModoMantenimiento();
  const ahora = new Date().toISOString();
  try {
    await guardarModoMantenimiento(
      {
        activo: input.activo,
        mensaje,
        hasta,
        // Se conserva desde cuándo está prendido si solo se edita el texto.
        desde: input.activo ? (antes.activo && antes.desde ? antes.desde : ahora) : null,
        actualizadoPor: perms.userEmail,
        actualizadoAt: ahora,
      },
      perms.userId ?? undefined
    );
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "No se pudo guardar." };
  }
  // El aviso va en el layout del panel y en el del ingreso.
  revalidatePath("/", "layout");
  return { ok: true };
}
