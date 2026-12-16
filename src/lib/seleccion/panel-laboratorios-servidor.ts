/**
 * Candidatos › Laboratorios (1-dic-2026): lee las órdenes enviadas en el periodo,
 * sus citas, el resultado registrado de cada fase y las respuestas del
 * laboratorio que faltan por confirmar. La cuenta está en panel-laboratorios.ts (PURO).
 */
import { createAdminClient } from "@/lib/supabase/admin";
import { estadoInfo } from "@/lib/contratacion/constants";
import { hiloLaboratorio, leerLaboratorios, type MensajeHiloLaboratorio } from "./laboratorios-servidor";
import type { Laboratorio } from "./laboratorios";
import { filasOrdenes, type AvisoPendiente, type CitaOrden, type EnvioOrden, type ExamenOrden, type FilaOrden, type ProcesoOrden } from "./panel-laboratorios";

/** Inicio del día en Bogotá (UTC-5), como instante. */
const inicioDia = (f: string) => `${f}T05:00:00.000Z`;
const diaSiguiente = (f: string) => {
  const d = new Date(`${f}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
};

async function enLotes<T>(ids: string[], leer: (lote: string[]) => PromiseLike<{ data: T[] | null }>): Promise<T[]> {
  const out: T[] = [];
  for (let i = 0; i < ids.length; i += 200) out.push(...((await leer(ids.slice(i, i + 200))).data ?? []));
  return out;
}

export interface PanelLaboratorios {
  laboratorios: Laboratorio[];
  filas: FilaOrden[];
  /** null: falta la migración del registro de envíos (20261121204148). */
  error?: string;
}

/** Las órdenes enviadas entre `desde` y `hasta` (fechas de Bogotá). */
export async function panelLaboratorios(p: { desde: string; hasta: string }, hoy: string): Promise<PanelLaboratorios> {
  const db = createAdminClient();
  const [laboratorios, enviosR] = await Promise.all([
    leerLaboratorios().catch(() => [] as Laboratorio[]),
    db
      .from("seleccion_envios_laboratorio")
      .select("id, laboratorio_id, canal, resultado, created_at, cita_ids")
      .neq("resultado", "simulado")
      .gte("created_at", inicioDia(p.desde))
      .lt("created_at", inicioDia(diaSiguiente(p.hasta)))
      .order("created_at")
      .limit(5000),
  ]);
  if (enviosR.error) return { laboratorios, filas: [], error: "Falta aplicar la migración 20261121204148 (registro de envíos a los laboratorios)." };
  const envios: EnvioOrden[] = (enviosR.data ?? []).map((e) => ({
    id: e.id as string,
    laboratorioId: (e.laboratorio_id as string | null) ?? null,
    canal: e.canal as "whatsapp" | "correo",
    resultado: e.resultado as EnvioOrden["resultado"],
    at: e.created_at as string,
    citaIds: (e.cita_ids as string[] | null) ?? [],
  }));
  const citaIds = [...new Set(envios.flatMap((e) => e.citaIds))];
  const citasRaw = await enLotes(citaIds, (l) => db.from("seleccion_citas").select("id, proceso_id, tipo, fecha, estado").in("id", l));
  const citas: CitaOrden[] = citasRaw.map((c) => ({
    id: c.id as string,
    procesoId: c.proceso_id as string,
    fase: c.tipo === "examen_f2" ? 2 : 1,
    fecha: c.fecha as string,
    estado: c.estado as string,
  }));
  const procesoIds = [...new Set(citas.map((c) => c.procesoId))];
  const [procesosRaw, examenesRaw, avisosRaw] = await Promise.all([
    enLotes(procesoIds, (l) => db.from("procesos_contratacion").select("id, nombre, cedula, estado, laboratorio_id, origen").in("id", l)),
    enLotes(procesoIds, async (l) => {
      const r = await db.from("seleccion_examenes").select("proceso_id, fase, resultado, confirmado_at, created_at, causa, propuesto_por_laboratorio").in("proceso_id", l);
      // Sin la columna «causa» (migración 20261128035646) se lee sin ella.
      return r.error ? await db.from("seleccion_examenes").select("proceso_id, fase, resultado, confirmado_at, created_at, propuesto_por_laboratorio").in("proceso_id", l) : r;
    }),
    enLotes(procesoIds, async (l) => {
      const r = await db.from("seleccion_avisos_laboratorio").select("proceso_id, fase, laboratorio_id").eq("estado", "pendiente").in("proceso_id", l);
      return r.error ? await db.from("seleccion_avisos_laboratorio").select("proceso_id, fase").eq("estado", "pendiente").in("proceso_id", l) : r;
    }),
  ]);
  const procesos: ProcesoOrden[] = procesosRaw.map((x) => ({
    id: x.id as string,
    nombre: (x.nombre as string | null) ?? null,
    cedula: (x.cedula as string | null) ?? null,
    estado: (x.estado as string | null) ?? null,
    estadoEtiqueta: x.estado ? (estadoInfo(x.estado as string)?.label ?? (x.estado as string)) : null,
    laboratorioId: (x.laboratorio_id as string | null) ?? null,
    prueba: x.origen === "chat_prueba",
  }));
  const examenes: ExamenOrden[] = (examenesRaw as Record<string, unknown>[]).map((e) => ({
    procesoId: e.proceso_id as string,
    fase: e.fase === 2 ? 2 : 1,
    resultado: e.resultado as string,
    at: ((e.confirmado_at ?? e.created_at) as string | null) ?? null,
    causa: (e.causa as string | null | undefined) ?? null,
    porLaboratorio: e.propuesto_por_laboratorio === true,
  }));
  const avisos: AvisoPendiente[] = (avisosRaw as Record<string, unknown>[]).map((a) => ({
    procesoId: (a.proceso_id as string | null) ?? null,
    fase: a.fase === 1 || a.fase === 2 ? (a.fase as 1 | 2) : null,
    laboratorioId: (a.laboratorio_id as string | null | undefined) ?? null,
  }));
  return { laboratorios, filas: filasOrdenes({ envios, citas, procesos, examenes, avisos }, hoy) };
}

/**
 * Lo que se le envió al laboratorio y lo que respondió en el periodo, sin lo
 * simulado ni lo de los candidatos del chat de prueba.
 */
export async function conversacionLaboratorio(labId: string, p: { desde: string; hasta: string }, hoy: string): Promise<MensajeHiloLaboratorio[]> {
  const dias = Math.max(1, Math.round((Date.parse(`${hoy}T00:00:00Z`) - Date.parse(`${p.desde}T00:00:00Z`)) / 86_400_000) + 1);
  const hilo = await hiloLaboratorio(labId, { dias }).catch(() => [] as MensajeHiloLaboratorio[]);
  const desde = inicioDia(p.desde);
  const hasta = inicioDia(diaSiguiente(p.hasta));
  return hilo.filter((m) => m.at >= desde && m.at < hasta && m.resultado !== "simulado" && !m.aviso?.simulado);
}
