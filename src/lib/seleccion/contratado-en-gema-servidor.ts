/**
 * Cron: procesos en curso cuya cédula ya entró como conductor activo en GEMA
 * pasan a «Contratado» (ver contratado-en-gema.ts). Solo servidor.
 */
import { createAdminClient } from "@/lib/supabase/admin";
import { ACTOR_SISTEMA, cambiarEstadoProceso } from "@/lib/contratacion/servidor";
import { ESTADOS_EN_CURSO } from "@/lib/contratacion/constants";
import { decidirContratadoEnGema, motivoContratadoEnGema, type ConductorGema } from "./contratado-en-gema";

const LOTE = 150;

/**
 * Fecha con la que arranca «Contratar» (11-dic-2026, caso Aldair Dorado: entró el 3-dic, el
 * proceso ya tenía esa fecha, y el botón de la ficha la cambió por la de hoy). Primero la que
 * ya tiene el proceso; si no, la de ingreso del conductor activo en GEMA; si no, ninguna (hoy).
 */
export async function fechaContratoSugerida(procesoId: string): Promise<{ fecha: string; origen: "proceso" | "gema" } | null> {
  const db = createAdminClient();
  const { data: p } = await db.from("procesos_contratacion").select("cedula, fecha_contrato").eq("id", procesoId).maybeSingle();
  if (!p) return null;
  if (p.fecha_contrato) return { fecha: String(p.fecha_contrato).slice(0, 10), origen: "proceso" };
  if (!p.cedula) return null;
  const { data: c } = await db
    .from("conductores")
    .select("fecha_ingreso, fecha_reingreso, solo_informativo")
    .eq("cedula", String(p.cedula).trim())
    .eq("estado", "ACTIVO")
    .limit(1)
    .maybeSingle();
  const fecha = c && c.solo_informativo !== true ? ((c.fecha_reingreso ?? c.fecha_ingreso) as string | null) : null;
  return fecha ? { fecha: fecha.slice(0, 10), origen: "gema" } : null;
}

export async function contratarVinculadosEnGema(): Promise<{ revisados: number; contratados: number; errores: string[] }> {
  const db = createAdminClient();
  const r = { revisados: 0, contratados: 0, errores: [] as string[] };
  const { data: abiertos, error } = await db
    .from("procesos_contratacion")
    .select("id, cedula, estado, fecha_creacion, created_at")
    .in("estado", ESTADOS_EN_CURSO)
    .not("cedula", "is", null)
    .limit(5000);
  if (error) throw new Error(error.message);
  const cedulas = [...new Set((abiertos ?? []).map((p) => String(p.cedula).trim()).filter(Boolean))];
  r.revisados = abiertos?.length ?? 0;
  if (!cedulas.length) return r;

  const conductores = new Map<string, ConductorGema>();
  for (let i = 0; i < cedulas.length; i += LOTE) {
    const { data, error: e } = await db
      .from("conductores")
      .select("cedula, codigo, estado, fecha_ingreso, fecha_reingreso, solo_informativo")
      .in("cedula", cedulas.slice(i, i + LOTE))
      .eq("estado", "ACTIVO");
    if (e) throw new Error(e.message);
    for (const c of data ?? []) {
      conductores.set(String(c.cedula), {
        cedula: String(c.cedula),
        codigo: c.codigo == null ? null : String(c.codigo),
        estado: c.estado as string | null,
        fechaIngreso: c.fecha_ingreso as string | null,
        fechaReingreso: c.fecha_reingreso as string | null,
        soloInformativo: c.solo_informativo as boolean | null,
      });
    }
  }
  if (!conductores.size) return r;

  const { data: contratados } = await db
    .from("procesos_contratacion")
    .select("cedula")
    .eq("estado", "contratado")
    .in("cedula", [...conductores.keys()]);
  const conProcesoContratado = new Set((contratados ?? []).map((p) => String(p.cedula)));

  for (const p of abiertos ?? []) {
    const cedula = String(p.cedula).trim();
    const d = decidirContratadoEnGema(
      { id: p.id as string, cedula, estado: p.estado as string, fechaCreacion: (p.fecha_creacion as string | null) ?? String(p.created_at ?? "").slice(0, 10) },
      conductores.get(cedula) ?? null,
      conProcesoContratado.has(cedula)
    );
    if (!d.contratar) continue;
    const motivo = motivoContratadoEnGema(d.codigo, d.fecha);
    try {
      // Si le faltaban condiciones, la excepción deja en el historial cuáles eran.
      await cambiarEstadoProceso(p.id as string, "contratado", {
        actor: ACTOR_SISTEMA,
        fechaContrato: d.fecha,
        excepcion: { justificacion: motivo },
        detalle: { motivo, vinculado_en_gema: { codigo: d.codigo, fecha_ingreso: d.fecha } },
      });
      // Un proceso por cédula: si hubiera otro abierto, no se contrata dos veces.
      conProcesoContratado.add(cedula);
      r.contratados++;
    } catch (e) {
      r.errores.push(`${cedula}: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  return r;
}
