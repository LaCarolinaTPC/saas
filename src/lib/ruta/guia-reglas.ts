/**
 * Gestivo Ruta: el motor de la guía. Recibe el estado anterior y una lectura
 * del GPS, y devuelve el estado nuevo, qué mostrar y qué decir. Sin reloj
 * propio ni efectos: es el mismo código en la calle, en el modo estudio y en
 * la vista previa de Gestivo. Pura.
 */
import { DIF_RUMBO_MAX_GRADOS, VELOCIDAD_MIN_RUMBO_KPH, difAngular, indexarLinea, rumbo, type LineaIndexada } from "../operativo/rutas-gps-reglas";
import { distanciaM, type Coord } from "../operativo/rutas-kml-reglas";
import { candidatos, longitudDe, proyectarEnVentana, puntoEnAvance, rumboEnAvance } from "./avance-reglas";
import type { Maniobra } from "./giros-reglas";
import { usoDeLectura, type Lectura } from "./lectura-reglas";
import type { AvisoPaquete, GiroPaquete, PaqueteRuta, PuntoPaquete } from "./paquete";
import type { RedIndexada, Regreso } from "./regreso-reglas";
import { buscarRegreso } from "./regreso-reglas";
import { solDeFrenteHasta } from "./sol-reglas";
import { estadoDeTiempo, horaBogota, minutoDe, minutoEsperado, vozDeTiempo, type EstadoTiempo } from "./tiempo-reglas";

/** Quién habla primero cuando coinciden dos cosas. */
export const PRIORIDADES = ["fuera", "peligro", "marcacion", "giro", "exceso", "advertencia", "tiempo", "recomendacion"] as const;
export type Prioridad = (typeof PRIORIDADES)[number];

const PUNTO_ANTES_M = 300;
const GIRO_ANTES_M = 200;
const GIRO_YA_M = 50;
/** El primer anuncio de un giro no sale si ya casi toca el segundo. */
const GIRO_PRIMERO_MIN_M = 80;
const CRITICO_YA_M = 50;
/** Lo que dura en pantalla un aviso de un solo punto después de pasarlo. */
const AVISO_DESPUES_M = 20;
/** El velocímetro del GPS se equivoca en 2 o 3 km/h. */
const EXCESO_MARGEN_KPH = 3;
const TERMINA_A_M = 40;
/** Desde esta parte de la ruta, quedarse quieto o entrar al patio también es terminar. */
const TERMINA_PARTE = 0.97;
const TERMINA_QUIETO_MS = 120_000;
/** Lecturas seguidas sobre la ruta para decir que volvió. */
const LECTURAS_VOLVER = 2;
/** Se aparta del camino de regreso: hay que buscar otro. */
const REGRESO_LEJOS_M = 40;
/** Más rápido que esto, y sumándole el error normal, la lectura es un salto. */
const SALTO_MS = 40;
const SALTO_ERROR_M = 40;
/** Apenas por fuera y en el sentido de la ruta suele ser error del GPS: se espera más. */
const CASI_VECES = 1.7;
const LECTURAS_CASI = 8;
const SIN_SENAL_MS = 5000;
const SIN_SENAL_MAX_MS = 300_000;
const SIN_SENAL_MPS = 10;
/** Hacia atrás se busca hasta aquí antes de decir que se salió. */
const REUBICAR_ATRAS_M = 600;
/** Sin rumbo del GPS, se calcula con lo que anduvo en estos metros. */
const ANCLA_M = 20;
const ANCLA_MS = 8000;
/** Lo que puede saltarse de la ruta al volver, además de lo que anduvo. */
const SALTO_MAX_M = 6000;

export interface OpcionesGuia {
  modo: "calle" | "estudio";
  /** Respuesta a «¿Está lloviendo?». */
  llueve: boolean;
  /** Hora de la cartulina; null: cuenta desde que arranca. */
  despachoT: number | null;
  /** Sin red de calles, fuera de la ruta solo dice hacia dónde queda. */
  red: RedIndexada | null;
}

interface Evento {
  clave: string;
  prioridad: Prioridad;
  /** Entre estos avances se puede decir. */
  desdeM: number;
  hastaM: number;
  decir: (avanceM: number) => Voz;
}

export interface Voz {
  /** Lo que lee la voz, o lo que dice la grabación en pantalla. */
  texto: string;
  /** Grabación (id del medio); si no, se lee el texto. */
  audio: string | null;
  audioSeg?: number | null;
}

export interface GuiaLista {
  paquete: PaqueteRuta;
  opciones: OpcionesGuia;
  linea: LineaIndexada;
  avisos: AvisoPaquete[];
  /** En orden de `desdeM`. */
  eventos: Evento[];
}

