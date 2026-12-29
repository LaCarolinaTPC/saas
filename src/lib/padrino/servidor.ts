/**
 * Operaciones internas del Plan Padrino (solo servidor, sin "use server": no
 * se exponen como acciones). Quien las llama ya verificó los permisos.
 */

import { revalidatePath } from "next/cache";
import { createAdminClient } from "@/lib/supabase/admin";
import { fechaRegistro, getPoliticaPorId, getPoliticas, hoyBogota, validar } from "./datos";
import { ESTADOS_DECISION, bloqueantesNoCumplidos, hitosPorBeneficiario, politicaVigente, resumenDecision } from "./reglas";
import type { LetraEsquema } from "./politica";
import { estadoReferidoPorHitos, evaluarHito, filaIncentivo, type HechosPermanencia } from "./hitos";

type Actor = { userId: string | null; userEmail: string | null };

export async function bitacora(referidoId: string, accion: string, detalle: Record<string, unknown>, actor: Actor) {
  const { error } = await createAdminClient().from("padrino_eventos").insert({
    referido_id: referidoId,
    accion,
    detalle,
    user_id: actor.userId,
    usuario_email: actor.userEmail,
  });
  if (error) console.error("[padrino] no se pudo escribir la bitácora:", error.message);
}

/**
 * Al abrir un referido que todavía se está decidiendo (Registrado o En
 * validación), recalcula el tipo de ingreso y el esquema con los datos de hoy
 * y, si cambiaron, los guarda con los requisitos al día y lo deja en la
 * bitácora (7-dic-2026: un reintegro quedó guardado como «nuevo» y seguía así
 * hasta que alguien pulsara «Revalidar»). Si nada cambió, no escribe. Nunca
 * lanza: no debe impedir abrir la ficha.
 */
export async function ponerEsquemaAlDia(referidoId: string): Promise<void> {
  try {
    const admin = createAdminClient();
    const { data: r } = await admin.from("padrino_referidos").select("*").eq("id", referidoId).maybeSingle();
    if (!r || r.anulado_at || !ESTADOS_DECISION.includes(r.estado as string)) return;
    const politica = await getPoliticaPorId(r.politica_id as string, admin);
    const { validacion, esquema } = await validar((r.proceso_id as string | null) ?? null, r.cedula_padrino as string, admin, {
      politica,
      referidoId,
      experienciaCertificada: r.certificado_validado_at ? Boolean(r.experiencia_certificada) : null,
      registradoEl: fechaRegistro(r),
      cedula: r.cedula_referido as string,
      nombre: r.nombre_referido as string | null,
    });
    const antes = { esquema: r.esquema ?? null, tipo_ingreso: r.tipo_ingreso ?? null, meses_fuera: r.meses_fuera ?? null, sin_bonificacion_motivo: r.sin_bonificacion_motivo ?? null };
    const despues = { esquema: esquema.esquema, tipo_ingreso: esquema.tipoIngreso, meses_fuera: esquema.mesesFuera, sin_bonificacion_motivo: esquema.sinBonificacion };
    // Sin la migración de la v3 no existe tipo_ingreso: no hay con qué comparar.
    if (!("tipo_ingreso" in r) || JSON.stringify(antes) === JSON.stringify(despues)) return;
    const ahora = new Date().toISOString();
    const { data: upd, error } = await admin
      .from("padrino_referidos")
      .update({ ...despues, validacion, validacion_at: ahora, updated_at: ahora })
      .eq("id", referidoId)
      .in("estado", ESTADOS_DECISION)
      .select("id");
    if (error || !upd?.length) return;
    await bitacora(referidoId, "revalidacion", { automatico: true, motivo: esquema.dato, esquema_antes: antes, esquema_despues: despues, antes: r.validacion, despues: validacion, esquema: esquema.esquema, sin_bonificacion: esquema.sinBonificacion }, { userId: null, userEmail: "Sistema" });
  } catch (e) {
    console.error("[padrino] no se pudo poner al día el esquema:", e);
  }
}

/** revalidatePath fuera de una petición de Next (baterías de prueba) lanza: aquí no debe impedir nada. */
function revalidar(ruta: string) {
  try {
    revalidatePath(ruta);
  } catch {
    /* fuera de Next */
  }
}

