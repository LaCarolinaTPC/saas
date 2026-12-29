/**
 * Lee el resumen de Candidatos (./resumen-mes): en qué va cada persona de un mes,
 * con las mismas reglas de la ficha (./en-que-va-servidor). La ficha lee un
 * proceso; aquí se leen todos a la vez, por lotes, porque la base atiende de a
 * pocas consultas. Solo lectura. Solo servidor; quien llama revisa los permisos.
 *
 * `scripts/seleccion-probar-resumen.mts` compara los dos caminos, persona por persona.
 */
import { createAdminClient } from "@/lib/supabase/admin";
import { turno, type Consulta } from "@/lib/comunicaciones/leer-todo";
import { mesActualBogota, rangoDeMes } from "@/lib/contratacion/tablero-servidor";
import { fuentesApagadas } from "@/lib/verificacion/fuentes-apagadas-servidor";
import { ajustesAgenda, type Cita } from "./agenda";
import { COLUMNAS_CHAT_PROPUESTA, enviosDeEventos, planDePropuesta, propuestaDeEventos, type EventoPropuesta } from "./agenda-servidor";
import { FUENTES_ANTECEDENTES, evaluarAntecedentes, permiteSeguir, reglasDeAjustes, type ConsultaGuardada } from "./antecedentes";
import { condicionesDeProceso } from "./contratacion-servidor";
import { resumirEnQueVa, type DatosEnQueVa, type UltimaConsulta } from "./en-que-va";
import { antecedentesDeEvaluacion, datosDeExamenes, entradaAEtapa, otraFechaDeCita, partida, preguntaConPlan, seCierraSolo, ultimaCita } from "./en-que-va-servidor";
import type { DatosPrefiltro } from "./extraccion";
import { pendienteAMano } from "./fases";
import { MES_TODOS, type FilaResumen, type ResumenMes } from "./resumen-mes";
import { estadoCroma, faltasDelProceso, hallazgosNuevos, identidadDelProceso, leerAjustes, opcionalesDeAjustes, type AjusteSeleccion, type EvaluacionProceso } from "./servidor";

type Proceso = Record<string, unknown> & { id: string; estado: string };
interface Evento {
  id: string;
  proceso_id: string;
  tipo: string;
  actor: string | null;
  estado_anterior: string | null;
  estado_nuevo: string | null;
  detalle: Record<string, unknown> | null;
  created_at: string;
}
interface Verificacion extends ConsultaGuardada {
  proceso_id: string;
  proveedor: string | null;
  cedula: string | null;
}
interface Conversacion {
  id: string;
  proceso_id: string;
  agente_pausado: boolean | null;
  estado: string | null;
  prefiltro: Partial<DatosPrefiltro> | null;
  ultimo_mensaje_at: string | null;
  ultimo_entrante_at: string | null;
}

const PAGINA = 1000;
/** Ids por consulta: van en la dirección y no pueden ser muchos. */
const LOTE = 80;
const TERMINADOS = "(contratado,cierre)";

/** Todas las páginas de una consulta; si falla, lanza (mejor un aviso que un resumen a medias). */
async function todas<T>(armar: () => Consulta): Promise<T[]> {
  const filas: T[] = [];
  for (let i = 0; ; i += PAGINA) {
    const { data, error } = (await turno(() => armar().range(i, i + PAGINA - 1))) as { data: T[] | null; error: { message: string } | null };
    if (error) throw new Error(error.message);
    filas.push(...(data ?? []));
    if ((data ?? []).length < PAGINA) return filas;
  }
}

/** La misma consulta para muchos procesos, por lotes de ids. */
async function porLotes<T>(ids: string[], armar: (lote: string[]) => Consulta): Promise<T[]> {
  const lotes = Array.from({ length: Math.ceil(ids.length / LOTE) }, (_, i) => ids.slice(i * LOTE, (i + 1) * LOTE));
  return (await Promise.all(lotes.map((l) => todas<T>(() => armar(l))))).flat();
}

