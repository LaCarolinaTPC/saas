/**
 * Contratado directo en GEMA (11-dic-2026, soporte): Gestión Humana vinculó a
 * Jaime Rago en GEMA el 9-dic, pero su proceso siguió en «Reconocimiento de
 * ruta» porque nadie lo pasó a «Contratado» en Gestivo (cambiar la fecha de
 * contrato en el formulario no lo contrata). El cron revisa los procesos en
 * curso cuya cédula ya es conductor activo en GEMA y los pasa a «Contratado»
 * con la fecha de ingreso de GEMA, dejando en el historial lo que faltaba.
 *
 * Solo cuando entró DESPUÉS de iniciar el proceso: si ya trabajaba cuando se
 * postuló, es otro caso (se cierra por «Ya trabaja en la empresa», vinculo-servidor).
 */

export interface ProcesoEnCurso {
  id: string;
  cedula: string | null;
  estado: string;
  /** AAAA-MM-DD; si falta, la del created_at. */
  fechaCreacion: string | null;
}

export interface ConductorGema {
  cedula: string;
  codigo: string | null;
  estado: string | null;
  fechaIngreso: string | null;
  fechaReingreso: string | null;
  /** Creado por Gestivo al contratar y todavía no en GEMA. */
  soloInformativo: boolean | null;
}

export type DecisionGema =
  | { contratar: true; fecha: string; codigo: string | null }
  | { contratar: false; porque: "sin_conductor" | "no_activo" | "provisional" | "sin_fecha" | "ya_trabajaba" | "otro_contratado" };

/** ¿Este proceso en curso hay que pasarlo a «Contratado» porque ya entró por GEMA? */
export function decidirContratadoEnGema(p: ProcesoEnCurso, c: ConductorGema | null, otroProcesoContratado: boolean): DecisionGema {
  if (!c) return { contratar: false, porque: "sin_conductor" };
  if (String(c.estado ?? "").toUpperCase() !== "ACTIVO") return { contratar: false, porque: "no_activo" };
  // El provisional lo creó Gestivo al contratar por otro proceso: no es una vinculación por fuera.
  if (c.soloInformativo === true) return { contratar: false, porque: "provisional" };
  const ingreso = (c.fechaReingreso ?? c.fechaIngreso ?? "").slice(0, 10);
  const inicio = (p.fechaCreacion ?? "").slice(0, 10);
  if (!ingreso || !inicio) return { contratar: false, porque: "sin_fecha" };
  if (ingreso < inicio) return { contratar: false, porque: "ya_trabajaba" };
  // Si otro proceso de la misma cédula ya quedó contratado, ese es el de esta vinculación.
  if (otroProcesoContratado) return { contratar: false, porque: "otro_contratado" };
  return { contratar: true, fecha: ingreso, codigo: c.codigo };
}

/** Lo que queda en el historial y como justificación de la excepción. */
export function motivoContratadoEnGema(codigo: string | null, fecha: string): string {
  return `Vinculado directamente en GEMA${codigo ? ` (código ${codigo})` : ""} con ingreso el ${fecha}: Gestivo lo pasa a «Contratado» solo.`;
}
