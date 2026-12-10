/**
 * Freno de la cola del cron para las fuentes de Croma (10-dic-2026). PURO.
 * Ver fuentes-apagadas.ts.
 */
import { errorDeCroma } from "./proveedores";
import { FALLOS_PARA_FRENAR, MINUTOS_ENTRE_SONDEOS } from "./fuentes-apagadas";

export type ConsultaParaFreno = { estado: string; error: string | null; created_at: string };

/**
 * ¿Se frena esa fuente en la cola del cron? `filas`: las últimas consultas a Croma
 * de esa fuente (cualquier aspirante), la más nueva primero. Cuentan las que
 * respondieron y las que fallaron por Croma; un error del dato (por ejemplo «la
 * fecha de expedición no coincide» en el RNMC) no dice nada de la fuente.
 * Frenada: las últimas `FALLOS_PARA_FRENAR` fallaron y la más nueva tiene menos de
 * 30 minutos. Pasados los 30 se deja probar una; si falla, vuelve a quedar frenada.
 */
export function fuenteFrenada(filas: readonly ConsultaParaFreno[], ahora: number = Date.now(), fallos = FALLOS_PARA_FRENAR): boolean {
  const cuentan = filas.filter((f) => f.estado === "ok" || f.estado === "hallazgo" || (f.estado === "error" && errorDeCroma(f.error)));
  if (cuentan.length < fallos || cuentan.slice(0, fallos).some((f) => f.estado !== "error")) return false;
  return ahora - Date.parse(cuentan[0].created_at) < MINUTOS_ENTRE_SONDEOS * 60_000;
}

/**
 * ¿Ya volvió a responder una fuente apagada? Una consulta a Croma después de
 * apagarla que respondió (con o sin anotación). Entonces se enciende sola.
 */
export function respondioDesde(filas: readonly ConsultaParaFreno[], desde: string): boolean {
  const t = Date.parse(desde);
  return filas.some((f) => (f.estado === "ok" || f.estado === "hallazgo") && Date.parse(f.created_at) > t);
}
