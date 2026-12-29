/**
 * Consulta del SIMIT de un proceso: llama al proveedor configurado (Croma),
 * guarda cada consulta en verificaciones_externas, actualiza el SIMIT del
 * proceso y recalcula el semáforo. Exige la autorización de datos (Ley 1581).
 * Si Croma responde con un trabajo asíncrono, la consulta queda pendiente y
 * `resolverSimitPendientes` (cron de seguimiento) la termina. La licencia se
 * consulta igual en el RUNT (`consultarRuntProceso`), con `resolverRuntPendientes`.
 */
import { cromaPausado, siCromaActivo } from "./pausa";
import { encenderLasQueVolvieron, fuenteApagada, frenada, frenadas, mensajeApagada } from "./fuentes-apagadas-servidor";
import { esperarConsulta, hayConsultaEnCurso, tomarConsulta, unaALaVez } from "./en-curso";
import { apellidoEnNombre } from "./nombres";
import { esperasFuente, pasoFuente, porQueNoConsultarRnmc, quedaTiempo, tocaReintentar, type EsperasFuente, type FallaFuente } from "./reintentos";
import { completarConductaRnmc, proveedorRnmcPortal } from "./rnmc-portal";

/** ¿Se usa el portal de la Policía cuando Croma no responde? Ajuste `rnmc_respaldo_portal` (sin él, sí). */
async function respaldoPortalRnmc(): Promise<boolean> {
  try {
    const { leerAjustes, valorAjuste } = await import("@/lib/seleccion/servidor");
    return valorAjuste<unknown>(await leerAjustes(), "rnmc_respaldo_portal", true) !== false;
  } catch {
    return true;
  }
}
import { createAdminClient } from "@/lib/supabase/admin";
import { ACTOR_SISTEMA, registrarEvento, type ActorProceso } from "@/lib/contratacion/servidor";
import {
  evaluarAntecedentesProceso,
  leerReglas,
  motivoIdentidad,
  marcarListoParaCitar,
  marcarRevisionAntecedentes,
  reevaluarPreseleccion,
  runtSinRespuesta,
  simitObligatorio,
} from "@/lib/seleccion/servidor";
import { TEXTO_MOTIVO_IDENTIDAD, hallazgoDe, type EvaluacionAntecedentes } from "@/lib/seleccion/antecedentes";
import { categoriasDeLicencia, conservarRevision } from "@/lib/seleccion/preseleccion";
import { ESCENARIO_BASE, type EscenarioCroma } from "@/lib/seleccion/escenario-croma";
import { cedulaLeidaDeProceso } from "@/lib/seleccion/lectura-fotos";
import {
  consultarRuntConIdentidad,
  interpretarRnmcCroma,
  interpretarRuntCroma,
  nombresCoinciden,
  proveedorAntecedentes,
  proveedorPolicia,
  proveedorRnmc,
  errorDeCroma,
  errorTransitorio,
  proveedorAdres,
  interpretarAdresCroma,
  primerApellidoDeApellidos,
  proveedorRunt,
  proveedorSimit,
  type FuenteAntecedenteCroma,
  type ResultadoPolicia,
  type ResultadoRnmc,
  type ResultadoRunt,
  type ResultadoSimit,
  type ResumenRunt,
} from "./proveedores";

/*
 * Sin caché de Croma (30-nov-2026): reutilizar una consulta buena de otro
 * proceso (ajuste `croma_cache_dias`) traía problemas con las reconsultas;
 * cada consulta va de nuevo a Croma. Lo que sí sigue: no repetir en el mismo
 * proceso una fuente que ya respondió bien o sigue en curso.
 */

/**
 * Reintenta hasta dos veces una consulta a Croma que falló por algo pasajero
 * (tiempo agotado, 502, 429…), con una pausa corta (pedido de GH del
 * 18-nov-2026). Solo mientras quede tiempo del turno: si la falla ya gastó el
 * tiempo, no se insiste aquí y la retoma el cron. Lo que no es pasajero (por
 * ejemplo, la fecha no coincide) no se reintenta.
 */
async function conReintentos<T extends { estado: string; error?: string | null }>(consultar: () => Promise<T>, veces = 2, presupuestoMs = 70_000): Promise<T> {
  const inicio = Date.now();
  let r = await consultar();
  // Croma avisa cuando la fuente está caída («Try again in about N minute(s); retrying sooner will fail the
  // same way»): insistir enseguida no sirve; se deja al cron.
  const pideEsperar = (e: string | null | undefined) => /try again in about|retrying sooner/i.test(e ?? "");
  for (let i = 0; i < veces && r.estado === "error" && errorTransitorio(r.error ?? null) && !pideEsperar(r.error) && Date.now() - inicio < presupuestoMs; i++) {
    await new Promise((ok) => setTimeout(ok, 3_000));
    r = await consultar();
  }
  return r;
}


export type ResultadoConsultaSimit =
  | { modo: "manual"; mensaje: string }
  | { modo: "consultado"; estado: "ok" | "hallazgo"; valor: number }
  | { modo: "pendiente"; mensaje: string }
  | { modo: "error"; mensaje: string };

/** Lleva un resultado terminado al proceso: SIMIT, historial y semáforo. */
async function aplicarResultado(procesoId: string, r: ResultadoSimit, proveedor: string, actor: ActorProceso): Promise<void> {
  if (r.valor == null || (r.estado !== "ok" && r.estado !== "hallazgo")) return;
  await createAdminClient()
    .from("procesos_contratacion")
    .update({ simit: r.valor > 0 ? "deuda" : "ok", simit_valor: r.valor })
    .eq("id", procesoId);
  await registrarEvento(procesoId, { tipo: "dato", detalle: { simit: r.valor, proveedor } }, actor);
  await reevaluarPreseleccion(procesoId);
}

export async function consultarSimitProceso(
  procesoId: string,
  actor: ActorProceso,
  /** `seguirMs`: cuánto se sigue el trabajo si Croma lo deja en curso (un minuto en el turno del aspirante). */
  opciones: {
    seguirMs?: number;
    forzar?: boolean;
    /** La consulta de prueba del cron: se hace aunque la fuente esté apagada (para saber si volvió). */
    sondeo?: boolean;
    /** Ya se esperó a la que tenía otro mensaje: no se espera otra vez. */
    esperada?: boolean;
  } = {}
): Promise<ResultadoConsultaSimit> {
  const admin = createAdminClient();
  const { data: p } = await admin
    .from("procesos_contratacion")
    .select("id, cedula, autorizacion_datos")
    .eq("id", procesoId)
    .maybeSingle();
  if (!p) return { modo: "error", mensaje: "El proceso no existe." };
  if (p.autorizacion_datos !== "si") {
    return { modo: "error", mensaje: "El aspirante no ha autorizado el tratamiento de datos: no se puede consultar." };
  }
  const cedula = String(p.cedula ?? "").trim();
  if (!cedula) return { modo: "error", mensaje: "El proceso no tiene cédula." };

  // Apagado mientras Croma no lo responde (barra de estado, 10-dic-2026): no se consulta.
  if (!opciones.forzar && !opciones.sondeo && (await fuenteApagada("simit"))) return { modo: "manual", mensaje: mensajeApagada("simit") };
  const proveedor = await siCromaActivo(proveedorSimit({ seguirMs: opciones.seguirMs }));
  if (!proveedor) {
    return { modo: "manual", mensaje: "No hay proveedor configurado (falta CROMA_API_KEY): registre el SIMIT a mano en la ficha." };
  }

  // Si ya hay una consulta en curso, no se lanza otra.
  const { data: enCurso } = await admin
    .from("verificaciones_externas")
    .select("id")
    .eq("proceso_id", procesoId)
    .eq("fuente", "simit")
    .eq("estado", "pendiente")
    .limit(1)
    .maybeSingle();
  if (enCurso) return { modo: "pendiente", mensaje: "La consulta del SIMIT sigue en curso en Croma; el resultado llega solo." };
  // Ya respondió para esta cédula, o lo revisó una persona: no se paga otra (7-dic-2026). Los botones sí la repiten.
  if (!opciones.forzar) {
    const { data: hecha } = await admin
      .from("verificaciones_externas")
      .select("estado, valor, proveedor")
      .eq("proceso_id", procesoId)
      .eq("fuente", "simit")
      .in("cedula", [...new Set([cedula, cedula.replace(/\D/g, "")])])
      .in("estado", ["ok", "hallazgo"])
      .not("valor", "is", null)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (hecha) {
      const valor = Number(hecha.valor);
      const { data: actual } = await admin.from("procesos_contratacion").select("simit").eq("id", procesoId).maybeSingle();
      // El proceso no lo tenía puesto (por ejemplo, corrigieron la cédula y volvió a la de antes).
      if (!actual?.simit) await aplicarResultado(procesoId, { estado: hecha.estado as "ok" | "hallazgo", valor, crudo: null }, String(hecha.proveedor ?? "croma"), actor);
      return { modo: "consultado", estado: hecha.estado as "ok" | "hallazgo", valor };
    }
  }

  // Otro mensaje del aspirante ya la está consultando (15-dic-2026): se espera esa y no se paga otra.
  const soltar = await tomarConsulta(procesoId, "simit");
  if (!soltar) {
    const termino = !opciones.esperada && (await esperarConsulta(procesoId, "simit", opciones.seguirMs ?? 0));
    if (termino) return consultarSimitProceso(procesoId, actor, { ...opciones, esperada: true });
    return { modo: "pendiente", mensaje: "La consulta del SIMIT ya se está haciendo; el resultado llega solo." };
  }
  try {
    return await consultarSimitAhora(procesoId, cedula, proveedor, actor);
  } finally {
    await soltar();
  }
}

async function consultarSimitAhora(procesoId: string, cedula: string, proveedor: NonNullable<ReturnType<typeof proveedorSimit>>, actor: ActorProceso): Promise<ResultadoConsultaSimit> {
  const admin = createAdminClient();
  const r = await conReintentos(() => proveedor.consultarSimit(cedula));
  await admin.from("verificaciones_externas").insert({
    proceso_id: procesoId,
    cedula,
    proveedor: proveedor.nombre,
    fuente: "simit",
    estado: r.estado,
    valor: r.valor,
    resultado: r.estado === "pendiente" ? { trabajo_id: r.trabajoId ?? null } : (r.crudo ?? null),
    costo: r.costo ?? null,
    error: r.error ?? null,
    consultado_por: actor.userEmail,
  });

  if (r.estado === "pendiente") return { modo: "pendiente", mensaje: "Croma está consultando el SIMIT; el resultado llega en unos minutos." };
  if (r.estado === "error" || r.valor == null) {
    await avisarSimitSinRespuesta(procesoId);
    return { modo: "error", mensaje: r.error ?? "La consulta del SIMIT falló." };
  }
  await aplicarResultado(procesoId, r, proveedor.nombre, actor);
  return { modo: "consultado", estado: r.estado, valor: r.valor };
}

/**
 * Croma no respondió el SIMIT (27-nov-2026): correo a Gestión Humana para que lo
 * revise a mano, si el proceso sigue abierto y todavía no tiene SIMIT. Una vez
 * por proceso (alertarAntecedentes no repite la misma causa). Nunca lanza.
 */
async function avisarSimitSinRespuesta(procesoId: string): Promise<void> {
  try {
    const { data: p } = await createAdminClient().from("procesos_contratacion").select("estado, simit").eq("id", procesoId).maybeSingle();
    if (!p || p.simit || ["cierre", "contratado"].includes(p.estado as string)) return;
    const { alertarAntecedentes } = await import("@/lib/seleccion/alerta-antecedentes-servidor");
    await alertarAntecedentes(procesoId, "simit_sin_respuesta", ["simit"]);
  } catch (e) {
    console.error("[seleccion] aviso de SIMIT sin respuesta:", e);
  }
}

/**
 * Termina las consultas del SIMIT que quedaron como trabajo asíncrono de
 * Croma. Lo llama el cron de seguimiento cada 15 minutos. Las que pasan de
 * 24 horas sin resultado se dan por fallidas.
 */
export async function resolverSimitPendientes(limite = 20): Promise<{ revisadas: number; terminadas: number }> {
  const proveedor = await siCromaActivo(proveedorSimit());
  if (!proveedor) return { revisadas: 0, terminadas: 0 };
  const admin = createAdminClient();
  const { data: filas, error } = await admin
    .from("verificaciones_externas")
    .select("id, proceso_id, resultado, created_at")
    .eq("fuente", "simit")
    .eq("estado", "pendiente")
    .order("created_at")
    .limit(limite);
  if (error || !filas?.length) return { revisadas: 0, terminadas: 0 };

  let terminadas = 0;
  for (const f of filas) {
    const trabajoId = (f.resultado as { trabajo_id?: string } | null)?.trabajo_id;
    const vencida = Date.now() - new Date(f.created_at as string).getTime() > 24 * 3_600_000;
    if (!trabajoId || vencida) {
      await admin
        .from("verificaciones_externas")
        .update({ estado: "error", error: trabajoId ? "Croma no terminó la consulta en 24 horas." : "Consulta pendiente sin id de trabajo." })
        .eq("id", f.id);
      terminadas++;
      if (f.proceso_id) await avisarSimitSinRespuesta(f.proceso_id as string);
      continue;
    }
    const r = await proveedor.consultarTrabajoSimit(trabajoId);
    if (r.estado === "pendiente") continue;
    await admin
      .from("verificaciones_externas")
      .update({ estado: r.estado, valor: r.valor, resultado: r.crudo ?? null, error: r.error ?? null })
      .eq("id", f.id);
    terminadas++;
    if (f.proceso_id) await aplicarResultado(f.proceso_id as string, r, proveedor.nombre, ACTOR_SISTEMA);
  }
  return { revisadas: filas.length, terminadas };
}

/**
 * Croma simulado para un candidato del chat de prueba (casilla «Consultar
 * Croma de verdad» apagada): deja en el candidato lo que habría respondido
 * Croma según el escenario elegido al abrir el chat (por defecto «Todo bien»:
 * la licencia que dijo, vigente; SIMIT en $0; antecedentes limpios), sin
 * gastar consultas, para probar el recorrido completo y sus variantes (licencia
 * vencida, multas, antecedentes, Croma caído…). Todo queda marcado «simulado»
 * en «Consultas a Croma» y nunca se reutiliza como caché. Cada fuente se
 * simula una sola vez por candidato. Solo procesos «chat_prueba».
 */