export interface PasoPunto {
  orden: number;
  /** Quedó atrás en un desvío. */
  saltado: boolean;
  t: number;
  /** Minutos tarde (positivo) o adelantado; null si no hay con qué comparar. */
  difMin: number | null;
}

export interface EstadoGuia {
  fase: "buscando" | "en_ruta" | "fuera" | "terminada";
  avanceM: number;
  /** Dónde se dibuja el bus: sobre la ruta si va en ella. */
  posicion: Coord | null;
  rumbo: number | null;
  kph: number | null;
  t: number;
  gpsDebil: boolean;
  malasDesde: number | null;
  /** Lecturas seguidas por fuera, o por dentro si está fuera. */
  racha: number;
  /** Lo que anduvo desde la última lectura sobre la ruta. */
  andadoM: number;
  ultimoPunto: Coord | null;
  /** La anterior fue un salto y no se usó: si la siguiente coincide, era verdad. */
  salto: boolean;
  /** Para calcular el rumbo cuando el GPS no lo da. */
  ancla: { punto: Coord; t: number; rumbo: number | null; kph: number | null } | null;
  quietoDesde: number | null;
  despachoT: number | null;
  dichos: ReadonlySet<string>;
  /** Hasta cuándo sigue hablando la voz. */
  vozHastaT: number;
  /** Cosas por decir que no salen de la lista de eventos. */
  cola: { clave: string; prioridad: Prioridad; texto: string; hastaT: number }[];
  pasados: PasoPunto[];
  salidas: { avanceM: number; t: number; vuelveM: number | null }[];
  regreso: (Regreso & { avanceM: number; numero: number }) | null;
  tiempoDicho: { orden: number; difMin: number } | null;
  /** Tramo de sol que ya se avisó. */
  sol: { desdeM: number; hastaM: number } | null;
}

export interface Franja {
  tipo: "fuera" | "peligro" | "marcacion" | "advertencia" | "recomendacion" | "info";
  texto: string;
}

export interface Pantalla {
  franja: Franja | null;
  /** Otros avisos activos a la vez. */
  otros: string[];
  giro: { maniobra: Maniobra; calle: string | null; faltaM: number } | null;
  limiteKph: number | null;
  excede: boolean;
  proximo: { punto: PuntoPaquete; faltaM: number; minuto: number | null } | null;
  tiempo: { difMin: number; estado: EstadoTiempo } | null;
  fotos: string[];
  /** Fuera de la ruta y sin camino: hacia dónde queda. */
  hacia: { rumbo: number; distanciaM: number } | null;
}

export interface PasoGuia {
  estado: EstadoGuia;
  pantalla: Pantalla;
  /** Lo que hay que decir ahora; el que llama no lo encima. */
  voz: (Voz & { prioridad: Prioridad; clave: string }) | null;
  /** Modo estudio: detenerse aquí para mirar la foto o el reloj. */
  pausa: boolean;
}

const MANIOBRA_VOZ: Record<Maniobra, string> = {
  izquierda: "gire a la izquierda",
  derecha: "gire a la derecha",
  leve_izquierda: "siga levemente a la izquierda",
  leve_derecha: "siga levemente a la derecha",
  retorno: "haga el retorno",
  glorieta: "tome la glorieta",
};

const redondoM = (m: number) => (m >= 100 ? Math.round(m / 50) * 50 : Math.max(10, Math.round(m / 10) * 10));
const mayuscula = (s: string) => s[0].toUpperCase() + s.slice(1);

export function textoDeGiro(g: { maniobra: Maniobra; calle: string | null }, faltaM: number | null): string {
  const que = MANIOBRA_VOZ[g.maniobra] + (g.calle ? ` por ${g.calle}` : "");
  if (faltaM == null) return mayuscula(que);
  const cuanto = faltaM >= 975 ? `${(faltaM / 1000).toFixed(1).replace(".", ",").replace(",0", "")} km` : `${redondoM(faltaM)} metros`;
  return `En ${cuanto}, ${que}`;
}

const prioridadDeAviso = (a: AvisoPaquete): Prioridad => (a.tipo === "peligro" || a.critico || a.soloConLluvia ? "peligro" : a.tipo);
const finDeAviso = (a: AvisoPaquete) => a.avanceFinM ?? a.avanceM + AVISO_DESPUES_M;