/**
 * Si el proceso del referido ya está en "contratado", lo pasa a Contratado con
 * la fecha de ingreso: la de contrato del proceso; si no la tiene, la de
 * (re)ingreso del conductor; si tampoco, hoy. La llaman la decisión de
 * elegibilidad y Procesos de contratación al guardar. Nunca lanza: un fallo
 * aquí no debe impedir guardar el proceso.
 *
 * 27-nov-2026 (reunión de soporte: el plan se activa el día que se contrata):
 * si al contratar el referido seguía en Registrado o En validación, se
 * revalida con la fecha de contratación; si ningún requisito que bloquea
 * falla, queda elegible solo (con lo que hay que revisar anotado en la
 * bitácora) y sigue a Contratado. Si alguno bloquea, se queda en validación
 * con los requisitos al día para que Gestión Humana decida.
 */
export async function sincronizarConProceso(procesoId: string | null, actor: Actor) {
  if (!procesoId) return;
  try {
    const admin = createAdminClient();
    const { data: p } = await admin.from("procesos_contratacion").select("estado, fecha_contrato").eq("id", procesoId).maybeSingle();
    if (p?.estado !== "contratado") return;
    const { data: pendientes } = await admin
      .from("padrino_referidos")
      .select("*")
      .eq("proceso_id", procesoId)
      .in("estado", ["registrado", "en_validacion"])
      .is("anulado_at", null);
    for (const r of pendientes ?? []) {
      const fecha = await fechaIngresoDe(r.cedula_referido as string, (p.fecha_contrato as string | null) ?? null);
      const { validacion } = await validar(procesoId, r.cedula_padrino as string, admin, {
        referidoId: r.id as string,
        experienciaCertificada: r.certificado_validado_at ? Boolean(r.experiencia_certificada) : null,
        fechaIngreso: fecha.fecha,
        registradoEl: fechaRegistro(r),
      });
      const res = resumenDecision(validacion);
      const ahora = new Date().toISOString();
      if (res.bloqueantes) {
        await admin.from("padrino_referidos").update({ validacion, validacion_at: ahora, updated_at: ahora }).eq("id", r.id);
        await bitacora(r.id as string, "contratado_sin_decidir", { fecha_ingreso: fecha.fecha, bloqueantes: res.bloqueantes, nota: "Se contrató con requisitos que bloquean: Gestión Humana decide la elegibilidad (o la aprueba como excepción)." }, actor);
        continue;
      }
      const { error: eE } = await admin
        .from("padrino_referidos")
        .update({ estado: "elegible", validacion, validacion_at: ahora, elegibilidad_observacion: "Elegible al contratar (sin requisitos que bloqueen).", elegibilidad_at: ahora, updated_at: ahora })
        .eq("id", r.id)
        .in("estado", ["registrado", "en_validacion"]);
      if (!eE) {
        const revisar = [...validacion.padrino, ...validacion.referido].filter((x) => x.estado === "revisar").map((x) => `${x.codigo}: ${x.dato}`);
        await bitacora(r.id as string, "elegible_al_contratar", { fecha_ingreso: fecha.fecha, revisar }, actor);
      }
    }
    const { data: refs, error } = await admin
      .from("padrino_referidos")
      .select("id, cedula_referido")
      .eq("proceso_id", procesoId)
      .eq("estado", "elegible")
      .is("anulado_at", null);
    // Sin la migración aplicada la tabla no existe: no hay nada que sincronizar.
    if (error || !refs?.length) return;
    for (const r of refs) {
      const { fecha, fuente } = await fechaIngresoDe(r.cedula_referido as string, (p.fecha_contrato as string | null) ?? null);
      const { error: e } = await admin
        .from("padrino_referidos")
        .update({ estado: "contratado", fecha_ingreso: fecha, updated_at: new Date().toISOString() })
        .eq("id", r.id)
        .eq("estado", "elegible");
      if (!e) {
        await bitacora(r.id as string, "contratado", { fecha_ingreso: fecha, fuente }, actor);
        await ajustarAlContratar(r.id as string, actor);
        await crearHitos(r.id as string, actor);
      }
    }
    revalidar("/candidatos/plan-padrino");
  } catch (e) {
    console.error("[padrino] no se pudo sincronizar con el proceso:", e);
  }
}

