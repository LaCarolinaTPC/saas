/**
 * Gestivo Ruta: la cámara de la tableta, como en Waze. Siempre sigue al bus;
 * se aleja al ir rápido y se acerca antes de un giro. Pura.
 */
export const VISTAS = ["inclinada", "girada", "norte"] as const;
export type Vista = (typeof VISTAS)[number];
export const ETIQUETA_VISTA: Record<Vista, string> = { inclinada: "Navegación", girada: "Plana", norte: "Norte arriba" };

export interface Camara {
  zoom: number;
  pitch: number;
  /** Rumbo que queda hacia arriba. */
  bearing: number;
}

const GIRO_CERCA_M = 200;
/**
 * En el giro sube un poco, para ver la esquina. Más baja se ve hasta el
 * horizonte y la Lenovo no alcanza a dibujarlo: a 60° bajó de 50 a 8 cuadros
 * por segundo.
 */
const INCLINACION = 55;
const INCLINACION_GIRO = 48;
/** Con la cámara baja se ve lejos aunque esté cerca: aguanta más acercamiento que la plana. */
const MAS_CERCA = 1.2;

export function camaraDe(vista: Vista, e: { kph: number | null; rumbo: number | null; faltaGiroM: number | null }): Camara {
  // De 17,2 quieto a 16 a 60 km/h.
  const porVelocidad = 17.2 - 1.2 * (Math.min(60, Math.max(0, e.kph ?? 0)) / 60);
  // 0 lejos del giro, 1 encima.
  const cerca = e.faltaGiroM == null ? 0 : Math.max(0, 1 - e.faltaGiroM / GIRO_CERCA_M);
  const zoom = porVelocidad + (17.6 - porVelocidad) * cerca + (vista === "inclinada" ? MAS_CERCA : 0);
  return {
    zoom: vista === "norte" ? zoom - 0.5 : zoom,
    pitch: vista === "inclinada" ? INCLINACION - (INCLINACION - INCLINACION_GIRO) * cerca : 0,
    bearing: vista === "norte" ? 0 : e.rumbo ?? 0,
  };
}