export async function simularCromaProceso(
  procesoId: string,
  d: { licencia: string | null; nombre: string | null; simit: number | null; escenario?: EscenarioCroma | null },
  actor: ActorProceso
): Promise<void> {
  const admin = createAdminClient();
  const esc: EscenarioCroma = d.escenario ?? { ...ESCENARIO_BASE, simit: d.simit != null && Number.isFinite(d.simit) ? Math.max(0, Math.round(d.simit)) : 0 };
  const leer = async () =>
    (await admin.from("procesos_contratacion").select("origen, estado, cedula, nombre, simit, licencia_runt, autorizacion_datos").eq("id", procesoId).maybeSingle()).data;
  let p = await leer();
  if (!p || p.origen !== "chat_prueba" || p.autorizacion_datos !== "si") return;
  if (p.estado !== "pendiente" && p.estado !== "antecedentes") return;
  const cedula = String(p.cedula ?? "").replace(/\D/g, "");
  const nombre = (String(p.nombre ?? "") !== "POR CONFIRMAR" ? String(p.nombre ?? "") : (d.nombre ?? "")).trim().toUpperCase() || "ASPIRANTE DE PRUEBA";
  const fila = (fuente: string, estado: string, resultado: Record<string, unknown> | null, valor: number | null = null) => ({
    proceso_id: procesoId,
    cedula,
    proveedor: "simulado",
    fuente,
    estado,
    valor,
    resultado: { ...(resultado ?? {}), simulado: true },
    error: estado === "error" ? "Croma no respondió (simulado en el chat de prueba)." : null,
    consultado_por: `${actor.userEmail ?? "Usuario"} (simulado en el chat de prueba)`,
  });
  // Fuentes ya simuladas (o consultadas) en este candidato: no se repiten con cada mensaje.
  const hechas = async () => {
    const { data } = await admin.from("verificaciones_externas").select("fuente, estado, proveedor").eq("proceso_id", procesoId).neq("estado", "reiniciada");
    return new Set((data ?? []).filter((f) => f.proveedor === "simulado" || f.estado === "ok" || f.estado === "pendiente").map((f) => f.fuente as string));
  };
  let ya = await hechas();

  // RUNT. Como en el real, trae la licencia aunque el aspirante todavía no la haya dicho
  // (así el asistente no se la pregunta): la que dijo o, si no ha dicho, C2.
  const dichas = categoriasDeLicencia(d.licencia);
  const categorias = dichas.length ? dichas : ["C2"];
  if (!p.licencia_runt && !ya.has("runt")) {
    if (esc.runt === "error") {
      await admin.from("verificaciones_externas").insert(fila("runt", "error", null));
    } else {
      const persona = { full_name: nombre, has_licenses: esc.runt !== "sin_licencia" };
      const licencia = (cats: string[], vence: string) => [{ status: "ACTIVA", is_retained: false, cancellation_date: null, categories: cats.map((c) => ({ category: c, expiry_date: vence })) }];
      const crudo =
        esc.runt === "no_aparece"
          ? { found: false }
          : esc.runt === "sin_licencia"
            ? { found: true, person: persona, licenses: [] }
            : esc.runt === "inferior"
              ? { found: true, person: persona, licenses: licencia(["B1"], "2031-12-31") }
              : { found: true, person: persona, licenses: licencia(categorias, esc.runt === "vencida" ? "2024-03-31" : "2031-12-31") };
      const r = interpretarRuntCroma(crudo as never);
      await admin.from("verificaciones_externas").insert(fila("runt", "ok", crudo));
      await aplicarRunt(procesoId, r.resumen ? { ...r, resumen: { ...r.resumen, identidadVerificada: esc.runt !== "no_aparece" } } : r, "simulado", actor, cedula, null);
    }
  }
  // SIMIT.
  if (!p.simit && !ya.has("simit")) {
    if (esc.simit === "error") {
      await admin.from("verificaciones_externas").insert(fila("simit", "error", null));
      await reevaluarPreseleccion(procesoId);
    } else {
      const valor = esc.simit;
      await admin.from("verificaciones_externas").insert(fila("simit", valor > 0 ? "hallazgo" : "ok", { summary: { total: valor } }, valor));
      await aplicarResultado(procesoId, { estado: valor > 0 ? "hallazgo" : "ok", valor, crudo: { summary: { total: valor } } } as ResultadoSimit, "simulado", actor);
    }
  } else {
    await reevaluarPreseleccion(procesoId);
  }
  // Antecedentes, si ya pasó la preselección.
  p = await leer();
  if (p?.estado !== "antecedentes") return;
  ya = await hechas();
  const respuesta = (fuente: "policia" | "procuraduria" | "contraloria" | "rnmc"): Record<string, unknown> => {
    const con = esc[fuente] === "hallazgo";
    switch (fuente) {
      case "policia":
        return { full_name: nombre, has_records: con, status: con ? "TIENE ASUNTOS PENDIENTES CON LAS AUTORIDADES JUDICIALES" : "NO TIENE ASUNTOS PENDIENTES CON LAS AUTORIDADES JUDICIALES" };
      case "procuraduria":
        return { found: true, has_records: con, status: con ? "REGISTRA SANCIONES DISCIPLINARIAS" : "NO REGISTRA SANCIONES NI INHABILIDADES VIGENTES" };
      case "contraloria":
        return {
          is_fiscal_responsible: con,
          records: con ? [{ ruling_number: "SIMULADO-001", ruling_date: esc.contraloriaFecha, affected_entity: "Entidad simulada", amount: esc.contraloriaValor }] : [],
          status: con ? "SE ENCUENTRA REPORTADO COMO RESPONSABLE FISCAL" : "NO SE ENCUENTRA REPORTADO COMO RESPONSABLE FISCAL",
        };
      case "rnmc":
        return {
          found: true,
          full_name: nombre,
          has_pending_measures: con,
          pending_measures: con ? Array.from({ length: esc.rnmcMedidas }, (_, i) => ({ descripcion: `Medida correctiva simulada ${i + 1}` })) : [],
          status: con ? "TIENE MEDIDAS CORRECTIVAS PENDIENTES" : "NO TIENE MEDIDAS CORRECTIVAS PENDIENTES" };
    }
  };
  const nuevas = (["policia", "procuraduria", "contraloria", "rnmc"] as const)
    .filter((f) => !ya.has(f))
    .map((f) => (esc[f] === "error" ? fila(f, "error", null) : fila(f, "ok", respuesta(f))));
  if (nuevas.length) await admin.from("verificaciones_externas").insert(nuevas);
  await evaluarAntecedentesProceso(procesoId);
}

/** Lo que respondería Croma, escrito por quien prueba (inscripción a mano en desarrollo, 4-dic-2026). */
export interface RespuestaCromaSimulada {
  runt?: { categorias: string; vence: string | null; activa: boolean; noAparece?: boolean; error?: boolean; restricciones?: string | null };
  simit?: { valor: number } | { error: true };
  antecedentes?: Partial<Record<"policia" | "procuraduria" | "contraloria" | "rnmc", "limpio" | "hallazgo" | "error">> & {
    rnmcMedidas?: number;
    contraloriaValor?: number;
    contraloriaFecha?: string;
  };
}

/**
 * Simula la respuesta de Croma con los datos que se escriban (sin gastar consultas) y
 * la pasa por la misma lógica que una respuesta real: aplicarRunt (licencia, categoría,
 * vencimiento), el tope del SIMIT y las reglas de antecedentes. Lo usa el asistente de
 * «Inscribir a mano» en desarrollo para probar si se acepta o no. Solo procesos «manual»
 * en desarrollo o del chat de prueba. Lo simulado antes de esa fuente deja de contar.
 */
export async function simularRespuestaCroma(procesoId: string, s: RespuestaCromaSimulada, actor: ActorProceso): Promise<{ ok: boolean; error?: string }> {
  const admin = createAdminClient();
  const { data: p } = await admin.from("procesos_contratacion").select("origen, estado, cedula, nombre, autorizacion_datos").eq("id", procesoId).maybeSingle();
  if (!p) return { ok: false, error: "El proceso no existe." };
  const { enDesarrollo } = await import("@/lib/entorno-pruebas");
  if (!(p.origen === "chat_prueba" || (p.origen === "manual" && enDesarrollo()))) return { ok: false, error: "La respuesta simulada de Croma solo se usa en el servidor de pruebas." };
  if (p.autorizacion_datos !== "si") return { ok: false, error: "Sin la autorización de datos no se consulta (tampoco en la simulación)." };
  const cedula = String(p.cedula ?? "").replace(/\D/g, "");
  const nombre = (String(p.nombre ?? "") !== "POR CONFIRMAR" ? String(p.nombre ?? "") : "").trim().toUpperCase() || "ASPIRANTE DE PRUEBA";
  const fila = (fuente: string, estado: string, resultado: Record<string, unknown> | null, valor: number | null = null) => ({
    proceso_id: procesoId,
    cedula,
    proveedor: "simulado",
    fuente,
    estado,
    valor,
    resultado: { ...(resultado ?? {}), simulado: true },
    error: estado === "error" ? "Croma no respondió (simulado)." : null,
    consultado_por: `${actor.userEmail ?? "Usuario"} (simulado)`,
  });
  // Lo simulado antes de la misma fuente ya no cuenta (se puede probar otra respuesta).
  const olvidar = async (fuentes: string[]) => {
    await admin.from("verificaciones_externas").update({ estado: "reiniciada" }).eq("proceso_id", procesoId).eq("proveedor", "simulado").in("fuente", fuentes);
  };
  if (s.runt) {
    await olvidar(["runt"]);
    if (s.runt.error) {
      await admin.from("verificaciones_externas").insert(fila("runt", "error", null));
    } else {
      const cats = categoriasDeLicencia(s.runt.categorias);
      const restricciones = s.runt.restricciones?.trim() ? [{ description: s.runt.restricciones.trim() }] : [];
      const crudo = s.runt.noAparece
        ? { found: false }
        : {
            found: true,
            person: { full_name: nombre, has_licenses: cats.length > 0 },
            licenses: cats.length
              ? [
                  {
                    status: s.runt.activa ? "ACTIVA" : "SUSPENDIDA",
                    is_retained: false,
                    cancellation_date: null,
                    restrictions: restricciones,
                    categories: cats.map((c) => ({ category: c, expiry_date: s.runt!.vence ?? null })),
                  },
                ]
              : [],
          };
      const r = interpretarRuntCroma(crudo as never);
      await admin.from("verificaciones_externas").insert(fila("runt", "ok", crudo));
      // Con la cédula y el primer apellido (como en el real): la identidad queda verificada.
      await aplicarRunt(procesoId, r.resumen ? { ...r, resumen: { ...r.resumen, identidadVerificada: true } } : r, "simulado", actor, cedula, null);
    }
  }
  if (s.simit) {
    await olvidar(["simit"]);
    if ("error" in s.simit) {
      await admin.from("verificaciones_externas").insert(fila("simit", "error", null));
      await reevaluarPreseleccion(procesoId);
    } else {
      const valor = Math.max(0, Math.round(Number(s.simit.valor) || 0));
      await admin.from("verificaciones_externas").insert(fila("simit", valor > 0 ? "hallazgo" : "ok", { summary: { total: valor } }, valor));
      await aplicarResultado(procesoId, { estado: valor > 0 ? "hallazgo" : "ok", valor, crudo: { summary: { total: valor } } } as ResultadoSimit, "simulado", actor);
    }
  }
  if (s.antecedentes) {
    const a = s.antecedentes;
    const fuentes = (["policia", "procuraduria", "contraloria", "rnmc"] as const).filter((f) => a[f]);
    await olvidar([...fuentes]);
    const respuesta = (fuente: (typeof fuentes)[number]): Record<string, unknown> => {
      const con = a[fuente] === "hallazgo";
      switch (fuente) {
        case "policia":
          return { full_name: nombre, has_records: con, status: con ? "TIENE ASUNTOS PENDIENTES CON LAS AUTORIDADES JUDICIALES" : "NO TIENE ASUNTOS PENDIENTES CON LAS AUTORIDADES JUDICIALES" };
        case "procuraduria":
          return { found: true, has_records: con, status: con ? "REGISTRA SANCIONES DISCIPLINARIAS" : "NO REGISTRA SANCIONES NI INHABILIDADES VIGENTES" };
        case "contraloria":
          return {
            is_fiscal_responsible: con,
            records: con ? [{ ruling_number: "SIMULADO-001", ruling_date: a.contraloriaFecha ?? "2024-06-15", affected_entity: "Entidad simulada", amount: a.contraloriaValor ?? 5_000_000 }] : [],
            status: con ? "SE ENCUENTRA REPORTADO COMO RESPONSABLE FISCAL" : "NO SE ENCUENTRA REPORTADO COMO RESPONSABLE FISCAL",
          };
        case "rnmc":
          return {
            found: true,
            full_name: nombre,
            has_pending_measures: con,
            pending_measures: con ? Array.from({ length: Math.max(1, a.rnmcMedidas ?? 1) }, (_, i) => ({ descripcion: `Medida correctiva simulada ${i + 1}` })) : [],
            status: con ? "TIENE MEDIDAS CORRECTIVAS PENDIENTES" : "NO TIENE MEDIDAS CORRECTIVAS PENDIENTES",
          };
      }
    };
    if (fuentes.length) await admin.from("verificaciones_externas").insert(fuentes.map((f) => (a[f] === "error" ? fila(f, "error", null) : fila(f, "ok", respuesta(f)))));
    await evaluarAntecedentesProceso(procesoId);
  }
  return { ok: true };
}

/** Etapas después de «Antecedentes» en las que todavía puede faltar una fuente que no respondió. */
const ESTADOS_DESPUES_DE_ANTECEDENTES = ["citado", "prueba_manejo", "en_escuela", "en_examenes", "en_examenes_fase2", "reconocimiento_ruta", "listo_contratar"];

