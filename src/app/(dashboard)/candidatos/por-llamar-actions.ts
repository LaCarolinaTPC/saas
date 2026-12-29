"use server";

/**
 * «Por llamar» y «Volver a contactar el…» (28-dic-2026). Leer exige entrar a
 * Candidatos (la lista completa, además, su permiso); registrar, `candidatos.editar`.
 */
import { revalidatePath } from "next/cache";
import { canAccess, getCurrentPermissions, mensajeSinPermiso, puedeEditarEn, tienePermiso } from "@/lib/permissions";
import { actorUsuario } from "@/lib/contratacion/servidor";
import { RESULTADO_LLAMADA, type ResultadoLlamada } from "@/lib/seleccion/por-llamar";
import { leerPorLlamar, llamadaDeProceso, registrarLlamada, type LlamadaVista } from "@/lib/seleccion/por-llamar-servidor";
import { guardarFechaVolver, leerFechaVolver, type FechaVolver } from "@/lib/seleccion/volver-a-contactar-servidor";

type Resultado = { ok: boolean; error?: string };
const fallo = (e: unknown): Resultado => ({ ok: false, error: e instanceof Error ? e.message : "No se pudo completar." });

async function exigirEdicion() {
  const perms = await getCurrentPermissions();
  if (!canAccess(perms, "candidatos") || !puedeEditarEn(perms, "candidatos")) throw new Error(mensajeSinPermiso(perms, "No tienes permiso para registrar llamadas ni fechas de contacto."));
  return actorUsuario(perms);
}
const refrescar = () => {
  revalidatePath("/candidatos");
  revalidatePath("/candidatos/por-llamar");
};

/** Lo que muestra la ficha: la fecha para volver a contactarlo y la llamada pendiente. */
export async function contactoDeProceso(procesoId: string): Promise<{ volver: FechaVolver | null; llamada: LlamadaVista | null }> {
  const perms = await getCurrentPermissions();
  if (!canAccess(perms, "candidatos")) throw new Error(mensajeSinPermiso(perms, "No tienes permiso para ver los candidatos."));
  const [volver, llamada] = await Promise.all([leerFechaVolver(procesoId), llamadaDeProceso(procesoId)]);
  return { volver, llamada };
}

export async function listaPorLlamar(): Promise<{ pendientes: LlamadaVista[]; hechas: LlamadaVista[] } | null> {
  const perms = await getCurrentPermissions();
  if (!canAccess(perms, "candidatos") || !tienePermiso(perms, "candidatos.por_llamar")) throw new Error(mensajeSinPermiso(perms, "No tienes permiso para ver a quién hay que llamar."));
  return leerPorLlamar();
}

export async function guardarVolverAContactar(procesoId: string, fecha: string | null, nota: string | null): Promise<Resultado> {
  try {
    const r = await guardarFechaVolver(procesoId, fecha, nota, await exigirEdicion());
    if (r.ok) refrescar();
    return r;
  } catch (e) {
    return fallo(e);
  }
}

/** Registra la llamada y, si quedaron en hablar después, la fecha para volver a contactarlo. */
export async function registrarLlamadaPendiente(id: string, resultado: ResultadoLlamada, nota: string | null, volver: string | null): Promise<Resultado> {
  try {
    const actor = await exigirEdicion();
    if (!(resultado in RESULTADO_LLAMADA)) return { ok: false, error: "Elija qué pasó con la llamada." };
    const r = await registrarLlamada(id, resultado, nota, actor);
    if (!r.ok) return r;
    refrescar();
    if (volver && r.procesoId) {
      const v = await guardarFechaVolver(r.procesoId, volver, nota, actor);
      if (!v.ok) return { ok: false, error: `La llamada quedó registrada, pero la fecha no: ${v.error}` };
    }
    return { ok: true };
  } catch (e) {
    return fallo(e);
  }
}