/** Fecha de ingreso del referido: la de contrato del proceso; si no, la de (re)ingreso del conductor; si no, hoy. */
async function fechaIngresoDe(cedula: string, fechaContrato: string | null): Promise<{ fecha: string; fuente: string }> {
  if (fechaContrato) return { fecha: fechaContrato, fuente: "fecha de contrato del proceso" };
  const { data: c } = await createAdminClient().from("conductores").select("fecha_ingreso, fecha_reingreso").eq("cedula", cedula).maybeSingle();
  const delConductor = (c?.fecha_reingreso as string | null) ?? (c?.fecha_ingreso as string | null) ?? null;
  return delConductor ? { fecha: delConductor, fuente: "ingreso del conductor" } : { fecha: hoyBogota(), fuente: "fecha de hoy" };
}

/** Estados del referido que se cierran solos si el proceso no termina en contratación. */
const ABIERTOS_ANTES_DE_CONTRATAR = ["registrado", "en_validacion", "elegible"];

/**
 * El proceso de selección se cerró sin contratar (27-nov-2026): el referido que
 * seguía antes de la contratación pasa a «No contratado» con la causa, y queda
 * en la bitácora. Antes había que cerrarlo a mano y la lista crecía con
 * aspirantes que nunca se contrataron. Nunca lanza.
 */
export async function cerrarReferidoPorProceso(procesoId: string, causa: string | null, actor: Actor) {
  try {
    const admin = createAdminClient();
    const { data: refs, error } = await admin
      .from("padrino_referidos")
      .select("id, estado")
      .eq("proceso_id", procesoId)
      .in("estado", ABIERTOS_ANTES_DE_CONTRATAR)
      .is("anulado_at", null);
    if (error || !refs?.length) return;
    const observacion = `Proceso de selección cerrado${causa ? `: ${causa}` : ""}.`;
    for (const r of refs) {
      const { error: e } = await admin
        .from("padrino_referidos")
        .update({ estado: "no_contratado", cierre_observacion: observacion, updated_at: new Date().toISOString() })
        .eq("id", r.id)
        .in("estado", ABIERTOS_ANTES_DE_CONTRATAR);
      if (!e) await bitacora(r.id as string, "no_contratado", { automatico: true, causa, estado_anterior: r.estado }, actor);
    }
    revalidar("/candidatos/plan-padrino");
  } catch (e) {
    console.error("[padrino] no se pudo cerrar el referido con el proceso:", e);
  }
}

/**
 * El proceso se reabrió (la persona volvió a escribir o Gestión Humana lo
 * reabrió): el referido que se había cerrado solo vuelve a «En validación»
 * para decidir otra vez. Solo los cerrados automáticamente. Nunca lanza.
 */
export async function reabrirReferidoPorProceso(procesoId: string, actor: Actor) {
  try {
    const admin = createAdminClient();
    const { data: refs, error } = await admin
      .from("padrino_referidos")
      .select("id")
      .eq("proceso_id", procesoId)
      .eq("estado", "no_contratado")
      .is("anulado_at", null);
    if (error || !refs?.length) return;
    for (const r of refs) {
      const { data: ultimo } = await admin
        .from("padrino_eventos")
        .select("accion, detalle")
        .eq("referido_id", r.id)
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle();
      if (ultimo?.accion !== "no_contratado" || (ultimo.detalle as { automatico?: boolean } | null)?.automatico !== true) continue;
      const { error: e } = await admin
        .from("padrino_referidos")
        .update({ estado: "en_validacion", cierre_observacion: null, updated_at: new Date().toISOString() })
        .eq("id", r.id)
        .eq("estado", "no_contratado");
      if (!e) await bitacora(r.id as string, "reabierto", { automatico: true, motivo: "El proceso de selección se reabrió." }, actor);
    }
    revalidar("/candidatos/plan-padrino");
  } catch (e) {
    console.error("[padrino] no se pudo reabrir el referido con el proceso:", e);
  }
}

/**
 * Prerregistro (F4): el padrino registró la hoja de vida del candidato antes
 * de que empezara la selección, sin proceso. Cuando se crea o se guarda un
 * proceso de contratación con esa cédula, el registro se enlaza solo, se
 * revalida con su versión de la política y pasa a En validación. Queda en la
 * bitácora. Nunca lanza: no debe impedir guardar el proceso.
 */