/**
 * SIMIT que Croma no completó (el trabajo terminó en error): el cron lo vuelve
 * a lanzar. Solo procesos del asistente de WhatsApp, en preselección, con
 * autorización y sin SIMIT registrado (si una persona lo revisó a mano y lo
 * escribió en la ficha, ya no se insiste). Freno: cada 30 min y, después de 6
 * errores en 24 horas, cada 3 horas (tocaReintentar).
 */
export async function relanzarSimitFallidos(limite = 3, opciones: { hasta?: number } = {}): Promise<{ relanzados: number }> {
  if (!(await siCromaActivo(proveedorSimit()))) return { relanzados: 0 };
  const admin = createAdminClient();
  const desde = new Date(Date.now() - 7 * 24 * 3_600_000).toISOString();
  const { data: procesos } = await admin
    .from("procesos_contratacion")
    .select("id")
    // 27-nov-2026: también quien siguió sin el SIMIT (opcional o con aval): si llega tarde y no cumple, se avisa.
    .in("estado", ["pendiente", "antecedentes", ...ESTADOS_DESPUES_DE_ANTECEDENTES])
    .eq("origen", "whatsapp_agente")
    .eq("autorizacion_datos", "si")
    .is("simit", null)
    .gte("updated_at", desde)
    .order("updated_at", { ascending: false })
    .limit(40);
  let relanzados = 0;
  for (const p of procesos ?? []) {
    if (relanzados >= limite || !quedaTiempo(opciones.hasta)) break;
    // Se prueba con uno; si falló, no se sigue con los demás hasta dentro de 30 min (10-dic-2026).
    if (await frenada("simit")) break;
    const { data: filas } = await admin
      .from("verificaciones_externas")
      .select("fuente, estado, created_at")
      .eq("proceso_id", p.id)
      .eq("fuente", "simit")
      .neq("estado", "reiniciada")
      .order("created_at", { ascending: false })
      .limit(20);
    const ultima = filas?.[0];
    // Sin intento previo (lo lanza el flujo normal), en curso o ya resuelto: nada que relanzar.
    if (!ultima || ultima.estado !== "error") continue;
    // La última puede ser de hace más de un día (Croma en pausa, sin créditos): también se reintenta.
    const ayer = Date.now() - 24 * 3_600_000;
    if (!tocaReintentar(((filas ?? []) as (FallaFuente & { estado: string })[]).filter((f) => f.estado === "error" && Date.parse(f.created_at) >= ayer), 6)) continue;
    await consultarSimitProceso(p.id as string, ACTOR_SISTEMA, { sondeo: true }).catch((e) => console.error("[seleccion] SIMIT (reintento del cron):", e));
    relanzados++;
  }
  return { relanzados };
}

// ── RUNT: licencia de conducción ───────────────────────────────────────────

export type ResultadoConsultaRunt =
  | { modo: "manual"; mensaje: string }
  | { modo: "consultado"; tieneLicencia: boolean }
  | { modo: "pendiente"; mensaje: string }
  | { modo: "error"; mensaje: string };

/**
 * Nombre de la persona según el RNMC (registro civil, validado con la fecha de
 * expedición): el que manda. null si no se ha consultado o la fecha no coincidió.
 */
export async function nombreRegistroRnmc(procesoId: string): Promise<string | null> {
  const admin = createAdminClient();
  // Solo el RNMC de la cédula actual del proceso: si el aspirante la corrigió, el de la anterior no vale.
  const cedula = await cedulaDeProceso(procesoId);
  if (!cedula) return null;
  const { data } = await admin
    .from("verificaciones_externas")
    .select("resultado")
    .eq("proceso_id", procesoId)
    .eq("fuente", "rnmc")
    .eq("cedula", cedula)
    .eq("estado", "ok")
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  const r = (data?.resultado ?? null) as { found?: boolean; full_name?: string | null } | null;
  if (!r || r.found === false) return null;
  return interpretarRnmcCroma(r).resumen?.nombre ?? null;
}

/**
 * Lleva el RUNT al proceso: guarda el resumen, marca la licencia como
 * verificada (ya no lo hace una persona), deja las categorías del RUNT en la
 * ficha y recalcula el semáforo. Si el RUNT trae la cédula a nombre de otra
 * persona (no coincide con el RNMC), nada de ese registro se usa.
 */
async function aplicarRunt(
  procesoId: string,
  r: ResultadoRunt,
  proveedor: string,
  actor: ActorProceso,
  cedula: string,
  nombreRegistro?: string | null
): Promise<void> {
  if (r.estado !== "ok" || !r.resumen) return;
  const registro = nombreRegistro ?? r.resumen.nombreRegistro ?? (await nombreRegistroRnmc(procesoId));
  const resumen: ResumenRunt = { ...r.resumen, cedula: cedula.replace(/\D/g, ""), nombreRegistro: registro };
  if (registro && resumen.registrado !== false && resumen.nombre && !nombresCoinciden(resumen.nombre, registro)) {
    resumen.nombreNoCoincide = true;
  }
  const ajeno = resumen.nombreNoCoincide === true;
  // En la ficha, solo las categorías de licencias en firme: el RUNT trae también el historial (INACTIVA).
  const enFirme = resumen.categorias.filter((c) => c.activa);
  const categorias = ajeno ? [] : [...new Set((enFirme.length ? enFirme : resumen.categorias).map((c) => c.categoria))];
  const admin = createAdminClient();
  // El asistente ya no pregunta el nombre. Manda el del RNMC; el del RUNT solo
  // si el RNMC todavía no lo dio (se demoró y el RUNT salió con el apellido de
  // la foto o de ADRES) y el registro no es de otra persona. Los procesos que
  // creó Gestión Humana no se tocan.
  const { data: actual } = await admin.from("procesos_contratacion").select("origen, nombre, candidate_id, licencia_runt").eq("id", procesoId).maybeSingle();
  const nombreRnmc = await nombreRegistroRnmc(procesoId);
  const nombreNuevo =
    !nombreRnmc && !ajeno && resumen.nombre && (actual?.origen === "whatsapp_agente" || actual?.origen === "chat_prueba") && actual.nombre !== resumen.nombre
      ? resumen.nombre
      : null;
  await admin
    .from("procesos_contratacion")
    .update({
      licencia_runt: conservarRevision(resumen, actual?.licencia_runt as ResumenRunt | null, await leerReglas()),
      // Si la cédula no aparece en el RUNT o el registro es de otra persona, la licencia no queda verificada.
      licencia_verificada_runt: resumen.registrado !== false && !ajeno,
      ...(categorias.length ? { licencia_categoria: categorias.join(", ") } : {}),
      ...(nombreNuevo ? { nombre: nombreNuevo } : {}),
    })
    .eq("id", procesoId);
  if (nombreNuevo && actual?.candidate_id) {
    await admin.from("candidates").update({ full_name: nombreNuevo }).eq("id", actual.candidate_id);
  }
  await registrarEvento(
    procesoId,
    {
      tipo: "dato",
      detalle: {
        runt: {
          registrado: resumen.registrado !== false,
          tiene_licencia: resumen.tieneLicencia,
          categorias: resumen.categorias,
          ...(resumen.restricciones?.length ? { restricciones: resumen.restricciones } : {}),
          ...(ajeno ? { nombre_no_coincide: true } : {}),
          ...(resumen.identidadVerificada ? { identidad_verificada: true } : {}),
          // Con qué apellido se consultó (15-dic-2026): sin esto no se sabía por qué el RUNT no encontraba a alguien.
          ...(resumen.apellidos?.length ? { apellidos: resumen.apellidos } : {}),
          ...(resumen.cedulaDeOtro ? { cedula_de_otro: true } : {}),
        },
        ...(nombreNuevo ? { nombre: { anterior: actual?.nombre ?? null, nuevo: nombreNuevo, origen: "runt" } } : {}),
        proveedor,
      },
    },
    actor
  );
  await reevaluarPreseleccion(procesoId);
}

export async function consultarRuntProceso(
  procesoId: string,
  actor: ActorProceso,
  opciones: {
    /** Nombre con que se compara el del RUNT (RNMC, foto de la cédula o ADRES). */
    nombreRegistro?: string | null;
    /** Primer apellido ya conocido (foto de la cédula): se manda primero. */
    apellido?: string | null;
    /** Cuánto se sigue el trabajo si Croma lo deja en curso (un minuto en el turno del aspirante). */
    seguirMs?: number;
    /** Un botón: se consulta aunque una persona ya haya verificado la licencia a mano. */
    forzar?: boolean;
    /** La consulta de prueba del cron: se hace aunque el RUNT esté apagado (para saber si volvió). */
    sondeo?: boolean;
    /** Hasta cuándo hay tiempo (Date.now()): si no alcanza, la comprobación con la Policía la termina el cron. */
    hasta?: number;
  } = {}
): Promise<ResultadoConsultaRunt> {
  const admin = createAdminClient();
  const { data: p } = await admin.from("procesos_contratacion").select("id, cedula, autorizacion_datos, licencia_runt").eq("id", procesoId).maybeSingle();
  if (!p) return { modo: "error", mensaje: "El proceso no existe." };
  if (p.autorizacion_datos !== "si") {
    return { modo: "error", mensaje: "El aspirante no ha autorizado el tratamiento de datos: no se puede consultar." };
  }
  const cedula = String(p.cedula ?? "").trim();
  if (!cedula) return { modo: "error", mensaje: "El proceso no tiene cédula." };

  // Apagado mientras Croma no lo responde (10-dic-2026): el asistente pide la licencia.
  if (!opciones.forzar && !opciones.sondeo && (await fuenteApagada("runt"))) return { modo: "manual", mensaje: mensajeApagada("runt") };
  const proveedor = await siCromaActivo(proveedorRunt({ seguirMs: opciones.seguirMs }));
  if (!proveedor) {
    return { modo: "manual", mensaje: "No hay proveedor configurado (falta CROMA_API_KEY): verifique la licencia a mano en el RUNT." };
  }
  const { data: enCurso } = await admin
    .from("verificaciones_externas")
    .select("id")
    .eq("proceso_id", procesoId)
    .eq("fuente", "runt")
    .eq("estado", "pendiente")
    .limit(1)
    .maybeSingle();
  if (enCurso) return { modo: "pendiente", mensaje: "La consulta del RUNT sigue en curso en Croma; el resultado llega solo." };
  // Una persona ya verificó la licencia de esta cédula: no se vuelve a consultar sola (7-dic-2026).
  if (!opciones.forzar) {
    const { data: aMano } = await admin
      .from("verificaciones_externas")
      .select("id")
      .eq("proceso_id", procesoId)
      .eq("fuente", "runt")
      .eq("proveedor", "manual")
      .eq("estado", "ok")
      .eq("cedula", cedula.replace(/\D/g, ""))
      .limit(1)
      .maybeSingle();
    if (aMano) return { modo: "consultado", tieneLicencia: true };
  }

  // Con el nombre del registro civil (RNMC) se consulta con su primer apellido.
  const nombreRnmc = await nombreRegistroRnmc(procesoId);
  const nombreRegistro = opciones.nombreRegistro ?? nombreRnmc;
  const anterior = (p.licencia_runt as ResumenRunt | null) ?? null;
  const { resultado: r, intentos } = await consultarRuntConIdentidad(proveedor, cedula, nombreRegistro, opciones.apellido ?? null, {
    registroOficial: !!nombreRnmc && nombreRegistro === nombreRnmc,
    // Si no aparece, el nombre de la Policía dice si la cédula es suya (15-dic-2026).
    nombrePolicia: async () => {
      if (opciones.hasta && opciones.hasta - Date.now() < TIEMPO_COMPROBAR_MS) return nombreDePolicia(procesoId, cedula);
      await consultarPoliciaProceso(procesoId, actor, { seguirMs: opciones.seguirMs });
      return nombreDePolicia(procesoId, cedula);
    },
    // Con un botón se consulta otra vez todo; solo, los apellidos ya probados no se pagan de nuevo.
    probados: !opciones.forzar && anterior?.registrado === false && anterior.cedula === cedula.replace(/\D/g, "") ? anterior.apellidos : undefined,
  });
  for (const i of intentos) {
    await admin.from("verificaciones_externas").insert({
      proceso_id: procesoId,
      cedula,
      proveedor: proveedor.nombre,
      fuente: "runt",
      estado: i.resultado.estado,
      valor: null,
      resultado: i.resultado.estado === "pendiente" ? { trabajo_id: i.resultado.trabajoId ?? null, apellido: i.apellido } : (i.resultado.crudo ?? null),
      error: i.resultado.error ?? null,
      consultado_por: actor.userEmail,
    });
  }

  if (r.estado === "pendiente") return { modo: "pendiente", mensaje: "Croma está consultando el RUNT; el resultado llega en unos minutos." };
  if (r.estado === "error" || !r.resumen) return { modo: "error", mensaje: r.error ?? "La consulta del RUNT falló." };
  // Si el apellido se corrigió con el de la Policía, el nombre con que se compara es ese.
  await aplicarRunt(procesoId, r, proveedor.nombre, actor, cedula, r.resumen.nombreRegistro ?? nombreRegistro);
  return { modo: "consultado", tieneLicencia: r.resumen.tieneLicencia };
}

/** Lo que pueden tardar la Policía y otra consulta del RUNT, para no pasarse del turno. */
const TIEMPO_COMPROBAR_MS = 110_000;

/** Nombre que la Policía trajo para esa cédula en este proceso; null si no se ha consultado o no lo trae. */
async function nombreDePolicia(procesoId: string, cedula: string): Promise<string | null> {
  const { data } = await createAdminClient()
    .from("verificaciones_externas")
    .select("resultado")
    .eq("proceso_id", procesoId)
    .eq("fuente", "policia")
    .eq("cedula", cedula.replace(/\D/g, ""))
    .eq("estado", "ok")
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  const nombre = (data?.resultado as { full_name?: unknown } | null)?.full_name;
  return typeof nombre === "string" && nombre.trim() ? nombre.trim() : null;
}

