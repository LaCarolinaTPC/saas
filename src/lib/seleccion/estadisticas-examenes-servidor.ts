/**
 * Candidatos › Indicadores › Exámenes médicos (27-nov-2026): el registro
 * histórico del Excel de Salud Ocupacional (carga y lectura). Lo de Gestivo y
 * el periodo están en reporte-examenes-servidor.ts (1-dic-2026); la cuenta, en
 * estadisticas-examenes.ts (PURO).
 */
import * as XLSX from "xlsx";
import { createAdminClient } from "@/lib/supabase/admin";
import type { ActorProceso } from "@/lib/contratacion/servidor";
import { fechaBogota } from "@/lib/tesoreria/recobros";
import { leerRegistroExamenes, type FilaExamen, type ResultadoFase } from "./estadisticas-examenes";

const TABLA = "seleccion_examenes_historico";
const SIN_MIGRACION = "Falta aplicar la migración 20261128035646 (registro histórico de exámenes).";

/** El histórico cargado del Excel en ese rango de fechas de la fase 1. */
export async function leerHistorico(desde: string, hasta: string): Promise<{ filas: FilaExamen[]; disponible: boolean }> {
  const db = createAdminClient();
  const filas: FilaExamen[] = [];
  for (let desdeFila = 0; ; desdeFila += 1000) {
    const { data, error } = await db
      .from(TABLA)
      .select("cedula, nombre, laboratorio, fecha_fase1, resultado_fase1, fecha_fase2, resultado_fase2, causa")
      .gte("fecha_fase1", desde)
      .lte("fecha_fase1", hasta)
      .order("fecha_fase1")
      .range(desdeFila, desdeFila + 999);
    if (error) return { filas: [], disponible: false };
    for (const r of data ?? []) {
      filas.push({
        cedula: String(r.cedula),
        nombre: (r.nombre as string | null) ?? null,
        laboratorio: (r.laboratorio as string | null) ?? null,
        fechaFase1: (r.fecha_fase1 as string | null) ?? null,
        resultadoFase1: r.resultado_fase1 as ResultadoFase,
        fechaFase2: (r.fecha_fase2 as string | null) ?? null,
        resultadoFase2: (r.resultado_fase2 as ResultadoFase | null) ?? null,
        causa: (r.causa as string | null) ?? null,
        fuente: "historico",
      });
    }
    if ((data ?? []).length < 1000) break;
  }
  return { filas, disponible: true };
}

/** Día (Bogotá) de la última carga del Excel; null si no se ha cargado. */
export async function diaUltimaCarga(): Promise<string | null> {
  const { data } = await createAdminClient().from(TABLA).select("cargado_at").order("cargado_at", { ascending: false }).limit(1).maybeSingle();
  return data?.cargado_at ? fechaBogota(data.cargado_at as string) : null;
}

/** El registro histórico cargado: cuántas filas, la última carga y los años con datos (para los atajos). */
export interface InfoRegistroHistorico {
  filas: number;
  ultimaCarga: string | null;
  archivo: string | null;
  anios: number[];
}

/** null sin la migración del registro histórico. */
export async function infoRegistroHistorico(): Promise<InfoRegistroHistorico | null> {
  const db = createAdminClient();
  const [conteo, ultima, extremos] = await Promise.all([
    db.from(TABLA).select("id", { count: "exact", head: true }),
    db.from(TABLA).select("cargado_at, archivo").order("cargado_at", { ascending: false }).limit(1).maybeSingle(),
    db.from(TABLA).select("fecha_fase1").not("fecha_fase1", "is", null).order("fecha_fase1").limit(1).maybeSingle(),
  ]);
  if (conteo.error) return null;
  const anios = new Set<number>([new Date().getFullYear()]);
  const primero = extremos.data?.fecha_fase1 as string | undefined;
  if (primero) for (let a = Number(primero.slice(0, 4)); a <= new Date().getFullYear(); a++) anios.add(a);
  return {
    filas: conteo.count ?? 0,
    ultimaCarga: (ultima.data?.cargado_at as string | null) ?? null,
    archivo: (ultima.data?.archivo as string | null) ?? null,
    anios: [...anios].sort((a, b) => b - a),
  };
}