export async function enlazarPrerregistro(procesoId: string | null, actor: Actor) {
  if (!procesoId) return;
  try {
    const admin = createAdminClient();
    const { data: p } = await admin.from("procesos_contratacion").select("id, cedula, candidate_id, fecha_creacion").eq("id", procesoId).maybeSingle();
    const cedula = String(p?.cedula ?? "").trim();
    if (!p || !cedula) return;
    const { data: r, error } = await admin
      .from("padrino_referidos")
      .select("*")
      .eq("cedula_referido", cedula)
      .is("proceso_id", null)
      .is("anulado_at", null)
      .maybeSingle();
    // Sin la tabla (migración sin aplicar) o sin prerregistro: no hay nada que enlazar.
    if (error || !r) return;
    const politica = await getPoliticaPorId(r.politica_id as string, admin);
    const { validacion, esquema } = await validar(procesoId, r.cedula_padrino as string, admin, {
      politica,
      referidoId: r.id as string,
      experienciaCertificada: r.certificado_validado_at ? Boolean(r.experiencia_certificada) : null,
      registradoEl: fechaRegistro(r),
    });
    const { data: upd, error: e } = await admin
      .from("padrino_referidos")
      .update({
        proceso_id: procesoId,
        candidate_id: r.candidate_id ?? p.candidate_id ?? null,
        estado: r.estado === "registrado" ? "en_validacion" : r.estado,
        validacion,
        validacion_at: new Date().toISOString(),
        esquema: esquema.esquema,
        tipo_ingreso: esquema.tipoIngreso,
        meses_fuera: esquema.mesesFuera,
        sin_bonificacion_motivo: esquema.sinBonificacion,
        updated_at: new Date().toISOString(),
      })
      .eq("id", r.id)
      .is("proceso_id", null)
      .select("id");
    if (e || !upd?.length) return;
    await bitacora(r.id as string, "enlazado_proceso", { proceso_id: procesoId, proceso_creado: p.fecha_creacion, politica: politica?.version ?? null, validacion }, actor);
    revalidar("/candidatos/plan-padrino");
  } catch (e) {
    console.error("[padrino] no se pudo enlazar el prerregistro con el proceso:", e);
  }
}

/**
 * Al contratar, antes de crear los hitos:
 *  1. La versión de la política que manda es la vigente en la FECHA DE
 *     INGRESO (alcance de la política: «referidos que ingresen a partir de la
 *     fecha de vigencia»). Al registrar se le asignó la vigente ese día; si
 *     cambió, se reasigna y queda en la bitácora.
 *  2. Se recalcula el esquema con esa versión (p. ej. un reintegro pasa a C,
 *     o queda sin bonificación).
 *  3. Se evalúan otra vez todos los requisitos, incluidos los que se
 *     verifican al contratar (licencia, antecedentes, exámenes, PESV). Si uno
 *     que bloquea no se cumple, no se crean hitos y queda el motivo.
 * Nunca lanza: lo que falle queda en la consola y los hitos se crean igual
 * con lo que ya tenía el registro.
 */
export async function ajustarAlContratar(referidoId: string, actor: Actor) {
  try {
    const admin = createAdminClient();
    const { data: r } = await admin.from("padrino_referidos").select("*").eq("id", referidoId).maybeSingle();
    if (!r || r.anulado_at || r.estado !== "contratado" || !r.fecha_ingreso || !r.proceso_id) return;
    const politicas = await getPoliticas(admin);
    const vigente = politicaVigente(politicas, r.fecha_ingreso as string);
    const actual = politicas.find((x) => x.id === r.politica_id) ?? null;
    const politica = vigente ?? actual;
    if (!politica) return;

    const { validacion, esquema } = await validar(r.proceso_id as string, r.cedula_padrino as string, admin, {
      politica,
      referidoId,
      experienciaCertificada: r.certificado_validado_at ? Boolean(r.experiencia_certificada) : null,
      fechaIngreso: r.fecha_ingreso as string,
      registradoEl: fechaRegistro(r),
    });
    const bloqueantes = bloqueantesNoCumplidos([...validacion.padrino, ...validacion.referido].filter((x) => x.momento === "contratacion"));
    const cambios: Record<string, unknown> = {
      politica_id: politica.id,
      esquema: esquema.esquema,
      tipo_ingreso: esquema.tipoIngreso,
      meses_fuera: esquema.mesesFuera,
      sin_bonificacion_motivo: esquema.sinBonificacion,
      validacion_contratacion: validacion,
      hitos_bloqueados_motivo: bloqueantes.length ? `Al contratar no se cumple: ${bloqueantes.map((b) => `${b.codigo} ${b.titulo} (${b.dato})`).join("; ")}` : null,
      updated_at: new Date().toISOString(),
    };
    const { error } = await admin.from("padrino_referidos").update(cambios).eq("id", referidoId).eq("estado", "contratado");
    if (error) {
      // Sin la migración de la v3 no existen las columnas nuevas: se deja como estaba.
      console.error("[padrino] no se pudo ajustar el referido al contratar:", error.message);
      return;
    }
    if (actual?.id !== politica.id) {
      await bitacora(referidoId, "version_ajustada", { antes: actual?.version ?? null, despues: politica.version, fecha_ingreso: r.fecha_ingreso }, actor);
    }
    if (r.esquema !== esquema.esquema || esquema.sinBonificacion) {
      await bitacora(referidoId, "cambio_esquema", { esquema_antes: r.esquema, esquema_despues: esquema.esquema, motivo: esquema.dato, sin_bonificacion: esquema.sinBonificacion }, actor);
    }
    await bitacora(referidoId, "validacion_contratacion", { politica: politica.version, validacion, bloqueantes: bloqueantes.map((b) => b.codigo) }, actor);
  } catch (e) {
    console.error("[padrino] no se pudo ajustar el referido al contratar:", e);
  }
}

