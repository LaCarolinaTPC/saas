/** La lista de chats por retomar (ajuste `chats_por_retomar`): reglas PURAS de recuperar-chats.ts. */

export const CLAVE_CHATS_POR_RETOMAR = "chats_por_retomar";
/** Vueltas que se espera al RUNT antes de dejarlo para una persona (una cada 15 minutos). */
export const MAX_INTENTOS = 8;

export interface ListaRecuperar {
  /** Conversaciones que faltan, en orden. */
  pendientes: string[];
  /** Qué pasó con cada una. */
  hechos: { id: string; at: string; resultado: string }[];
  intentos: Record<string, number>;
  /** No antes de este día (AAAA-MM-DD): pidió tiempo («termino el contrato el 16»). */
  desde: Record<string, string>;
}

const esId = (x: unknown): x is string => typeof x === "string" && /^[0-9a-f-]{36}$/i.test(x);

/** Acepta la lista sola (como se escribe a mano: ids, o {id, desde}) o la ficha que deja el cron. */
export function leerLista(valor: unknown): ListaRecuperar {
  const v = (Array.isArray(valor) ? { pendientes: valor } : (valor ?? {})) as Partial<ListaRecuperar>;
  const desde: Record<string, string> = v.desde && typeof v.desde === "object" ? { ...v.desde } : {};
  const ids = (Array.isArray(v.pendientes) ? (v.pendientes as unknown[]) : []).map((x) => {
    const o = x as { id?: unknown; desde?: unknown } | null;
    if (typeof x !== "object" || !o || !esId(o.id)) return x;
    if (typeof o.desde === "string" && /^\d{4}-\d{2}-\d{2}$/.test(o.desde)) desde[o.id] = o.desde;
    return o.id;
  });
  return {
    desde,
    pendientes: [...new Set(ids.filter(esId))],
    hechos: Array.isArray(v.hechos) ? v.hechos : [],
    intentos: v.intentos && typeof v.intentos === "object" ? v.intentos : {},
  };
}

/** Los que ya se pueden atender hoy (`dia`: AAAA-MM-DD de Bogotá). */
export const disponibles = (l: ListaRecuperar, dia: string): string[] => l.pendientes.filter((id) => !l.desde[id] || l.desde[id] <= dia);

/** Anota el resultado; si hay que esperar una respuesta, vuelve al final de la lista hasta MAX_INTENTOS. */
export function anotar(l: ListaRecuperar, id: string, r: { resultado: string } | { reintentar: string }, ahora: Date): ListaRecuperar {
  const pendientes = l.pendientes.filter((x) => x !== id);
  const intentos = { ...l.intentos };
  if ("reintentar" in r) {
    const n = (intentos[id] ?? 0) + 1;
    if (n < MAX_INTENTOS) return { ...l, pendientes: [...pendientes, id], intentos: { ...intentos, [id]: n } };
  }
  delete intentos[id];
  const resultado = "resultado" in r ? r.resultado : `No se pudo tras ${MAX_INTENTOS} intentos: ${r.reintentar} Revisarlo a mano.`;
  return { ...l, pendientes, intentos, hechos: [...l.hechos, { id, at: ahora.toISOString(), resultado }] };
}
