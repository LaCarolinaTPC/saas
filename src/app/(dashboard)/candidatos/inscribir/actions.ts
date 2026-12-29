"use server";

/**
 * Candidatos › Inscribir a mano (4-dic-2026): las acciones del asistente paso a paso.
 * Leer exige entrar a Candidatos; guardar, `candidatos.editar`. La lógica está en
 * src/lib/seleccion/inscripcion-servidor.ts.
 */
import { revalidatePath } from "next/cache";
import { canAccess, getCurrentPermissions, mensajeSinPermiso, puedeEditarEn, tienePermiso } from "@/lib/permissions";
import { actorUsuario } from "@/lib/contratacion/servidor";
import {
  cerrarInscripcion,
  confirmarRespuestaLaboratorio,
  descartarRespuestaLaboratorio,
  decidirNoAptoManual,
  guardarClase,
  guardarDatos,
  guardarExamen,
  guardarPrueba,
  guardarReconocimiento,
  pasarAExamenesManual,
  guardarExpedicion,
  guardarRequisitos,
  buscarProcesosEnCurso,
  inscripcionesEnCurso,
  resultadoAntecedentes,
  resultadoRunt,
  resultadoSimit,
  vistaInscripcion,
  type DatosPaso1,
  type DatosRequisitos,
  type DatosRunt,
  type ModoFuente,
  type ResultadoFuenteManual,
  type VistaInscripcion,
} from "@/lib/seleccion/inscripcion-servidor";
import { enDesarrollo } from "@/lib/entorno-pruebas";
import type { RespuestaCromaSimulada } from "@/lib/verificacion/servidor";
import type { FuenteAntecedentes } from "@/lib/seleccion/antecedentes";

type Resultado = { ok: boolean; error?: string; mensaje?: string; procesoId?: string; existenteId?: string; cerrado?: boolean; envio?: string; proponeCierre?: boolean };

async function exigirLectura() {
  const perms = await getCurrentPermissions();
  if (!canAccess(perms, "candidatos")) throw new Error("No tienes acceso a Candidatos.");
  return perms;
}

async function exigirEdicion() {
  const perms = await exigirLectura();
  if (!puedeEditarEn(perms, "candidatos")) throw new Error(mensajeSinPermiso(perms, "No tienes permiso para editar candidatos."));
  return actorUsuario(perms);
}

/** La simulación de Croma solo en el servidor de pruebas (no gasta consultas). */
function modoPermitido(modo: ModoFuente): string | null {
  if (modo === "simular" && !enDesarrollo()) return "La simulación de Croma solo está en el servidor de pruebas.";
  return null;
}

async function correr(fn: () => Promise<Resultado>): Promise<Resultado> {
  try {
    const r = await fn();
    revalidatePath("/candidatos");
    return r;
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "No se pudo completar." };
  }
}

export async function leerInscripcion(procesoId: string): Promise<VistaInscripcion | null> {
  await exigirLectura();
  return vistaInscripcion(procesoId);
}

export async function listarInscripciones() {
  await exigirLectura();
  return inscripcionesEnCurso();
}

/** Buscar entre los procesos abiertos de cualquier origen, por cédula o nombre. */
export async function buscarInscripciones(q: string) {
  await exigirLectura();
  return buscarProcesosEnCurso(String(q ?? "").slice(0, 80));
}

export async function guardarPasoDatos(d: DatosPaso1): Promise<Resultado> {
  return correr(async () => {
    const actor = await exigirEdicion();
    // «Viene recomendado»: los mismos permisos que en la ficha del candidato.
    const perms = await getCurrentPermissions();
    const alcance = tienePermiso(perms, "candidatos.padrino_aprobacion.editar") ? "todos" : tienePermiso(perms, "candidatos.padrino_registro.editar") ? "manuales" : "ninguno";
    return guardarDatos(d, actor, alcance);
  });
}

export async function guardarResultadoRunt(procesoId: string, modo: ModoFuente, d: DatosRunt | null): Promise<Resultado> {
  return correr(async () => {
    const actor = await exigirEdicion();
    const mal = modoPermitido(modo);
    return mal ? { ok: false, error: mal } : resultadoRunt(procesoId, modo, d, actor);
  });
}