// ── Hitos (fase 2) ──────────────────────────────────────────────────────────

/**
 * Crea los hitos del esquema del referido contratado (fecha de ingreso + N
 * meses calendario), uno por beneficiario con pago mayor que cero, y lo pasa
 * a En seguimiento. Idempotente: no duplica hitos que ya existan. Desde aquí
 * el esquema ya no cambia.
 *
 * No crea nada si el ingreso no da derecho a bonificación
 * (`sin_bonificacion_motivo`) o si al contratar falló un requisito que
 * bloquea (`hitos_bloqueados_motivo`): el referido se queda en Contratado con
 * el motivo a la vista, para que lo resuelvan (anular o revalidar).
 */
export async function crearHitos(referidoId: string, actor: Actor) {
  const admin = createAdminClient();
  const { data: r } = await admin.from("padrino_referidos").select("*").eq("id", referidoId).maybeSingle();
  if (!r || r.anulado_at || r.estado !== "contratado" || !r.fecha_ingreso) return;
  if (r.sin_bonificacion_motivo || r.hitos_bloqueados_motivo) return;
  const politicas = await getPoliticas(admin, { borradores: true });
  const politica = politicas.find((x) => x.id === r.politica_id);
  if (!politica) return;
  const esquema = r.esquema as LetraEsquema;
  const hitos = hitosPorBeneficiario(politica.parametros, esquema, r.fecha_ingreso as string);
  if (!hitos.length) return;
  const filas = hitos.map((h) => ({
    referido_id: referidoId,
    numero: h.numero,
    descripcion: h.descripcion,
    meses: h.meses,
    valor: h.valor,
    requiere_desempeno: h.requiere_desempeno,
    fecha_causacion: h.fechaCausacion!,
    beneficiario: h.beneficiario,
    cedula_beneficiario: h.beneficiario === "padrino" ? r.cedula_padrino : r.cedula_referido,
    nombre_beneficiario: h.beneficiario === "padrino" ? r.nombre_padrino : r.nombre_referido,
  }));
  const { error } = await admin.from("padrino_hitos").upsert(filas, { onConflict: "referido_id,numero,beneficiario", ignoreDuplicates: true });
  if (error) {
    console.error("[padrino] no se pudieron crear los hitos:", error.message);
    return;
  }
  await admin.from("padrino_referidos").update({ estado: "en_seguimiento", updated_at: new Date().toISOString() }).eq("id", referidoId).eq("estado", "contratado");
  await bitacora(referidoId, "hitos_creados", { esquema, politica: politica.version, hitos: hitos.map((h) => ({ numero: h.numero, beneficiario: h.beneficiario, valor: h.valor, fecha: h.fechaCausacion })) }, actor);
}

/** Recalcula el estado del referido en seguimiento a partir de sus hitos. */
export async function actualizarEstadoReferido(referidoId: string, actor: Actor) {
  const admin = createAdminClient();
  const [{ data: r }, { data: hitos }] = await Promise.all([
    admin.from("padrino_referidos").select("estado, anulado_at").eq("id", referidoId).maybeSingle(),
    admin.from("padrino_hitos").select("estado").eq("referido_id", referidoId),
  ]);
  if (!r || r.anulado_at || r.estado !== "en_seguimiento") return;
  const nuevo = estadoReferidoPorHitos(hitos ?? []);
  if (nuevo === "en_seguimiento") return;
  await admin.from("padrino_referidos").update({ estado: nuevo, updated_at: new Date().toISOString() }).eq("id", referidoId);
  await bitacora(referidoId, nuevo, {}, actor);
}