function eventosDe(p: PaqueteRuta, avisos: AvisoPaquete[]): Evento[] {
  const out: Evento[] = [];
  const voz = (texto: string): Voz => ({ texto, audio: null });
  p.giros.forEach((g: GiroPaquete, i) => {
    // Si hay otro giro pegado antes, primero se hace ese.
    const libre = i > 0 ? p.giros[i - 1].avanceM + 5 : 0;
    const primero = Math.max(g.avanceM - GIRO_ANTES_M, libre);
    if (primero < g.avanceM - GIRO_PRIMERO_MIN_M) {
      out.push({ clave: `giro|${i}|1`, prioridad: "giro", desdeM: primero, hastaM: g.avanceM - GIRO_PRIMERO_MIN_M, decir: (m) => voz(textoDeGiro(g, g.avanceM - m)) });
    }
    out.push({ clave: `giro|${i}|2`, prioridad: "giro", desdeM: Math.max(g.avanceM - GIRO_YA_M, libre), hastaM: g.avanceM, decir: () => voz(textoDeGiro(g, null)) });
  });
  for (const x of p.puntos) {
    out.push({
      clave: `punto|${x.orden}`, prioridad: "marcacion", desdeM: x.avanceM - PUNTO_ANTES_M, hastaM: x.avanceM,
      decir: () => voz(`Más adelante se marca la cartulina: ${x.nombre}`),
    });
  }
  avisos.forEach((a, i) => {
    if (!a.voz && !a.vozAudio) return;
    const prioridad = prioridadDeAviso(a);
    const decir = (): Voz => ({ texto: a.voz ?? a.texto, audio: a.vozAudio, audioSeg: a.vozAudioSeg });
    const fin = finDeAviso(a);
    const segunda = a.critico && a.metrosAntes > CRITICO_YA_M + 30;
    // En un tramo la primera vez no se dice cuando ya toca repetir.
    const hasta = segunda ? a.avanceM - CRITICO_YA_M - 1 : a.repetirCadaM ? Math.min(fin, a.avanceM + a.repetirCadaM - 1) : fin;
    out.push({ clave: `aviso|${i}|0`, prioridad, desdeM: a.avanceM - a.metrosAntes, hastaM: hasta, decir });
    if (segunda) out.push({ clave: `aviso|${i}|ya`, prioridad, desdeM: a.avanceM - CRITICO_YA_M, hastaM: a.avanceM + AVISO_DESPUES_M, decir });
    if (a.avanceFinM != null && a.repetirCadaM) {
      for (let k = 1, m = a.avanceM + a.repetirCadaM; m < a.avanceFinM; k++, m += a.repetirCadaM) {
        out.push({ clave: `aviso|${i}|${k}`, prioridad, desdeM: m, hastaM: Math.min(a.avanceFinM, m + a.repetirCadaM - 1), decir });
      }
    }
  });
  return out.sort((a, b) => a.desdeM - b.desdeM);
}

export function prepararGuia(paquete: PaqueteRuta, opciones: OpcionesGuia): GuiaLista {
  // En estudio se repasan también los arroyos.
  const avisos = paquete.avisos.filter((a) => !a.soloConLluvia || opciones.llueve || opciones.modo === "estudio");
  return { paquete, opciones, linea: indexarLinea(paquete.linea), avisos, eventos: eventosDe(paquete, avisos) };
}

/** `avanceM`: para arrancar en otro sitio (la app se cerró en la mitad, o saltar en la vista previa). */
export function estadoInicial(g: GuiaLista, avanceM: number | null = null): EstadoGuia {
  const dichos = new Set<string>();
  // Lo de antes de ese sitio no se dice.
  if (avanceM != null) for (const e of g.eventos) if (e.hastaM < avanceM) dichos.add(e.clave);
  return {
    fase: avanceM == null ? "buscando" : "en_ruta", avanceM: avanceM ?? 0, posicion: avanceM == null ? null : puntoEnAvance(g.linea, avanceM),
    rumbo: avanceM == null ? null : rumboEnAvance(g.linea, avanceM), kph: null, t: 0, gpsDebil: false, malasDesde: null, racha: 0, andadoM: 0,
    ultimoPunto: null, salto: false, ancla: null, quietoDesde: null, despachoT: g.opciones.despachoT, dichos, vozHastaT: 0, cola: [],
    pasados: avanceM == null ? [] : g.paquete.puntos.filter((p) => p.avanceM + p.radioM < avanceM).map((p) => ({ orden: p.orden, saltado: false, t: 0, difMin: null })),
    salidas: [], regreso: null, tiempoDicho: null, sol: null,
  };
}

/** El recorrido en texto, para guardarlo por si la app se cierra. */
export const guardarEstado = (e: EstadoGuia): string => JSON.stringify({ ...e, dichos: [...e.dichos], cola: [], vozHastaT: 0 });
export function leerEstado(texto: string): EstadoGuia {
  const e = JSON.parse(texto) as EstadoGuia & { dichos: string[] };
  return { ...e, dichos: new Set(e.dichos) };
}

