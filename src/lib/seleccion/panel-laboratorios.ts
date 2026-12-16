/**
 * Candidatos › Laboratorios (pedido de GH del 1-dic-2026): los laboratorios, las
 * órdenes de exámenes que se les enviaron y qué respondieron. Una fila por
 * aspirante y fase (la cita), con el último envío de su orden. PURO.
 */

export type RespuestaLaboratorio = "respondio" | "a_mano" | "por_confirmar" | "sin_respuesta";

export const ETIQUETA_RESPUESTA: Record<RespuestaLaboratorio, string> = {
  respondio: "Respondió",
  /** El resultado está, pero lo escribió una persona: por aquí el laboratorio no contestó (16-dic-2026). */
  a_mano: "Registrado a mano",
  por_confirmar: "Respondió · falta confirmarlo",
  sin_respuesta: "Sin respuesta",
};

/** Un envío de orden (correo o WhatsApp) tal como queda en el registro. */
export interface EnvioOrden {
  id: string;
  laboratorioId: string | null;
  canal: "whatsapp" | "correo";
  resultado: "enviado" | "simulado" | "fallido";
  at: string;
  citaIds: string[];
}

export interface CitaOrden {
  id: string;
  procesoId: string;
  fase: 1 | 2;
  fecha: string;
  estado: string;
}

export interface ProcesoOrden {
  id: string;
  nombre: string | null;
  cedula: string | null;
  estado: string | null;
  estadoEtiqueta: string | null;
  laboratorioId: string | null;
  prueba: boolean;
}

/** El resultado registrado de una fase (lo que respondió el laboratorio, ya en el proceso). */
export interface ExamenOrden {
  procesoId: string;
  fase: 1 | 2;
  resultado: string;
  /** Cuándo quedó (la confirmación o el registro). */
  at: string | null;
  causa: string | null;
  /** Salió de un mensaje del laboratorio (no lo escribió una persona en la ficha). */
  porLaboratorio?: boolean;
}

/** Respuesta del laboratorio que Gestivo leyó y nadie ha confirmado. */
export interface AvisoPendiente {
  procesoId: string | null;
  fase: 1 | 2 | null;
  laboratorioId: string | null;
}

export interface FilaOrden {
  citaId: string;
  procesoId: string;
  nombre: string;
  cedula: string;
  laboratorioId: string | null;
  fase: 1 | 2;
  fechaCita: string;
  citaEstado: string;
  /** El último envío de la orden de esta cita. */
  enviadaAt: string;
  canal: "whatsapp" | "correo";
  envioFallido: boolean;
  envios: number;
  respuesta: RespuestaLaboratorio;
  resultado: string | null;
  respondioAt: string | null;
  causa: string | null;
  /** Días desde la cita sin respuesta (0 si la cita es hoy o futura). */
  diasSinRespuesta: number;
  estado: string | null;
  estadoEtiqueta: string | null;
}

const dias = (desde: string, hasta: string) => Math.round((Date.parse(`${hasta}T00:00:00Z`) - Date.parse(`${desde}T00:00:00Z`)) / 86_400_000);

/**
 * Las filas: cada cita con orden enviada (sin las simuladas ni los candidatos del
 * chat de prueba), con su último envío, el resultado registrado de esa fase o, si
 * no hay, si el laboratorio respondió y falta confirmarlo.
 */
