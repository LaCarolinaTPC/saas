/**
 * Genera src/app/tema-oscuro.css: el modo oscuro de Gestivo (3-dic-2026).
 *
 * Las pantallas tienen los colores escritos fijos (`bg-white`, `text-[#0F172A]`,
 * `text-gray-500`…), en más de 300 archivos. En vez de tocarlos uno por uno,
 * este script lee todo src/ y escribe, para cada color que encuentra, su
 * versión oscura bajo `.dark` (la clase que el panel pone en <html>):
 *
 *   1. Colores con nombre (shadcn y los tokens de @theme): un bloque `.dark {}`.
 *   2. La paleta de Tailwind (`gray-500`, `red-50`…): se redefinen sus variables
 *      (gris invertido; los colores invierten claros ↔ oscuros y dejan los
 *      medios 400–600, que son los de botones y semáforos).
 *   3. Los códigos de color (`bg-[#F8FAFC]`) y `bg-white`: una regla por clase
 *      usada, con sus variantes (hover:, focus:…).
 *
 * Las clases van en la capa `utilities`, después de las de Tailwind y con
 * `:where(.dark)`, para que empate en especificidad con la clase original y
 * gane por ir después; así un `hover:` o un `dark:` escrito a mano siguen
 * mandando. Las páginas de impresión, los PDF y los correos no llevan `.dark`.
 *
 *   4. Los colores en style={{…}} pasados por `colores()` (src/lib/tema-color.ts):
 *      una regla por variable que activa su versión oscura.
 *
 * Correr después de agregar colores nuevos:  npm run tema:oscuro
 */
