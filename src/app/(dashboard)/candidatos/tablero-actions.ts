"use server";

/**
 * Pasos que la ficha ofrece al arrastrar una tarjeta hacia adelante en el
 * tablero (24-nov-2026). Hacen lo mismo que los botones de siempre (los del
 * profesor y los de exámenes), con el permiso de editar Candidatos: el proceso
 * avanza con sus citas y sus mensajes, no solo cambia de columna.
 */
import { revalidatePath } from "next/cache";
import { canAccess, getCurrentPermissions, mensajeSinPermiso, puedeEditarEn } from "@/lib/permissions";
import { actorUsuario, cambiarEstadoProceso } from "@/lib/contratacion/servidor";
import { createAdminClient } from "@/lib/supabase/admin";
import type { ProcesoContratacion } from "@/lib/contratacion/constants";
import { citarProceso, citaVigenteDeProceso, marcarLlegada } from "@/lib/seleccion/agenda-servidor";
import {
  enviarAExamenes,
  pendienteDeExamenes,
  planExamenes,
  registrarClase,
  registrarExamenesSinEnviar,
  registrarPrueba,
  type ExamenesElegidos,
  type PlanExamenes,
} from "@/lib/seleccion/profesor-servidor";
import type { DatosPrueba } from "@/components/seleccion/profesor-tipos";
import { fechaBogota } from "@/lib/tesoreria/recobros";
import { examenesDeProceso, registrarExamen } from "@/lib/seleccion/examenes-servidor";


type Resultado = { ok: boolean; error?: string; envio?: string };
const fallo = (e: unknown): Resultado => ({ ok: false, error: e instanceof Error ? e.message : "No se pudo completar." });

async function exigirEdicion() {
  const perms = await getCurrentPermissions();
  if (!canAccess(perms, "candidatos") || !puedeEditarEn(perms, "candidatos")) throw new Error(mensajeSinPermiso(perms, "No tienes permiso para editar este proceso."));
  return perms;
}
const refrescar = () => {
  revalidatePath("/candidatos");
  // La ficha completa del candidato (10-dic-2026): la etapa del encabezado quedaba vieja.
  revalidatePath("/candidatos/[id]", "page");
};

export interface EstadoParaPaso {
  estado: string;
  /** Cita de prueba de manejo en pie. */
  citaPrueba: { fecha: string; hora: string } | null;
  /** Dónde y cuándo quedaría la fase 1 si pasa ahora a exámenes. */
  planFase1: PlanExamenes | null;
  /** Examen no apto sin decidir (se decide con «Sigue / No sigue»). */
  noApto: 1 | 2 | null;
  fase1Apta: boolean;
}

/** El estado actual (la ficha puede llevar rato abierta) y lo que necesita cada paso. */
export async function estadoParaPaso(procesoId: string): Promise<EstadoParaPaso | { error: string }> {
  try {
    await exigirEdicion();
    const { data: p } = await createAdminClient().from("procesos_contratacion").select("estado").eq("id", procesoId).maybeSingle();
    if (!p) return { error: "El proceso no existe." };
    const estado = p.estado as string;
    const [cita, examenes, plan] = await Promise.all([
      citaVigenteDeProceso(procesoId).catch(() => null),
      examenesDeProceso(procesoId).catch(() => null),
      ["citado", "prueba_manejo", "en_escuela"].includes(estado) ? planExamenes(procesoId).catch(() => null) : Promise.resolve(null),
    ]);
    const noApto = examenes?.find((e) => e.resultado === "no_apto");
    return {
      estado,
      citaPrueba: cita && cita.tipo === "prueba_manejo" ? { fecha: cita.fecha, hora: cita.hora } : null,
      planFase1: plan,
      noApto: noApto ? (noApto.fase as 1 | 2) : null,
      fase1Apta: examenes?.find((e) => e.fase === 1)?.resultado === "apto",
    };
  } catch (e) {
    return { error: fallo(e).error! };
  }
}