/** Termina las consultas del RUNT que quedaron como trabajo asíncrono (cron de seguimiento). */
export async function resolverRuntPendientes(limite = 20): Promise<{ revisadas: number; terminadas: number; terminados: string[] }> {
  const proveedor = await siCromaActivo(proveedorRunt());
  if (!proveedor) return { revisadas: 0, terminadas: 0, terminados: [] };
  const admin = createAdminClient();
  const { data: filas, error } = await admin
    .from("verificaciones_externas")
    .select("id, proceso_id, cedula, resultado, created_at")
    .eq("fuente", "runt")
    .eq("estado", "pendiente")
    .order("created_at")
    .limit(limite);
  if (error || !filas?.length) return { revisadas: 0, terminadas: 0, terminados: [] };

  let terminadas = 0;
  // Procesos cuyo RUNT acaba de llegar: el asistente le cuenta el resultado al
  // aspirante, que se quedó esperando («espera un momento mientras consultamos»).
  const terminados: string[] = [];
  for (const f of filas) {
    const trabajoId = (f.resultado as { trabajo_id?: string } | null)?.trabajo_id;
    const vencida = Date.now() - new Date(f.created_at as string).getTime() > 24 * 3_600_000;
    if (!trabajoId || vencida) {
      await admin
        .from("verificaciones_externas")
        .update({ estado: "error", error: trabajoId ? "Croma no terminó la consulta en 24 horas." : "Consulta pendiente sin id de trabajo." })
        .eq("id", f.id);
      terminadas++;
      continue;
    }
    const trabajo = await proveedor.consultarTrabajoRunt(trabajoId);
    if (trabajo.estado === "pendiente") continue;
    // Con qué apellido se había consultado: si apareció, es ella; si no, lo comprueba comprobarRuntNoEncontrados.
    const apellido = (f.resultado as { apellido?: string | null } | null)?.apellido ?? null;
    const r: ResultadoRunt =
      apellido && trabajo.resumen ? { ...trabajo, resumen: { ...trabajo.resumen, apellidos: [apellido], identidadVerificada: trabajo.resumen.registrado !== false } } : trabajo;
    await admin.from("verificaciones_externas").update({ estado: r.estado, resultado: r.crudo ?? null, error: r.error ?? null }).eq("id", f.id);
    terminadas++;
    if (f.proceso_id) {
      await aplicarRunt(f.proceso_id as string, r, proveedor.nombre, ACTOR_SISTEMA, String(f.cedula ?? ""));
      if (r.estado === "ok") terminados.push(f.proceso_id as string);
    }
  }
  return { revisadas: filas.length, terminadas, terminados };
}

// ── Policía: antecedentes judiciales y, si el RUNT no lo trae, el nombre ────

export type ResultadoConsultaPolicia =
  | { modo: "manual" | "omitida"; mensaje: string }
  | { modo: "consultado"; nombre: string | null }
  | { modo: "pendiente"; mensaje: string }
  | { modo: "error"; mensaje: string };

/**
 * Lleva la consulta de la Policía al proceso. El nombre solo se usa si el
 * RUNT no trajo uno y el proceso lo creó el asistente o el chat de prueba: si
 * la cédula quedó mal escrita, sería el nombre de otra persona, así que el
 * asistente nunca lo usa con el aspirante (solo queda en la ficha).
 */
async function aplicarPolicia(procesoId: string, r: ResultadoPolicia, proveedor: string, actor: ActorProceso): Promise<string | null> {
  if (r.estado !== "ok" || !r.resumen) return null;
  const admin = createAdminClient();
  const { data: p } = await admin.from("procesos_contratacion").select("origen, nombre, candidate_id, licencia_runt").eq("id", procesoId).maybeSingle();
  const runt = (p?.licencia_runt as ResumenRunt | null) ?? null;
  const runtNombre = runt && !runt.nombreNoCoincide ? (runt.nombre ?? null) : null;
  const nombre = r.resumen.nombre;
  // Si no se parece al apellido que dio, la cédula quedó mal escrita: ese nombre es de otra persona (15-dic-2026).
  const dicho = nombre ? await datosNombreDeProceso(procesoId).catch(() => null) : null;
  const apellidoDicho = dicho?.apellidoEscrito ?? primerApellidoDeApellidos(dicho?.foto?.apellidos);
  const deOtro = !!nombre && !!apellidoDicho && !apellidoEnNombre(apellidoDicho, nombre);
  const usar = nombre && !deOtro && !runtNombre && !(await nombreRegistroRnmc(procesoId)) && (p?.origen === "whatsapp_agente" || p?.origen === "chat_prueba") && p.nombre !== nombre ? nombre : null;
  if (usar) {
    await admin.from("procesos_contratacion").update({ nombre: usar }).eq("id", procesoId);
    if (p?.candidate_id) await admin.from("candidates").update({ full_name: usar }).eq("id", p.candidate_id);
  }
  await registrarEvento(
    procesoId,
    {
      tipo: "dato",
      detalle: {
        policia: { tiene_antecedentes: r.resumen.tieneAntecedentes, estado: r.resumen.estadoTexto },
        ...(usar ? { nombre: { anterior: p?.nombre ?? null, nuevo: usar, origen: "policia" } } : {}),
        ...(deOtro ? { cedula_de_otro: true } : {}),
        proveedor,
      },
    },
    actor
  );
  return usar;
}

/**
 * Consulta la Policía para el proceso, una sola vez por cédula. Exige la
 * autorización (que incluye consultar antecedentes). El resultado de
 * antecedentes queda guardado para la entrega 3; hoy se usa por el nombre.
 */
export async function consultarPoliciaProceso(
  procesoId: string,
  actor: ActorProceso,
  /** `sondeo`: la consulta de prueba del cron, aunque la Policía esté apagada. */
  opciones: { seguirMs?: number; forzar?: boolean; sondeo?: boolean } = {}
): Promise<ResultadoConsultaPolicia> {
  const admin = createAdminClient();
  const { data: p } = await admin.from("procesos_contratacion").select("id, cedula, autorizacion_datos").eq("id", procesoId).maybeSingle();
  if (!p) return { modo: "error", mensaje: "El proceso no existe." };
  if (p.autorizacion_datos !== "si") return { modo: "error", mensaje: "El aspirante no ha autorizado el tratamiento de datos: no se puede consultar." };
  const cedula = String(p.cedula ?? "").replace(/\D/g, "");
  if (!cedula) return { modo: "error", mensaje: "El proceso no tiene cédula." };
  if (!opciones.forzar && !opciones.sondeo && (await fuenteApagada("policia"))) return { modo: "manual", mensaje: mensajeApagada("policia") };
  const proveedor = await siCromaActivo(proveedorPolicia({ seguirMs: opciones.seguirMs }));
  if (!proveedor) return { modo: "manual", mensaje: "No hay proveedor configurado (falta CROMA_API_KEY)." };
  const { data: previa } = await admin
    .from("verificaciones_externas")
    .select("id")
    .eq("proceso_id", procesoId)
    .eq("fuente", "policia")
    .eq("cedula", cedula)
    .in("estado", ["ok", "pendiente"])
    .limit(1)
    .maybeSingle();
  if (previa && !opciones.forzar) return { modo: "omitida", mensaje: "La Policía ya se consultó para esta cédula." };

  return unaALaVez<ResultadoConsultaPolicia>(procesoId, "policia", () => consultarPoliciaAhora(procesoId, cedula, proveedor, actor), {
    modo: "pendiente",
    mensaje: "La consulta de la Policía ya se está haciendo; el resultado llega solo.",
  });
}

async function consultarPoliciaAhora(procesoId: string, cedula: string, proveedor: NonNullable<ReturnType<typeof proveedorPolicia>>, actor: ActorProceso): Promise<ResultadoConsultaPolicia> {
  const admin = createAdminClient();
  const r = await conReintentos(() => proveedor.consultarPolicia(cedula));
  await admin.from("verificaciones_externas").insert({
    proceso_id: procesoId,
    cedula,
    proveedor: proveedor.nombre,
    fuente: "policia",
    estado: r.estado,
    valor: null,
    resultado: r.estado === "pendiente" ? { trabajo_id: r.trabajoId ?? null } : (r.crudo ?? null),
    error: r.error ?? null,
    consultado_por: actor.userEmail,
  });
  if (r.estado === "pendiente") return { modo: "pendiente", mensaje: "Croma está consultando la Policía; el resultado llega en unos minutos." };
  if (r.estado === "error" || !r.resumen) return { modo: "error", mensaje: r.error ?? "La consulta de la Policía falló." };
  return { modo: "consultado", nombre: await aplicarPolicia(procesoId, r, proveedor.nombre, actor) };
}

/** Termina las consultas de la Policía que quedaron como trabajo asíncrono (cron de seguimiento). */
export async function resolverPoliciaPendientes(limite = 20): Promise<{ revisadas: number; terminadas: number }> {
  const proveedor = await siCromaActivo(proveedorPolicia());
  if (!proveedor) return { revisadas: 0, terminadas: 0 };
  const admin = createAdminClient();
  const { data: filas, error } = await admin
    .from("verificaciones_externas")
    .select("id, proceso_id, resultado, created_at")
    .eq("fuente", "policia")
    .eq("estado", "pendiente")
    .order("created_at")
    .limit(limite);
  if (error || !filas?.length) return { revisadas: 0, terminadas: 0 };
  let terminadas = 0;
  const procesos = new Set<string>();
  for (const f of filas) {
    const trabajoId = (f.resultado as { trabajo_id?: string } | null)?.trabajo_id;
    const vencida = Date.now() - new Date(f.created_at as string).getTime() > 24 * 3_600_000;
    if (!trabajoId || vencida) {
      await admin
        .from("verificaciones_externas")
        .update({ estado: "error", error: trabajoId ? "Croma no terminó la consulta en 24 horas." : "Consulta pendiente sin id de trabajo." })
        .eq("id", f.id);
      terminadas++;
      if (f.proceso_id) procesos.add(f.proceso_id as string);
      continue;
    }
    const r = await proveedor.consultarTrabajoPolicia(trabajoId);
    if (r.estado === "pendiente") continue;
    await admin.from("verificaciones_externas").update({ estado: r.estado, resultado: r.crudo ?? null, error: r.error ?? null }).eq("id", f.id);
    terminadas++;
    if (f.proceso_id) {
      await aplicarPolicia(f.proceso_id as string, r, proveedor.nombre, ACTOR_SISTEMA);
      procesos.add(f.proceso_id as string);
    }
  }
  for (const id of procesos) await seguirTrasAntecedentes(id, ACTOR_SISTEMA);
  return { revisadas: filas.length, terminadas };
}

// ── RNMC: medidas correctivas (solo se guarda; las reglas llegan en la E3) ──

export type ResultadoConsultaRnmc =
  | { modo: "manual" | "omitida"; mensaje: string }
  | { modo: "consultado"; medidasPendientes: boolean | null; fechaCoincide: boolean }
  | { modo: "pendiente"; mensaje: string }
  | { modo: "error"; mensaje: string };

/** Cédula del proceso, solo dígitos (como se guarda en verificaciones_externas); null si no hay. */
async function cedulaDeProceso(procesoId: string): Promise<string | null> {
  const { data } = await createAdminClient().from("procesos_contratacion").select("cedula").eq("id", procesoId).maybeSingle();
  const c = String(data?.cedula ?? "").replace(/\D/g, "");
  return c || null;
}

/** Error que se guarda cuando el RNMC dice que la fecha no corresponde a la cédula (lleva la fecha, para no repetirla). */
const errorFechaNoCoincide = (fecha: string | null) =>
  `La fecha de expedición${fecha ? ` ${fecha}` : ""} no coincide con la cédula según el RNMC.`;

/**
 * ¿La última consulta del RNMC dijo que la fecha de expedición no corresponde
 * a la cédula? Devuelve esa fecha y cuántas fechas se han rechazado, para que
 * el asistente la vuelva a pedir (pedido de GH del 18-nov-2026). null si no.
 */
export async function fechaExpedicionRechazada(procesoId: string): Promise<{ fecha: string | null; intentos: number } | null> {
  // Con la cédula corregida, el rechazo de la anterior ya no cuenta.
  const cedula = await cedulaDeProceso(procesoId);
  if (!cedula) return null;
  const { data } = await createAdminClient()
    .from("verificaciones_externas")
    .select("estado, error")
    .eq("proceso_id", procesoId)
    .eq("fuente", "rnmc")
    .eq("cedula", cedula)
    .order("created_at", { ascending: false })
    .limit(10);
  const filas = data ?? [];
  const rechazo = (f: { estado: unknown; error: unknown }) => f.estado === "error" && /no coincide/i.test(String(f.error ?? ""));
  if (!filas.length || !rechazo(filas[0])) return null;
  const fecha = /\d{4}-\d{2}-\d{2}/.exec(String(filas[0].error ?? ""))?.[0] ?? null;
  return { fecha, intentos: filas.filter(rechazo).length };
}

/**
 * ¿La verificación de la cédula (RNMC) está demorada? Sí, si la última
 * consulta de la cédula actual quedó en curso en Croma o falló por Croma o la
 * red (tiempo agotado, caída), y todavía no hay una respuesta buena. Mientras
 * tanto no se consulta nada más y el asistente no dice que ya revisamos.
 */
export async function rnmcDemorado(procesoId: string): Promise<boolean> {
  const cedula = await cedulaDeProceso(procesoId);
  if (!cedula) return false;
  const { data } = await createAdminClient()
    .from("verificaciones_externas")
    .select("estado, error")
    .eq("proceso_id", procesoId)
    .eq("fuente", "rnmc")
    .eq("cedula", cedula)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (!data) return false;
  if (data.estado === "pendiente") return true;
  const error = String(data.error ?? "");
  return data.estado === "error" && !/no coincide/i.test(error);
}

/**
 * ¿La verificación del aspirante sigue en curso? El RUNT todavía no se
 * consulta pero ya hay con qué (cédula y apellido: no cupo en el turno y lo
 * termina el cron, o Croma no respondió). No cuenta si lo declarado ya
 * descarta por edad o residencia (ahí el RUNT no se consulta).
 */