function porProceso<T extends { proceso_id: string }>(filas: T[]): (id: string) => T[] {
  const m = new Map<string, T[]>();
  for (const f of filas) {
    const ya = m.get(f.proceso_id);
    if (ya) ya.push(f);
    else m.set(f.proceso_id, [f]);
  }
  return (id) => m.get(id) ?? [];
}

const reciente = <T extends { created_at: string }>(a: T, b: T) => b.created_at.localeCompare(a.created_at);

export async function leerResumenMes(mes: string = mesActualBogota(), ahora: Date = new Date()): Promise<ResumenMes> {
  const db = createAdminClient();
  const rango = mes === MES_TODOS ? null : rangoDeMes(mes);
  if (mes !== MES_TODOS && !rango) throw new Error("Ese mes no es válido.");
  const delMes = (q: Consulta): Consulta => (rango ? q.gte("fecha_creacion", rango.desde).lt("fecha_creacion", rango.hasta) : q);
  const [abiertos, cerrados, otros] = await Promise.all([
    // `*`: en una base sin las últimas migraciones, pedir una columna que no existe tumbaría el resumen.
    todas<Proceso>(() => delMes(db.from("procesos_contratacion").select("*, vacancies(title)").not("estado", "in", TERMINADOS)).order("id")),
    rango
      ? todas<Proceso>(() =>
          delMes(db.from("procesos_contratacion").select("id, candidate_id, nombre, cedula, celular, estado, causa_no_contrato, fecha_creacion, reingreso, origen, vacancies(title)").in("estado", ["contratado", "cierre"])).order("id")
        )
      : Promise.resolve([]),
    rango
      ? turno(() =>
          db
            .from("procesos_contratacion")
            .select("id", { count: "exact", head: true })
            .not("estado", "in", TERMINADOS)
            .or("origen.is.null,origen.neq.chat_prueba")
            .or(`fecha_creacion.lt.${rango.desde},fecha_creacion.gte.${rango.hasta},fecha_creacion.is.null`)
        )
      : Promise.resolve({ count: 0 }),
  ]);
  // Sin los del chat de prueba: no son aspirantes.
  const procesos = [...abiertos, ...cerrados].filter((p) => p.origen !== "chat_prueba");
  const datos = await datosDeVarios(procesos, ahora);
  const filas: FilaResumen[] = procesos.map((p) => {
    const { d, desde } = datos.get(p.id)!;
    return {
      ...resumirEnQueVa(d),
      id: p.id,
      candidatoId: (p.candidate_id as string | null) ?? null,
      nombre: (p.nombre as string | null) ?? "Sin nombre",
      cedula: (p.cedula as string | null) ?? "",
      celular: (p.celular as string | null) ?? null,
      vacante: (p.vacancies as { title?: string } | null)?.title ?? null,
      reingreso: p.reingreso === true,
      estado: p.estado,
      fechaCreacion: (p.fecha_creacion as string | null) ?? null,
      desde,
    };
  });
  return { mes, filas, enCursoDeOtrosMeses: otros.count ?? 0, leido: ahora.toISOString() };
}

