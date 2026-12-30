/**
 * Gestivo Ruta: lo que baja la tableta de una ruta publicada. Es el contrato
 * entre Gestivo (que lo arma) y la tableta (que lo lee): si cambia de forma
 * que una app vieja no lo entienda, se sube FORMATO_PAQUETE. Pura.
 */
import { indexarLinea } from "../operativo/rutas-gps-reglas";
import type { Coord } from "../operativo/rutas-kml-reglas";
import { longitudDe } from "./avance-reglas";
import type { IconoAviso, TipoAviso, VozModo } from "./avisos-reglas";
import type { FichaDificultad } from "./dificultad-reglas";
import type { Maniobra } from "./giros-reglas";
import type { GiroGuia, LimiteGuia } from "./propuesta-reglas";

export const FORMATO_PAQUETE = 1;

export interface PuntoPaquete {
  id: string;
  abreviatura: string;
  nombre: string;
  orden: number;
  avanceM: number;
  radioM: number;
  /** Minuto programado desde el despacho; null si GEMA no lo trae. */
  minutos: number | null;
  /** Por hora de despacho, donde cambia. */
  minutosPorHora: Record<string, number>;
  fotos: string[];
}

export interface GiroPaquete {
  avanceM: number;
  maniobra: Maniobra;
  calle: string | null;
  dificil: boolean;
}

export interface LimitePaquete {
  desdeM: number;
  hastaM: number;
  kph: number;
}

export interface AvisoPaquete {
  id: string;
  tipo: TipoAviso;
  icono: IconoAviso;
  texto: string;
  /** Lo que lee la voz; null si suena una grabación o no suena. */
  voz: string | null;
  /** Grabación (id en `medios`) y lo que dura. */
  vozAudio: string | null;
  vozAudioSeg: number | null;
  avanceM: number;
  avanceFinM: number | null;
  metrosAntes: number;
  repetirCadaM: number | null;
  critico: boolean;
  soloConLluvia: boolean;
  fotos: string[];
}

/** Una foto o una grabación que va con la ruta, como archivo aparte. */
export interface MedioPaquete {
  id: string;
  tipo: "foto" | "audio";
  archivo: string;
  sha256: string;
  tamano: number;
}

export interface PaqueteRuta {
  formato: number;
  ruta: string;
  /** 0: borrador (vista previa). */
  version: number;
  generado: string;
  kmlId: number;
  kmlVersion: number;
  linea: Coord[];
  longitudM: number;
  /** Se calibran en la calle sin tocar la app. */
  motor: { toleranciaM: number; umbralGpsM: number; lecturasFuera: number };
  salida: { texto: string | null; fotos: string[] };
  puntos: PuntoPaquete[];
  giros: GiroPaquete[];
  limites: LimitePaquete[];
  avisos: AvisoPaquete[];
  tiempo: { aviso: "tarde_y_adelanto" | "solo_tarde" | "apagado"; margenMin: number };
  sol: { aviso: boolean };
  /** Con qué mapa base se comprobó que cabe la ruta. */
  baseVersion: number | null;
  medios: MedioPaquete[];
  /** Desde el 29-dic-2026; se calcula al publicar. */
  dificultad?: FichaDificultad;
}

export const MOTOR_INICIAL: PaqueteRuta["motor"] = { toleranciaM: 30, umbralGpsM: 45, lecturasFuera: 3 };

/** Lo que se necesita de la guía, con los nombres de la base. */
export interface EntradaPaquete {
  ruta: string;
  trazado: { id: number; version: number; linea: Coord[] };
  guia: {
    salida_texto: string | null;
    tiempo_aviso: PaqueteRuta["tiempo"]["aviso"];
    tiempo_margen_min: number;
    sol_aviso: boolean;
    giros: GiroGuia[];
    limites: LimiteGuia[];
  } | null;
  puntos: { id: string; abreviatura: string; nombre: string; orden: number; radio_m: number; avance_m: number }[];
  planilla: { abreviatura: string; minutos: number; minutosPorHora: Record<string, number> }[];
  fotos: { id: string; punto_id: string | null; salida_ruta: string | null }[];
  avisos: {
    id: string; tipo: TipoAviso; icono: IconoAviso; texto: string; voz_modo: VozModo; voz_texto: string | null; voz_audio_seg: number | null;
    solo_con_lluvia: boolean; metros_antes: number; repetir_cada_m: number | null; critico: boolean; estado: string;
    anclas: { avance_m: number; avance_fin_m: number | null; por_revisar: boolean }[];
    fotos: { id: string }[];
  }[];
}