import { readFileSync, writeFileSync, readdirSync, statSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { hexAOklch, oscuroHex, PROPIEDADES_COLOR, type UsoColor } from "../src/lib/tema-color";

const RAIZ = join(dirname(fileURLToPath(import.meta.url)), "..");
const SALIDA = join(RAIZ, "src/app/tema-oscuro.css");

// La fórmula del color oscuro vive en src/lib/tema-color.ts (la usan también los style={{…}}).

// ── 1. Colores con nombre ──────────────────────────────────────────────────
const TOKENS: Record<string, [string, UsoColor]> = {
  // shadcn (:root de globals.css)
  "--background": ["#F8FAFC", "fondo"],
  "--foreground": ["#0F172A", "texto"],
  "--card": ["#FFFFFF", "fondo"],
  "--card-foreground": ["#0F172A", "texto"],
  "--popover": ["#FFFFFF", "fondo"],
  "--popover-foreground": ["#0F172A", "texto"],
  "--secondary": ["#F1F5F9", "fondo"],
  "--secondary-foreground": ["#334155", "texto"],
  "--muted": ["#F8FAFC", "fondo"],
  "--muted-foreground": ["#94A3B8", "texto"],
  "--accent": ["#EEF2FF", "fondo"],
  "--accent-foreground": ["#4F46E5", "texto"],
  "--border": ["#E2E8F0", "borde"],
  "--input": ["#E2E8F0", "borde"],
  "--sidebar": ["#FFFFFF", "fondo"],
  "--sidebar-foreground": ["#334155", "texto"],
  "--sidebar-accent": ["#EEF2FF", "fondo"],
  "--sidebar-accent-foreground": ["#4F46E5", "texto"],
  "--sidebar-border": ["#E2E8F0", "borde"],
  // Fondo del panel (src/app/(dashboard)/layout.tsx); en desarrollo lo cambia indicador-entorno.
  "--fondo-panel": ["#F8FAFC", "fondo"],
  // @theme de globals.css
  "--color-surface": ["#f8fafc", "fondo"],
  "--color-surface-raised": ["#ffffff", "fondo"],
  "--color-border-subtle": ["#f1f5f9", "borde"],
  "--color-text-primary": ["#0f172a", "texto"],
  "--color-text-secondary": ["#475569", "texto"],
  "--color-text-tertiary": ["#64748b", "texto"],
  "--color-text-muted": ["#94a3b8", "texto"],
  "--color-positive": ["#16a34a", "texto"],
  "--color-positive-bg": ["#dcfce7", "fondo"],
  "--color-negative": ["#dc2626", "texto"],
  "--color-negative-bg": ["#fee2e2", "fondo"],
  "--color-info": ["#2563eb", "texto"],
  "--color-info-bg": ["#dbeafe", "fondo"],
  "--color-warning": ["#d97706", "texto"],
  "--color-warning-bg": ["#fef3c7", "fondo"],
  "--color-gold-subtle": ["#faf5e8", "fondo"],
  "--color-gold-light": ["#f0e2b6", "fondo"],
};

// ── 2. Paleta de Tailwind ──────────────────────────────────────────────────
const temaTw = readFileSync(join(RAIZ, "node_modules/tailwindcss/theme.css"), "utf8");
const paleta: Record<string, Record<string, string>> = {}; // familia → { 50: "oklch(...)", ... }
for (const m of temaTw.matchAll(/--color-([a-z]+)-(\d{2,3}):\s*([^;]+);/g)) {
  (paleta[m[1]] ??= {})[m[2]] = m[3].trim();
}
const NEUTROS = new Set(["slate", "gray", "zinc", "neutral", "stone", "mauve", "olive", "mist", "taupe"]);
// 400 → 500 y no 600: es el gris de textos secundarios y el 600 sobre negro no se lee (contraste 2,4).
const PAR_NEUTRO: Record<string, number> = { 50: 950, 100: 900, 200: 800, 300: 700, 400: 500, 500: 500, 600: 400, 700: 300, 800: 200, 900: 100, 950: 50 };
const PAR_COLOR: Record<string, number> = { 50: 950, 100: 900, 200: 800, 300: 700, 400: 400, 500: 500, 600: 600, 700: 300, 800: 200, 900: 100, 950: 50 };

// ── 3. Clases usadas en src/ ───────────────────────────────────────────────
function archivos(dir: string, out: string[] = []): string[] {
  for (const n of readdirSync(dir)) {
    const p = join(dir, n);
    if (statSync(p).isDirectory()) archivos(p, out);
    else if (/\.(tsx?|jsx?)$/.test(n) && !/\.test\./.test(n)) out.push(p);
  }
  return out;
}
const fuente = archivos(join(RAIZ, "src")).map((f) => readFileSync(f, "utf8")).join("\n");

type Decl = (v: string) => string;
const PROPIEDAD: Record<string, { uso: UsoColor; decl: Decl; sufijo?: string }> = {
  bg: { uso: "fondo", decl: (v: string) => `background-color: ${v}` },
  text: { uso: "texto", decl: (v: string) => `color: ${v}` },
  border: { uso: "borde", decl: (v: string) => `border-color: ${v}` },
  "border-t": { uso: "borde", decl: (v: string) => `border-top-color: ${v}` },
  "border-b": { uso: "borde", decl: (v: string) => `border-bottom-color: ${v}` },
  "border-l": { uso: "borde", decl: (v: string) => `border-left-color: ${v}` },
  "border-r": { uso: "borde", decl: (v: string) => `border-right-color: ${v}` },
  "border-x": { uso: "borde", decl: (v: string) => `border-inline-color: ${v}` },
  "border-y": { uso: "borde", decl: (v: string) => `border-block-color: ${v}` },
  "border-s": { uso: "borde", decl: (v: string) => `border-inline-start-color: ${v}` },
  "border-e": { uso: "borde", decl: (v: string) => `border-inline-end-color: ${v}` },
  divide: { uso: "borde", decl: (v: string) => `border-color: ${v}`, sufijo: " > :not(:last-child)" },
  ring: { uso: "borde", decl: (v: string) => `--tw-ring-color: ${v}` },
  "ring-offset": { uso: "fondo", decl: (v: string) => `--tw-ring-offset-color: ${v}` },
  outline: { uso: "borde", decl: (v: string) => `outline-color: ${v}` },
  fill: { uso: "texto", decl: (v: string) => `fill: ${v}` },
  stroke: { uso: "texto", decl: (v: string) => `stroke: ${v}` },
  from: { uso: "fondo", decl: (v: string) => `--tw-gradient-from: ${v}` },
  via: { uso: "fondo", decl: (v: string) => `--tw-gradient-via: ${v}` },
  to: { uso: "fondo", decl: (v: string) => `--tw-gradient-to: ${v}` },
  placeholder: { uso: "texto", decl: (v: string) => `color: ${v}`, sufijo: "::placeholder" },
  accent: { uso: "texto", decl: (v: string) => `accent-color: ${v}` },
  decoration: { uso: "texto", decl: (v: string) => `text-decoration-color: ${v}` },
  caret: { uso: "texto", decl: (v: string) => `caret-color: ${v}` },
};
const PROPS = Object.keys(PROPIEDAD).sort((a, b) => b.length - a.length).join("|");

// Variantes que se saben traducir; las demás (print:, dark:, data-…) se omiten.
const MEDIA: Record<string, string> = { sm: "40rem", md: "48rem", lg: "64rem", xl: "80rem", "2xl": "96rem" };
const PSEUDO: Record<string, string> = {
  hover: ":hover", focus: ":focus", "focus-visible": ":focus-visible", "focus-within": ":focus-within",
  active: ":active", disabled: ":disabled", checked: ":checked", first: ":first-child", last: ":last-child",
  odd: ":nth-child(odd)", even: ":nth-child(even)", file: "::file-selector-button", "placeholder-v": "::placeholder",
};
const GRUPO: Record<string, string> = { "group-hover": ":where(.group):hover *", "group-focus": ":where(.group):focus *", "peer-checked": ":where(.peer):checked ~ *" };

const esc = (s: string) => s.replace(/[^a-zA-Z0-9_-]/g, (ch) => `\\${ch}`);
const omitidas = new Map<string, number>();

function regla(clase: string, variantes: string[], decl: string): string | null {
  let sel = `:where(.dark) .${esc(clase)}`;
  let media: string | null = null;
  let hover = false;
  for (const v of variantes) {
    if (MEDIA[v]) media = `(width >= ${MEDIA[v]})`;
    else if (v === "placeholder") sel += "::placeholder";
    else if (PSEUDO[v]) {
      sel += PSEUDO[v];
      if (v === "hover") hover = true;
    } else if (GRUPO[v]) {
      sel += `:is(${GRUPO[v]})`;
      if (v === "group-hover") hover = true;
    } else {
      omitidas.set(v, (omitidas.get(v) ?? 0) + 1);
      return null;
    }
  }
  let r = `${sel} { ${decl}; }`;
  if (hover) r = `@media (hover: hover) { ${r} }`;
  if (media) r = `@media ${media} { ${r} }`;
  return r;
}

const conAlfa = (color: string, alfa: string | undefined) => (alfa == null ? color : `color-mix(in oklab, ${color} ${alfa}%, transparent)`);

const reglas = new Map<string, string>(); // clase → regla (sin duplicados)
const reHex = new RegExp(`(?<![\\w\\[-])((?:[a-z0-9-]+:)*)(${PROPS})-\\[#([0-9a-fA-F]{3,8})\\](?:\\/(\\d{1,3}))?(!?)`, "g");
for (const m of fuente.matchAll(reHex)) {
  const [clase, pre, prop, hex, alfa, imp] = m;
  if (reglas.has(clase)) continue;
  const variantes = pre ? pre.slice(0, -1).split(":") : [];
  if (variantes.includes("dark") || variantes.includes("print")) continue;
  const p = PROPIEDAD[prop];
  const valor = conAlfa(oscuroHex(hex, p.uso), alfa) + (imp ? " !important" : "");
  const r = regla(clase, variantes, p.decl(valor));
  if (r) reglas.set(clase, p.sufijo ? r.replace(" {", `${p.sufijo} {`) : r);
}

// bg-white y sus variantes: al fondo de tarjeta oscuro (text-white se queda: va sobre color).
const reBlanco = /(?<![\w[-])((?:[a-z0-9-]+:)*)(bg|from|via|to)-white(?:\/(\d{1,3}))?(?![\w-])/g;
for (const m of fuente.matchAll(reBlanco)) {
  const [clase, pre, prop, alfa] = m;
  if (reglas.has(clase)) continue;
  const variantes = pre ? pre.slice(0, -1).split(":") : [];
  if (variantes.includes("dark") || variantes.includes("print")) continue;
  const r = regla(clase, variantes, PROPIEDAD[prop].decl(conAlfa("var(--card)", alfa)));
  if (r) reglas.set(clase, r);
}

// Fondos que ya son oscuros (insignias, encabezados con texto blanco): se quedan
// oscuros en vez de invertirse, y el texto claro que va encima tampoco cambia.
const reOscuros = /(?<![\w[-])(bg-([a-z]+)-(700|800|900|950)|text-(slate|gray|zinc|neutral|stone)-(50|100|200))(?![\w/-])/g;
for (const m of fuente.matchAll(reOscuros)) {
  const clase = m[1];
  if (reglas.has(clase)) continue;
  const [, fam, n] = clase.split("-");
  const valor = paleta[fam]?.[n];
  if (!valor) continue;
  reglas.set(clase, `:where(.dark) .${esc(clase)} { ${clase.startsWith("bg") ? "background-color" : "color"}: ${valor}; }`);
}

// Un color de texto usado como fondo (`bg-text-primary` con letra blanca: filtros activos):
// la variable se aclara en oscuro y dejaría letra blanca sobre claro; el fondo se queda
// oscuro, apenas aclarado para que se distinga del fondo negro de la página.
const reFondoTexto = /(?<![\w[-])((?:[a-z0-9-]+:)*)bg-(text-[a-z]+)(?:\/(\d{1,3}))?(?![\w-])/g;
for (const m of fuente.matchAll(reFondoTexto)) {
  const [clase, pre, token, alfa] = m;
  const original = TOKENS[`--color-${token}`];
  if (reglas.has(clase) || !original || original[1] !== "texto") continue;
  const variantes = pre ? pre.slice(0, -1).split(":") : [];
  if (variantes.includes("dark") || variantes.includes("print")) continue;
  const c = hexAOklch(original[0]);
  const valor = `oklch(${(Math.max(c.L, 0.38) * 100).toFixed(1)}% ${c.C.toFixed(3)} ${c.H.toFixed(1)})`;
  const r = regla(clase, variantes, `background-color: ${conAlfa(valor, alfa)}`);
  if (r) reglas.set(clase, r);
}

// `text-primary`: el índigo de --primary se queda en oscuro (botones), pero como letra
// (enlaces, «Predeterminado») sobre negro no se lee; solo la letra pasa a su versión clara.
const reTextoPrimario = /(?<![\w[-])((?:[a-z0-9-]+:)*)text-primary(?:\/(\d{1,3}))?(?![\w-])/g;
for (const m of fuente.matchAll(reTextoPrimario)) {
  const [clase, pre, alfa] = m;
  if (reglas.has(clase)) continue;
  const variantes = pre ? pre.slice(0, -1).split(":") : [];
  if (variantes.includes("dark") || variantes.includes("print")) continue;
  const r = regla(clase, variantes, `color: ${conAlfa(oscuroHex("#4F46E5", "texto"), alfa)}`);
  if (r) reglas.set(clase, r);
}

// Texto oscuro sobre un fondo de color medio (insignias ámbar con letra café, botones):
// el fondo se queda y el texto se aclararía, así que en esa pareja el texto se queda también.
// Se buscan las parejas en una misma línea; la regla solo aplica a elementos con las dos clases.
const fondoQueSeQueda = (c: string) => {
  let m = /^bg-([a-z]+)-(400|500|600)$/.exec(c);
  if (m) return !NEUTROS.has(m[1]) && !!paleta[m[1]];
  m = /^bg-\[#([0-9a-fA-F]{3,8})\]$/.exec(c);
  if (m) {
    const { L, C } = hexAOklch(`#${m[1]}`);
    return C >= 0.09 && L >= 0.45 && L <= 0.75;
  }
  return false;
};
const textoOriginal = (c: string): string | null => {
  let m = /^text-([a-z]+)-(700|800|900|950)$/.exec(c);
  if (m) return paleta[m[1]]?.[m[2]] ?? null;
  m = /^text-\[#([0-9a-fA-F]{3,8})\]$/.exec(c);
  if (m && hexAOklch(`#${m[1]}`).L < 0.45) return `#${m[1]}`;
  return null;
};
for (const linea of fuente.split("\n")) {
  if (!linea.includes("bg-") || !linea.includes("text-")) continue;
  const clases = linea.match(/(?<![\w[:-])(?:bg|text)-(?:[a-z]+-\d{3}|\[#[0-9a-fA-F]{3,8}\])(?![\w/-])/g) ?? [];
  const fondos = clases.filter(fondoQueSeQueda);
  if (!fondos.length) continue;
  for (const t of clases) {
    const color = textoOriginal(t);
    if (!color) continue;
    for (const f of fondos) {
      const k = `${f}+${t}`;
      if (!reglas.has(k)) reglas.set(k, `:where(.dark) .${esc(f)}.${esc(t)} { color: ${color}; }`);
    }
  }
}

// ── 6. Campos de formulario (3-dic-2026, «los input no se notan») ────────────
// El borde gris claro de los campos (#E2E8F0, gray-200…) en oscuro quedaba casi del color de
// la tarjeta y en claro apenas se ve sobre blanco. Solo en input/select/textarea con un borde
// GRIS: el foco (`focus:border-…`, más específico) y los bordes de color (error, ámbar) siguen
// mandando. :where() deja la especificidad de una clase, y va después: gana por orden.
const CAMPO = ":where(input:not([type=checkbox],[type=radio],[type=range],[type=color],[type=file],[type=hidden],[type=submit],[type=button]), select, textarea, [data-slot=select-trigger])";
const BORDE_CAMPO_CLARO = "#CBD5E1"; // slate-300
const BORDE_CAMPO_OSCURO = "oklch(40% 0.020 257)";
const L_CLARO_MAX = hexAOklch("#D1D5DB").L + 0.005; // gray-300 y más oscuros ya se ven: no se tocan en claro
const camposClaro = new Set<string>();
const camposOscuro = new Set<string>();
for (const m of fuente.matchAll(/(?<![\w[:-])border-(\[#([0-9a-fA-F]{3,8})\]|(slate|gray|zinc|neutral|stone)-(100|200|300)|border|input)(?![\w/-])/g)) {
  const clase = m[0];
  let L: number;
  if (m[2]) {
    const c = hexAOklch(`#${m[2]}`);
    if (c.C >= 0.02 || c.L < 0.8) continue; // solo grises: los bordes con tinte (rosa, índigo) son a propósito
    L = c.L;
  } else if (m[3]) L = hexAOklch(m[4] === "300" ? "#D1D5DB" : "#E5E7EB").L;
  else L = hexAOklch("#E2E8F0").L;
  if (L > L_CLARO_MAX && clase !== "border-input") camposClaro.add(clase); // border-input ya usa --input
  camposOscuro.add(clase);
}
const reglasCampos = [
  // Sin clase de color, el borde por defecto (* { border-color: var(--border) } en globals).
  `${CAMPO}:where(.border) { border-color: var(--input); }`,
  ...[...camposClaro].map((c) => `${CAMPO}.${esc(c)} { border-color: ${BORDE_CAMPO_CLARO}; }`),
  ...[...camposOscuro].map((c) => `:where(.dark) ${CAMPO}.${esc(c)} { border-color: ${BORDE_CAMPO_OSCURO}; }`),
];
// border-input (shadcn) usa la variable --input: en oscuro, el mismo borde realzado (abajo).

// ── Escribir ───────────────────────────────────────────────────────────────
const lineasTokens = Object.entries(TOKENS).map(([k, [hex, uso]]) => (k === "--input" ? `    ${k}: ${BORDE_CAMPO_OSCURO};` : `    ${k}: ${oscuroHex(hex, uso)};`));
const lineasPaleta: string[] = [];
for (const [fam, tonos] of Object.entries(paleta)) {
  const par = NEUTROS.has(fam) ? PAR_NEUTRO : PAR_COLOR;
  for (const n of Object.keys(tonos)) {
    const otro = tonos[par[n]];
    if (otro && par[n] !== Number(n)) lineasPaleta.push(`    --color-${fam}-${n}: ${otro};`);
  }
}

// ── 4. style={{…}} con colores() ──────────────────────────────────────────
const cortos = [...new Set(Object.values(PROPIEDADES_COLOR).map(([c]) => c))];
const lineasEstilo = cortos.map((c) => `.dark [style*="--tc-${c}-o"] { --tc-${c}: var(--tc-${c}-o); }`);

// ── 5. Gráficas (recharts) y mapas (Leaflet): reglas generales, sin tocar cada gráfica ──
const tinta = oscuroHex("#64748B", "texto");
const ESTATICAS = `/* Gráficas: rejilla, ejes, leyenda y tooltip (los colores de las series se quedan). */
.dark .recharts-cartesian-grid line, .dark .recharts-polar-grid line, .dark .recharts-polar-grid polygon,
.dark .recharts-cartesian-axis-line, .dark .recharts-cartesian-axis-tick-line, .dark .recharts-reference-line line { stroke: var(--border); }
.dark .recharts-cartesian-axis-tick text, .dark .recharts-polar-angle-axis-tick text, .dark .recharts-polar-radius-axis-tick text,
.dark .recharts-cartesian-axis-tick-label text, .dark .recharts-label-list text[fill="#0f172a"],
.dark .recharts-label, .dark .recharts-legend-item-text { fill: ${tinta}; }
.dark .recharts-legend-item-text { color: ${tinta} !important; }
.dark .recharts-default-tooltip { background-color: var(--popover) !important; border-color: var(--border) !important; color: var(--popover-foreground); }
.dark .recharts-tooltip-label { color: var(--popover-foreground) !important; }
.dark .recharts-tooltip-cursor { fill: rgb(255 255 255 / 6%); stroke: var(--border); }
.dark .recharts-active-dot circle, .dark .recharts-dot { stroke: var(--card); }
/* Mapas: teselas invertidas (calles claras sobre fondo oscuro), controles y globos con los colores del tema. */
.dark .leaflet-container { background: var(--background); }
.dark .leaflet-tile-pane { filter: invert(1) hue-rotate(180deg) brightness(0.95) contrast(0.9); }
.dark .leaflet-popup-content-wrapper, .dark .leaflet-popup-tip { background: var(--popover); color: var(--popover-foreground); }
.dark .leaflet-bar a, .dark .leaflet-control-layers { background: var(--card); color: var(--foreground); border-color: var(--border); }
.dark .leaflet-control-attribution { background: rgb(0 0 0 / 50%) !important; color: ${tinta}; }`;

const salida = `/* GENERADO por scripts/generar-tema-oscuro.mts — no editar a mano: npm run tema:oscuro
   Modo oscuro: aplica cuando <html> tiene la clase .dark (ver src/components/layout/tema.tsx). */

/* Variables fuera de capa y con :root.dark: el :root de globals.css tampoco va en capa y
   esto tiene que ganarle; las de la paleta (capa theme de Tailwind) pierden con cualquier
   regla sin capa. indicador-entorno.tsx usa html:root.dark para ganarle a esto en desarrollo. */
:root.dark {
  color-scheme: dark;
${lineasTokens.join("\n").replace(/^ {4}/gm, "  ")}
${lineasPaleta.join("\n").replace(/^ {4}/gm, "  ")}
}

/* Colores en style={{…}} pasados por colores() (src/lib/tema-color.ts). */
${lineasEstilo.join("\n")}

${ESTATICAS}

/* Clases: en la capa de utilidades, después de las de Tailwind y con :where(.dark), para
   empatar con la clase original y ganar por ir después (un hover: o dark: escrito a mano sigue mandando). */
@layer utilities {
${[...reglas.values()].map((r) => `  ${r}`).join("\n")}

  /* Campos de formulario: borde gris realzado, en claro y en oscuro (sección 6 del script). */
${reglasCampos.map((r) => `  ${r}`).join("\n")}
}
`;
writeFileSync(SALIDA, salida);
console.log(`tema-oscuro.css: ${lineasTokens.length} colores con nombre, ${lineasPaleta.length} tonos de paleta, ${reglas.size} clases, ${reglasCampos.length} de campos, ${lineasEstilo.length} variables de style.`);
if (omitidas.size) console.log("Variantes sin traducir (se quedan como en modo claro):", Object.fromEntries(omitidas));