const segundosDeVoz = (v: Voz) => (v.audio ? v.audioSeg ?? 5 : v.texto.length / 14) + 0.6;

/** Límite de velocidad en ese avance. */
export function limiteEn(p: PaqueteRuta, avanceM: number): PaqueteRuta["limites"][number] | null {
  return p.limites.find((l) => avanceM >= l.desdeM && avanceM < l.hastaM) ?? null;
}

/** Minutos tarde o adelantado en ese momento; null si no se puede comparar. */
function diferencia(g: GuiaLista, e: EstadoGuia): number | null {
  if (g.opciones.modo !== "calle" || e.despachoT == null) return null;
  const esperado = minutoEsperado(g.paquete.puntos, e.avanceM, horaBogota(e.despachoT));
  return esperado == null ? null : Math.round((e.t - e.despachoT) / 60_000 - esperado);
}

/** La lectura con rumbo y velocidad calculados, si el GPS no los da. Muta `n`. */
function completar(n: EstadoGuia, l: Lectura): Lectura {
  if (l.rumbo != null || (l.kph != null && l.kph < VELOCIDAD_MIN_RUMBO_KPH)) {
    n.ancla = null;
    return l;
  }
  const a = n.ancla;
  if (!a) {
    n.ancla = { punto: l.punto, t: l.t, rumbo: null, kph: null };
    return l;
  }
  const d = distanciaM(a.punto, l.punto);
  const kph = (d / Math.max(1, l.t - a.t)) * 3600;
  if (d >= ANCLA_M) n.ancla = { punto: l.punto, t: l.t, rumbo: rumbo(a.punto, l.punto), kph };
  else if (l.t - a.t > ANCLA_MS) n.ancla = { punto: l.punto, t: l.t, rumbo: null, kph };
  return { ...l, rumbo: n.ancla!.rumbo, kph: l.kph ?? n.ancla!.kph };
}

/**
 * Dónde va el bus. Muta `n`, que es una copia. Devuelve de dónde a dónde pasó
 * sobre la ruta y si fue volviendo de un desvío.
 */