/** Arma la ruta para la tableta (o para la vista previa) con lo que está encendido. */
export function armarPaquete(e: EntradaPaquete, generado: string): PaqueteRuta {
  const g = e.guia;
  const planilla = new Map(e.planilla.map((p) => [p.abreviatura, p]));
  return {
    formato: FORMATO_PAQUETE,
    ruta: e.ruta,
    version: 0,
    generado,
    kmlId: e.trazado.id,
    kmlVersion: e.trazado.version,
    linea: e.trazado.linea,
    longitudM: Math.round(longitudDe(indexarLinea(e.trazado.linea)) * 10) / 10,
    motor: MOTOR_INICIAL,
    salida: { texto: g?.salida_texto ?? null, fotos: e.fotos.filter((f) => f.salida_ruta === e.ruta).map((f) => f.id) },
    puntos: [...e.puntos]
      .sort((a, b) => a.orden - b.orden)
      .map((p) => {
        const pl = planilla.get(p.abreviatura);
        return {
          id: p.id, abreviatura: p.abreviatura, nombre: p.nombre, orden: p.orden, avanceM: p.avance_m, radioM: p.radio_m,
          minutos: pl?.minutos ?? null,
          minutosPorHora: Object.fromEntries(Object.entries(pl?.minutosPorHora ?? {}).filter(([, m]) => m !== pl!.minutos)),
          fotos: e.fotos.filter((f) => f.punto_id === p.id).map((f) => f.id),
        };
      }),
    giros: (g?.giros ?? [])
      .filter((x) => !x.apagado)
      .map((x) => ({ avanceM: x.avance_m, maniobra: x.maniobra, calle: x.calle, dificil: x.dificil }))
      .sort((a, b) => a.avanceM - b.avanceM),
    limites: (g?.limites ?? []).map((l) => ({ desdeM: l.desde_m, hastaM: l.hasta_m, kph: l.kph })),
    avisos: e.avisos
      .filter((a) => a.estado === "publicado")
      .flatMap((a) =>
        a.anclas
          .filter((x) => !x.por_revisar)
          .map((x) => ({
            id: a.id, tipo: a.tipo, icono: a.icono, texto: a.texto,
            voz: a.voz_modo === "igual" ? a.texto : a.voz_modo === "otro" ? a.voz_texto : null,
            vozAudio: a.voz_modo === "grabada" ? a.id : null,
            vozAudioSeg: a.voz_modo === "grabada" ? a.voz_audio_seg : null,
            avanceM: x.avance_m, avanceFinM: x.avance_fin_m, metrosAntes: a.metros_antes, repetirCadaM: a.repetir_cada_m,
            critico: a.critico, soloConLluvia: a.solo_con_lluvia, fotos: a.fotos.map((f) => f.id),
          }))
      )
      .sort((a, b) => a.avanceM - b.avanceM || (a.id < b.id ? -1 : 1)),
    tiempo: { aviso: g?.tiempo_aviso ?? "tarde_y_adelanto", margenMin: g?.tiempo_margen_min ?? 2 },
    sol: { aviso: g?.sol_aviso ?? true },
    baseVersion: null,
    medios: [],
  };
}

/** Resumen corto de un texto (FNV-1a de 53 bits): para comparar, no para seguridad. */
export function resumen(s: string): string {
  let [a, b] = [0x811c9dc5, 0x1b873593];
  for (let i = 0; i < s.length; i++) {
    a = Math.imul(a ^ s.charCodeAt(i), 16777619);
    b = Math.imul(b ^ s.charCodeAt(i), 2654435761);
  }
  return (a >>> 0).toString(16).padStart(8, "0") + (b >>> 0).toString(16).padStart(8, "0");
}

/** Lo mismo que se recorrió es lo que se publica: compara el contenido, no cuándo ni con qué versión. */
export function huellaDe(p: PaqueteRuta): string {
  const contenido: Partial<PaqueteRuta> = { ...p };
  for (const k of ["version", "generado", "baseVersion", "medios", "dificultad"] as const) delete contenido[k];
  return resumen(JSON.stringify(contenido));
}
