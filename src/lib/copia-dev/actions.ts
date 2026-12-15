"use server";

import { getCurrentPermissions } from "@/lib/permissions";
import { enDesarrollo } from "@/lib/entorno-pruebas";
import { hoyBogota } from "@/lib/operativo/constants";
import { cursorValido, problemaDelRango } from "./plan";
import { copiarTabla, type AvanceDeCopia, type PedidoDeCopia } from "./servidor";

/** Cada llamada copia hasta un minuto; la pantalla vuelve a llamar hasta terminar. */
const PASO_MS = 60_000;

/** Un paso de la copia de una tabla. Solo administrador y solo en desarrollo. */
export async function copiarPaso(pedido: PedidoDeCopia): Promise<({ ok: true } & AvanceDeCopia) | { ok: false; error: string }> {
  const perms = await getCurrentPermissions();
  if (!enDesarrollo()) return { ok: false, error: "Esta copia solo existe en la base de desarrollo." };
  if (!perms.isAdmin) return { ok: false, error: "Solo un administrador puede actualizar la base de desarrollo." };

  // Lo que manda el navegador se revisa: las tablas, contra la lista del plan (en copiarTabla).
  const rango = { desde: String(pedido?.rango?.desde ?? ""), hasta: String(pedido?.rango?.hasta ?? "") };
  const problema = problemaDelRango(rango);
  if (problema) return { ok: false, error: problema };
  if (pedido.cursor && !cursorValido(pedido.cursor)) return { ok: false, error: "El avance de la copia no es válido. Vuelva a empezar esta tabla." };

  try {
    const avance = await copiarTabla(
      { tabla: String(pedido.tabla), rango, reemplazar: pedido.reemplazar === true, cursor: pedido.cursor ?? null },
      Date.now() + PASO_MS,
      hoyBogota()
    );
    return { ok: true, ...avance };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}
