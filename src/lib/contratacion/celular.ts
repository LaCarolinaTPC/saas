/**
 * El celular del aspirante es obligatorio al crear el proceso a mano (pedido de GH, 4-dic-2026):
 * sin él Gestivo no le puede enviar la citación, los exámenes ni los recordatorios. PURO.
 */
import { normalizarTelefono } from "@/lib/comunicaciones/registro";

export function errorCelular(celular: string | null | undefined): string | null {
  const t = String(celular ?? "").trim();
  if (!t) return "El celular es obligatorio: sin él Gestivo no le puede enviar los mensajes (citación, exámenes, recordatorios).";
  if (!normalizarTelefono(t)) return "El celular no es válido: escriba los 10 dígitos del celular (por ejemplo, 3001234567).";
  return null;
}