export async function verificacionEnCurso(procesoId: string): Promise<boolean> {
  const admin = createAdminClient();
  const { data: p } = await admin.from("procesos_contratacion").select("estado, simit, licencia_runt, preseleccion, autorizacion_datos").eq("id", procesoId).maybeSingle();
  if (!p || p.autorizacion_datos !== "si") return false;
  // Croma en pausa: no hay nada en curso; lo que falta queda para revisar a mano (24-nov-2026).
  if (await cromaPausado()) return false;
  const pre = p.preseleccion as { edad?: { color?: string }; residencia?: { color?: string }; licencia?: { color?: string } } | null;
  if (pre?.edad?.color === "rojo" || pre?.residencia?.color === "rojo") return false;
  // El RUNT todavía no se consulta pero ya hay con qué. Si ya falló, no se dice que sigue
  // en curso: el asistente le pide la licencia (24-nov-2026) y se reintenta por detrás.
  if (!p.licencia_runt && !(await runtSinRespuesta(procesoId))) {
    const d = await datosNombreDeProceso(procesoId);
    if ((await nombreParaRunt(procesoId, d.foto, d.apellidoEscrito)).nombre) return true;
  }
  if (pre?.licencia?.color === "rojo") return false;
  // Otra fuente que frena al aspirante no ha respondido (falló o sigue en curso) y
  // se sigue reintentando: el asistente le dice que seguimos verificando
  // (pedido de GH del 18-nov-2026). Si la fuente es opcional, no frena y no se avisa.
  if (p.estado === "pendiente" && !p.simit && (await simitObligatorio())) {
    const { data: s } = await admin
      .from("verificaciones_externas")
      .select("estado")
      .eq("proceso_id", procesoId)
      .eq("fuente", "simit")
      .neq("estado", "reiniciada")
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    return s?.estado === "error" || s?.estado === "pendiente";
  }
  if (p.estado === "antecedentes") {
    const ev = await evaluarAntecedentesProceso(procesoId).catch(() => null);
    return ev?.resultado === "pendiente" && ev.fuentes.some((f) => f.estado === "error" || f.estado === "pendiente");
  }
  return false;
}

/**
 * Lo que hay en la conversación de WhatsApp del proceso para el apellido del
 * RUNT: la foto de la cédula leída (con el número de la cédula) y el primer
 * apellido que escribió la persona.
 */
export async function datosNombreDeProceso(
  procesoId: string
): Promise<{ foto: { nombres: string | null; apellidos: string | null } | null; apellidoEscrito: string | null }> {
  const cedula = await cedulaDeProceso(procesoId);
  const foto = cedula ? await cedulaLeidaDeProceso(procesoId, cedula).catch(() => null) : null;
  const { data: conv } = await createAdminClient()
    .from("wa_conversaciones")
    .select("prefiltro")
    .eq("proceso_id", procesoId)
    .order("ultimo_mensaje_at", { ascending: false, nullsFirst: false })
    .limit(1)
    .maybeSingle();
  const apellidoEscrito = (conv?.prefiltro as { primer_apellido?: string | null } | null)?.primer_apellido ?? null;
  return { foto, apellidoEscrito };
}

/**
 * ADRES (afiliación a salud) del proceso: da el nombre sin la fecha de
 * expedición. Hoy no se usa en el flujo (el apellido lo da la persona o la
 * foto de la cédula); queda por si hace falta otra fuente del nombre.
 */
export async function consultarAdresProceso(
  procesoId: string,
  actor: ActorProceso,
  opciones: { esperarMs?: number } = {}
): Promise<{ nombre: string | null; estado: "ok" | "pendiente" | "error" | "manual" }> {
  const proveedor = proveedorAdres();
  if (!proveedor) return { nombre: null, estado: "manual" };
  const admin = createAdminClient();
  const { data: p } = await admin.from("procesos_contratacion").select("cedula, autorizacion_datos").eq("id", procesoId).maybeSingle();
  const cedula = String(p?.cedula ?? "").replace(/\D/g, "");
  if (!cedula || p?.autorizacion_datos !== "si") return { nombre: null, estado: "error" };
  const { data: previa } = await admin
    .from("verificaciones_externas")
    .select("estado, resultado")
    .eq("proceso_id", procesoId)
    .eq("fuente", "adres")
    .eq("cedula", cedula)
    .in("estado", ["ok", "pendiente"])
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (previa?.estado === "ok") return { nombre: interpretarAdresCroma(previa.resultado as never).nombre, estado: "ok" };
  if (previa?.estado === "pendiente") return { nombre: null, estado: "pendiente" };

  const hasta = Date.now() + (opciones.esperarMs ?? 0);
  let r = await proveedor.consultarAdres(cedula, { esperaSegundos: 25 });
  while (r.estado === "pendiente" && r.trabajoId && Date.now() + 3_000 <= hasta) {
    await new Promise((ok) => setTimeout(ok, 3_000));
    r = await proveedor.consultarTrabajoAdres(r.trabajoId);
  }
  await admin.from("verificaciones_externas").insert({
    proceso_id: procesoId,
    cedula,
    proveedor: proveedor.nombre,
    fuente: "adres",
    estado: r.estado,
    valor: null,
    resultado: r.estado === "pendiente" ? { trabajo_id: r.trabajoId ?? null } : (r.crudo ?? null),
    error: r.error ?? null,
    consultado_por: actor.userEmail,
  });
  return { nombre: r.nombre, estado: r.estado };
}

/** De dónde sale el nombre con que se consulta el RUNT. */
export interface NombreParaRunt {
  /** Nombre con que se compara el del RUNT (con el apellido escrito, solo el apellido). */
  nombre: string | null;
  /** Primer apellido ya conocido (foto o escrito); si no, se calcula del nombre. */
  apellido: string | null;
  origen: "rnmc" | "foto" | "chat" | null;
}

/**
 * Nombre para consultar el RUNT (pedido de GH del 18-nov-2026): el asistente
 * pide la cédula con el primer apellido, o la foto de la cédula, y con eso se
 * consulta el RUNT de una vez. En este orden: el del RNMC si ya se consultó
 * (en antecedentes; validado con la fecha de expedición), el primer apellido
 * que escribió o confirmó la persona (si corrigió el de la foto, vale el suyo)
 * y el de la foto de la cédula (si el número leído es el de la cédula). La foto y el apellido los pasa quien los tenga
 * (WhatsApp o el chat de prueba).
 */
export async function nombreParaRunt(
  procesoId: string,
  foto?: { nombres: string | null; apellidos: string | null } | null,
  apellidoEscrito?: string | null
): Promise<NombreParaRunt> {
  const rnmc = await nombreRegistroRnmc(procesoId);
  if (rnmc) return { nombre: rnmc, apellido: null, origen: "rnmc" };
  const apellidoFoto = primerApellidoDeApellidos(foto?.apellidos);
  const escrito = primerApellidoDeApellidos(apellidoEscrito);
  // Lo que la persona escribió o confirmó manda sobre la lectura de la foto (si
  // corrigió el apellido leído, vale el suyo); si coinciden, se compara con el nombre de la foto.
  if (escrito) {
    const fotoCoincide = foto && apellidoFoto === escrito;
    return { nombre: fotoCoincide ? [foto.nombres, foto.apellidos].filter(Boolean).join(" ") : escrito, apellido: escrito, origen: "chat" };
  }
  if (foto && apellidoFoto) return { nombre: [foto.nombres, foto.apellidos].filter(Boolean).join(" "), apellido: apellidoFoto, origen: "foto" };
  return { nombre: null, apellido: null, origen: null };
}

/**
 * RUNT (y luego SIMIT) de los procesos que ya tienen con qué consultarlo
 * (cédula con el apellido escrito o la foto) pero el RUNT no cupo en el turno
 * del webhook o Croma no respondió (cron). Solo procesos del
 * asistente de WhatsApp (los del chat de prueba no), en «Pendiente», con
 * autorización y movidos en las últimas 6 horas. Devuelve los que se consultaron, para que el
 * asistente avise el resultado.
 */
/**
 * Freno del RUNT (24-nov-2026), como el de los antecedentes: se vuelve a
 * consultar cada 30 min y, después de 6 errores en 24 h, cada 3 horas
 * (tocaReintentar). Mientras tanto la licencia se la pide el asistente y la
 * puede validar una persona en «Lo revisé a mano».
 */
export async function puedeReintentarRunt(procesoId: string): Promise<boolean> {
  const desde = new Date(Date.now() - 24 * 3_600_000).toISOString();
  const { data } = await createAdminClient()
    .from("verificaciones_externas")
    .select("fuente, created_at")
    .eq("proceso_id", procesoId)
    .eq("fuente", "runt")
    .eq("estado", "error")
    .gte("created_at", desde)
    .order("created_at", { ascending: false })
    .limit(20);
  return tocaReintentar((data ?? []) as FallaFuente[], 6);
}

export async function consultarRuntFaltantes(limite = 5, opciones: { hasta?: number } = {}): Promise<string[]> {
  if (!(await siCromaActivo(proveedorRunt()))) return [];
  const admin = createAdminClient();
  // Siete días (7-dic-2026, antes 6 horas): si el RUNT duraba caído más que eso, nadie lo volvía a consultar.
  const desde = new Date(Date.now() - 7 * 24 * 3_600_000).toISOString();
  const { data } = await admin
    .from("procesos_contratacion")
    .select("id, estado")
    // También en «Antecedentes»: con el RUNT opcional sigue sin él, pero no se cita solo hasta que responda.
    .in("estado", ["pendiente", "antecedentes"])
    .eq("autorizacion_datos", "si")
    // Solo los del asistente de WhatsApp: el cron no gasta consultas en los del chat de prueba.
    .eq("origen", "whatsapp_agente")
    .is("licencia_runt", null)
    .not("licencia_verificada_runt", "is", true)
    .gte("updated_at", desde)
    .order("updated_at", { ascending: false })
    .limit(50);
  const hechos: string[] = [];
  let consultados = 0;
  for (const p of data ?? []) {
    if (consultados >= limite || !quedaTiempo(opciones.hasta)) break;
    // Se prueba con uno; si falló, no se sigue con los demás hasta dentro de 30 min (10-dic-2026).
    if (await frenada("runt")) break;
    const id = p.id as string;
    const { data: enCurso } = await admin.from("verificaciones_externas").select("id").eq("proceso_id", id).eq("fuente", "runt").eq("estado", "pendiente").limit(1).maybeSingle();
    if (enCurso || !(await puedeReintentarRunt(id))) continue;
    // Si ya falló, verificacionEnCurso dice que no (el asistente pide la licencia), pero se reintenta igual.
    if (!(await runtSinRespuesta(id)) && !(await verificacionEnCurso(id))) continue;
    const d = await datosNombreDeProceso(id);
    const n = await nombreParaRunt(id, d.foto, d.apellidoEscrito);
    if (!n.nombre) continue;
    await consultarRuntProceso(id, ACTOR_SISTEMA, { nombreRegistro: n.nombre, apellido: n.apellido, sondeo: true });
    const reeval = await reevaluarPreseleccion(id);
    if (reeval?.consultarSimit && !(await frenada("simit"))) await consultarSimitProceso(id, ACTOR_SISTEMA, { sondeo: true });
    consultados++;
    // En «Antecedentes» el asistente ya siguió con él: no se le vuelve a contar la revisión.
    if (p.estado === "pendiente") hechos.push(id);
  }
  return [...hechos, ...(await comprobarRuntNoEncontrados(limite - consultados, opciones))];
}

/**
 * El RUNT no encontró a la persona con el apellido que dio y en ese momento no
 * se supo el nombre de la Policía (quedó en curso, falló o no hubo tiempo).
 * Cuando ya está, se comprueba si la cédula es suya y, si escribió el apellido
 * con una falta, se consulta con el bueno (15-dic-2026). Cada cédula, una vez.
 */
async function comprobarRuntNoEncontrados(limite: number, opciones: { hasta?: number }): Promise<string[]> {
  if (limite <= 0 || (await frenada("runt"))) return [];
  const { data } = await createAdminClient()
    .from("procesos_contratacion")
    .select("id, cedula, licencia_runt")
    .eq("estado", "pendiente")
    .eq("autorizacion_datos", "si")
    .eq("origen", "whatsapp_agente")
    .eq("licencia_runt->>registrado", "false")
    .gte("updated_at", new Date(Date.now() - 7 * 24 * 3_600_000).toISOString())
    .order("updated_at", { ascending: false })
    .limit(50);
  const hechos: string[] = [];
  for (const p of data ?? []) {
    if (hechos.length >= limite || !quedaTiempo(opciones.hasta)) break;
    const runt = p.licencia_runt as ResumenRunt;
    const id = p.id as string;
    if (runt.identidadVerificada || runt.cedulaDeOtro) continue;
    if (!(await nombreDePolicia(id, String(p.cedula ?? "")))) {
      // La Policía ya se consultó y no dio el nombre (o sigue en curso): no se paga otra vez.
      const { count } = await createAdminClient()
        .from("verificaciones_externas")
        .select("id", { count: "exact", head: true })
        .eq("proceso_id", id)
        .eq("fuente", "policia")
        .eq("cedula", String(p.cedula ?? "").replace(/\D/g, ""));
      if (count !== 0) continue;
    }
    const d = await datosNombreDeProceso(id);
    const n = await nombreParaRunt(id, d.foto, d.apellidoEscrito);
    if (!n.nombre) continue;
    const r = await consultarRuntProceso(id, ACTOR_SISTEMA, { nombreRegistro: n.nombre, apellido: n.apellido, sondeo: true });
    if (r.modo !== "consultado") continue;
    await reevaluarPreseleccion(id);
    hechos.push(id);
  }
  return hechos;
}

