/**
 * Qué mostrar de las consultas de un proceso (7-dic-2026): de cada fuente, la que vale hoy; las
 * demás (intentos que fallaron, respuestas anteriores) van detrás de un botón. Antes la ficha las
 * listaba todas y un error ya resuelto, en rojo, se leía como «no se ha consultado».
 * Funciones puras.
 */
import { hallazgoDe } from "./antecedentes";

export interface ConsultaListada {
  fuente: string;
  estado: string;
  resultado: unknown;
  created_at: string;
}

/** El orden en que se consultan. Las que no estén aquí van al final. */
const ORDEN = ["runt", "simit", "policia", "procuraduria", "contraloria", "rnmc"];

const respondio = (c: { estado: string }) => c.estado === "ok" || c.estado === "hallazgo";

/** La que vale de una fuente: la última que respondió o, si ninguna, el último intento. */
export function consultaVigente<T extends { estado: string; created_at: string }>(deLaFuente: readonly T[]): T | null {
  const vivas = deLaFuente.filter((c) => c.estado !== "reiniciada").sort((a, b) => b.created_at.localeCompare(a.created_at));
  return vivas.find(respondio) ?? vivas[0] ?? null;
}

/** Una por fuente (la que vale) y todas las demás, de la más nueva a la más vieja. */
export function separarConsultas<T extends ConsultaListada>(consultas: readonly T[]): { vigentes: T[]; anteriores: T[] } {
  const posicion = (f: string) => (ORDEN.includes(f) ? ORDEN.indexOf(f) : ORDEN.length);
  const vigentes = [...new Set(consultas.map((c) => c.fuente))]
    .sort((a, b) => posicion(a) - posicion(b) || a.localeCompare(b))
    .map((f) => consultaVigente(consultas.filter((c) => c.fuente === f)))
    .filter((c): c is T => c !== null);
  const anteriores = consultas.filter((c) => !vigentes.includes(c)).sort((a, b) => b.created_at.localeCompare(a.created_at));
  return { vigentes, anteriores };
}

/**
 * El RNMC respondió limpio, pero sin el nombre, y nada más confirma que la cédula sea de esa
 * persona. No es una falla de Croma: el certificado de la Policía ya no imprime el nombre. Se
 * guarda como «error» (ERROR_RNMC_SIN_NOMBRE) hasta que algo confirme la identidad.
 */
export function rnmcSinConfirmar(c: { fuente: string; estado: string; resultado: unknown }, identidadConfirmada: boolean): boolean {
  if (c.fuente !== "rnmc" || (c.estado !== "ok" && c.estado !== "error") || identidadConfirmada) return false;
  return hallazgoDe("rnmc", c.resultado) == null && hallazgoDe("rnmc", c.resultado, { identidadConfirmada: true }) != null;
}
