/**
 * Colores del modo oscuro (3-dic-2026): la fórmula única que usan el CSS
 * generado (scripts/generar-tema-oscuro.mts) y los colores que van en
 * `style={{…}}` (función `colores`).
 *
 * `colores({ backgroundColor: "#FEE2E2", color: "#EF4444" })` deja el color
 * claro como respaldo (`var(--tc-bg, #FEE2E2)`) y pone su versión oscura en
 * otra variable (`--tc-bg-o`); src/app/tema-oscuro.css la activa bajo `.dark`.
 * Sin funciones CSS nuevas: en un navegador viejo se ve igual que antes.
 */
import type { CSSProperties } from "react";

export type UsoColor = "fondo" | "borde" | "texto";
interface Oklch {
  L: number;
  C: number;
  H: number;
  alfa: number;
}

const lin = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const HEX = /^#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i;

export function hexAOklch(hex: string): Oklch {
  let h = hex.replace("#", "");
  if (h.length === 3 || h.length === 4) h = [...h].map((x) => x + x).join("");
  const alfa = h.length === 8 ? parseInt(h.slice(6, 8), 16) / 255 : 1;
  const [r, g, b] = [0, 2, 4].map((i) => lin(parseInt(h.slice(i, i + 2), 16) / 255));
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  const L = 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s;
  const A = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
  const B = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
  return { L, C: Math.hypot(A, B), H: ((Math.atan2(B, A) * 180) / Math.PI + 360) % 360, alfa };
}

export const cssOklch = ({ L, C, H, alfa }: Oklch) =>
  `oklch(${(L * 100).toFixed(1)}% ${C.toFixed(3)} ${H.toFixed(1)}${alfa < 1 ? ` / ${(alfa * 100).toFixed(0)}%` : ""})`;
const recortar = (x: number, a: number, b: number) => Math.min(b, Math.max(a, x));

/**
 * La versión oscura de un color según para qué se usa:
 *  - fondo:  los claros pasan a casi negro (pensado para OLED); el blanco puro
 *            (tarjetas) queda un tono más claro que el fondo de página; los ya
 *            oscuros y los saturados medios (botones, semáforos) se quedan.
 *  - borde:  como el fondo, un poco más claro para que se vea sobre las tarjetas.
 *  - texto:  los oscuros pasan a claros conservando la jerarquía (primario 95 %,
 *            secundario ~80 %, terciario ~74 %); el blanco se queda (va sobre color).
 */
export function oscuro(c: Oklch, uso: UsoColor): Oklch {
  const { L, C, H, alfa } = c;
  if (uso === "texto") {
    if (L >= 0.9) return c;
    const L2 = L < 0.2 ? 0.95 : recortar(0.95 - (L - 0.2) * 0.6, 0.5, 0.95);
    return { L: L2, C: Math.min(C, 0.18), H, alfa };
  }
  if (C >= 0.09 && L >= 0.45 && L <= 0.75) return c;
  if (uso === "fondo" && L > 0.995) return { L: 0.2, C: 0.005, H: 265, alfa };
  if (L < 0.35) return { L: Math.max(L, 0.2), C, H, alfa };
  const base = uso === "borde" ? 0.2 : 0.14;
  const escala = uso === "borde" ? 0.8 : 0.82;
  return { L: base + (1 - L) * escala, C: Math.min(C * 0.8, 0.07), H, alfa };
}

export const oscuroHex = (hex: string, uso: UsoColor) => cssOklch(oscuro(hexAOklch(hex), uso));

/** Propiedad de estilo → variable corta y uso. Las variables las activa tema-oscuro.css. */
export const PROPIEDADES_COLOR = {
  backgroundColor: ["bg", "fondo"],
  background: ["bg", "fondo"],
  color: ["fg", "texto"],
  borderColor: ["bd", "borde"],
  borderTopColor: ["bdt", "borde"],
  borderBottomColor: ["bdb", "borde"],
  borderLeftColor: ["bdl", "borde"],
  borderRightColor: ["bdr", "borde"],
  outlineColor: ["ol", "borde"],
  fill: ["fill", "texto"],
  stroke: ["stroke", "texto"],
} as const satisfies Record<string, readonly [string, UsoColor]>;

const cache = new Map<string, string>();

/** `hsl(217 80% 60%)` o `hsl(217, 80%, 60%)` → `#rrggbb` (los mapas de calor arman así sus colores). */
const HSL = /^hsla?\(\s*(-?[\d.]+)(?:deg)?[\s,]+([\d.]+)%[\s,]+([\d.]+)%\s*(?:[,/]\s*[\d.]+%?\s*)?\)$/i;
function hslAHex(v: string): string | null {
  const m = HSL.exec(v);
  if (!m) return null;
  const h = ((+m[1] % 360) + 360) % 360, s = +m[2] / 100, l = +m[3] / 100;
  const a = s * Math.min(l, 1 - l);
  const f = (n: number) => {
    const k = (n + h / 30) % 12;
    return Math.round(255 * (l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1)))).toString(16).padStart(2, "0");
  };
  return `#${f(0)}${f(8)}${f(4)}`;
}

/**
 * Estilo en línea con modo oscuro: los colores en #hex o hsl() quedan claros por
 * defecto y con su versión oscura lista; lo demás pasa igual.
 */
export function colores(estilo: CSSProperties): CSSProperties {
  const out: Record<string, unknown> = { ...estilo };
  for (const [prop, [corto, uso]] of Object.entries(PROPIEDADES_COLOR)) {
    const v = out[prop];
    if (typeof v !== "string") continue;
    const hex = HEX.test(v.trim()) ? v.trim() : hslAHex(v.trim());
    if (!hex) continue;
    const clave = `${hex}|${uso}`;
    let o = cache.get(clave);
    if (!o) cache.set(clave, (o = oscuroHex(hex, uso)));
    out[prop] = `var(--tc-${corto}, ${v.trim()})`;
    out[`--tc-${corto}-o`] = o;
  }
  return out as CSSProperties;
}