async function aplicarRnmc(
  procesoId: string,
  r: ResultadoRnmc,
  proveedor: string,
  actor: ActorProceso,
  opciones: { consultarRuntSiFalta?: boolean } = {}
): Promise<void> {
  if (r.estado !== "ok" || !r.resumen) return;
  const admin = createAdminClient();
  const nombre = r.resumen.fechaCoincide ? r.resumen.nombre : null;
  let nombreNuevo: string | null = null;
  let runt: ResumenRunt | null = null;
  let origen: string | null = null;
  if (nombre) {
    // El nombre del registro civil manda (en los procesos del asistente y del chat de prueba).
    const { data: p } = await admin.from("procesos_contratacion").select("origen, nombre, candidate_id, licencia_runt").eq("id", procesoId).maybeSingle();
    runt = (p?.licencia_runt as ResumenRunt | null) ?? null;
    origen = (p?.origen as string | null) ?? null;
    if ((p?.origen === "whatsapp_agente" || p?.origen === "chat_prueba") && p.nombre !== nombre) {
      nombreNuevo = nombre;
      await admin.from("procesos_contratacion").update({ nombre }).eq("id", procesoId);
      if (p.candidate_id) await admin.from("candidates").update({ full_name: nombre }).eq("id", p.candidate_id);
    }
  }
  await registrarEvento(
    procesoId,
    {
      tipo: "dato",
      detalle: {
        rnmc: {
          fecha_coincide: r.resumen.fechaCoincide,
          medidas_pendientes: r.resumen.medidasPendientes,
          cantidad: r.resumen.cantidad,
          estado: r.resumen.estadoTexto,
        },
        ...(nombreNuevo ? { nombre: { nuevo: nombreNuevo, origen: "rnmc" } } : {}),
        proveedor,
      },
    },
    actor
  );
  // El RUNT ya se había consultado sin el apellido: si el registro era de otra
  // persona o no apareció, se vuelve a consultar con el primer apellido.
  const revisar = runt && !runt.identidadVerificada && (runt.registrado === false || (runt.nombre && !nombresCoinciden(runt.nombre, nombre)));
  // El RNMC terminó por el cron (quedó en curso en el webhook): el RUNT esperaba
  // su nombre. Solo en los de WhatsApp: el cron no gasta consultas en el chat de prueba.
  const pendienteRunt = opciones.consultarRuntSiFalta && !runt && origen === "whatsapp_agente";
  if (nombre && (revisar || pendienteRunt)) await consultarRuntProceso(procesoId, actor, { nombreRegistro: nombre });
  // Lo demás también esperaba al RNMC: el SIMIT, si la preselección lo pide.
  if (nombre && pendienteRunt) {
    const reeval = await reevaluarPreseleccion(procesoId);
    if (reeval?.consultarSimit) await consultarSimitProceso(procesoId, actor);
  }
}

/**
 * El RNMC respondió sin el nombre y nada ha confirmado a la persona (ni el RUNT, ni la
 * Procuraduría o la Policía con su nombre, ni la licencia verificada a mano): no se sabe si la
 * cédula existe. No se vuelve a consultar (7-dic-2026: respondería lo mismo): cuando algo la
 * confirma, revalidarRnmcSinNombre usa esa misma respuesta.
 */
const ERROR_RNMC_SIN_NOMBRE = "El RNMC respondió sin el nombre de la persona y nada la ha confirmado todavía (ni el RUNT, ni la Procuraduría o la Policía con su nombre, ni la licencia verificada a mano). Vale en cuanto algo la confirme, sin volver a consultarlo.";
/** Las guardadas antes del 4-dic-2026 decían otra cosa después de esto. */
const PREFIJO_RNMC_SIN_NOMBRE = "El RNMC respondió sin el nombre de la persona";

/**
 * El RNMC que quedó en error solo por venir sin el nombre vale cuando la identidad ya está
 * confirmada por otra vía (4-dic-2026): se usa la respuesta guardada, sin pagar otra consulta.
 * true si lo dio por bueno.
 */
export async function revalidarRnmcSinNombre(procesoId: string, actor: ActorProceso): Promise<boolean> {
  const admin = createAdminClient();
  const { data: p } = await admin.from("procesos_contratacion").select("cedula").eq("id", procesoId).maybeSingle();
  const cedula = String(p?.cedula ?? "").replace(/\D/g, "");
  if (!cedula) return false;
  const { data: fila } = await admin
    .from("verificaciones_externas")
    .select("id, estado, error, proveedor, resultado")
    .eq("proceso_id", procesoId)
    .eq("fuente", "rnmc")
    .eq("cedula", cedula)
    .neq("estado", "reiniciada")
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (!fila || fila.estado !== "error" || !String(fila.error ?? "").startsWith(PREFIJO_RNMC_SIN_NOMBRE)) return false;
  const r = interpretarRnmcCroma(fila.resultado as Parameters<typeof interpretarRnmcCroma>[0]);
  if (r.estado !== "ok" || !r.resumen?.fechaCoincide || typeof r.resumen.medidasPendientes !== "boolean") return false;
  const motivo = await motivoIdentidad(procesoId).catch(() => null);
  if (!motivo) return false;
  const { data: cambiada } = await admin
    .from("verificaciones_externas")
    .update({ estado: "ok", error: null, valor: r.resumen.cantidad })
    .eq("id", fila.id)
    .eq("estado", "error")
    .select("id");
  if (!cambiada?.length) return false;
  await registrarEvento(procesoId, { tipo: "dato", detalle: { rnmc_sin_nombre_valido: { motivo, texto: TEXTO_MOTIVO_IDENTIDAD[motivo] } } }, actor);
  await aplicarRnmc(procesoId, r, String(fila.proveedor ?? "croma"), actor);
  return true;
}

/** Los últimos RNMC del proceso para esa cédula, del más nuevo. */
async function filasRnmc(procesoId: string, cedula: string): Promise<{ estado: string; error: string | null; resultado: unknown }[]> {
  const { data } = await createAdminClient()
    .from("verificaciones_externas")
    .select("estado, error, resultado")
    .eq("proceso_id", procesoId)
    .eq("fuente", "rnmc")
    .eq("cedula", cedula)
    .neq("estado", "reiniciada")
    .order("created_at", { ascending: false })
    .limit(100);
  return (data ?? []) as { estado: string; error: string | null; resultado: unknown }[];
}

/** Fecha de expedición guardada en el proceso; null si no hay o falta la migración 20261117214219. */
async function fechaExpedicionDe(procesoId: string): Promise<string | null> {
  const { data, error } = await createAdminClient().from("procesos_contratacion").select("cedula_fecha_expedicion").eq("id", procesoId).maybeSingle();
  if (error || !data) return null;
  return (data.cedula_fecha_expedicion as string | null)?.slice(0, 10) ?? null;
}

/**
 * Consulta el RNMC del proceso (Croma exige la fecha de expedición de la
 * cédula). Una sola vez por cédula y fecha: si el registro dijo que la fecha
 * no coincide, se vuelve a intentar solo cuando cambie la fecha.
 */
export async function consultarRnmcProceso(
  procesoId: string,
  actor: ActorProceso,
  fechaExpedicion?: string | null,
  opciones: {
    /** Tiempo total para esta consulta (llamadas, reintento y seguimiento del trabajo en curso). */
    esperarMs?: number;
    reintentos?: number;
    consultarRuntSiFalta?: boolean;
    /** Cuánto se le pide a Croma esperar en línea (por defecto 55 s, su máximo; la llamada se corta a los 60 s si hay portal). */
    esperaSegundos?: number;
    /** «Reintentar en Croma» después de una revisión manual: de nuevo, sin la caché ni lo ya consultado. */
    forzar?: boolean;
    /** La consulta de prueba del cron: en Croma aunque el RNMC esté apagado (para saber si volvió). */
    sondeo?: boolean;
    /** Croma está frenado para el RNMC en esta pasada del cron: directo al portal (o nada). */
    sinCroma?: boolean;
  } = {}
): Promise<ResultadoConsultaRnmc> {
  const admin = createAdminClient();
  const { data: p } = await admin.from("procesos_contratacion").select("id, cedula, autorizacion_datos").eq("id", procesoId).maybeSingle();
  if (!p) return { modo: "error", mensaje: "El proceso no existe." };
  if (p.autorizacion_datos !== "si") return { modo: "error", mensaje: "El aspirante no ha autorizado el tratamiento de datos: no se puede consultar." };
  const cedula = String(p.cedula ?? "").replace(/\D/g, "");
  if (!cedula) return { modo: "error", mensaje: "El proceso no tiene cédula." };
  const fecha = fechaExpedicion ?? (await fechaExpedicionDe(procesoId));
  if (!fecha) return { modo: "omitida", mensaje: "Falta la fecha de expedición de la cédula." };
  // Si Croma está en pausa o sin configurar, el RNMC va directo al portal de la Policía (27-nov-2026).
  const respaldo = await respaldoPortalRnmc();
  // Apagado en Croma (10-dic-2026) o frenado en el cron: también directo al portal, que no cobra.
  const sinCroma = opciones.sinCroma || (!opciones.forzar && !opciones.sondeo && (await fuenteApagada("rnmc")));
  const proveedor = (sinCroma ? null : await siCromaActivo(proveedorRnmc())) ?? (respaldo ? proveedorRnmcPortal() : null);
  if (!proveedor && sinCroma) return { modo: "manual", mensaje: mensajeApagada("rnmc") };
  if (!proveedor) return { modo: "manual", mensaje: "No hay proveedor configurado (falta CROMA_API_KEY)." };

  // Lo que ya respondió (en Croma, en el portal o a mano) no se repite; un error de Croma sí se reintenta.
  const no = porQueNoConsultarRnmc(await filasRnmc(procesoId, cedula), fecha);
  if (no === "fecha_rechazada") return { modo: "omitida", mensaje: "El RNMC ya se intentó con esa fecha de expedición." };
  if (no && !opciones.forzar) {
    return { modo: "omitida", mensaje: no === "sin_nombre" ? "El RNMC ya respondió, sin el nombre: vale cuando algo confirme que la cédula es de esta persona." : "El RNMC ya se consultó para esta cédula." };
  }

  // Una sola a la vez (15-dic-2026): cada mensaje del aspirante mientras respondía lanzaba otra.
  const elegido = proveedor;
  return unaALaVez<ResultadoConsultaRnmc>(procesoId, "rnmc", async () => {
    let proveedor = elegido;
    const hasta = Date.now() + (opciones.esperarMs ?? 0);
    // Croma responde el RNMC en línea (no deja trabajo en curso). Las buenas, entre el 26-nov y el
    // 7-dic-2026: de 0 a 8 s o de 43 a 47 s (lo que tarda la Policía con un limpio). Si en un minuto no llegó,
    // está caída: Croma corta a los 130 a 180 s con un 502, y no se espera eso para ir al portal.
    const espera = opciones.esperaSegundos ?? 55;
    const corte = respaldo ? 60_000 : 90_000;
    let r = await proveedor.consultarRnmc(cedula, fecha, { esperaSegundos: espera, timeoutMs: corte });
    // Con el portal como respaldo no se le insiste a Croma: al primer fallo se va a la web (7-dic-2026).
    const reintentos = respaldo && proveedor.nombre !== "policia_portal" ? 0 : (opciones.reintentos ?? 2);
    for (let i = 0; i < reintentos && r.estado === "error" && errorTransitorio(r.error) && Date.now() + 30_000 <= hasta; i++) {
      r = await proveedor.consultarRnmc(cedula, fecha, { esperaSegundos: espera, timeoutMs: Math.min(corte, hasta - Date.now()) });
    }
    while (r.estado === "pendiente" && r.trabajoId && Date.now() + 4_000 <= hasta) {
      await new Promise((ok) => setTimeout(ok, 4_000));
      const t = await proveedor.consultarTrabajoRnmc(r.trabajoId);
      // Un error al preguntar por el trabajo no lo pierde: sigue en curso en Croma.
      if (t.estado === "error" && errorTransitorio(t.error)) continue;
      r = t;
    }
    // Croma no respondió (caída, tiempo agotado, sin créditos): el portal de la Policía como respaldo (27-nov-2026).
    // Enseguida, en la misma consulta. Lo que siga en curso en Croma no se toca: ese llega solo.
    if (respaldo && r.estado === "error" && errorDeCroma(r.error) && proveedor.nombre !== "policia_portal") {
      const portal = proveedorRnmcPortal();
      const rp = await portal.consultarRnmc(cedula, fecha);
      if (rp.estado === "ok") {
        r = rp;
        proveedor = portal;
      } else {
        r = { ...r, error: `${r.error} · respaldo del portal: ${rp.error ?? "sin respuesta"}` };
      }
    }
    const noCoincide = r.estado === "ok" && r.resumen?.fechaCoincide === false;
    // La conducta de cada medida, del portal de la Policía por expediente (27-nov-2026): Croma solo
    // trae la tabla y sin la conducta las reglas mandan la medida a revisión.
    if (r.estado === "ok" && !noCoincide) r = { ...r, crudo: await completarConductaRnmc(r.crudo) };
    // «El registro responde cualquier número»: limpio sin nombre no confirma a la
    // persona, salvo que el RUNT ya la haya confirmado (el certificado de la
    // Policía ya no imprime el nombre, 18-nov-2026). Sin esa confirmación queda
    // como error hasta que algo la confirme (revalidarRnmcSinNombre).
    const sinNombre =
      r.estado === "ok" && r.resumen?.fechaCoincide === true && !r.resumen.nombre && !(await motivoIdentidad(procesoId).catch(() => null));
    await admin.from("verificaciones_externas").insert({
      proceso_id: procesoId,
      cedula,
      proveedor: proveedor.nombre,
      fuente: "rnmc",
      // Fecha que no coincide: queda como error para poder reintentar con otra.
      estado: noCoincide || sinNombre ? "error" : r.estado,
      valor: r.resumen?.cantidad ?? null,
      // Con la fecha consultada (queda en el registro).
      resultado:
        r.estado === "pendiente"
          ? { trabajo_id: r.trabajoId ?? null, fecha_expedicion_consultada: fecha }
          : r.crudo && typeof r.crudo === "object"
            ? { ...(r.crudo as object), fecha_expedicion_consultada: fecha }
            : (r.crudo ?? null),
      error: noCoincide
        ? errorFechaNoCoincide(fecha)
        : sinNombre
          ? ERROR_RNMC_SIN_NOMBRE
          : r.error
            ? `${r.error} (fecha de expedición ${fecha})`
            : null,
      consultado_por: actor.userEmail,
    });
    if (sinNombre) return { modo: "error", mensaje: ERROR_RNMC_SIN_NOMBRE };
    if (r.estado === "pendiente") return { modo: "pendiente", mensaje: "Croma está consultando el RNMC; el resultado llega en unos minutos." };
    if (r.estado === "error" || !r.resumen) return { modo: "error", mensaje: r.error ?? "La consulta del RNMC falló." };
    await aplicarRnmc(procesoId, r, proveedor.nombre, actor, { consultarRuntSiFalta: opciones.consultarRuntSiFalta });
    return { modo: "consultado", medidasPendientes: r.resumen.medidasPendientes, fechaCoincide: r.resumen.fechaCoincide };
  }, { modo: "pendiente", mensaje: "La consulta del RNMC ya se está haciendo; el resultado llega solo." });
}