const enLotes = <T,>(xs: T[], n = 200) => Array.from({ length: Math.ceil(xs.length / n) }, (_, i) => xs.slice(i * n, i * n + n));
const fechaBogota = (ts: string) => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Bogota" }).format(new Date(ts));

/**
 * Cálculo diario (spec RQ-05): crea los hitos que falten y reevalúa los
 * pendientes cuya fecha ya llegó, y también los futuros de un referido que ya
 * se retiró, para que no siga «En seguimiento». Corre después del sync de GEMA (cron de
 * las 3:00 a. m.) y a mano desde la bandeja. Devuelve un resumen.
 */
export async function evaluarHitos(hoy: string, actor: Actor) {
  const admin = createAdminClient();
  const resumen = { hitosCreados: 0, evaluados: 0, porAprobar: 0, noCausados: 0, cancelados: 0, enEspera: 0, incentivos: 0 };
  // Pagos que quedaron sin su fila de incentivos (p. ej. si falló al marcarlos).
  resumen.incentivos = await sincronizarIncentivos(actor);

  // 1. Contratados que todavía no tienen hitos (p. ej. si falló la creación).
  const { data: sinHitos, error: e0 } = await admin.from("padrino_referidos").select("id").eq("estado", "contratado").is("anulado_at", null);
  if (e0) throw new Error(`Plan Padrino: ${e0.message}`);
  for (const r of sinHitos ?? []) {
    await crearHitos(r.id as string, actor);
    resumen.hitosCreados++;
  }

  // 2. Pendientes de referidos vigentes: los futuros solo cambian si el referido se retiró.
  const { data: pendientes, error } = await admin
    .from("padrino_hitos")
    .select("*, padrino_referidos!inner(cedula_referido, cedula_padrino, fecha_ingreso, politica_id, anulado_at)")
    .eq("estado", "pendiente")
    .is("padrino_referidos.anulado_at", null)
    .order("fecha_causacion")
    .order("numero");
  if (error) throw new Error(`Plan Padrino: ${error.message}`);
  type Ref = { cedula_referido: string; cedula_padrino: string; fecha_ingreso: string; politica_id: string };
  const filas = (pendientes ?? []).map((h) => ({ ...h, ref: (Array.isArray(h.padrino_referidos) ? h.padrino_referidos[0] : h.padrino_referidos) as Ref }));
  if (!filas.length) return resumen;
  // Parámetros de la versión de cada referido: modo de empleados y si el padrino debe seguir activo.
  const politicas = new Map((await getPoliticas(admin, { borradores: true })).map((p) => [p.id, p.parametros]));

  const permanencia = await cargarPermanencia(filas.map((f) => f.ref.cedula_referido), filas.map((f) => f.ref.cedula_padrino), admin);

  const cancelados = new Map<string, number>();
  const tocados = new Set<string>();
  for (const f of filas) {
    // Ya cancelados: los hitos siguientes de este referido (la fila hermana del mismo número sí se evalúa).
    const corte = cancelados.get(f.referido_id as string);
    if (corte !== undefined && (f.numero as number) > corte) continue;
    const hechos = permanencia(f.ref.cedula_referido, f.ref.cedula_padrino);
    const params = politicas.get(f.ref.politica_id);
    const beneficiario = f.beneficiario === "referido" ? "referido" : "padrino";
    const res = evaluarHito(f.fecha_causacion as string, f.ref.fecha_ingreso, hoy, hechos, {
      beneficiario,
      modoEmpleados: params?.padrino.modo_empleados ?? "lista_blanca",
      padrinoDebeSeguirActivo: params?.padrino.debe_seguir_activo_para_cobrar ?? true,
    });
    // Su fecha no ha llegado y el referido sigue: no hay nada que evaluar todavía.
    if (res.estado === "pendiente" && (f.fecha_causacion as string) > hoy) continue;
    resumen.evaluados++;
    const ahora = new Date().toISOString();

    if (res.estado === "pendiente") {
      resumen.enEspera++;
      if (res.motivo !== f.motivo) await admin.from("padrino_hitos").update({ motivo: res.motivo, evaluacion: hechos, evaluado_at: ahora }).eq("id", f.id);
      continue;
    }
    const { error: eu } = await admin
      .from("padrino_hitos")
      .update({ estado: res.estado, motivo: res.motivo, evaluacion: hechos, evaluado_at: ahora, updated_at: ahora })
      .eq("id", f.id)
      .eq("estado", "pendiente");
    if (eu) continue;
    tocados.add(f.referido_id as string);
    if (res.estado === "por_aprobar") {
      resumen.porAprobar++;
      await bitacoraHito(f.referido_id as string, f.id as string, "hito_por_aprobar", { numero: f.numero, beneficiario }, actor);
    } else {
      resumen.noCausados++;
      await bitacoraHito(f.referido_id as string, f.id as string, "hito_no_causado", { numero: f.numero, beneficiario, motivo: res.motivo }, actor);
      if (res.cancelaSiguientes) {
        const { data: cs } = await admin
          .from("padrino_hitos")
          .update({ estado: "cancelado", motivo: `Cancelado: ${res.motivo}`, evaluado_at: ahora, updated_at: ahora })
          .eq("referido_id", f.referido_id)
          .eq("estado", "pendiente")
          .gt("numero", f.numero)
          .select("id");
        resumen.cancelados += cs?.length ?? 0;
        if (cs?.length) await bitacora(f.referido_id as string, "hitos_cancelados", { desde_hito: f.numero + 1, cantidad: cs.length, motivo: res.motivo }, actor);
        cancelados.set(f.referido_id as string, f.numero as number);
      }
    }
  }
  for (const id of tocados) await actualizarEstadoReferido(id, actor);
  revalidar("/candidatos/plan-padrino");
  return resumen;
}