export async function guardarPasoRequisitos(procesoId: string, d: DatosRequisitos): Promise<Resultado> {
  return correr(async () => guardarRequisitos(procesoId, d, await exigirEdicion()));
}

export async function guardarResultadoSimit(procesoId: string, modo: ModoFuente, valor: number | null, nota: string | null): Promise<Resultado> {
  return correr(async () => {
    const actor = await exigirEdicion();
    const mal = modoPermitido(modo);
    return mal ? { ok: false, error: mal } : resultadoSimit(procesoId, modo, valor, nota, actor);
  });
}

export async function guardarFechaExpedicion(procesoId: string, fecha: string): Promise<Resultado> {
  return correr(async () => guardarExpedicion(procesoId, fecha, await exigirEdicion()));
}

export async function guardarResultadoAntecedentes(
  procesoId: string,
  modo: ModoFuente,
  d: { manual?: Partial<Record<FuenteAntecedentes, ResultadoFuenteManual>>; simulado?: RespuestaCromaSimulada["antecedentes"] } | null
): Promise<Resultado> {
  return correr(async () => {
    const actor = await exigirEdicion();
    const mal = modoPermitido(modo);
    return mal ? { ok: false, error: mal } : resultadoAntecedentes(procesoId, modo, d, actor);
  });
}

export async function cerrarProcesoInscripcion(procesoId: string, causa: string, observacion: string | null): Promise<Resultado> {
  return correr(async () => cerrarInscripcion(procesoId, causa, observacion, await exigirEdicion()));
}

// ── Después de citar: las mismas fases del profesor, el laboratorio y el reconocimiento, a mano.

export async function guardarPasoPrueba(
  procesoId: string,
  d: { resultado: "aprobo" | "escuela" | "no_continua"; rutaEscrita?: "si" | "no" | "sin_tomar" | null; partesMotor?: "si" | "no" | "sin_tomar" | null; clasesSugeridas?: number | null; observacion?: string | null }
): Promise<Resultado> {
  return correr(async () => guardarPrueba(procesoId, d, await exigirEdicion()));
}

export async function guardarPasoClase(procesoId: string, d: { resultado: "sigue" | "listo" | "no_continua"; observacion?: string | null }): Promise<Resultado> {
  return correr(async () => guardarClase(procesoId, d, await exigirEdicion()));
}

export async function enviarPasoExamenes(procesoId: string, elegidos: { fecha: string; hora: string; laboratorioId: string } | null): Promise<Resultado> {
  return correr(async () => pasarAExamenesManual(procesoId, elegidos, await exigirEdicion()));
}

export async function guardarPasoExamen(
  procesoId: string,
  d: { fase: 1 | 2; resultado: "apto" | "no_apto" | "aplazado" | "desistio"; observacion?: string | null; causa?: string | null }
): Promise<Resultado> {
  return correr(async () => guardarExamen(procesoId, d, await exigirEdicion()));
}

export async function decidirPasoNoApto(procesoId: string, sigue: boolean, decision: string): Promise<Resultado> {
  return correr(async () => decidirNoAptoManual(procesoId, sigue, decision, await exigirEdicion()));
}

export async function guardarPasoReconocimiento(
  procesoId: string,
  d: { salidas: { ruta: string; resultado: "aprendida" | "repetir" }[]; observacion?: string | null; noContinua?: { ruta: string; observacion: string } | null }
): Promise<Resultado> {
  return correr(async () => guardarReconocimiento(procesoId, d, await exigirEdicion()));
}

export async function confirmarPasoLaboratorio(procesoId: string, avisoId: string, fase: 1 | 2, resultado: "apto" | "no_apto" | "aplazado"): Promise<Resultado> {
  return correr(async () => confirmarRespuestaLaboratorio(procesoId, avisoId, fase, resultado, await exigirEdicion()));
}

export async function descartarPasoLaboratorio(avisoId: string): Promise<Resultado> {
  return correr(async () => descartarRespuestaLaboratorio(avisoId, await exigirEdicion()));
}