function ubicar(g: GuiaLista, n: EstadoGuia, l: Lectura, debil: boolean, sinMs: number): { desdeM: number; volvio: boolean } {
  const { linea, paquete } = g;
  const { toleranciaM, lecturasFuera } = paquete.motor;
  const quieto = { desdeM: n.avanceM, volvio: false };
  const paso = n.ultimoPunto ? distanciaM(n.ultimoPunto, l.punto) : 0;
  // Tras un rato sin señal, lo que pudo andar aunque en línea recta quede cerca.
  if (sinMs > SIN_SENAL_MS) n.andadoM += (Math.min(sinMs, SIN_SENAL_MAX_MS) / 1000) * SIN_SENAL_MPS;
  n.ultimoPunto = l.punto;
  n.andadoM += paso;
  const conRumbo = l.rumbo != null && (l.kph ?? 0) >= VELOCIDAD_MIN_RUMBO_KPH;
  const vaBien = (m: number) => !conRumbo || difAngular(l.rumbo!, rumboEnAvance(linea, m)) <= DIF_RUMBO_MAX_GRADOS;
  const poner = (m: number) => {
    n.avanceM = m;
    n.posicion = puntoEnAvance(linea, m);
    n.rumbo = rumboEnAvance(linea, m);
    n.andadoM = 0;
    n.racha = 0;
  };

  if (n.fase === "buscando") {
    n.posicion = l.punto;
    n.rumbo = l.rumbo;
    if (debil) return quieto;
    // Salen y llegan al mismo sitio: vale la primera pasada en el sentido del bus.
    // Al final no se arranca: es el bus que apenas va saliendo del patio.
    const c = candidatos(linea, l.punto, toleranciaM).find((x) => vaBien(x.avanceM) && x.avanceM < TERMINA_PARTE * longitudDe(linea));
    if (!c) return quieto;
    poner(c.avanceM);
    n.fase = "en_ruta";
    // Lo que quedó antes de donde arrancó no es un desvío.
    n.pasados = paquete.puntos.filter((p) => p.avanceM + p.radioM < c.avanceM).map((p) => ({ orden: p.orden, saltado: true, t: l.t, difMin: null }));
    return { desdeM: c.avanceM, volvio: false };
  }

  if (n.fase === "en_ruta") {
    // Quieto en un trancón: el temblor del GPS no lo adelanta.
    if (l.kph != null && l.kph < 3 && n.posicion && distanciaM(n.posicion, l.punto) <= toleranciaM) {
      n.andadoM = 0;
      n.racha = 0;
      return quieto;
    }
    const en = (adelanteM: number) => proyectarEnVentana(linea, l.punto, n.avanceM, { adelanteM, rumbo: l.rumbo, velocidadKph: l.kph });
    const sirve = (p: ReturnType<typeof en>) => p != null && p.sentidoOk !== false && p.distanciaM <= (debil ? 4 * toleranciaM : toleranciaM);
    // Hasta donde pudo llegar; más lejos solo si varias no sirven, para que una
    // vuelta corta por la misma calle no lo haga saltar.
    let p = en(60 + 1.5 * n.andadoM);
    if (!sirve(p) && (debil || n.racha >= lecturasFuera - 1)) p = en(500 + 1.5 * n.andadoM);
    if (sirve(p)) {
      const desdeM = n.avanceM;
      // El bus no retrocede: hacia atrás es el temblor del GPS.
      poner(Math.max(n.avanceM, p!.avanceM));
      return { desdeM, volvio: false };
    }
    if (debil) return quieto;
    n.racha++;
    const casi = p?.sentidoOk === true && p.distanciaM <= CASI_VECES * toleranciaM;
    if (n.racha < (casi ? LECTURAS_CASI : lecturasFuera)) return quieto;
    // Va por la ruta, pero la guía lo tenía más adelante: se corrige sin decir que se salió.
    const aqui = conRumbo
      ? candidatos(linea, l.punto, toleranciaM)
          .filter((x) => vaBien(x.avanceM) && x.avanceM >= n.avanceM - REUBICAR_ATRAS_M && x.avanceM <= n.avanceM)
          .at(-1)
      : undefined;
    if (aqui) {
      poner(aqui.avanceM);
      return { desdeM: aqui.avanceM, volvio: false };
    }
    n.salidas = [...n.salidas, { avanceM: n.avanceM, t: l.t, vuelveM: null }];
    n.fase = "fuera";
    n.racha = 0;
  }

  // Fuera de la ruta.
  n.posicion = l.punto;
  if (l.rumbo != null) n.rumbo = l.rumbo;
  if (debil) return quieto;
  const salida = n.salidas[n.salidas.length - 1];
  // Con el bus quieto o cruzando la ruta no ha vuelto: tiene que ir en su sentido.
  const c = conRumbo
    ? candidatos(linea, l.punto, toleranciaM)
        .filter((x) => vaBien(x.avanceM) && x.avanceM >= salida.avanceM - 300 && x.avanceM <= salida.avanceM + SALTO_MAX_M + 1.5 * n.andadoM)
        .sort((a, b) => Math.abs(a.avanceM - salida.avanceM) - Math.abs(b.avanceM - salida.avanceM))[0]
    : undefined;
  n.racha = c ? n.racha + 1 : 0;
  if (!c || n.racha < LECTURAS_VOLVER) return quieto;
  poner(c.avanceM);
  n.fase = "en_ruta";
  n.regreso = null;
  n.salidas = [...n.salidas.slice(0, -1), { ...salida, vuelveM: c.avanceM }];
  return { desdeM: salida.avanceM, volvio: true };
}

/** Anota un reloj como pasado (o que quedó atrás) y con cuánto de diferencia. */
function pasarPunto(g: GuiaLista, n: EstadoGuia, p: PuntoPaquete, t: number, saltado: boolean): { minuto: number | null; difMin: number | null } {
  const prog = minutoDe(p, n.despachoT == null ? null : horaBogota(n.despachoT));
  const minuto = n.despachoT == null ? null : Math.floor((t - n.despachoT) / 60_000);
  const difMin = g.opciones.modo === "calle" && !saltado && prog != null && minuto != null ? minuto - prog : null;
  n.pasados = [...n.pasados, { orden: p.orden, saltado, t, difMin }];
  return { minuto, difMin };
}

function seguirRegreso(g: GuiaLista, n: EstadoGuia, l: Lectura): void {
  const salidaM = n.salidas[n.salidas.length - 1].avanceM;
  if (n.regreso) {
    const camino = indexarLinea(n.regreso.linea);
    const p = proyectarEnVentana(camino, l.punto, n.regreso.avanceM, { atrasM: 30, adelanteM: 300 });
    if (p && p.distanciaM <= REGRESO_LEJOS_M) {
      n.regreso = { ...n.regreso, avanceM: Math.max(n.regreso.avanceM, p.avanceM) };
      return;
    }
  }
  if (!g.opciones.red) return;
  const conRumbo = l.rumbo != null && (l.kph ?? 0) >= VELOCIDAD_MIN_RUMBO_KPH;
  const r = buscarRegreso(g.opciones.red, g.linea, l.punto, conRumbo ? l.rumbo : null, salidaM);
  n.regreso = r ? { ...r, avanceM: 0, numero: (n.regreso?.numero ?? 0) + 1 } : null;
}