/**
 * Carga el Excel del registro de exámenes. Reemplaza lo que había entre la
 * primera y la última fecha de fase 1 del archivo (el Excel es acumulado: al
 * volver a cargarlo, se actualiza sin duplicar).
 */
export async function importarRegistroExamenes(
  archivo: { nombre: string; buffer: Buffer },
  actor: ActorProceso
): Promise<{ ok: true; cargadas: number; omitidas: number; desde: string | null; hasta: string | null } | { ok: false; error: string }> {
  let matriz: unknown[][];
  try {
    const wb = XLSX.read(archivo.buffer, { type: "buffer", cellDates: true });
    // La hoja con los encabezados del registro (la primera que los tenga).
    const hoja = wb.SheetNames.map((n) => XLSX.utils.sheet_to_json<unknown[]>(wb.Sheets[n], { header: 1, raw: true, defval: null, blankrows: false })).find((m) =>
      m.slice(0, 20).some((f) => f.some((c) => /resultado\s+fase\s+1/i.test(String(c ?? ""))))
    );
    if (!hoja) return { ok: false, error: "El archivo no tiene una hoja con «RESULTADO FASE 1»." };
    matriz = hoja;
  } catch (e) {
    return { ok: false, error: `No se pudo leer el Excel (${e instanceof Error ? e.message : String(e)}).` };
  }
  const r = leerRegistroExamenes(matriz);
  if (r.error) return { ok: false, error: r.error };
  if (!r.filas.length) return { ok: false, error: "El archivo no trae aspirantes con cédula y resultado de la fase 1." };
  // Una fila por cédula y fecha (si el Excel la repite, vale la última).
  const unicas = new Map<string, FilaExamen>();
  for (const f of r.filas) unicas.set(`${f.cedula}|${f.fechaFase1 ?? ""}`, f);
  const filas = [...unicas.values()];
  const fechas = filas.map((f) => f.fechaFase1).filter((f): f is string => !!f).sort();
  const desde = fechas[0] ?? null;
  const hasta = fechas.at(-1) ?? null;
  const db = createAdminClient();
  const borrar = desde && hasta ? db.from(TABLA).delete().gte("fecha_fase1", desde).lte("fecha_fase1", hasta) : null;
  if (borrar) {
    const { error } = await borrar;
    if (error) return { ok: false, error: /seleccion_examenes_historico/.test(error.message) ? SIN_MIGRACION : error.message };
  }
  const sinFecha = filas.filter((f) => !f.fechaFase1).map((f) => f.cedula);
  if (sinFecha.length) await db.from(TABLA).delete().is("fecha_fase1", null).in("cedula", sinFecha);
  const ahora = new Date().toISOString();
  for (let i = 0; i < filas.length; i += 500) {
    const { error } = await db.from(TABLA).insert(
      filas.slice(i, i + 500).map((f) => ({
        cedula: f.cedula,
        nombre: f.nombre,
        laboratorio: f.laboratorio,
        fecha_fase1: f.fechaFase1,
        resultado_fase1: f.resultadoFase1,
        fecha_fase2: f.fechaFase2,
        resultado_fase2: f.resultadoFase2,
        causa: f.causa,
        archivo: archivo.nombre.slice(0, 200),
        cargado_por: actor.userEmail ?? null,
        cargado_at: ahora,
      }))
    );
    if (error) return { ok: false, error: /seleccion_examenes_historico/.test(error.message) ? SIN_MIGRACION : error.message };
  }
  return { ok: true, cargadas: filas.length, omitidas: r.omitidas, desde, hasta };
}
