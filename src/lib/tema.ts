/** Tema del panel (claro, oscuro o como el equipo): compartido por servidor y cliente. Ver src/components/layout/tema.tsx. */
export type Tema = "claro" | "oscuro" | "sistema";
export const COOKIE_TEMA = "gestivo_tema";
export const temaValido = (v: string | undefined | null): Tema => (v === "oscuro" || v === "sistema" ? v : "claro");