/**
 * Termina las consultas del RNMC que quedaron como trabajo asíncrono y
 * reintenta las que fallaron por Croma (cron de seguimiento). `terminados`:
 * procesos cuyo RNMC ya respondió (bien o con la fecha rechazada), para que el
 * asistente le cuente el resultado al aspirante.
 */
export async function resolverRnmcPendientes(limite = 20): Promise<{ revisadas: number; terminadas: number; terminados: string[] }> {
  const proveedor = await siCromaActivo(proveedorRnmc());
  if (!proveedor) return { revisadas: 0, terminadas: 0, terminados: [] };
  const terminados: string[] = [];
  const admin = createAdminClient();
  const { data: filas, error } = await admin
    .from("verificaciones_externas")
    .select("id, proceso_id, resultado, created_at")
    .eq("fuente", "rnmc")
    .eq("estado", "pendiente")
    .order("created_at")
    .limit(limite);
  let terminadas = 0;
  const pendientes = error ? [] : (filas ?? []);
  for (const f of pendientes) {
    const trabajoId = (f.resultado as { trabajo_id?: string } | null)?.trabajo_id;
    const vencida = Date.now() - new Date(f.created_at as string).getTime() > 24 * 3_600_000;
    if (!trabajoId || vencida) {
      await admin
        .from("verificaciones_externas")
        .update({ estado: "error", error: trabajoId ? "Croma no terminó la consulta en 24 horas." : "Consulta pendiente sin id de trabajo." })
        .eq("id", f.id);
      terminadas++;
      continue;
    }
    let r = await proveedor.consultarTrabajoRnmc(trabajoId);
    if (r.estado === "pendiente") continue;
    const noCoincide = r.estado === "ok" && r.resumen?.fechaCoincide === false;
    // La conducta del portal de la Policía, como en la consulta directa (27-nov-2026).
    if (r.estado === "ok" && !noCoincide) r = { ...r, crudo: await completarConductaRnmc(r.crudo) };
    const sinNombre =
      r.estado === "ok" &&
      r.resumen?.fechaCoincide === true &&
      !r.resumen.nombre &&
      !(f.proceso_id && (await motivoIdentidad(f.proceso_id as string).catch(() => null)));
    // La fecha con que se consultó va con la consulta en curso (o, en las anteriores, es la del proceso).
    const fecha =
      (f.resultado as { fecha_expedicion_consultada?: string } | null)?.fecha_expedicion_consultada ??
      (f.proceso_id ? await fechaExpedicionDe(f.proceso_id as string) : null);
    await admin
      .from("verificaciones_externas")
      .update({
        estado: noCoincide || sinNombre ? "error" : r.estado,
        valor: r.resumen?.cantidad ?? null,
        resultado: r.crudo && typeof r.crudo === "object" && fecha ? { ...(r.crudo as object), fecha_expedicion_consultada: fecha } : (r.crudo ?? null),
        error: noCoincide ? errorFechaNoCoincide(fecha) : sinNombre ? ERROR_RNMC_SIN_NOMBRE : (r.error ?? null),
      })
      .eq("id", f.id);
    terminadas++;
    if (sinNombre) continue;
    if (f.proceso_id) {
      await aplicarRnmc(f.proceso_id as string, r, proveedor.nombre, ACTOR_SISTEMA, { consultarRuntSiFalta: true });
      if (r.estado === "ok") terminados.push(f.proceso_id as string);
      await seguirTrasAntecedentes(f.proceso_id as string, ACTOR_SISTEMA);
    }
  }
  // Los RNMC que fallaron por Croma se reintentan con los demás antecedentes
  // (lanzarAntecedentesPendientes), con freno para no insistir contra la fuente caída.
  return { revisadas: pendientes.length, terminadas, terminados };
}

// ── Antecedentes: Policía, Procuraduría, Contraloría y RNMC ────────────────

/**
 * Una fuente que se había demorado o estaba caída acaba de responder: el
 * proceso sigue solo (7-dic-2026). Limpio, queda listo para citar y se le
 * pregunta por la prueba; con algo por revisar, pasa a una persona. Sirve para
 * cualquier origen: antes, al terminar la Policía o el RNMC, solo seguían los
 * del asistente de WhatsApp. Nunca lanza.
 */
async function seguirTrasAntecedentes(procesoId: string, actor: ActorProceso): Promise<void> {
  try {
    const { data: p } = await createAdminClient().from("procesos_contratacion").select("estado").eq("id", procesoId).maybeSingle();
    if (!p || p.estado === "cierre" || p.estado === "contratado") return;
    // La Procuraduría o la Policía que acaba de llegar puede traer el nombre que le faltaba al RNMC.
    await revalidarRnmcSinNombre(procesoId, actor).catch((e) => console.error("[seleccion] rnmc sin nombre:", e));
    await marcarListoParaCitar(procesoId);
    await marcarRevisionAntecedentes(procesoId);
  } catch (e) {
    console.error("[seleccion] seguir tras los antecedentes:", e);
  }
}

const FUENTES_ANTECEDENTES_PROCESO = ["policia", "procuraduria", "contraloria", "rnmc"] as const;

/** Procuraduría o Contraloría para el proceso, una sola vez por cédula. */
async function consultarFuenteAntecedentes(procesoId: string, cedula: string, fuente: FuenteAntecedenteCroma, actor: ActorProceso, forzar = false, sondeo = false): Promise<void> {
  // Apagada mientras Croma no la responde (10-dic-2026): no se consulta; el proceso sigue sin ella.
  if (!forzar && !sondeo && (await fuenteApagada(fuente))) return;
  const proveedor = await siCromaActivo(proveedorAntecedentes());
  if (!proveedor) return;
  const admin = createAdminClient();
  const { data: previa } = await admin
    .from("verificaciones_externas")
    .select("id")
    .eq("proceso_id", procesoId)
    .eq("fuente", fuente)
    .eq("cedula", cedula)
    .in("estado", ["ok", "pendiente"])
    .limit(1)
    .maybeSingle();
  if (previa && !forzar) return;
  // Viene fallando: se espera cada vez más, también cuando escribe en el chat (28-dic-2026).
  if (!forzar && !(await pasoDeFuente(procesoId, cedula, fuente)).consultar) return;
  await unaALaVez<void>(procesoId, fuente, () => consultarFuenteAhora(procesoId, cedula, fuente, proveedor, actor), undefined);
}

/** Procuraduría y Contraloría: las que fallan por ratos largos. */
const FUENTES_CON_ESPERA = ["procuraduria", "contraloria"] as const;

async function leerEsperas(): Promise<EsperasFuente> {
  const { data } = await createAdminClient().from("seleccion_ajustes").select("clave, valor").like("clave", "fuente_reintento%");
  return esperasFuente(data ?? []);
}

/** Las fallas seguidas de esa fuente con esa cédula (hasta la última respuesta buena o revisión a mano) y qué toca. */
async function pasoDeFuente(procesoId: string, cedula: string, fuente: string, esperas?: EsperasFuente): Promise<{ consultar: boolean; agotada: boolean }> {
  const [{ data }, e] = await Promise.all([
    createAdminClient()
      .from("verificaciones_externas")
      .select("estado, error, created_at")
      .eq("proceso_id", procesoId)
      .eq("fuente", fuente)
      .eq("cedula", cedula)
      .neq("estado", "reiniciada")
      .order("created_at", { ascending: false })
      .limit(12),
    esperas ?? leerEsperas(),
  ]);
  const filas = (data ?? []) as { estado: string; error: string | null; created_at: string }[];
  const hasta = filas.findIndex((f) => f.estado !== "error");
  return pasoFuente((hasta < 0 ? filas : filas.slice(0, hasta)).filter((f) => errorDeCroma(f.error)), e);
}

/**
 * Las que ya fallaron después de todas las esperas quedan para que una persona las
 * revise a mano: aviso y correo una sola vez por proceso (28-dic-2026). Gestivo
 * sigue probando cada tantas horas; si la fuente responde, vale esa respuesta.
 */
async function avisarFuentesAgotadas(procesoId: string, ev: EvaluacionAntecedentes | null): Promise<void> {
  const faltan = (ev?.fuentes ?? []).filter((f) => f.estado === "sin_consultar" || f.estado === "error").map((f) => f.fuente as string);
  const candidatas = FUENTES_CON_ESPERA.filter((f) => faltan.includes(f));
  if (!candidatas.length) return;
  const cedula = await cedulaDeProceso(procesoId);
  if (!cedula) return;
  const esperas = await leerEsperas();
  const agotadas: string[] = [];
  for (const f of candidatas) if ((await pasoDeFuente(procesoId, cedula, f, esperas)).agotada) agotadas.push(f);
  if (!agotadas.length) return;
  const { alertarAntecedentes } = await import("@/lib/seleccion/alerta-antecedentes-servidor");
  await alertarAntecedentes(procesoId, "sin_respuesta", agotadas);
}

async function consultarFuenteAhora(
  procesoId: string,
  cedula: string,
  fuente: FuenteAntecedenteCroma,
  proveedor: NonNullable<ReturnType<typeof proveedorAntecedentes>>,
  actor: ActorProceso
): Promise<void> {
  const admin = createAdminClient();
  const r = await conReintentos(() => proveedor.consultar(fuente, cedula));
  await admin.from("verificaciones_externas").insert({
    proceso_id: procesoId,
    cedula,
    proveedor: proveedor.nombre,
    fuente,
    estado: r.estado,
    valor: null,
    resultado: r.estado === "pendiente" ? { trabajo_id: r.trabajoId ?? null } : (r.crudo ?? null),
    error: r.error ?? null,
    consultado_por: actor.userEmail,
  });
  if (r.estado === "ok") {
    await registrarEvento(procesoId, { tipo: "dato", detalle: { antecedente: { fuente, hallazgo: hallazgoDe(fuente, r.crudo) } } }, actor);
  }
}

/**
 * Consulta las cuatro fuentes de antecedentes (en paralelo; Policía y RNMC se
 * reutilizan si ya se consultaron en la preselección) y, si salen limpias,
 * deja el chat «Listo para citar». Exige la autorización de datos.
 */
export async function consultarAntecedentesProceso(
  procesoId: string,
  actor: ActorProceso,
  /** Cuánto se sigue el trabajo del RNMC en Croma antes de dejarlo al cron (en el turno del asistente, más). */
  opciones: {
    esperarRnmcMs?: number;
    seguirMs?: number;
    /** El cron (10-dic-2026): las apagadas se prueban (si no están frenadas) y las frenadas no se consultan. */
    sondeo?: boolean;
    frenadas?: ReadonlySet<string>;
  } = {}
): Promise<EvaluacionAntecedentes | null> {
  const admin = createAdminClient();
  const { data: p } = await admin.from("procesos_contratacion").select("cedula, autorizacion_datos").eq("id", procesoId).maybeSingle();
  if (!p || p.autorizacion_datos !== "si") return null;
  const cedula = String(p.cedula ?? "").replace(/\D/g, "");
  if (!cedula) return null;
  const nunca = (fuente: string) => (e: unknown) => console.error(`[seleccion] antecedentes ${fuente}:`, e);
  if (!(await siCromaActivo(proveedorAntecedentes()))) {
    // Croma en pausa: el RNMC sí se puede, en el portal de la Policía (7-dic-2026: el ajuste lo prometía
    // y no pasaba). Lo demás queda para revisar a mano y nadie se cita solo hasta quitar la pausa.
    if (!(await cromaPausado()) || !(await respaldoPortalRnmc())) return null;
    await consultarRnmcProceso(procesoId, actor).catch(nunca("rnmc"));
    return evaluarAntecedentesProceso(procesoId);
  }
  const sondeo = opciones.sondeo === true;
  const no = (f: string) => opciones.frenadas?.has(f) === true;
  await Promise.all([
    no("policia") ? null : consultarPoliciaProceso(procesoId, actor, { seguirMs: opciones.seguirMs, sondeo }).catch(nunca("policía")),
    no("procuraduria") ? null : consultarFuenteAntecedentes(procesoId, cedula, "procuraduria", actor, false, sondeo).catch(nunca("procuraduría")),
    no("contraloria") ? null : consultarFuenteAntecedentes(procesoId, cedula, "contraloria", actor, false, sondeo).catch(nunca("contraloría")),
    consultarRnmcProceso(procesoId, actor, null, { esperarMs: opciones.esperarRnmcMs ?? 20_000, sondeo, sinCroma: no("rnmc") }).catch(nunca("rnmc")),
  ]);
  // Otro mensaje del aspirante sigue con alguna: ese turno, que termina después, decide con todo (15-dic-2026).
  if (await hayConsultaEnCurso(procesoId, FUENTES_ANTECEDENTES_PROCESO)) return null;
  // Van a la vez: el RNMC sin nombre pudo terminar antes de que la Procuraduría trajera el nombre.
  await revalidarRnmcSinNombre(procesoId, actor).catch(nunca("rnmc sin nombre"));
  const evaluacion = await evaluarAntecedentesProceso(procesoId);
  await marcarListoParaCitar(procesoId);
  await marcarRevisionAntecedentes(procesoId).catch((e) => console.error("[seleccion] revisión de antecedentes:", e));
  await avisarFuentesAgotadas(procesoId, evaluacion).catch((e) => console.error("[seleccion] fuentes sin respuesta:", e));
  return evaluacion;
}