// ── Registrar a mano (10-dic-2026) ───────────────────────────────────────────
// Para cuando la cita o la prueba de manejo se hicieron por fuera de Gestivo y el proceso
// quedó detenido: la cita (sin enviar nada), el concepto del profesor y, si aprobó, los
// exámenes de la fase 1 (citando y enviando, o registrando la cita que ya le hicieron).

const ESTADOS_SIN_PRUEBA = ["pendiente", "antecedentes", "citado", "prueba_manejo"];

export interface DatosPruebaAMano {
  estado: string;
  /** La cita de prueba de manejo en pie (null: no hay ninguna en Gestivo). */
  citaPrueba: { fecha: string; hora: string } | null;
  /** Puede registrar la prueba (todavía no la tiene). */
  sinPrueba: boolean;
  /** Hay que registrar la cita que le hicieron por fuera antes de la prueba. */
  faltaCita: boolean;
  /** Ya quedó «pasa a exámenes» y falta citarlo. */
  porEnviarExamenes: "prueba" | "escuela" | null;
  plan: PlanExamenes | null;
  hoy: string;
}

export async function datosPruebaAMano(procesoId: string): Promise<DatosPruebaAMano | { error: string }> {
  try {
    await exigirEdicion();
    const { data: p } = await createAdminClient().from("procesos_contratacion").select("estado").eq("id", procesoId).maybeSingle();
    if (!p) return { error: "El proceso no existe." };
    const estado = p.estado as string;
    const [cita, pendiente] = await Promise.all([citaVigenteDeProceso(procesoId).catch(() => null), pendienteDeExamenes(procesoId, estado).catch(() => null)]);
    const citaPrueba = cita && cita.tipo === "prueba_manejo" ? { fecha: cita.fecha, hora: cita.hora.slice(0, 5) } : null;
    const sinPrueba = ESTADOS_SIN_PRUEBA.includes(estado) && !pendiente;
    const plan = sinPrueba || pendiente ? await planExamenes(procesoId).catch(() => null) : null;
    return {
      estado,
      citaPrueba,
      sinPrueba,
      faltaCita: sinPrueba && !citaPrueba && estado !== "prueba_manejo",
      porEnviarExamenes: pendiente,
      plan,
      hoy: fechaBogota(new Date().toISOString()),
    };
  } catch (e) {
    return { error: fallo(e).error! };
  }
}

/** Cómo sigue con los exámenes: citar y enviar, ya citado por fuera (sin enviar) o después. */
export type ExamenesAMano = { modo: "enviar"; elegidos: ExamenesElegidos | null } | { modo: "sin_enviar"; elegidos: ExamenesElegidos } | { modo: "despues" };

async function examenesAMano(procesoId: string, ex: ExamenesAMano, actor: ReturnType<typeof actorUsuario>): Promise<Resultado> {
  if (ex.modo === "despues") return { ok: true };
  const r = ex.modo === "sin_enviar" ? await registrarExamenesSinEnviar(procesoId, ex.elegidos, actor) : await enviarAExamenes(procesoId, actor, ex.elegidos ?? null);
  return r.ok ? { ok: true, envio: r.envio } : { ok: false, error: r.error };
}

/**
 * La prueba de manejo registrada a mano. `cita`: la que le hicieron por fuera, si en Gestivo no
 * tiene ninguna (se guarda confirmada, sin enviarle nada). `fecha`: el día en que la presentó.
 */