export function avanzar(g: GuiaLista, previo: EstadoGuia, l: Lectura, ritmo = 1): PasoGuia {
  const { paquete, opciones, linea } = g;
  const igual = (estado: EstadoGuia): PasoGuia => ({ estado, pantalla: pantallaDe(g, estado), voz: null, pausa: false });
  // Repetida o que llegó tarde. Si la hora se devolvió mucho es que se corrigió el reloj.
  if (previo.fase === "terminada" || (l.t <= previo.t && previo.t - l.t < 60_000)) return igual(previo);
  const n: EstadoGuia = { ...previo, t: l.t };
  const { uso, malasDesde } = usoDeLectura(previo.malasDesde, l, paquete.motor.umbralGpsM);
  n.malasDesde = malasDesde;
  n.gpsDebil = uso !== "buena";
  if (uso === "ignorar") return igual(n);
  // Una sola lectura lejísimos no mueve el bus; dos seguidas sí.
  const pudoM = SALTO_ERROR_M + (SALTO_MS * Math.max(0, l.t - previo.t)) / 1000;
  n.salto = opciones.modo === "calle" && !previo.salto && previo.ultimoPunto != null && distanciaM(previo.ultimoPunto, l.punto) > pudoM;
  if (n.salto) return igual(n);
  n.kph = l.kph;
  if (uso === "buena") l = completar(n, l);
  n.quietoDesde = (l.kph ?? 99) < 3 ? previo.quietoDesde ?? l.t : null;

  const faseAntes = n.fase;
  const { desdeM, volvio } = ubicar(g, n, l, uso === "debil", previo.t ? l.t - previo.t : 0);
  const calle = opciones.modo === "calle";
  let pausa = false;
  let cola = n.cola.filter((c) => c.hastaT >= l.t);
  const encolar = (clave: string, prioridad: Prioridad, texto: string, seg: number) => {
    cola = [...cola, { clave, prioridad, texto, hastaT: l.t + seg * 1000 }];
  };

  if (n.fase === "en_ruta") {
    // Sin hora de cartulina, el reloj arranca cuando el bus sale. En estudio no hay hora real.
    if (calle && n.despachoT == null && faseAntes === "en_ruta" && n.avanceM > desdeM + 1) n.despachoT = previo.t || l.t;

    // Relojes que quedaron atrás en esta lectura.
    const ya = new Set(n.pasados.map((p) => p.orden));
    for (const p of paquete.puntos) {
      if (ya.has(p.orden) || n.avanceM < p.avanceM - p.radioM) continue;
      const saltado = volvio && n.avanceM > p.avanceM + p.radioM;
      const { minuto, difMin } = pasarPunto(g, n, p, l.t, saltado);
      if (saltado) encolar(`atras|${p.orden}`, "marcacion", `Quedó atrás la marcación de ${p.nombre}`, 30);
      else if (difMin != null && paquete.tiempo.aviso !== "apagado") {
        const como = difMin === 0 ? "a tiempo" : `${Math.abs(difMin)} ${difMin > 0 ? "tarde" : "adelantado"}`;
        encolar(`paso|${p.orden}`, "tiempo", `${p.nombre}, minuto ${minuto}: ${como}`, 30);
      }
      if (!calle && !saltado) pausa = true;
    }
    if (volvio) encolar(`volvio|${n.salidas.length}`, "fuera", "Ya está en la ruta", 15);
    if (!calle) pausa ||= g.avisos.some((a) => a.fotos.length > 0 && a.avanceM > desdeM && a.avanceM <= n.avanceM);

    const largo = longitudDe(linea);
    if (n.avanceM >= largo - TERMINA_A_M) n.fase = "terminada";
  } else if (n.fase === "fuera") {
    if (faseAntes !== "fuera") {
      cola = [];
      encolar(`fuera|${n.salidas.length}`, "fuera", "Se salió de la ruta. Siga con calma, sin reversa", 20);
    }
    if (uso === "buena") seguirRegreso(g, n, l);
  }
  // Casi al final: se quedó quieto, o entró al patio y dejó el trazado.
  if (n.avanceM >= TERMINA_PARTE * longitudDe(linea)) {
    if (n.fase === "fuera" || (n.quietoDesde != null && l.t - n.quietoDesde >= TERMINA_QUIETO_MS)) n.fase = "terminada";
  }
  if (n.fase === "terminada") {
    // El último reloj queda en el terminal, a veces unos metros después de donde para el bus.
    for (const p of paquete.puntos) if (!n.pasados.some((x) => x.orden === p.orden)) pasarPunto(g, n, p, l.t, false);
    n.cola = [];
    n.regreso = null;
    n.vozHastaT = l.t;
    return { estado: n, pantalla: pantallaDe(g, n), voz: { texto: "Terminó la ruta", audio: null, prioridad: "fuera", clave: "fin" }, pausa };
  }

  // ── Qué se puede decir ahora ──
  type Opcion = { clave: string; prioridad: Prioridad; voz: Voz; alDecir?: () => void };
  const opcionesVoz: Opcion[] = cola.map((c) => ({ clave: c.clave, prioridad: c.prioridad, voz: { texto: c.texto, audio: null } }));
  const limite = limiteEn(paquete, n.avanceM);
  if (n.fase === "en_ruta") {
    for (const e of g.eventos) {
      if (e.desdeM > n.avanceM) break;
      if (e.hastaM >= n.avanceM && !n.dichos.has(e.clave)) opcionesVoz.push({ clave: e.clave, prioridad: e.prioridad, voz: e.decir(n.avanceM) });
    }
    if (calle && limite && l.kph != null && l.kph > limite.kph + EXCESO_MARGEN_KPH) {
      const clave = `exceso|${limite.desdeM}`;
      if (!n.dichos.has(clave)) opcionesVoz.push({ clave, prioridad: "exceso", voz: { texto: `El límite aquí es ${limite.kph}`, audio: null } });
    }
    // Sol de frente, aquí o después del próximo giro.
    if (calle && paquete.sol.aviso && !opciones.llueve) {
      const giro = paquete.giros.find((x) => x.avanceM > n.avanceM && x.avanceM - n.avanceM <= GIRO_ANTES_M);
      for (const [m, texto] of [[n.avanceM, "Sol de frente: más distancia, menos velocidad"], ...(giro ? [[giro.avanceM + 20, "Al girar, sol de frente"]] : [])] as [number, string][]) {
        if (n.sol && m <= n.sol.hastaM) continue;
        const hastaM = solDeFrenteHasta(linea, m, l.t);
        if (hastaM == null) continue;
        opcionesVoz.push({ clave: `sol|${Math.round(m)}`, prioridad: "advertencia", voz: { texto, audio: null }, alDecir: () => (n.sol = { desdeM: n.avanceM, hastaM }) });
        break;
      }
    }
    // Tarde o adelantado: una vez por tramo entre relojes, y otra si crece 3 minutos.
    const dif = diferencia(g, n);
    const prox = paquete.puntos.find((p) => !n.pasados.some((x) => x.orden === p.orden));
    if (dif != null && prox) {
      const d = n.tiempoDicho;
      const toca = !d || d.orden !== prox.orden || (Math.sign(d.difMin) === Math.sign(dif) ? Math.abs(dif) - Math.abs(d.difMin) >= 3 : true);
      const delicado = (limite != null && (l.kph ?? 0) >= limite.kph) || avisosActivos(g, n.avanceM).some((a) => a.icono === "colegio" || prioridadDeAviso(a) === "peligro");
      const texto = toca && !(dif > 0 && delicado) ? vozDeTiempo(dif, prox.nombre, paquete.tiempo) : null;
      if (texto) opcionesVoz.push({ clave: `tiempo|${prox.orden}|${dif}`, prioridad: "tiempo", voz: { texto, audio: null }, alDecir: () => (n.tiempoDicho = { orden: prox.orden, difMin: dif }) });
    }
  } else if (n.fase === "fuera" && n.regreso) {
    const r = n.regreso;
    r.giros.forEach((x, i) => {
      const falta = x.avanceM - r.avanceM;
      const k = `regreso|${n.salidas.length}|${r.numero}|${i}`;
      if (falta < 0 || falta > 150) return;
      const clave = falta <= GIRO_YA_M ? `${k}|ya` : `${k}|antes`;
      if (!n.dichos.has(clave)) opcionesVoz.push({ clave, prioridad: "fuera", voz: { texto: textoDeGiro(x, falta <= GIRO_YA_M ? null : falta), audio: null } });
    });
  }

  let voz: PasoGuia["voz"] = null;
  if (l.t >= n.vozHastaT && opcionesVoz.length) {
    const o = opcionesVoz.reduce((a, b) => (PRIORIDADES.indexOf(b.prioridad) < PRIORIDADES.indexOf(a.prioridad) ? b : a));
    o.alDecir?.();
    cola = cola.filter((c) => c.clave !== o.clave);
    n.dichos = new Set(n.dichos).add(o.clave);
    n.vozHastaT = l.t + segundosDeVoz(o.voz) * 1000 * ritmo;
    voz = { ...o.voz, prioridad: o.prioridad, clave: o.clave };
  }
  n.cola = cola;
  return { estado: n, pantalla: pantallaDe(g, n), voz, pausa };
}

