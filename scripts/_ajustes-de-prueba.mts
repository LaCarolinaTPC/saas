// Fija ajustes de Selección solo para la batería que lo usa (28-dic-2026): cambia lo que se lee de
// `seleccion_ajustes`, no la base. Así una prueba no depende de lo que alguien dejó puesto en
// Selección › Tiempos y reglas de desarrollo, ni deja nada cambiado si se corta a la mitad.
//
//   import { fijarAjustes, ESPERAR_FUENTES } from "./_ajustes-de-prueba.mjs";
//   fijarAjustes(ESPERAR_FUENTES);   // antes de la primera consulta
const fijos: Record<string, unknown> = {};
const red = globalThis.fetch;
globalThis.fetch = (async (entrada: RequestInfo | URL, init?: RequestInit) => {
  const url = String(entrada instanceof Request ? entrada.url : entrada);
  const r = await red(entrada, init);
  if (!Object.keys(fijos).length || !url.includes("/rest/v1/seleccion_ajustes") || (init?.method && init.method !== "GET") || !r.ok) return r;
  const cuerpo = (await r.json()) as unknown;
  const cambiar = (f: unknown) => (f && typeof f === "object" && (f as { clave?: string }).clave! in fijos ? { ...f, valor: fijos[(f as { clave: string }).clave] } : f);
  return new Response(JSON.stringify(Array.isArray(cuerpo) ? cuerpo.map(cambiar) : cambiar(cuerpo)), { status: r.status, headers: { "Content-Type": "application/json" } });
}) as typeof fetch;

export function fijarAjustes(valores: Record<string, unknown>): void {
  Object.assign(fijos, valores);
}

/** Lo recomendado: si una fuente de antecedentes no responde, el proceso espera. */
export const ESPERAR_FUENTES: Record<string, unknown> = Object.fromEntries(
  ["policia", "procuraduria", "contraloria", "rnmc"].flatMap((f) => [
    [`${f}_obligatorio`, true],
    [`ant_${f}_sin_respuesta`, "espera"],
  ])
);
