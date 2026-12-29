/**
 * Gestivo Ruta: red de calles para volver a la ruta sin internet. Se arma con
 * las vías de OpenStreetMap y viaja a la tableta en un archivo binario. Pura:
 * `armarRed` y `codificarRed` corren en Gestivo; `leerRed`, en la tableta.
 */
import { distanciaM, type Coord } from "../operativo/rutas-kml-reglas";

export interface ElementoRed {
  type: string;
  id: number;
  nodes?: number[];
  geometry?: { lat: number; lon: number }[];
  tags?: Record<string, string>;
  members?: { type: string; ref: number; role: string }[];
}

/** De la más a la menos conveniente para un bus. El orden va en el archivo: solo se agrega al final. */
export const CLASES_RED = ["principal", "secundaria", "terciaria", "local", "servicio"] as const;
export type ClaseRed = (typeof CLASES_RED)[number];

const CLASE_DE: Record<string, ClaseRed> = {
  motorway: "principal", trunk: "principal", primary: "principal", secondary: "secundaria", tertiary: "terciaria",
  unclassified: "local", residential: "local", living_street: "local", road: "local", service: "servicio", busway: "servicio",
};

export interface AristaRed {
  /** Índices en `nodos`. */
  desde: number;
  hasta: number;
  /** Se puede ir de `desde` a `hasta`. */
  ida: boolean;
  /** Se puede ir de `hasta` a `desde`. */
  vuelta: boolean;
  glorieta: boolean;
  clase: ClaseRed;
  largoM: number;
  nombre: string | null;
  /** Puntos entre los dos nodos, sin contarlos. */
  forma: Coord[];
}

/** Giro que no se puede hacer en `nodo`: venir por la arista `de` y salir por `a`. Con `solo`, `a` es la única salida. */
export interface ProhibicionRed {
  de: number;
  nodo: number;
  a: number;
  solo: boolean;
}

export interface RedCalles {
  nodos: Coord[];
  aristas: AristaRed[];
  prohibiciones: ProhibicionRed[];
}

const SERVICIO_NO = new Set(["driveway", "parking_aisle", "drive-through", "alley", "emergency_access"]);
const CERRADA = new Set(["no", "private", "customers", "delivery", "permit"]);

/** Un bus de la empresa puede volver por ahí. Los carriles de Transmetro (`busway`, `access=no`) no. */
export function viaSirve(t: Record<string, string>): boolean {
  if (!t.highway || t.highway === "busway") return false;
  if (CERRADA.has(t.access ?? "") || CERRADA.has(t.vehicle ?? "") || CERRADA.has(t.motor_vehicle ?? "") || t.bus === "no") return false;
  if (t.highway === "service" && SERVICIO_NO.has(t.service ?? "")) return false;
  return CLASE_DE[t.highway.replace(/_link$/, "")] != null;
}

function sentidos(t: Record<string, string>): { ida: boolean; vuelta: boolean; glorieta: boolean } {
  const glorieta = t.junction === "roundabout" || t.junction === "circular";
  const unico = t["oneway:bus"] ?? t["oneway:psv"] ?? t.oneway;
  if (unico === "-1") return { ida: false, vuelta: true, glorieta };
  const solo = unico === "yes" || unico === "1" || unico === "true" || ((glorieta || t.highway === "motorway") && unico !== "no");
  return { ida: true, vuelta: !solo, glorieta };
}

/**
 * Parte las vías en cada cruce. `usadas`: vías por donde va alguna ruta; esas
 * entran siempre. Solo queda la parte más grande de la red: una calle suelta
 * no lleva a ninguna parte.
 */
