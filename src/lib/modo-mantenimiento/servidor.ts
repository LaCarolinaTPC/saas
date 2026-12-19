import { getSettingValue, setSettingValue } from "@/lib/settings";
import { CLAVE_MODO_MANTENIMIENTO, leerModo, type ModoMantenimiento } from "./reglas";

/** Estado actual del modo mantenimiento. Si la base falla, apagado. */
export async function getModoMantenimiento(): Promise<ModoMantenimiento> {
  return leerModo(await getSettingValue(CLAVE_MODO_MANTENIMIENTO));
}

export async function guardarModoMantenimiento(modo: ModoMantenimiento, userId?: string): Promise<void> {
  await setSettingValue(CLAVE_MODO_MANTENIMIENTO, JSON.stringify(modo), userId);
}