/** Lo mismo que lee la ficha de cada uno (`enQueVaProceso`), para muchos a la vez. */
export async function datosDeVarios(procesos: Proceso[], ahora: Date): Promise<Map<string, { d: DatosEnQueVa; desde: string | null }>> {
  const db = createAdminClient();
  const de = (...estados: string[]) => procesos.filter((p) => estados.includes(p.estado)).map((p) => p.id);
  const antesDeCitar = de("pendiente", "antecedentes");
  const conCitas = de("antecedentes", "citado", "en_examenes", "en_examenes_fase2");
  const conPrueba = de("prueba_manejo", "en_escuela");
  const conExamenes = de("en_examenes", "en_examenes_fase2", "reconocimiento_ruta");
  const nada = <T,>() => Promise.resolve([] as T[]);
  const [eventos, convs, verifs, citas, pruebas, clases, examenes, ajustes, croma, apagadas, condiciones] = await Promise.all([
    porLotes<Evento>(procesos.map((p) => p.id), (l) =>
      db
        .from("procesos_contratacion_eventos")
        .select("id, proceso_id, tipo, actor, estado_anterior, estado_nuevo, detalle, created_at")
        .in("proceso_id", l)
        .or("tipo.in.(estado,cita),detalle->>reiniciado.eq.true,detalle->>reingreso_aprobado.eq.true,detalle->>decision_antecedentes.eq.aprobado,detalle->>insiste_licencia.eq.true")
        .order("created_at", { ascending: false })
        .order("id")
    ),
    porLotes<Conversacion>(antesDeCitar, (l) => db.from("wa_conversaciones").select(COLUMNAS_CHAT_PROPUESTA).in("proceso_id", l).order("ultimo_mensaje_at", { ascending: false, nullsFirst: false }).order("id")),
    porLotes<Verificacion>(antesDeCitar, (l) =>
      db
        .from("verificaciones_externas")
        .select("id, proceso_id, fuente, proveedor, cedula, estado, resultado, error, created_at")
        .in("proceso_id", l)
        .in("fuente", ["runt", "simit", ...FUENTES_ANTECEDENTES])
        .neq("estado", "reiniciada")
        .order("created_at", { ascending: false })
        .order("id")
    ),
    porLotes<Cita>(conCitas, (l) => db.from("seleccion_citas").select("*").in("proceso_id", l).order("created_at", { ascending: false }).order("id")),
    porLotes<{ proceso_id: string; resultado: string }>(conPrueba, (l) => db.from("seleccion_pruebas_manejo").select("id, proceso_id, resultado, created_at").in("proceso_id", l).order("created_at", { ascending: false }).order("id")),
    porLotes<{ proceso_id: string; resultado: string }>(de("en_escuela"), (l) => db.from("seleccion_clases_escuela").select("id, proceso_id, resultado").in("proceso_id", l).order("id")),
    porLotes<{ proceso_id: string; fase: number; resultado: string }>(conExamenes, (l) => db.from("seleccion_examenes").select("id, proceso_id, fase, resultado").in("proceso_id", l).order("id")),
    antesDeCitar.length ? leerAjustes() : nada<AjusteSeleccion>(),
    estadoCroma(),
    fuentesApagadas().then((a) => FUENTES_ANTECEDENTES.filter((f) => a[f])),
    // Lo que falta para contratar mira la carpeta, las rutas y más: son pocos y se leen como en la ficha.
    Promise.all(de("en_examenes_fase2", "reconocimiento_ruta").map(async (id) => [id, await condicionesDeProceso(id)] as const)).then((x) => new Map(x)),
  ]);
  const eventosDe = porProceso(eventos);
  const convsDe = porProceso(convs);
  const verifsDe = porProceso(verifs as (Verificacion & { created_at: string })[]);
  const citasDe = porProceso(citas as (Cita & { proceso_id: string })[]);
  const pruebasDe = porProceso(pruebas);
  const clasesDe = porProceso(clases);
  const examenesDe = porProceso(examenes);
  const reglas = reglasDeAjustes(ajustes);
  const opcionales = opcionalesDeAjustes(ajustes);
  const { otraFechaActiva } = ajustesAgenda(ajustes);

  const salida = new Map<string, { d: DatosEnQueVa; desde: string | null }>();
  const conPropuesta: (() => Promise<void>)[] = [];
  for (const p of procesos) {
    const id = p.id;
    const estado = p.estado;
    const evs = eventosDe(id).sort(reciente);
    const cambio = evs.find((e) => e.tipo === "estado") ?? null;
    const conv = convsDe(id)[0] ?? null;
    const d = partida(p, conv, ahora);

    if (estado === "pendiente" || estado === "antecedentes") {
      const inicio = evs.find((e) => String(e.detalle?.reiniciado) === "true")?.created_at ?? "";
      const vs = verifsDe(id);
      const ultima = (fuente: string): UltimaConsulta => (estado === "pendiente" ? ((vs.find((v) => v.fuente === fuente)?.estado as UltimaConsulta | undefined) ?? null) : null);
      let ev: EvaluacionProceso | null = null;
      if (estado === "antecedentes" && croma === "activo") {
        const cedula = String(p.cedula ?? "").replace(/\D/g, "");
        const certificados = vs.filter((v) => v.estado === "ok" && !!cedula && v.cedula === cedula && (v.fuente === "procuraduria" || v.fuente === "policia"));
        const r = evaluarAntecedentes(
          vs.filter((v) => (FUENTES_ANTECEDENTES as readonly string[]).includes(v.fuente)),
          { identidadConfirmada: identidadDelProceso(p as Record<string, unknown>, certificados) !== null, opcionales, apagadas, reglas, nombre: (p.nombre as string | null) ?? null }
        );
        const guardada = p.antecedentes_decision;
        let decision: EvaluacionProceso["decision"] = guardada === "aprobado" || guardada === "rechazado" ? guardada : null;
        // Una anotación que llegó después del aval lo anula; aquí solo se mira, lo guarda la ficha o el cron.
        const aval = decision === "aprobado" ? evs.find((e) => e.detalle?.decision_antecedentes === "aprobado") : null;
        if (aval && hallazgosNuevos(aval.detalle, r.fuentes.filter((f) => f.estado === "hallazgo").map((f) => f.fuente)).length) decision = null;
        ev = { ...r, decision, permite: permiteSeguir(r.veredicto, decision) };
      }
      d.croma = croma;
      d.runt = ultima("runt");
      d.simit = ultima("simit");
      d.insisteLicencia = estado === "pendiente" && d.preseleccion?.incumplido === "licencia" && evs.some((e) => String(e.detalle?.insiste_licencia) === "true" && e.created_at >= inicio);
      d.cierraSolo = estado === "pendiente" && !d.insisteLicencia && seCierraSolo((p.origen as string | null) ?? null, d.preseleccion?.incumplido ?? null, ajustes);
      d.faltan = faltasDelProceso(p, {
        estado,
        delChat: conv?.prefiltro ?? null,
        pendienteAMano: estado === "pendiente" && pendienteAMano(cambio as Parameters<typeof pendienteAMano>[0]),
        reingresoAprobado: evs.some((e) => String(e.detalle?.reingreso_aprobado) === "true" && e.created_at >= inicio),
        croma,
        ev,
      });
      if (ev) d.antecedentes = antecedentesDeEvaluacion(ev);
      if (estado === "antecedentes") {
        const deCita = evs.filter((e) => e.tipo === "cita" && e.created_at >= inicio) as EventoPropuesta[];
        const prop = propuestaDeEventos(deCita, citasDe(id));
        // Lo que Gestivo va a hacer con ella lee lo último del chat: son pocos y se leen a la vez, al final.
        if (prop) conPropuesta.push(async () => void (d.pregunta = preguntaConPlan(prop, await turno(() => planDePropuesta(prop, enviosDeEventos(deCita), conv, ahora)), p.origen)));
      }
    } else if (estado === "citado") {
      const ultima = ultimaCita(citasDe(id), "prueba_manejo");
      d.citaPrueba = ultima;
      d.otraFecha = otraFechaDeCita(ultima, otraFechaActiva, d.hoy);
    } else if (estado === "prueba_manejo" || estado === "en_escuela") {
      d.prueba = (pruebasDe(id)[0]?.resultado as DatosEnQueVa["prueba"]) ?? null;
      const c = clasesDe(id);
      d.clases = { total: c.length, listo: c.some((x) => x.resultado === "listo") };
    } else if (conExamenes.includes(id)) {
      Object.assign(d, datosDeExamenes(estado === "reconocimiento_ruta" ? [] : citasDe(id), examenesDe(id), condiciones.get(id) ?? null));
    }
    salida.set(id, { d, desde: entradaAEtapa(p, cambio) });
  }
  await Promise.all(conPropuesta.map((leer) => leer()));
  return salida;
}