export function armarRed(elementos: ElementoRed[], usadas: Set<number> = new Set()): { red: RedCalles; prohibicionesSinUbicar: number } {
  const vias = elementos.filter(
    (e) => e.type === "way" && e.nodes && e.geometry && e.nodes.length > 1 && e.nodes.length === e.geometry.length && (viaSirve(e.tags ?? {}) || usadas.has(e.id))
  );
  const usos = new Map<number, number>();
  for (const v of vias) v.nodes!.forEach((n, i) => usos.set(n, (usos.get(n) ?? 0) + (i === 0 || i === v.nodes!.length - 1 ? 2 : 1)));

  type Cruda = AristaRed & { via: number };
  const crudas: Cruda[] = [];
  const coordDe = new Map<number, Coord>();
  for (const v of vias) {
    const t = v.tags ?? {};
    const pts = v.geometry!.map((g): Coord => [g.lon, g.lat]);
    const base = { ...sentidos(t), clase: CLASE_DE[(t.highway ?? "").replace(/_link$/, "")] ?? "servicio", nombre: t.name ?? t.ref ?? null, via: v.id };
    let ini = 0;
    let largoM = 0;
    for (let i = 1; i < pts.length; i++) {
      largoM += distanciaM(pts[i - 1], pts[i]);
      if ((usos.get(v.nodes![i]) ?? 0) < 2) continue;
      const [a, b] = [v.nodes![ini], v.nodes![i]];
      coordDe.set(a, pts[ini]);
      coordDe.set(b, pts[i]);
      if (largoM > 0) crudas.push({ ...base, desde: a, hasta: b, largoM, forma: pts.slice(ini + 1, i) });
      ini = i;
      largoM = 0;
    }
  }

  // La parte conectada más grande.
  const padre = new Map<number, number>();
  const raiz = (n: number): number => {
    let r = n;
    while (padre.get(r) !== undefined) r = padre.get(r)!;
    while (n !== r) {
      const s = padre.get(n)!;
      padre.set(n, r);
      n = s;
    }
    return r;
  };
  for (const a of crudas) {
    const [x, y] = [raiz(a.desde), raiz(a.hasta)];
    if (x !== y) padre.set(x, y);
  }
  const tamano = new Map<number, number>();
  for (const a of crudas) tamano.set(raiz(a.desde), (tamano.get(raiz(a.desde)) ?? 0) + 1);
  const mayor = [...tamano].sort((a, b) => b[1] - a[1])[0]?.[0];
  const quedan = crudas.filter((a) => raiz(a.desde) === mayor);

  const indice = new Map<number, number>();
  const nodos: Coord[] = [];
  const nodoDe = (n: number) => {
    let i = indice.get(n);
    if (i == null) {
      i = nodos.length;
      indice.set(n, i);
      nodos.push(coordDe.get(n)!);
    }
    return i;
  };
  const porViaYNodo = new Map<string, number[]>();
  const aristas = quedan.map(({ via, ...a }, i): AristaRed => {
    for (const n of new Set([a.desde, a.hasta])) {
      const k = `${via}|${n}`;
      porViaYNodo.set(k, [...(porViaYNodo.get(k) ?? []), i]);
    }
    return { ...a, desde: nodoDe(a.desde), hasta: nodoDe(a.hasta) };
  });

  const prohibiciones: ProhibicionRed[] = [];
  let prohibicionesSinUbicar = 0;
  for (const e of elementos) {
    const t = e.tags ?? {};
    const tipo = t["restriction:bus"] ?? t.restriction;
    if (e.type !== "relation" || !tipo || /\b(bus|psv)\b/.test(t.except ?? "")) continue;
    const de = e.members?.filter((m) => m.role === "from") ?? [];
    const a = e.members?.filter((m) => m.role === "to") ?? [];
    const via = e.members?.filter((m) => m.role === "via") ?? [];
    const solo = tipo.startsWith("only_");
    // Con una vía de por medio, o en la mitad de una vía, no se sabe cuál arista es.
    const [x, y] = via.length === 1 && via[0].type === "node" && de.length === 1 && a.length === 1 && (solo || tipo.startsWith("no_"))
      ? [porViaYNodo.get(`${de[0].ref}|${via[0].ref}`), porViaYNodo.get(`${a[0].ref}|${via[0].ref}`)]
      : [];
    if (x?.length === 1 && y?.length === 1) prohibiciones.push({ de: x[0], nodo: indice.get(via[0].ref)!, a: y[0], solo });
    else prohibicionesSinUbicar++;
  }
  return { red: { nodos, aristas, prohibiciones }, prohibicionesSinUbicar };
}

// ── Archivo ─────────────────────────────────────────────────────────────────
// Little-endian. Cabecera: «GRR1» y cuatro u32 (nodos, aristas, prohibiciones,
// bytes de nombres). Nodos: lon y lat, i32 en millonésimas. Aristas: desde u32,
// hasta u32, largo u32 en decímetros, nombre u16 (0: sin nombre), banderas u8,
// puntos u16 y por cada punto la diferencia con el nodo `desde`, 2 × i32.
// Prohibiciones: 3 × u32 y u8. Nombres: UTF-8 separados por salto de línea.

