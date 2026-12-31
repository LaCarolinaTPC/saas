/**
 * Gestivo Ruta: un bus inventado para probar la guía de la calle sin salir.
 * Da una lectura por segundo con el temblor de un GPS; se puede sacar de la
 * ruta en un cruce de verdad y sigue el camino de regreso que diga la guía.
 * Pura.
 */
import { difAngular, indexarLinea, type LineaIndexada } from "../operativo/rutas-gps-reglas";
import type { Coord } from "../operativo/rutas-kml-reglas";
import { candidatos, longitudDe, puntoEnAvance, rumboEnAvance, tramoDeLinea } from "./avance-reglas";
import { velocidadEstudio } from "./estudio-reglas";
import type { EstadoGuia, GuiaLista } from "./guia-reglas";
import type { Lectura } from "./lectura-reglas";
import { callesCerca, finDe, lineaDe, permitido, type RedIndexada } from "./regreso-reglas";

export interface Simulacion {
  t: number;
  /** Sobre la ruta. */
  avanceM: number;
  /** Fuera de la ruta, o yendo hacia el cruce donde se sale. */
  camino: { linea: LineaIndexada; vaM: number; /** Cuál regreso sigue; null: el desvío. */ regreso: number | null } | null;
  /** Error del GPS en metros, al oriente y al norte. */
  error: [number, number];
  /** Hasta cuándo llegan lecturas malas. */
  debilHastaT: number;
  semilla: number;
}

const KPH_FUERA = 20;
/** Cuánto anda por la calle equivocada si nadie le dice cómo volver. */
const DESVIO_M = 250;
const BUSCAR_CRUCE_M = 3000;
const CERCA_RUTA_M = 30;

export const simulacionInicial = (t: number, avanceM = 0): Simulacion => ({ t, avanceM, camino: null, error: [0, 0], debilHastaT: 0, semilla: 7 });

/** El próximo cruce donde se puede tomar una calle que no es de la ruta, y por dónde se iría. */
export function buscarDesvio(idx: RedIndexada, ruta: LineaIndexada, desdeM: number): Coord[] | null {
  const { red, salen, prohibidos, obligados } = idx;
  const hastaM = Math.min(longitudDe(ruta) - 200, desdeM + BUSCAR_CRUCE_M);
  const siguen = (arco: number) => {
    const k = `${arco >> 1}|${finDe(red, arco)}`;
    const [no, solo] = [prohibidos.get(k), obligados.get(k)];
    return salen[finDe(red, arco)].filter((s) => s !== (arco ^ 1) && !no?.has(s >> 1) && (!solo || solo.has(s >> 1)));
  };
  const lejos = (l: LineaIndexada) => candidatos(ruta, puntoEnAvance(l, longitudDe(l)), CERCA_RUTA_M).length === 0;
  for (let m = desdeM + 40; m < hastaM; m += 20) {
    const p = puntoEnAvance(ruta, m);
    const r = rumboEnAvance(ruta, m);
    const c = callesCerca(idx, p, 12)[0];
    if (!c) continue;
    const arco = 2 * c.arista + (difAngular(c.rumbo, r) > 90 ? 1 : 0);
    if (!permitido(red, arco) || difAngular(arco & 1 ? (c.rumbo + 180) % 360 : c.rumbo, r) > 30) continue;
    for (const s of siguen(arco)) {
      const l = indexarLinea(lineaDe(red, arco));
      const parte = arco & 1 ? 1 - c.parte : c.parte;
      const camino = [...tramoDeLinea(ruta, desdeM, m), ...tramoDeLinea(l, longitudDe(l) * parte, longitudDe(l))];
      let fuera: Coord[] = [];
      let a: number | undefined = s;
      const vistos = new Set<number>();
      // Sigue derecho por la calle equivocada.
      while (a != null && !vistos.has(a) && longitudDe(indexarLinea(fuera)) < DESVIO_M) {
        vistos.add(a);
        const la = indexarLinea(lineaDe(red, a));
        fuera = [...fuera, ...la.coords.slice(fuera.length ? 1 : 0)];
        const fin = rumboEnAvance(la, longitudDe(la));
        const giro = (x: number) => difAngular(fin, rumboEnAvance(indexarLinea(lineaDe(red, x)), 0));
        a = siguen(a).sort((x, y) => giro(x) - giro(y))[0];
      }
      const lf = indexarLinea(fuera);
      if (longitudDe(lf) < 150) continue;
      // A los 60 m ya va por fuera, y no vuelve a caer en la ruta.
      const corto = indexarLinea(tramoDeLinea(lf, 0, 60));
      const largo = indexarLinea(tramoDeLinea(lf, 0, Math.min(DESVIO_M, longitudDe(lf))));
      if (lejos(corto) && lejos(largo)) return [...camino, ...largo.coords];
    }
  }
  return null;
}

