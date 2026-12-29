/**
 * Gestivo Ruta: lecturas inventadas que avanzan sobre el trazado, para el modo
 * estudio y la vista previa. Pasan por el mismo motor de la calle. Pura.
 */
import { longitudDe, puntoEnAvance, rumboEnAvance } from "./avance-reglas";
import { avanzar, estadoInicial, limiteEn, type EstadoGuia, type GuiaLista, type PasoGuia } from "./guia-reglas";
import type { Lectura } from "./lectura-reglas";
import { resumen, type PaqueteRuta } from "./paquete";

/** Un bus en la ciudad: por debajo del límite, y más despacio cerca de un giro. */
export function velocidadEstudio(p: PaqueteRuta, avanceM: number): number {
  const normal = Math.min(40, (limiteEn(p, avanceM)?.kph ?? 40) * 0.8);
  const enGiro = p.giros.some((g) => Math.abs(g.avanceM - avanceM) < 30);
  return enGiro ? Math.min(15, normal) : normal;
}

export function lecturaEstudio(g: GuiaLista, avanceM: number, t: number): Lectura {
  return { t, punto: puntoEnAvance(g.linea, avanceM), precisionM: 5, kph: velocidadEstudio(g.paquete, avanceM), rumbo: rumboEnAvance(g.linea, avanceM) };
}

/** Avanza `ms` del recorrido desde el estado anterior, en pasos de máximo un segundo. */
export function avanzarEstudio(g: GuiaLista, estado: EstadoGuia, ms: number, ritmo = 1): PasoGuia {
  const largo = longitudDe(g.linea);
  let paso: PasoGuia = { estado, pantalla: null as never, voz: null, pausa: false };
  let quedan = ms;
  do {
    const dt = Math.min(1000, quedan);
    const e = paso.estado;
    const m = Math.min(largo, e.avanceM + (velocidadEstudio(g.paquete, e.avanceM) / 3.6) * (dt / 1000));
    paso = avanzar(g, e, lecturaEstudio(g, m, e.t + dt), ritmo);
    quedan -= dt;
    // Lo que se dice o pide parar no se pierde entre pasos.
  } while (quedan > 0 && !paso.voz && !paso.pausa && paso.estado.fase !== "terminada");
  return paso;
}

/** Un sitio de la ruta donde pasa algo: hay que verlo antes de publicar. */
export interface SitioEstudio {
  /** Cambia si cambia lo que hay ahí: lo ya visto deja de contar. */
  clave: string;
  desdeM: number;
  /** Pasado este avance, ya se vio. */
  hastaM: number;
}

/** Los sitios en orden de avance; lo que empieza casi junto se ve de una vez. */
export function sitiosDeEstudio(p: PaqueteRuta): SitioEstudio[] {
  const todos = [
    ...p.puntos.map((x) => ({ desdeM: x.avanceM - 320, hastaM: x.avanceM, que: x as object })),
    ...p.giros.map((x) => ({ desdeM: x.avanceM - 220, hastaM: x.avanceM, que: x as object })),
    ...p.avisos.map((x) => ({ desdeM: x.avanceM - x.metrosAntes - 20, hastaM: x.avanceM, que: x as object })),
  ].sort((a, b) => a.desdeM - b.desdeM);
  const fin = p.longitudM - 100;
  const grupos: (Omit<SitioEstudio, "clave"> & { que: object[] })[] = [];
  for (const x of todos) {
    const u = grupos[grupos.length - 1];
    if (u && x.desdeM - u.desdeM <= 60) {
      u.hastaM = Math.max(u.hastaM, Math.min(fin, x.hastaM));
      u.que.push(x.que);
    } else grupos.push({ desdeM: Math.max(0, x.desdeM), hastaM: Math.min(fin, x.hastaM), que: [x.que] });
  }
  return grupos.map(({ que, ...g }) => ({ ...g, clave: resumen(JSON.stringify(que)) }));
}

export interface RevisionGuia {
  termino: boolean;
  /** Cosas que la voz no alcanza a decir: hay demasiadas juntas. */
  sinDecir: string[];
  avanceM: number;
}

/** Recorre toda la ruta con el motor, sin esperar, para saber que se puede publicar. */
export function recorrerCompleta(g: GuiaLista): RevisionGuia {
  let e = estadoInicial(g, 0);
  for (let i = 0; i < 200_000 && e.fase !== "terminada"; i++) e = avanzarEstudio(g, e, 1000).estado;
  const sinDecir = g.eventos
    .filter((x) => !e.dichos.has(x.clave))
    // El primer anuncio de un giro sobra si se oye el segundo.
    .filter((x) => !(x.clave.endsWith("|1") && x.clave.startsWith("giro|")) && !/^aviso\|\d+\|[1-9]/.test(x.clave))
    .map((x) => `km ${(x.hastaM / 1000).toFixed(1).replace(".", ",")}: ${x.decir(x.hastaM).texto}`);
  return { termino: e.fase === "terminada", sinDecir, avanceM: e.avanceM };
}