const MARCA = [0x47, 0x52, 0x52, 0x31];
const E6 = 1e6;

export function codificarRed(red: RedCalles): Uint8Array {
  const nombres = [...new Set(red.aristas.map((a) => a.nombre).filter((n): n is string => Boolean(n)).map((n) => n.replace(/\s+/g, " ")))].sort();
  if (nombres.length > 65_534) throw new Error("Demasiados nombres de calles para el formato.");
  const numero = new Map(nombres.map((n, i) => [n, i + 1]));
  const texto = new TextEncoder().encode(nombres.join("\n"));
  const largo = 20 + red.nodos.length * 8 + red.aristas.reduce((s, a) => s + 17 + a.forma.length * 8, 0) + red.prohibiciones.length * 13 + texto.length;
  const out = new Uint8Array(largo);
  const v = new DataView(out.buffer);
  out.set(MARCA);
  [red.nodos.length, red.aristas.length, red.prohibiciones.length, texto.length].forEach((n, i) => v.setUint32(4 + i * 4, n, true));
  let p = 20;
  const u32 = (n: number) => { v.setUint32(p, n, true); p += 4; };
  const i32 = (n: number) => { v.setInt32(p, n, true); p += 4; };
  const u16 = (n: number) => { v.setUint16(p, n, true); p += 2; };
  const u8 = (n: number) => { v.setUint8(p, n); p += 1; };
  const ent = red.nodos.map(([lon, lat]) => [Math.round(lon * E6), Math.round(lat * E6)]);
  for (const [x, y] of ent) { i32(x); i32(y); }
  for (const a of red.aristas) {
    if (a.forma.length > 65_535) throw new Error("Una calle tiene demasiados puntos para el formato.");
    u32(a.desde);
    u32(a.hasta);
    u32(Math.round(a.largoM * 10));
    u16(a.nombre ? numero.get(a.nombre.replace(/\s+/g, " "))! : 0);
    u8((a.ida ? 1 : 0) | (a.vuelta ? 2 : 0) | (a.glorieta ? 4 : 0) | (CLASES_RED.indexOf(a.clase) << 3));
    u16(a.forma.length);
    const [x0, y0] = ent[a.desde];
    for (const [lon, lat] of a.forma) { i32(Math.round(lon * E6) - x0); i32(Math.round(lat * E6) - y0); }
  }
  for (const r of red.prohibiciones) { u32(r.de); u32(r.nodo); u32(r.a); u8(r.solo ? 1 : 0); }
  out.set(texto, p);
  return out;
}

export function leerRed(b: Uint8Array): RedCalles {
  if (b.length < 20 || MARCA.some((x, i) => b[i] !== x)) throw new Error("El archivo no es una red de calles de Gestivo Ruta.");
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const [nNodos, nAristas, nProhibiciones, nTexto] = [4, 8, 12, 16].map((i) => v.getUint32(i, true));
  const nombres = new TextDecoder().decode(b.subarray(b.length - nTexto)).split("\n");
  let p = 20;
  const u32 = () => { p += 4; return v.getUint32(p - 4, true); };
  const i32 = () => { p += 4; return v.getInt32(p - 4, true); };
  const u16 = () => { p += 2; return v.getUint16(p - 2, true); };
  const u8 = () => { p += 1; return v.getUint8(p - 1); };
  const ent = Array.from({ length: nNodos }, () => [i32(), i32()]);
  const aristas = Array.from({ length: nAristas }, (): AristaRed => {
    const [desde, hasta, dm, nombre, f, n] = [u32(), u32(), u32(), u16(), u8(), u16()];
    const [x0, y0] = ent[desde];
    return {
      desde, hasta, ida: (f & 1) > 0, vuelta: (f & 2) > 0, glorieta: (f & 4) > 0, clase: CLASES_RED[f >> 3], largoM: dm / 10,
      nombre: nombre ? nombres[nombre - 1] : null,
      forma: Array.from({ length: n }, (): Coord => [(x0 + i32()) / E6, (y0 + i32()) / E6]),
    };
  });
  const prohibiciones = Array.from({ length: nProhibiciones }, (): ProhibicionRed => ({ de: u32(), nodo: u32(), a: u32(), solo: u8() === 1 }));
  if (p + nTexto !== b.length) throw new Error("La red de calles está incompleta: vuelva a bajarla.");
  return { nodos: ent.map(([x, y]) => [x / E6, y / E6]), aristas, prohibiciones };
}