/**
 * Hechos de permanencia (GEMA) de varios referidos y padrinos de una vez.
 * El padrino se busca en ambos vínculos (conductores y empleados), sin
 * depender del tipo congelado al registrar: un conductor que pasó a empleado
 * autorizado (o al revés) conserva el contrato vigente. Devuelve una función
 * que arma los hechos de un par referido-padrino.
 */
export async function cargarPermanencia(cedulasReferidos: string[], cedulasPadrinos: string[], admin = createAdminClient()) {
  const cedPadrinos = [...new Set(cedulasPadrinos)];
  const cedConductores = [...new Set([...cedulasReferidos, ...cedPadrinos])];
  type Cond = { estado: string; fecha_retiro: string | null; fecha_ingreso: string | null; fecha_reingreso: string | null };
  const conductores = new Map<string, Cond>();
  for (const lote of enLotes(cedConductores)) {
    const { data } = await admin.from("conductores").select("cedula, estado, fecha_retiro, fecha_ingreso, fecha_reingreso").in("cedula", lote);
    for (const c of data ?? []) {
      conductores.set(c.cedula as string, {
        estado: c.estado as string,
        fecha_retiro: (c.fecha_retiro as string | null) ?? null,
        fecha_ingreso: (c.fecha_ingreso as string | null) ?? null,
        fecha_reingreso: (c.fecha_reingreso as string | null) ?? null,
      });
    }
  }
  type Emp = { status: string; end_date: string | null; hire_date: string | null };
  const empleados = new Map<string, Emp>();
  const autorizaciones = new Map<string, { revocadoEl: string | null }>();
  // De varias filas del mismo empleado, la vigente; si no hay, la del retiro más reciente.
  const peso = (e: Emp) => `${e.status === "activo" || e.status === "periodo_prueba" ? 1 : 0}|${e.end_date ?? ""}|${e.hire_date ?? ""}`;
  for (const lote of enLotes(cedPadrinos)) {
    const [{ data: emps }, { data: auts }] = await Promise.all([
      admin.from("employees").select("document_number, status, end_date, hire_date").in("document_number", lote),
      // Con revocado_at incluido: la autorización se evalúa a la fecha de causación, no a la de hoy.
      admin.from("padrino_empleados_autorizados").select("cedula, revocado_at").in("cedula", lote),
    ]);
    for (const e of emps ?? []) {
      const fila: Emp = { status: e.status as string, end_date: (e.end_date as string | null) ?? null, hire_date: (e.hire_date as string | null) ?? null };
      const antes = empleados.get(e.document_number as string);
      if (!antes || peso(fila) > peso(antes)) empleados.set(e.document_number as string, fila);
    }
    for (const a of auts ?? []) autorizaciones.set(a.cedula as string, { revocadoEl: a.revocado_at ? fechaBogota(a.revocado_at as string) : null });
  }
  return (cedulaReferido: string, cedulaPadrino: string): HechosPermanencia => {
    const ref = conductores.get(cedulaReferido);
    const pc = conductores.get(cedulaPadrino);
    const pe = empleados.get(cedulaPadrino);
    return {
      referido: ref ? { estado: ref.estado, fechaRetiro: ref.fecha_retiro } : null,
      padrinoConductor: pc ? { estado: pc.estado, fechaRetiro: pc.fecha_retiro, inicio: pc.fecha_reingreso ?? pc.fecha_ingreso } : null,
      padrinoEmpleado: pe ? { status: pe.status, fechaRetiro: pe.end_date, inicio: pe.hire_date } : null,
      autorizacionEmpleado: autorizaciones.get(cedulaPadrino) ?? null,
    };
  };
}

