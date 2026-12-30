/**
 * Gestivo Ruta: la hoja de ruta, lo que hay que saber de la ruta en el orden
 * en que se encuentra. Sale del paquete publicado: dice lo mismo que la
 * tableta. Pura.
 */
import { indexarLinea } from "../operativo/rutas-gps-reglas";
import { ETIQUETA_ICONO } from "./avisos-reglas";
import { longitudDe } from "./avance-reglas";
import { textoDeGiro } from "./guia-reglas";
import type { PaqueteRuta } from "./paquete";
import { solDeFrenteHasta } from "./sol-reglas";
import { horaBogota, minutoDe, minutoEsperado } from "./tiempo-reglas";

export type TipoFila = "salida" | "reloj" | "giro" | "glorieta" | "peligro" | "aviso" | "arroyo" | "sol" | "llegada";
export const ETIQUETA_FILA: Record<TipoFila, string> = {
  salida: "Salida", reloj: "Marcación", giro: "Giro", glorieta: "Glorieta", peligro: "Peligro", aviso: "Aviso", arroyo: "Arroyo", sol: "Sol de frente", llegada: "Llegada",
};

export interface FilaHoja {
  /** El número en la lista y en los mapas. */
  n: number;
  tipo: TipoFila;
  avanceM: number;
  /** Minutos desde el despacho; null si GEMA no los trae. */
  minuto: number | null;
  texto: string;
  fotos: string[];
  /** Puede llevar hoja ampliada; el número más bajo va primero. null: no lleva. */
  prioridad: number | null;
}

export const HOJAS_POR_DEFECTO = 12;
const PASO_SOL_M = 100;
/** Dos tramos de sol separados por menos que esto son el mismo. */
const JUNTAR_SOL_M = 300;
const km = (m: number) => (m / 1000).toFixed(1).replace(".", ",");

/** Dónde le da el sol de frente si sale a esa hora y cumple los minutos de la planilla. */
export function tramosDeSol(p: PaqueteRuta, despachoT: number): { desdeM: number; hastaM: number }[] {
  const linea = indexarLinea(p.linea);
  const hora = horaBogota(despachoT);
  const out: { desdeM: number; hastaM: number }[] = [];
  for (let m = 0; m < longitudDe(linea); ) {
    const minuto = minutoEsperado(p.puntos, m, hora);
    if (minuto == null) break;
    const hasta = solDeFrenteHasta(linea, m, despachoT + minuto * 60_000);
    if (hasta == null) {
      m += PASO_SOL_M;
      continue;
    }
    const u = out[out.length - 1];
    if (u && m - u.hastaM < JUNTAR_SOL_M) u.hastaM = hasta;
    else out.push({ desdeM: m, hastaM: hasta });
    m = hasta + 1;
  }
  return out;
}

export function filasDeHoja(p: PaqueteRuta, despachoT: number): FilaHoja[] {
  const hora = horaBogota(despachoT);
  type SinNumero = Omit<FilaHoja, "n" | "minuto"> & { minuto?: number | null };
  const filas: SinNumero[] = [
    { tipo: "salida", avanceM: 0, minuto: 0, texto: p.salida.texto ?? "Inicio de la ruta", fotos: p.salida.fotos, prioridad: 0 },
    ...p.puntos.map((x): SinNumero => ({ tipo: "reloj", avanceM: x.avanceM, minuto: minutoDe(x, hora), texto: `${x.nombre} (${x.orden} de ${p.puntos.length})`, fotos: x.fotos, prioridad: 1 })),
    ...p.giros
      .filter((g) => g.dificil || g.maniobra === "glorieta" || g.maniobra === "retorno" || g.maniobra.endsWith("izquierda"))
      .map((g): SinNumero => ({
        tipo: g.maniobra === "glorieta" ? "glorieta" : "giro",
        avanceM: g.avanceM,
        texto: textoDeGiro(g, null) + (g.dificil ? " (difícil)" : ""),
        fotos: [],
        prioridad: g.dificil ? 3 : g.maniobra === "glorieta" ? 4 : 6,
      })),
    ...p.avisos
      .filter((a) => a.tipo === "peligro" || a.critico || a.soloConLluvia || a.icono === "arroyo" || a.fotos.length > 0)
      .map((a): SinNumero => {
        const tipo = a.soloConLluvia || a.icono === "arroyo" ? "arroyo" : a.tipo === "peligro" || a.critico ? "peligro" : "aviso";
        const donde = a.avanceFinM == null ? "" : `, hasta el km ${km(a.avanceFinM)}`;
        const que = a.icono === "otro" || a.texto.toLowerCase().includes(ETIQUETA_ICONO[a.icono].toLowerCase()) ? "" : `${ETIQUETA_ICONO[a.icono]}: `;
        return { tipo, avanceM: a.avanceM, texto: `${que}${a.texto}${donde}${a.soloConLluvia ? " (con lluvia)" : ""}`, fotos: a.fotos, prioridad: tipo === "peligro" ? 2 : tipo === "arroyo" ? 5 : 3 };
      }),
    ...tramosDeSol(p, despachoT).map((s): SinNumero => ({ tipo: "sol", avanceM: s.desdeM, texto: `Hasta el km ${km(s.hastaM)}: más distancia, menos velocidad`, fotos: [], prioridad: null })),
  ];
  // El último reloj suele estar en la llegada: no se repite.
  const ultimo = p.puntos[p.puntos.length - 1];
  if (!ultimo || p.longitudM - ultimo.avanceM > 200) filas.push({ tipo: "llegada", avanceM: p.longitudM, texto: "Fin de la ruta", fotos: [], prioridad: null });
  return filas
    .sort((a, b) => a.avanceM - b.avanceM)
    .map((f, i) => {
      const minuto = f.minuto !== undefined ? f.minuto : minutoEsperado(p.puntos, f.avanceM, hora);
      return { ...f, n: i + 1, minuto: minuto == null ? null : Math.round(minuto) };
    });
}

/** Las hojas ampliadas que salen marcadas: lo más importante, hasta doce. */
export function hojasPorDefecto(filas: FilaHoja[]): Set<number> {
  return new Set(
    filas
      .filter((f) => f.prioridad != null && f.prioridad <= 5)
      .sort((a, b) => a.prioridad! - b.prioridad! || b.fotos.length - a.fotos.length || a.avanceM - b.avanceM)
      .slice(0, HOJAS_POR_DEFECTO)
      .map((f) => f.n)
  );
}