export async function pruebaAManoDesdeFicha(
  procesoId: string,
  d: DatosPrueba & { fecha: string; cita?: { fecha: string; hora: string } | null; examenes: ExamenesAMano }
): Promise<Resultado & { aviso?: string }> {
  try {
    const perms = await exigirEdicion();
    const actor = actorUsuario(perms);
    // Lo del formulario, antes de guardar la cita: que un error no deje una cita a medias.
    const hoy = fechaBogota(new Date().toISOString());
    if (!["aprobo", "escuela", "no_continua"].includes(d.resultado)) return { ok: false, error: "Elija el concepto del profesor." };
    if (d.resultado === "no_continua" && !String(d.observacion ?? "").trim()) return { ok: false, error: "Escriba por qué no continúa." };
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(d.fecha ?? "")) || d.fecha > hoy) return { ok: false, error: "El día de la prueba no puede ser posterior a hoy." };
    if (d.cita && d.cita.fecha > d.fecha) return { ok: false, error: "La cita no puede ser después del día de la prueba." };
    const vigente = await citaVigenteDeProceso(procesoId);
    const { data: p } = await createAdminClient().from("procesos_contratacion").select("estado").eq("id", procesoId).maybeSingle();
    if (!p) return { ok: false, error: "El proceso no existe." };
    if (!vigente && ["pendiente", "antecedentes", "citado"].includes(p.estado as string)) {
      if (!d.cita) return { ok: false, error: "Escriba el día y la hora de la cita que le hicieron." };
      const c = await citarProceso(procesoId, d.cita, actor, { yaCitado: true });
      if (!c.ok) return { ok: false, error: c.faltan?.length ? `No se puede registrar todavía: ${c.faltan.join(" · ")}` : (c.error ?? "No se pudo guardar la cita.") };
    }
    const r = await registrarPrueba(
      procesoId,
      { resultado: d.resultado, rutaEscrita: d.rutaEscrita, partesMotor: d.partesMotor, clasesSugeridas: d.clasesSugeridas, observacion: d.observacion, fecha: d.fecha },
      actor
    );
    if (!r.ok) {
      refrescar();
      return { ok: false, error: r.error };
    }
    if (d.resultado !== "aprobo") {
      refrescar();
      return { ok: true };
    }
    const ex = await examenesAMano(procesoId, d.examenes, actor);
    refrescar();
    // La prueba ya quedó: si falla la cita de exámenes, se dice y se hace después desde aquí mismo.
    return ex.ok ? ex : { ok: true, aviso: `La prueba quedó guardada, pero la cita a exámenes no: ${ex.error}` };
  } catch (e) {
    return fallo(e);
  }
}

/** Ya quedó «pasa a exámenes»: cita a la fase 1 (y envía) o registra la cita hecha por fuera. */
export async function examenesAManoDesdeFicha(procesoId: string, ex: ExamenesAMano): Promise<Resultado> {
  try {
    const perms = await exigirEdicion();
    const r = await examenesAMano(procesoId, ex, actorUsuario(perms));
    refrescar();
    return r;
  } catch (e) {
    return fallo(e);
  }
}

/** Preselección → Antecedentes, revisado por una persona. */
export async function pasarAAntecedentes(procesoId: string, nota: string): Promise<Resultado> {
  try {
    const perms = await exigirEdicion();
    const n = String(nota ?? "").trim().slice(0, 500);
    if (n.length < 5) return { ok: false, error: "Escriba por qué pasa a antecedentes sin la preselección automática." };
    await cambiarEstadoProceso(procesoId, "antecedentes", { actor: actorUsuario(perms), detalle: { motivo: `Movido en el tablero: ${n}` } });
    refrescar();
    return { ok: true };
  } catch (e) {
    return fallo(e);
  }
}

/** Llegó a la prueba de manejo (la cita queda «asistió»). */
export async function llegoALaPrueba(procesoId: string): Promise<Resultado> {
  try {
    const perms = await exigirEdicion();
    const cita = await citaVigenteDeProceso(procesoId);
    if (!cita || cita.tipo !== "prueba_manejo") return { ok: false, error: "No tiene una cita de prueba de manejo en pie: primero cítelo." };
    const r = await marcarLlegada(cita.id, actorUsuario(perms));
    refrescar();
    return r.ok ? { ok: true } : { ok: false, error: r.error };
  } catch (e) {
    return fallo(e);
  }
}

/** Prueba de manejo: va a escuela. */
export async function pasarAEscuela(procesoId: string, observacion: string, clases: number | null): Promise<Resultado> {
  try {
    const perms = await exigirEdicion();
    const r = await registrarPrueba(procesoId, { resultado: "escuela", clasesSugeridas: clases, observacion }, actorUsuario(perms));
    refrescar();
    return r.ok ? { ok: true } : { ok: false, error: r.error };
  } catch (e) {
    return fallo(e);
  }
}