/** Varios eventos de hito en una sola inserción (p. ej. la exportación a Excel). */
export async function bitacoraHitosLote(hitos: { referidoId: string; hitoId: string }[], accion: string, detalle: Record<string, unknown>, actor: Actor) {
  const admin = createAdminClient();
  for (const lote of enLotes(hitos, 500)) {
    const { error } = await admin.from("padrino_eventos").insert(
      lote.map((h) => ({ referido_id: h.referidoId, hito_id: h.hitoId, accion, detalle, user_id: actor.userId, usuario_email: actor.userEmail }))
    );
    if (error) console.error("[padrino] no se pudo escribir la bitácora del lote:", error.message);
  }
}

export async function bitacoraHito(referidoId: string, hitoId: string, accion: string, detalle: Record<string, unknown>, actor: Actor) {
  const { error } = await createAdminClient().from("padrino_eventos").insert({
    referido_id: referidoId,
    hito_id: hitoId,
    accion,
    detalle,
    user_id: actor.userId,
    usuario_email: actor.userEmail,
  });
  if (error) console.error("[padrino] no se pudo escribir la bitácora:", error.message);
}

// ── Incentivos (fase 3, RQ-12) ──────────────────────────────────────────────

/**
 * Registra en `incentivos` cada hito pagado que todavía no tenga su fila
 * (padrino_hitos.incentivo_id). Idempotente: se llama al marcar pagados y en
 * la evaluación diaria. Sin la migración 20261015201232 no hace nada.
 */
export async function sincronizarIncentivos(actor: Actor): Promise<number> {
  const admin = createAdminClient();
  const { data, error } = await admin
    .from("padrino_hitos")
    .select("*, padrino_referidos!inner(esquema, cedula_padrino, nombre_padrino, cedula_referido, nombre_referido)")
    .eq("estado", "pagado")
    .is("incentivo_id", null)
    .not("fecha_pago", "is", null);
  if (error || !data?.length) return 0;
  let n = 0;
  for (const h of data) {
    const ref = (Array.isArray(h.padrino_referidos) ? h.padrino_referidos[0] : h.padrino_referidos) as { esquema: string; cedula_padrino: string; nombre_padrino: string | null; cedula_referido: string; nombre_referido: string | null };
    const fila = filaIncentivo({
      fechaPago: h.fecha_pago as string,
      valor: Number(h.valor),
      esquema: ref.esquema,
      numero: h.numero as number,
      cedulaPadrino: ref.cedula_padrino,
      nombrePadrino: ref.nombre_padrino,
      cedulaReferido: ref.cedula_referido,
      beneficiario: h.beneficiario === "referido" ? "referido" : "padrino",
      nombreReferido: ref.nombre_referido,
    });
    const { data: inc, error: e1 } = await admin.from("incentivos").insert(fila).select("id").single();
    if (e1 || !inc) {
      console.error("[padrino] no se pudo registrar el incentivo:", e1?.message);
      continue;
    }
    // Si otro proceso ya enlazó el hito, se deshace la fila duplicada.
    const { data: enlazado } = await admin.from("padrino_hitos").update({ incentivo_id: inc.id }).eq("id", h.id).is("incentivo_id", null).select("id");
    if (!enlazado?.length) {
      await admin.from("incentivos").delete().eq("id", inc.id);
      continue;
    }
    n++;
    await bitacoraHito(h.referido_id as string, h.id as string, "hito_en_incentivos", { mes_entrega: fila.mes_entrega, concepto: fila.concepto, valor: fila.valor }, actor);
  }
  return n;
}
