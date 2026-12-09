/**
 * Condiciones para contratar (entrega 3, H2): lee lo que hace falta y lo pasa
 * por `condicionesContratar` (./contratacion, puro). Lo usa
 * `cambiarEstadoProceso` al pasar a «Contratado» y la ficha para mostrar qué
 * falta. Solo servidor; quien llama revisa los permisos.
 */
import { createAdminClient } from "@/lib/supabase/admin";
import { registrarEvento, type ActorProceso } from "@/lib/contratacion/servidor";
import { rutasAprendidas } from "./agenda";
import { avanceRutas } from "./rutas";
import { rutasObligatorias } from "./rutas-servidor";
import { leerAjustesAgenda } from "./agenda-servidor";
import { estadosCarpeta, itemsCarpeta } from "./carpeta-servidor";
import { condicionesContratar, type Condicion } from "./contratacion";
import { examenesDeProceso } from "./examenes-servidor";
import { diaContratacionDeProceso } from "./dia-contratacion-servidor";
import { pedirDiaContratacion } from "./dia-contratacion";
import { evaluarAntecedentesProceso, leerAjustes, valorAjuste } from "./servidor";
import type { VeredictoAntecedentes } from "./antecedentes";

export interface CondicionesProceso {
  /** Ajuste `contratar_exige_condiciones`: en «no» no se exige nada. */
  exigir: boolean;
  ok: boolean;
  condiciones: Condicion[];
  faltan: string[];
  aprobadaPor: string | null;
  aprobadaAt: string | null;
}

/** Qué cumple y qué le falta al proceso para contratarlo. */
export async function condicionesDeProceso(procesoId: string): Promise<CondicionesProceso> {
  const db = createAdminClient();
  const [ajustes, agenda, examenes, items, carpeta, salidas, proc, reco, obligatorias, evaluacion, guardado] = await Promise.all([
    leerAjustes().catch(() => []),
    leerAjustesAgenda(),
    examenesDeProceso(procesoId),
    itemsCarpeta(),
    estadosCarpeta(procesoId),
    db.from("seleccion_reconocimientos_ruta").select("ruta, resultado").eq("proceso_id", procesoId),
    db.from("procesos_contratacion").select("cedula, reingreso, aprobacion_contratacion_at, aprobacion_contratacion_por").eq("id", procesoId).maybeSingle(),
    // Aparte: sin la migración 20261124203802 no existe y no debe tumbar lo demás.
    db.from("procesos_contratacion").select("reconocimiento_estado").eq("id", procesoId).maybeSingle(),
    rutasObligatorias(),
    // Antecedentes con las reglas vigentes; si falla, lo guardado en el proceso.
    evaluarAntecedentesProceso(procesoId).catch(() => null),
    db.from("procesos_contratacion").select("antecedentes, antecedentes_resultado, antecedentes_decision").eq("id", procesoId).maybeSingle(),
  ]);
  // Sin la migración de la entrega 3 no hay columnas de aprobación ni tablas: no se exige nada.
  const sinMigracion = examenes == null || proc.error != null;
  const exigir = !sinMigracion && valorAjuste<unknown>(ajustes, "contratar_exige_condiciones", true) !== false;
  // 5-dic-2026: psicotécnica, entrevista e inducción se exigen, quedan opcionales o no se piden.
  const pedir = pedirDiaContratacion((clave) => valorAjuste<unknown>(ajustes, clave, undefined));
  const exigePsicotecnica = pedir.psicotecnica === "exigir";
  const exigeDia = exigePsicotecnica || pedir.entrevista === "exigir" || pedir.induccion === "exigir";
  const p = proc.data as { cedula: string; reingreso: boolean | null; aprobacion_contratacion_at: string | null; aprobacion_contratacion_por: string | null } | null;
  // La de Gestivo con concepto de la psicóloga o la de una IPS: vale la más reciente (entrega 4).
  const dia = exigeDia && p ? await diaContratacionDeProceso(procesoId) : null;
  const psico = exigePsicotecnica && dia ? dia.psicotecnica.vigente : null;
  const g = (guardado.error ? null : guardado.data) as { antecedentes: string | null; antecedentes_resultado: string | null; antecedentes_decision: string | null } | null;
  const hayConsultas = !!evaluacion?.fuentes.some((f) => f.estado !== "sin_consultar");
  const antecedentes = {
    veredicto: (hayConsultas ? evaluacion!.veredicto : (g?.antecedentes_resultado as VeredictoAntecedentes | null)) ?? null,
    decision: evaluacion?.decision ?? g?.antecedentes_decision ?? null,
    legado: g?.antecedentes ?? null,
  };
  const r = condicionesContratar({
    antecedentes,
    examenes: examenes ?? [],
    rutasAprendidas: rutasAprendidas((salidas.data ?? []) as { ruta: string; resultado: string }[]).length,
    rutasMinimas: agenda.rutasMinimas,
    rutas: avanceRutas(rutasAprendidas((salidas.data ?? []) as { ruta: string; resultado: string }[]), agenda.rutasMinimas, obligatorias),
    reingreso: p?.reingreso === true,
    reconocimientoFinalizado: !reco.error && reco.data?.reconocimiento_estado === "finalizado",
    itemsCarpeta: items,
    carpeta,
    aprobada: !!p?.aprobacion_contratacion_at,
    exigePsicotecnica,
    psicotecnica: psico?.resultado ?? null,
    psicotecnicaDetalle: psico?.detalle,
    // Sin las columnas (migración de la entrega 4) no se puede registrar: no se exige.
    ...(pedir.entrevista === "exigir" && dia?.disponible ? { entrevista: { hecha: !!dia.entrevista.at } } : {}),
    ...(pedir.induccion === "exigir" && dia?.disponible ? { induccion: { hecha: !!dia.induccion.at } } : {}),
  });
  return { exigir, ...r, aprobadaPor: p?.aprobacion_contratacion_por ?? null, aprobadaAt: p?.aprobacion_contratacion_at ?? null };
}

/** Visto bueno de la directora para contratar (o quitarlo). */
export async function aprobarContratacion(procesoId: string, aprobar: boolean, actor: ActorProceso): Promise<{ ok: boolean; error?: string }> {
  const { error } = await createAdminClient()
    .from("procesos_contratacion")
    .update(aprobar ? { aprobacion_contratacion_at: new Date().toISOString(), aprobacion_contratacion_por: actor.userEmail } : { aprobacion_contratacion_at: null, aprobacion_contratacion_por: null })
    .eq("id", procesoId);
  if (error) return { ok: false, error: `No se pudo guardar (${error.message}). ¿Falta aplicar la migración de la entrega 3?` };
  await registrarEvento(procesoId, { tipo: "dato", detalle: { aprobacion_contratacion: aprobar } }, actor);
  return { ok: true };
}