/** Termina las consultas de Procuraduría y Contraloría que quedaron en curso (cron) y revisa si ya queda listo para citar. */
export async function resolverAntecedentesPendientes(limite = 20): Promise<{ revisadas: number; terminadas: number }> {
  const proveedor = await siCromaActivo(proveedorAntecedentes());
  if (!proveedor) return { revisadas: 0, terminadas: 0 };
  const admin = createAdminClient();
  const { data: filas, error } = await admin
    .from("verificaciones_externas")
    .select("id, proceso_id, fuente, resultado, created_at")
    .in("fuente", ["procuraduria", "contraloria"])
    .eq("estado", "pendiente")
    .order("created_at")
    .limit(limite);
  if (error || !filas?.length) return { revisadas: 0, terminadas: 0 };
  let terminadas = 0;
  const procesos = new Set<string>();
  for (const f of filas) {
    const trabajoId = (f.resultado as { trabajo_id?: string } | null)?.trabajo_id;
    const vencida = Date.now() - new Date(f.created_at as string).getTime() > 24 * 3_600_000;
    if (!trabajoId || vencida) {
      await admin
        .from("verificaciones_externas")
        .update({ estado: "error", error: trabajoId ? "Croma no terminó la consulta en 24 horas." : "Consulta pendiente sin id de trabajo." })
        .eq("id", f.id);
      terminadas++;
      continue;
    }
    const r = await proveedor.consultarTrabajo(trabajoId);
    if (r.estado === "pendiente") continue;
    await admin.from("verificaciones_externas").update({ estado: r.estado, resultado: r.crudo ?? null, error: r.error ?? null }).eq("id", f.id);
    terminadas++;
    if (f.proceso_id) {
      procesos.add(f.proceso_id as string);
      if (r.estado === "ok") {
        const fuente = f.fuente as FuenteAntecedenteCroma;
        await registrarEvento(f.proceso_id as string, { tipo: "dato", detalle: { antecedente: { fuente, hallazgo: hallazgoDe(fuente, r.crudo) } } }, ACTOR_SISTEMA);
      }
    }
  }
  for (const id of procesos) await seguirTrasAntecedentes(id, ACTOR_SISTEMA);
  return { revisadas: filas.length, terminadas };
}

/**
 * Lanza los antecedentes de los procesos que ya están en «Antecedentes» con la
 * autorización y todavía no los tienen completos (cron). Así no dependen de
 * que el aspirante vuelva a escribir ni de que quepan en el tiempo del webhook.
 */
// Cada proceso puede tardar hasta ~60 s (RNMC): pocos por pasada para caber en el cron.
/**
 * Freno para no insistir contra una fuente caída (RNMC y Procuraduría son
 * consultas en línea que el 18-nov-2026 se colgaron por horas; repetir puede
 * hacer que bloqueen): cada 30 min y, después de 8 intentos en 24 h, cada 3
 * horas (tocaReintentar). Policía y RNMC; la Procuraduría y la Contraloría
 * esperan cada una por su lado (pasoDeFuente). Mientras tanto sigue en «Antecedentes» y Gestión
 * Humana lo puede revisar a mano.
 */
async function puedeReintentarAntecedentes(procesoId: string): Promise<boolean> {
  const desde = new Date(Date.now() - 24 * 3_600_000).toISOString();
  const { data } = await createAdminClient()
    .from("verificaciones_externas")
    .select("fuente, error, created_at")
    .eq("proceso_id", procesoId)
    .in("fuente", ["policia", "rnmc"])
    .eq("estado", "error")
    .gte("created_at", desde)
    .order("created_at", { ascending: false })
    .limit(60);
  return tocaReintentar(((data ?? []) as (FallaFuente & { error: string | null })[]).filter((f) => errorDeCroma(f.error)), 8);
}

/**
 * ¿Queda algo por preguntar? Una fuente sin respuesta, salvo el RNMC cuando no tiene sentido
 * repetirlo (falta la fecha, la fecha fue rechazada, respondió sin el nombre). Antes esos procesos
 * gastaban el cupo de cada pasada sin consultar nada y los demás esperaban. `soloRnmc`: Croma en pausa.
 */
async function algoPorConsultar(
  procesoId: string,
  ev: EvaluacionAntecedentes | null,
  soloRnmc = false,
  /** Frenadas en esta pasada (10-dic-2026): no cuentan; el RNMC frenado sí, si tiene el portal. */
  frenadasAhora: ReadonlySet<string> = new Set(),
  conPortal = false
): Promise<boolean> {
  const faltan = ev
    ? ev.fuentes
        .filter((f) => f.estado === "sin_consultar" || f.estado === "error")
        .map((f) => f.fuente)
        .filter((f) => !frenadasAhora.has(f) || (f === "rnmc" && conPortal))
    : [];
  if (!soloRnmc && (!ev || faltan.includes("policia"))) return true;
  const cedula = await cedulaDeProceso(procesoId);
  if (!cedula) return false;
  // La Procuraduría y la Contraloría esperan cada una por su lado: si a ninguna le toca, no gastan el cupo.
  if (!soloRnmc) for (const f of FUENTES_CON_ESPERA) if (faltan.includes(f) && (await pasoDeFuente(procesoId, cedula, f)).consultar) return true;
  if (!faltan.includes("rnmc")) return false;
  return porQueNoConsultarRnmc(await filasRnmc(procesoId, cedula), await fechaExpedicionDe(procesoId)) === null;
}

// Cada proceso puede tardar más de dos minutos con Croma caído: pocos por pasada para caber en los 300 s del cron.
export async function lanzarAntecedentesPendientes(
  limite = 2,
  /** `consultar: false` (tope del gasto): no lanza consultas nuevas, pero quien ya las tiene sigue su proceso. */
  opciones: {
    consultar?: boolean;
    /** Después de esta hora (ms) no se lanzan consultas nuevas: quedan para la próxima pasada. */
    hasta?: number;
  } = {}
): Promise<{ revisados: number; fechaRechazada: string[] }> {
  const maximo = opciones.consultar === false ? 0 : limite;
  // En pausa solo se busca el RNMC, en el portal de la Policía; el proceso no avanza solo.
  const enPausa = !(await siCromaActivo(proveedorAntecedentes()));
  if (enPausa && !((await cromaPausado()) && (await respaldoPortalRnmc()))) return { revisados: 0, fechaRechazada: [] };
  const fechaRechazada: string[] = [];
  const admin = createAdminClient();
  const desde = new Date(Date.now() - 30 * 24 * 3_600_000).toISOString();
  // Las apagadas que ya volvieron a responder se encienden solas (10-dic-2026); lo pendiente sigue abajo.
  if (!enPausa) await encenderLasQueVolvieron().catch((e) => console.error("[seleccion] fuentes apagadas:", e));
  const conPortal = await respaldoPortalRnmc();
  const FRENOS = ["policia", "procuraduria", "contraloria", "rnmc"] as const;
  const { data: procesos } = await admin
    .from("procesos_contratacion")
    .select("id")
    .eq("estado", "antecedentes")
    .eq("autorizacion_datos", "si")
    // Solo los del asistente de WhatsApp: los que lleva Gestión Humana a mano no
    // se consultan solos, y los del chat de prueba tampoco (pedido de GH del
    // 18-nov-2026: no gastar consultas a Croma en pruebas; se consultan al
    // escribir en el chat de prueba).
    .eq("origen", "whatsapp_agente")
    .gte("updated_at", desde)
    .order("updated_at", { ascending: false })
    .limit(50);
  let revisados = 0;
  // Todos se miran en cada vuelta (7-dic-2026): con varios esperando a una fuente caída, los dos
  // primeros gastaban el cupo y los demás no seguían aunque ya tuvieran todo. El cupo es de consultas.
  for (const p of procesos ?? []) {
    // Antes de volver a consultar: un RNMC sin nombre ya puede valer (sin gastar otra consulta).
    await revalidarRnmcSinNombre(p.id as string, ACTOR_SISTEMA).catch((e) => console.error("[seleccion] rnmc sin nombre:", e));
    const ev = await evaluarAntecedentesProceso(p.id as string);
    if (!enPausa && ev && ev.fuentes.every((f) => f.estado !== "sin_consultar" && f.estado !== "error")) {
      // Ya consultados: puede que ahora sí quede listo (por ejemplo, llegó la hoja de vida).
      await marcarListoParaCitar(p.id as string).catch(() => false);
      await marcarRevisionAntecedentes(p.id as string).catch(() => null);
      continue;
    }
    // Con el RNMC opcional, las otras tres limpias ya bastan (con la observación de que falta el RNMC).
    if (!enPausa) await marcarListoParaCitar(p.id as string).catch(() => false);
    if (revisados >= maximo || !quedaTiempo(opciones.hasta)) continue;
    // Se prueba con uno: si la fuente acaba de fallar, no se consulta en los que siguen (10-dic-2026).
    const libre = await puedeReintentarAntecedentes(p.id as string);
    if (enPausa && !libre) continue;
    const frenadasAhora = new Set<string>(enPausa ? [] : await frenadas(FRENOS));
    if (!libre) for (const f of ["policia", "rnmc"]) frenadasAhora.add(f);
    if (!(await algoPorConsultar(p.id as string, ev, enPausa, frenadasAhora, conPortal && libre))) continue;
    const antes = await fechaExpedicionRechazada(p.id as string).catch(() => null);
    await consultarAntecedentesProceso(p.id as string, ACTOR_SISTEMA, { sondeo: true, frenadas: frenadasAhora }).catch((e) => console.error("[seleccion] antecedentes:", e));
    // El RNMC acaba de rechazar la fecha de expedición: el asistente se la pide de nuevo.
    const despues = await fechaExpedicionRechazada(p.id as string).catch(() => null);
    if (despues && despues.intentos !== antes?.intentos) fechaRechazada.push(p.id as string);
    revisados++;
  }
  // 27-nov-2026 (reunión de soporte): quien siguió sin una fuente (aval de una persona o fuente
  // opcional) ya pasó de «Antecedentes»; se sigue consultando lo que falta, con el mismo freno.
  // Si llega una anotación nueva, evaluarAntecedentesProceso anula el aval y avisa.
  if (revisados < maximo && !enPausa) {
    const { data: siguieron } = await admin
      .from("procesos_contratacion")
      .select("id")
      .in("estado", ESTADOS_DESPUES_DE_ANTECEDENTES)
      .eq("autorizacion_datos", "si")
      .eq("origen", "whatsapp_agente")
      .gte("updated_at", desde)
      .order("updated_at", { ascending: false })
      .limit(50);
    for (const p of siguieron ?? []) {
      if (revisados >= maximo || !quedaTiempo(opciones.hasta)) break;
      const ev = await evaluarAntecedentesProceso(p.id as string);
      const libre = await puedeReintentarAntecedentes(p.id as string);
      const frenadasAhora = new Set<string>(await frenadas(FRENOS));
      if (!libre) for (const f of ["policia", "rnmc"]) frenadasAhora.add(f);
      if (!ev || !(await algoPorConsultar(p.id as string, ev, false, frenadasAhora, conPortal && libre))) continue;
      await consultarAntecedentesProceso(p.id as string, ACTOR_SISTEMA, { sondeo: true, frenadas: frenadasAhora }).catch((e) => console.error("[seleccion] antecedentes (después del aval):", e));
      await evaluarAntecedentesProceso(p.id as string).catch(() => null);
      revisados++;
    }
  }
  return { revisados, fechaRechazada };
}

export type FuenteReintento = "policia" | "procuraduria" | "contraloria" | "rnmc" | "simit";

/**
 * «Reintentar en Croma» (27-nov-2026): después de una revisión manual, Gestivo
 * deja de consultar esa fuente (ahorra créditos y servidor). Este botón la vuelve
 * a consultar una vez, sin caché. Si Croma responde, vale su respuesta (es la más
 * reciente); si falla, sigue valiendo la revisión manual.
 */
export async function reintentarEnCroma(procesoId: string, fuente: FuenteReintento, actor: ActorProceso): Promise<{ ok: boolean; mensaje: string }> {
  const admin = createAdminClient();
  const { data: p } = await admin.from("procesos_contratacion").select("cedula").eq("id", procesoId).maybeSingle();
  const cedula = String(p?.cedula ?? "").replace(/\D/g, "");
  if (!cedula) return { ok: false, mensaje: "El proceso no tiene cédula." };
  if (fuente === "simit") {
    const r = await consultarSimitProceso(procesoId, actor, { forzar: true });
    return r.modo === "consultado" ? { ok: true, mensaje: `Croma respondió el SIMIT: $${r.valor.toLocaleString("es-CO")}.` } : { ok: false, mensaje: `${r.mensaje} Sigue valiendo la revisión manual.` };
  }
  if (fuente === "policia") {
    const r = await consultarPoliciaProceso(procesoId, actor, { forzar: true });
    const ok = r.modo === "consultado";
    await seguirTrasAntecedentes(procesoId, actor);
    return ok ? { ok: true, mensaje: "Croma respondió la Policía: ahora vale su respuesta." } : { ok: false, mensaje: `${"mensaje" in r ? r.mensaje : "Croma no respondió."} Sigue valiendo la revisión manual.` };
  }
  if (fuente === "rnmc") {
    const r = await consultarRnmcProceso(procesoId, actor, null, { forzar: true, esperarMs: 90_000 });
    await seguirTrasAntecedentes(procesoId, actor);
    return r.modo === "consultado" ? { ok: true, mensaje: "Croma respondió el RNMC: ahora vale su respuesta." } : { ok: false, mensaje: `${"mensaje" in r ? r.mensaje : "Croma no respondió."} Sigue valiendo la revisión manual.` };
  }
  await consultarFuenteAntecedentes(procesoId, cedula, fuente, actor, true);
  const { data: ultima } = await admin.from("verificaciones_externas").select("estado, error").eq("proceso_id", procesoId).eq("fuente", fuente).order("created_at", { ascending: false }).limit(1).maybeSingle();
  await seguirTrasAntecedentes(procesoId, actor);
  const nombre = fuente === "procuraduria" ? "la Procuraduría" : "la Contraloría";
  return ultima?.estado === "ok"
    ? { ok: true, mensaje: `Croma respondió ${nombre}: ahora vale su respuesta.` }
    : ultima?.estado === "pendiente"
      ? { ok: true, mensaje: `Croma está consultando ${nombre}: el resultado llega solo.` }
      : { ok: false, mensaje: `Croma no respondió ${nombre}${ultima?.error ? ` (${ultima.error})` : ""}. Sigue valiendo la revisión manual.` };
}