function avisosActivos(g: GuiaLista, avanceM: number): AvisoPaquete[] {
  return g.avisos.filter((a) => avanceM >= a.avanceM - a.metrosAntes && avanceM <= finDeAviso(a));
}

const ORDEN_FRANJA: Franja["tipo"][] = ["fuera", "peligro", "marcacion", "advertencia", "recomendacion", "info"];

export function pantallaDe(g: GuiaLista, e: EstadoGuia): Pantalla {
  const p = g.paquete;
  const nada: Pantalla = { franja: null, otros: [], giro: null, limiteKph: null, excede: false, proximo: null, tiempo: null, fotos: [], hacia: null };
  if (e.fase === "terminada") return { ...nada, franja: { tipo: "info", texto: "Terminó la ruta" } };
  if (e.fase === "buscando") {
    if (!e.posicion) return { ...nada, franja: { tipo: "info", texto: "Buscando su ubicación" } };
    const d = distanciaM(e.posicion, g.linea.coords[0]);
    return { ...nada, fotos: p.salida.fotos, franja: { tipo: "info", texto: `Vaya a la salida: está a ${d >= 1000 ? `${(d / 1000).toFixed(1).replace(".", ",")} km` : `${redondoM(d)} m`}` } };
  }
  const punto = p.puntos.find((x) => !e.pasados.some((y) => y.orden === x.orden)) ?? null;
  const hora = e.despachoT == null ? null : horaBogota(e.despachoT);
  const proximo = punto ? { punto, faltaM: Math.max(0, punto.avanceM - e.avanceM), minuto: minutoDe(punto, hora) } : null;
  const dif = punto ? diferencia(g, e) : null;
  const tiempo = dif == null ? null : { difMin: dif, estado: estadoDeTiempo(dif, p.tiempo.margenMin) };

  if (e.fase === "fuera") {
    const r = e.regreso;
    const giro = r?.giros.find((x) => x.avanceM >= r.avanceM) ?? null;
    const salidaM = e.salidas[e.salidas.length - 1].avanceM;
    const alli = puntoEnAvance(g.linea, salidaM);
    return {
      ...nada, proximo, tiempo,
      franja: { tipo: "fuera", texto: r ? "Fuera de la ruta: vuelva por aquí" : "Fuera de la ruta" },
      giro: giro ? { maniobra: giro.maniobra, calle: giro.calle, faltaM: giro.avanceM - r!.avanceM } : null,
      hacia: r || !e.posicion ? null : { rumbo: rumbo(e.posicion, alli), distanciaM: distanciaM(e.posicion, alli) },
    };
  }

  const giro = p.giros.find((x) => x.avanceM >= e.avanceM) ?? null;
  const limite = limiteEn(p, e.avanceM);
  const activos = avisosActivos(g, e.avanceM);
  const marca = p.puntos.find((x) => e.avanceM >= x.avanceM - PUNTO_ANTES_M && e.avanceM <= x.avanceM + x.radioM) ?? null;
  const franjas: Franja[] = activos.map((a) => ({ tipo: prioridadDeAviso(a) as Franja["tipo"], texto: a.texto }));
  if (marca) {
    const min = minutoDe(marca, hora);
    franjas.push({ tipo: "marcacion", texto: `Aquí se marca la cartulina: ${marca.nombre} (${marca.orden} de ${p.puntos.length}${min == null ? "" : `, minuto ${min}`})` });
  }
  if (e.sol && e.avanceM <= Math.min(e.sol.hastaM, e.sol.desdeM + 300)) franjas.push({ tipo: "advertencia", texto: "Sol de frente" });
  franjas.sort((a, b) => ORDEN_FRANJA.indexOf(a.tipo) - ORDEN_FRANJA.indexOf(b.tipo));
  const franja = franjas[0] ?? null;
  return {
    franja,
    otros: [...new Set(franjas.slice(1).map((f) => f.texto))].filter((t) => t !== franja?.texto),
    giro: giro ? { maniobra: giro.maniobra, calle: giro.calle, faltaM: giro.avanceM - e.avanceM } : null,
    limiteKph: limite?.kph ?? null,
    excede: limite != null && e.kph != null && e.kph > limite.kph + EXCESO_MARGEN_KPH,
    proximo, tiempo,
    fotos: marca?.fotos.length ? marca.fotos : activos.find((a) => a.fotos.length)?.fotos ?? [],
    hacia: null,
  };
}