/** Lleva el bus por el próximo cruce equivocado. null: no hay de dónde salirse. */
export function salirse(s: Simulacion, idx: RedIndexada, ruta: LineaIndexada): Simulacion | null {
  if (s.camino) return null;
  const camino = buscarDesvio(idx, ruta, s.avanceM);
  return camino ? { ...s, camino: { linea: indexarLinea(camino), vaM: 0, regreso: null } } : null;
}

/** La siguiente lectura, `ms` después. `e`: lo que la guía dijo con la anterior. */
export function simular(g: GuiaLista, previo: Simulacion, e: EstadoGuia, ms = 1000): { sim: Simulacion; lectura: Lectura } {
  const s: Simulacion = { ...previo, t: previo.t + ms };
  const azar = () => {
    s.semilla = (Math.imul(s.semilla, 1664525) + 1013904223) >>> 0;
    return s.semilla / 2 ** 32;
  };
  const normal = () => Math.sqrt(-2 * Math.log(1 - azar())) * Math.cos(2 * Math.PI * azar());

  // Cuando la guía da un regreso (o lo recalcula), lo toma.
  if (e.fase === "fuera" && e.regreso && s.camino?.regreso !== e.regreso.numero) {
    // Al llegar a la ruta sigue por ella; el camino puede terminar justo en la esquina.
    const [fin, vuelveM] = [e.regreso.linea[e.regreso.linea.length - 1], e.regreso.vuelveM];
    const c = candidatos(g.linea, fin, CERCA_RUTA_M).sort((a, b) => Math.abs(a.avanceM - vuelveM) - Math.abs(b.avanceM - vuelveM))[0];
    const sigue = c ? tramoDeLinea(g.linea, c.avanceM + 5, c.avanceM + 200) : [];
    s.camino = { linea: indexarLinea([...e.regreso.linea, ...sigue]), vaM: e.regreso.avanceM, regreso: e.regreso.numero };
  } else if (e.fase === "en_ruta" && s.camino?.regreso != null) {
    s.avanceM = e.avanceM;
    s.camino = null;
  }

  const linea = s.camino?.linea ?? g.linea;
  const va = s.camino?.vaM ?? s.avanceM;
  const largo = longitudDe(linea);
  const quiere = s.camino && e.fase === "fuera" ? KPH_FUERA : velocidadEstudio(g.paquete, e.avanceM);
  const m = Math.min(largo, va + (quiere / 3.6) * (ms / 1000));
  const kph = m >= largo ? 0 : quiere;
  if (s.camino) s.camino = { ...s.camino, vaM: m };
  else s.avanceM = m;

  // Error que cambia despacio, como el de un GPS: unos 8 m; con mala señal, unos 40.
  const debil = s.t < s.debilHastaT;
  s.error = [s.error[0] * 0.95 + normal() * 2.5, s.error[1] * 0.95 + normal() * 2.5];
  const [lon, lat] = puntoEnAvance(linea, m);
  const k = debil ? 5 : 1;
  const lectura: Lectura = {
    t: s.t,
    punto: [lon + (s.error[0] * k) / 109_300, lat + (s.error[1] * k) / 111_320],
    precisionM: debil ? 80 : 8,
    kph,
    rumbo: kph > 0 ? (rumboEnAvance(linea, m) + normal() * 5 + 360) % 360 : null,
  };
  return { sim: s, lectura };
}