/**
 * Aprobó la prueba de manejo (o terminó la escuela) y «Listo para exámenes»:
 * cita la fase 1 en el laboratorio, le envía el mensaje y la orden.
 */
export async function pasarAExamenesDesdeFicha(procesoId: string, observacion: string): Promise<Resultado> {
  try {
    const perms = await exigirEdicion();
    const actor = actorUsuario(perms);
    // Si ya quedó guardado (el profesor aprobó y falta «Listo para exámenes»), solo se envía.
    let r = await enviarAExamenes(procesoId, actor);
    if (!r.ok) {
      const { data: p } = await createAdminClient().from("procesos_contratacion").select("estado").eq("id", procesoId).maybeSingle();
      const obs = String(observacion ?? "").trim() || "Desde la ficha (tablero).";
      const g = p?.estado === "en_escuela"
        ? await registrarClase(procesoId, { resultado: "listo", observacion: obs }, actor)
        : await registrarPrueba(procesoId, { resultado: "aprobo", observacion: obs }, actor);
      if (!g.ok) return { ok: false, error: g.error };
      r = await enviarAExamenes(procesoId, actor);
    }
    refrescar();
    return r.ok ? { ok: true, envio: r.envio } : { ok: false, error: r.error };
  } catch (e) {
    return fallo(e);
  }
}

/** Fase 1 apta (cita la fase 2 y le avisa) o fase 2 apta (pasa a reconocimiento). */
export async function faseAptaDesdeFicha(procesoId: string, fase: 1 | 2, observacion: string): Promise<Resultado> {
  try {
    const perms = await exigirEdicion();
    const r = await registrarExamen(procesoId, { fase: fase === 2 ? 2 : 1, resultado: "apto", observacion }, actorUsuario(perms));
    refrescar();
    return r.ok ? { ok: true, envio: r.envio } : { ok: false, error: r.error };
  } catch (e) {
    return fallo(e);
  }
}

/**
 * «Revisar ahora» al soltar la tarjeta en «Listo para contratar» (25-nov-2026):
 * pone la etapa de acuerdo con las condiciones. Si le falta algo, lo dice.
 */
export async function revisarListoDesdeFicha(procesoId: string): Promise<Resultado> {
  try {
    const perms = await exigirEdicion();
    const { sincronizarListoContratar } = await import("@/lib/seleccion/listo-contratar-servidor");
    const r = await sincronizarListoContratar(String(procesoId), actorUsuario(perms));
    refrescar();
    if (r.estado === "listo_contratar") return { ok: true };
    const { condicionesDeProceso } = await import("@/lib/seleccion/contratacion-servidor");
    const { listoParaContratar } = await import("@/lib/seleccion/contratacion");
    const c = await condicionesDeProceso(String(procesoId));
    if (!c.exigir) return { ok: false, error: "Las condiciones para contratar están apagadas (Selección › Tiempos y reglas): nadie pasa solo a «Listo para contratar»." };
    const { faltan } = listoParaContratar(c.condiciones);
    return { ok: false, error: faltan.length ? `Todavía no está listo. Falta: ${faltan.join("; ")}.` : "Todavía no está en las últimas etapas (fase 2 de exámenes o reconocimiento de ruta)." };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "No se pudo revisar." };
  }
}

/** Las tarjetas del tablero de un mes (AAAA-MM) o «todos» (27-nov-2026). */
export async function tableroDelMes(mes: string): Promise<ProcesoContratacion[]> {
  const perms = await getCurrentPermissions();
  if (!canAccess(perms, "candidatos")) throw new Error(mensajeSinPermiso(perms, "Sin permisos para ver candidatos."));
  const { leerTablero } = await import("@/lib/contratacion/tablero-servidor");
  return (await leerTablero(mes)) as unknown as ProcesoContratacion[];
}