export function filasOrdenes(
  d: { envios: readonly EnvioOrden[]; citas: readonly CitaOrden[]; procesos: readonly ProcesoOrden[]; examenes: readonly ExamenOrden[]; avisos: readonly AvisoPendiente[] },
  hoy: string
): FilaOrden[] {
  const citas = new Map(d.citas.map((c) => [c.id, c]));
  const procesos = new Map(d.procesos.map((p) => [p.id, p]));
  const examen = new Map(d.examenes.map((e) => [`${e.procesoId}|${e.fase}`, e]));
  const porConfirmar = new Set(d.avisos.filter((a) => a.procesoId).map((a) => `${a.procesoId}|${a.fase ?? ""}`));
  const porCita = new Map<string, { ultimo: EnvioOrden; envios: number }>();
  for (const e of [...d.envios].sort((a, b) => a.at.localeCompare(b.at))) {
    if (e.resultado === "simulado") continue;
    for (const id of e.citaIds) {
      const x = porCita.get(id);
      porCita.set(id, { ultimo: e, envios: (x?.envios ?? 0) + 1 });
    }
  }
  const filas: FilaOrden[] = [];
  for (const [citaId, { ultimo, envios }] of porCita) {
    const c = citas.get(citaId);
    const p = c ? procesos.get(c.procesoId) : undefined;
    if (!c || !p || p.prueba) continue;
    const ex = examen.get(`${c.procesoId}|${c.fase}`);
    const resuelto = !!ex && ex.resultado !== "pendiente";
    const avisado = porConfirmar.has(`${c.procesoId}|${c.fase}`) || porConfirmar.has(`${c.procesoId}|`);
    const respuesta: RespuestaLaboratorio = resuelto ? (ex!.porLaboratorio ? "respondio" : "a_mano") : avisado ? "por_confirmar" : "sin_respuesta";
    filas.push({
      citaId,
      procesoId: c.procesoId,
      nombre: p.nombre ?? "—",
      cedula: p.cedula ?? "",
      laboratorioId: ultimo.laboratorioId ?? p.laboratorioId,
      fase: c.fase,
      fechaCita: c.fecha,
      citaEstado: c.estado,
      enviadaAt: ultimo.at,
      canal: ultimo.canal,
      envioFallido: ultimo.resultado === "fallido",
      envios,
      respuesta,
      resultado: resuelto ? ex!.resultado : null,
      respondioAt: resuelto ? ex!.at : null,
      causa: resuelto ? ex!.causa : null,
      diasSinRespuesta: respuesta === "sin_respuesta" ? Math.max(0, dias(c.fecha, hoy)) : 0,
      estado: p.estado,
      estadoEtiqueta: p.estadoEtiqueta,
    });
  }
  return filas.sort((a, b) => b.enviadaAt.localeCompare(a.enviadaAt) || a.nombre.localeCompare(b.nombre));
}

export interface ResumenLab {
  laboratorioId: string | null;
  enviados: number;
  respondidos: number;
  aMano: number;
  porConfirmar: number;
  sinRespuesta: number;
  /** Sin respuesta con la cita de hace más de un día. */
  atrasados: number;
  fallidos: number;
}

/** Por laboratorio: cuántos se enviaron, respondió, faltan por confirmar o siguen sin respuesta. */
export function resumenLaboratorios(filas: readonly FilaOrden[]): Map<string | null, ResumenLab> {
  const m = new Map<string | null, ResumenLab>();
  for (const f of filas) {
    const r = m.get(f.laboratorioId) ?? { laboratorioId: f.laboratorioId, enviados: 0, respondidos: 0, aMano: 0, porConfirmar: 0, sinRespuesta: 0, atrasados: 0, fallidos: 0 };
    r.enviados++;
    if (f.respuesta === "respondio") r.respondidos++;
    if (f.respuesta === "a_mano") r.aMano++;
    if (f.respuesta === "por_confirmar") r.porConfirmar++;
    if (f.respuesta === "sin_respuesta") {
      r.sinRespuesta++;
      if (f.diasSinRespuesta > 1) r.atrasados++;
    }
    if (f.envioFallido) r.fallidos++;
    m.set(f.laboratorioId, r);
  }
  return m;
}

/** Las filas de un laboratorio y con esa respuesta (vacío: todas). */
export function filtrarOrdenes(filas: readonly FilaOrden[], f: { laboratorioId?: string | null; respuesta?: string | null }): FilaOrden[] {
  return filas.filter((x) => (!f.laboratorioId || x.laboratorioId === f.laboratorioId) && (!f.respuesta || x.respuesta === f.respuesta));
}
