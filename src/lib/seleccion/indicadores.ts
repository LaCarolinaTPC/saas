/**
 * Indicadores de la selección de conductores (entrega 4, K1). Cálculo puro:
 * la lectura de la base está en ./indicadores-servidor.
 *
 * La base son los aspirantes cuyo proceso se creó en el periodo (una cohorte):
 * así la conversión entre etapas compara siempre a las mismas personas. Dos
 * cifras no son de la cohorte porque miden otra cosa: los días hasta la
 * contratación (contratados en el periodo) y la asistencia (citas del periodo).
 */
import { diaBogota, etiquetaDia, sumarDias, tiempos, type Rango, type Tiempos } from "@/lib/comunicaciones/indicadores";
import { CAUSA_ANTECEDENTES, CAUSAS_PRESELECCION, MEDIOS_POSTULACION, PROCESO_ESTADOS, type ProcesoEstado } from "@/lib/contratacion/constants";
import { conversorTrm, type TrmDia } from "./trm";
import { CONCEPTOS_APARTE } from "./consumos";
import { valorCromaDelDia, type ValorCromaDia } from "./valor-croma";

// ── Entrada ──────────────────────────────────────────────────────────────────

export interface ProcesoInd {
  id: string;
  created_at: string;
  estado: string;
  medio_postulacion: string | null;
  origen: string | null;
  causa_no_contrato: string | null;
  hoja_vida_recibida_at: string | null;
}

export interface EventoInd {
  proceso_id: string;
  tipo: string;
  estado_anterior: string | null;
  estado_nuevo: string | null;
  created_at: string;
}

export interface CitaInd {
  proceso_id: string;
  tipo: string;
  estado: string;
  fecha: string;
}

export interface VerificacionInd {
  proveedor: string | null;
  consultado_por: string | null;
  estado: string | null;
  /** Para pasarla a dólares con la TRM de su día. */
  created_at?: string;
}

export interface ConsumoInd {
  concepto: string;
  costo_usd: number | string | null;
  /** Para pasarlo a pesos con la TRM de su día (10-dic-2026). */
  created_at?: string;
}

/** Un proceso contratado en el periodo y cuándo empezó (primer mensaje o creación). */
export interface ContratacionInd {
  proceso_id: string;
  contratado_at: string;
  inicio: string;
  /** Se creó ya contratado (28-dic-2026): cuenta como contratado, pero no mide cuánto tarda el proceso. */
  sinRecorrido?: boolean;
}

export interface EntradaIndicadoresSeleccion {
  rango: Rango;
  hoy: string;
  procesos: ProcesoInd[];
  /** Eventos de los procesos de la cohorte. */
  eventos: EventoInd[];
  /** Citas con fecha en el periodo. */
  citas: CitaInd[];
  /** Pruebas de manejo registradas con fecha en el periodo: quien la presentó, asistió aunque la cita diga otra cosa. */
  pruebas?: { proceso_id: string; fecha: string }[];
  /** Consultas de antecedentes del periodo. */
  verificaciones: VerificacionInd[];
  /** Costo registrado en el periodo (seleccion_consumos). */
  consumos: ConsumoInd[];
  contrataciones: ContratacionInd[];
  /** Valor de una consulta a Croma en pesos escrito a mano (ajuste croma_costo_consulta) y TRM. */
  cromaCostoCop: number;
  /** Valor de una consulta en dólares calculado del plan de Croma (10-dic-2026); manda sobre el de pesos. */
  cromaCostoUsd?: number | null;
  /** El valor de la consulta por día (10-dic-2026): cada una con el de su día. Manda sobre `cromaCostoUsd`. */
  cromaValores?: ValorCromaDia[];
  trm: number;
  /** TRM oficial por día: cada gasto con la de su día. Vacío: `trm` para todo. */
  trmDias?: TrmDia[];
  faltantes: string[];
}

// ── Salida ───────────────────────────────────────────────────────────────────

export interface Fila {
  clave: string;
  etiqueta: string;
  n: number;
  detalle?: string;
}

export interface IndicadoresSeleccion {
  rango: Rango & { dias: number };
  aspirantes: number;
  contratados: number;
  cerrados: number;
  enCurso: number;
  /** Contratados en el periodo (cualquiera que sea el día en que empezó su proceso). */
  contratadosEnPeriodo: number;
  /** Los cinco prometidos a la junta. */
  clave: {
    hojaVida: { base: number; n: number; pct: number | null };
    asistencia: { citas: number; asistieron: number; noAsistieron: number; sinRegistrar: number; pct: number | null };
    diasHastaContratar: Tiempos;
    /** Solo las que respondieron; las que fallaron o siguen en curso van aparte (28-dic-2026). */
    antecedentes: { total: number; automaticas: number; persona: number; reutilizadas: number; manuales: number; pctAutomaticas: number | null; fallidas: number; enCurso: number };
    costo: { totalUsd: number; totalCop: number; porAspiranteCop: number | null; porContratadoCop: number | null; consultasCroma: number };
  };
  /** Aspirantes de la cohorte en su etapa actual. */
  porEtapa: Fila[];
  /** Cuántos llegaron a cada etapa (o la pasaron). */
  embudo: Fila[];
  /** Cuánto tardan en salir de cada etapa hacia la siguiente que alcanzaron. */
  tiempoEnEtapa: { estado: string; etiqueta: string; tiempos: Tiempos }[];
  causasCierre: Fila[];
  porSemana: {
    fecha: string;
    etiqueta: string;
    aspirantes: number;
    contratados: number;
    /** 27-nov-2026: de los que se postularon esa semana, cuántos se citaron y cuántos llegaron a la prueba de manejo. */
    citados: number;
    presentaron: number;
  }[];
  /**
   * Por día (27-nov-2026, pedido de GH): aspirantes nuevos y, de ellos, cuántos no
   * cumplieron el perfil (cerrados por una causa de la preselección), con las causas.
   */
  porDia: { fecha: string; etiqueta: string; aspirantes: number; noCumplieron: number; causas: Fila[] }[];
  porCanal: (Fila & { contratados: number })[];
  asistenciaPorTipo: Fila[];
  costoPorConcepto: Fila[];
  antecedentesFilas: Fila[];
  faltantes: string[];
}

// ── Utilidades ───────────────────────────────────────────────────────────────

const DIA_MS = 24 * 60 * 60 * 1000;

/** Etapas del embudo en orden (sin el cierre). */
export const ETAPAS_EMBUDO: ProcesoEstado[] = PROCESO_ESTADOS.map((e) => e.value).filter((v): v is ProcesoEstado => v !== "cierre");
const etiquetaEstado = (v: string) => PROCESO_ESTADOS.find((e) => e.value === v)?.label ?? v;
const indiceEtapa = (v: string | null | undefined) => (v ? ETAPAS_EMBUDO.indexOf(v as ProcesoEstado) : -1);

/** Lunes (YYYY-MM-DD) de la semana de un día. */
export function lunesDe(dia: string): string {
  const d = new Date(`${dia}T12:00:00Z`);
  const desdeLunes = (d.getUTCDay() + 6) % 7;
  return sumarDias(dia, -desdeLunes);
}

function largo(r: Rango): number {
  return Math.round((new Date(`${r.hasta}T12:00:00Z`).getTime() - new Date(`${r.desde}T12:00:00Z`).getTime()) / DIA_MS) + 1;
}

const pct = (n: number, base: number) => (base > 0 ? (n / base) * 100 : null);

/** Cómo se lanzó una consulta de antecedentes. */
export type OrigenConsulta = "automatica" | "persona" | "reutilizada" | "manual" | "simulada";
export function origenConsulta(v: VerificacionInd): OrigenConsulta {
  const por = (v.consultado_por ?? "").toLowerCase();
  if (v.proveedor === "simulado" || por.includes("simulad")) return "simulada";
  if (v.proveedor === "manual" || por.includes("revisión manual")) return "manual";
  if (por.includes("reutilizada")) return "reutilizada";
  if (por.startsWith("sistema") || por.startsWith("agente ia")) return "automatica";
  return "persona";
}

/** ¿La cobra Croma? Las que respondieron, sin reutilizar (como en consumos-servidor). */
export function consultaCobrada(v: VerificacionInd): boolean {
  const o = origenConsulta(v);
  return v.proveedor === "croma" && (o === "automatica" || o === "persona") && ["ok", "hallazgo", "reiniciada"].includes(v.estado ?? "");
}

const ETIQUETA_CANAL: Record<string, string> = Object.fromEntries(MEDIOS_POSTULACION.map((m) => [m.value, m.label]));
function canalDe(p: ProcesoInd): string {
  if (p.medio_postulacion) return p.medio_postulacion;
  return p.origen === "whatsapp_agente" ? "whatsapp" : "sin_dato";
}

const TIPOS_CITA: Record<string, string> = {
  prueba_manejo: "Prueba de manejo",
  examen_f1: "Exámenes fase 1",
  examen_f2: "Exámenes fase 2",
  reconocimiento: "Reconocimiento de ruta",
  // Ya no se crean (la prueba propia se quitó el 24-nov-2026): solo sale si el periodo trae citas viejas.
  psicotecnica: "Psicotécnica (hasta el 24-nov)",
};

const CONCEPTOS: Record<string, string> = {
  asistente: "Asistente (chat)",
  extraccion: "Lectura de la conversación",
  lectura: "Lectura de documentos",
  transcripcion: "Audios",
  laboratorio: "Mensajes del laboratorio",
  antecedentes: "Consultas a Croma",
  whatsapp: "WhatsApp",
};

function contar<T>(xs: T[], clave: (x: T) => string): Map<string, number> {
  const m = new Map<string, number>();
  for (const x of xs) m.set(clave(x), (m.get(clave(x)) ?? 0) + 1);
  return m;
}

// ── Cálculo ──────────────────────────────────────────────────────────────────

export function calcularIndicadoresSeleccion(e: EntradaIndicadoresSeleccion): IndicadoresSeleccion {
  // Los del chat de prueba no son aspirantes.
  const procesos = e.procesos.filter((p) => p.origen !== "chat_prueba");
  const ids = new Set(procesos.map((p) => p.id));
  const eventos = e.eventos.filter((ev) => ids.has(ev.proceso_id));
  const aspirantes = procesos.length;
  const contratados = procesos.filter((p) => p.estado === "contratado").length;
  const cerrados = procesos.filter((p) => p.estado === "cierre").length;

  // Primera entrada a cada etapa, por proceso. La preselección empieza al crear el proceso.
  const entradas = new Map<string, Map<string, number>>();
  for (const p of procesos) entradas.set(p.id, new Map([["pendiente", new Date(p.created_at).getTime()]]));
  for (const ev of [...eventos].sort((a, b) => a.created_at.localeCompare(b.created_at))) {
    if (!ev.estado_nuevo || indiceEtapa(ev.estado_nuevo) < 0) continue;
    const m = entradas.get(ev.proceso_id)!;
    if (!m.has(ev.estado_nuevo)) m.set(ev.estado_nuevo, new Date(ev.created_at).getTime());
  }

  // Embudo: la etapa más avanzada a la que llegó (si se saltó una, cuenta como pasada).
  const maxIndice = new Map<string, number>();
  for (const p of procesos) {
    let max = Math.max(0, indiceEtapa(p.estado));
    for (const etapa of entradas.get(p.id)!.keys()) max = Math.max(max, indiceEtapa(etapa));
    maxIndice.set(p.id, max);
  }
  // Un cierre desde una etapa dice que llegó a ella aunque no haya evento de entrada.
  for (const ev of eventos) maxIndice.set(ev.proceso_id, Math.max(maxIndice.get(ev.proceso_id)!, indiceEtapa(ev.estado_anterior)));
  const embudo: Fila[] = ETAPAS_EMBUDO.map((etapa, i) => ({
    clave: etapa,
    etiqueta: etiquetaEstado(etapa),
    n: procesos.filter((p) => maxIndice.get(p.id)! >= i).length,
  }));

  const porEstado = contar(procesos, (p) => p.estado);
  const porEtapa: Fila[] = PROCESO_ESTADOS.map((s) => ({ clave: s.value, etiqueta: s.label, n: porEstado.get(s.value) ?? 0 }));

  // Tiempo en cada etapa: de su entrada a la entrada de la siguiente etapa alcanzada.
  const duraciones = new Map<string, number[]>();
  for (const m of entradas.values()) {
    const orden = [...m.entries()].sort((a, b) => indiceEtapa(a[0]) - indiceEtapa(b[0]));
    for (let i = 0; i + 1 < orden.length; i++) {
      const [etapa, t0] = orden[i];
      const t1 = orden[i + 1][1];
      if (t1 >= t0) duraciones.set(etapa, [...(duraciones.get(etapa) ?? []), t1 - t0]);
    }
  }
  const tiempoEnEtapa = ETAPAS_EMBUDO.filter((s) => s !== "contratado").map((s) => ({
    estado: s,
    etiqueta: etiquetaEstado(s),
    tiempos: tiempos(duraciones.get(s) ?? []),
  }));

  const causas = contar(
    procesos.filter((p) => p.estado === "cierre"),
    (p) => p.causa_no_contrato?.trim() || "Sin causa registrada"
  );
  const causasCierre: Fila[] = [...causas.entries()]
    .sort((a, b) => b[1] - a[1])
    .map(([c, n]) => ({ clave: c, etiqueta: c, n, detalle: c === CAUSA_ANTECEDENTES ? "Al aspirante no se le dice el motivo" : undefined }));

  // Por semana (lunes a domingo).
  const semanas: string[] = [];
  for (let d = lunesDe(e.rango.desde); d <= e.rango.hasta; d = sumarDias(d, 7)) semanas.push(d);
  const porSemana = semanas.map((s) => {
    const fin = sumarDias(s, 6);
    const enSemana = (iso: string) => {
      const d = diaBogota(iso);
      return d >= s && d <= fin;
    };
    return {
      fecha: s,
      etiqueta: `sem. ${etiquetaDia(s)}`,
      aspirantes: procesos.filter((p) => enSemana(p.created_at)).length,
      contratados: e.contrataciones.filter((c) => enSemana(c.contratado_at)).length,
      // Llegaron (o pasaron) a «Citado» y a «Prueba de manejo»: si se cerró después, cuenta igual.
      citados: procesos.filter((p) => enSemana(p.created_at) && maxIndice.get(p.id)! >= indiceEtapa("citado")).length,
      presentaron: procesos.filter((p) => enSemana(p.created_at) && maxIndice.get(p.id)! >= indiceEtapa("prueba_manejo")).length,
    };
  });

  // Por día: los nuevos y los que no cumplieron el perfil (cerrados por una causa de la preselección).
  const causasPerfil = new Set<string>(Object.values(CAUSAS_PRESELECCION));
  const porDia: IndicadoresSeleccion["porDia"] = [];
  for (let d = e.rango.desde; d <= e.rango.hasta; d = sumarDias(d, 1)) {
    const delDia = procesos.filter((p) => diaBogota(p.created_at) === d);
    const noCumplieron = delDia.filter((p) => p.estado === "cierre" && causasPerfil.has((p.causa_no_contrato ?? "").trim()));
    const cuenta = contar(noCumplieron, (p) => (p.causa_no_contrato ?? "").trim());
    porDia.push({
      fecha: d,
      etiqueta: etiquetaDia(d),
      aspirantes: delDia.length,
      noCumplieron: noCumplieron.length,
      causas: [...cuenta.entries()].sort((a, b) => b[1] - a[1]).map(([c, n]) => ({ clave: c, etiqueta: c, n })),
    });
  }

  // Por canal.
  const canales = new Map<string, { n: number; contratados: number }>();
  for (const p of procesos) {
    const c = canalDe(p);
    const v = canales.get(c) ?? { n: 0, contratados: 0 };
    v.n += 1;
    if (p.estado === "contratado") v.contratados += 1;
    canales.set(c, v);
  }
  const porCanal = [...canales.entries()]
    .sort((a, b) => b[1].n - a[1].n)
    .map(([c, v]) => ({ clave: c, etiqueta: c === "sin_dato" ? "Sin dato" : (ETIQUETA_CANAL[c] ?? c), n: v.n, contratados: v.contratados }));

  // 1. Hoja de vida: entre los que llegaron por el asistente de WhatsApp.
  const delChat = procesos.filter((p) => p.origen === "whatsapp_agente");
  const conHoja = delChat.filter((p) => p.hoja_vida_recibida_at).length;

  // 2. Asistencia: citas ya pasadas del periodo, de aspirantes reales.
  const presento = new Set((e.pruebas ?? []).map((p) => `${p.proceso_id}|${p.fecha}`));
  const citas = e.citas
    .filter((c) => c.fecha < e.hoy && !["cancelada", "reprogramada"].includes(c.estado))
    .map((c) => (c.tipo === "prueba_manejo" && presento.has(`${c.proceso_id}|${c.fecha}`) ? { ...c, estado: "asistio" } : c));
  const manejo = citas.filter((c) => c.tipo === "prueba_manejo");
  const asistieron = manejo.filter((c) => c.estado === "asistio").length;
  const noAsistieron = manejo.filter((c) => c.estado === "no_asistio").length;
  // Por tipo: n = asistieron; el porcentaje se muestra sobre las que tienen registro.
  const asistenciaPorTipo: Fila[] = [];
  for (const [tipo, etiqueta] of Object.entries(TIPOS_CITA)) {
    const delTipo = citas.filter((c) => c.tipo === tipo);
    if (!delTipo.length) continue;
    const si = delTipo.filter((c) => c.estado === "asistio").length;
    const no = delTipo.filter((c) => c.estado === "no_asistio").length;
    asistenciaPorTipo.push({ clave: tipo, etiqueta, n: si, detalle: `${si} asistieron, ${no} no asistieron, ${delTipo.length - si - no} sin registrar` });
  }

  // 3. Días del primer mensaje a la contratación.
  const diasHastaContratar = tiempos(
    e.contrataciones.filter((c) => !c.sinRecorrido).map((c) => new Date(c.contratado_at).getTime() - new Date(c.inicio).getTime()).filter((x) => x >= 0)
  );

  // 4. Antecedentes automáticos frente a manuales (sin las simuladas del chat de prueba).
  // Una consulta que falló no hizo el trabajo: contarla subía el porcentaje a 98 % (28-dic-2026).
  const reales = e.verificaciones.filter((v) => origenConsulta(v) !== "simulada");
  const fallidas = reales.filter((v) => v.estado === "error").length;
  const enCurso = reales.filter((v) => v.estado === "pendiente").length;
  const origenes = contar(reales.filter((v) => v.estado !== "error" && v.estado !== "pendiente").map(origenConsulta), (o) => o);
  const auto = origenes.get("automatica") ?? 0;
  const persona = origenes.get("persona") ?? 0;
  const reutilizadas = origenes.get("reutilizada") ?? 0;
  const manuales = origenes.get("manual") ?? 0;
  const totalConsultas = auto + persona + reutilizadas + manuales;
  const antecedentesFilas: Fila[] = [
    { clave: "automatica", etiqueta: "Automáticas (Gestivo)", n: auto },
    { clave: "reutilizada", etiqueta: "Reutilizadas (sin costo)", n: reutilizadas, detalle: "Una consulta reciente de la misma cédula" },
    { clave: "persona", etiqueta: "Lanzadas por una persona", n: persona, detalle: "Botón «Consultar» de la ficha" },
    { clave: "manual", etiqueta: "Revisadas a mano", n: manuales, detalle: "«Lo revisé a mano»: sin Croma" },
  ];

  // 5. Costo: lo registrado más las consultas reales a Croma por su valor. Cada gasto en dólares,
  // a pesos con la TRM de su día (10-dic-2026); Croma ya está en pesos.
  const trm = e.trm > 0 ? e.trm : 3270;
  const trmDe = conversorTrm(e.trmDias ?? [], trm);
  const porConcepto = new Map<string, { usd: number; cop: number }>();
  const sumar = (c: string, usd: number, cop: number) => {
    const v = porConcepto.get(c) ?? { usd: 0, cop: 0 };
    porConcepto.set(c, { usd: v.usd + usd, cop: v.cop + cop });
  };
  for (const c of e.consumos) {
    // Pruebas y novedades de Operativo: no son costo de la selección (10-dic-2026).
    if (CONCEPTOS_APARTE.includes(c.concepto)) continue;
    const usd = Number(c.costo_usd) || 0;
    sumar(c.concepto, usd, usd * trmDe(c.created_at));
  }
  const cobradasCroma = e.verificaciones.filter(consultaCobrada);
  const valoresCroma = e.cromaValores?.length ? e.cromaValores : Number(e.cromaCostoUsd) > 0 ? [{ desde: "0000-01-01", usd: Number(e.cromaCostoUsd) }] : [];
  if (valoresCroma.length)
    for (const v of cobradasCroma) {
      const u = valorCromaDelDia(valoresCroma, v.created_at ?? "")!;
      sumar("antecedentes", u, u * trmDe(v.created_at));
    }
  else if (e.cromaCostoCop > 0) for (const v of cobradasCroma) sumar("antecedentes", e.cromaCostoCop / trmDe(v.created_at), e.cromaCostoCop);
  const totalUsd = [...porConcepto.values()].reduce((s, v) => s + v.usd, 0);
  const totalCop = Math.round([...porConcepto.values()].reduce((s, v) => s + v.cop, 0));
  const costoPorConcepto: Fila[] = [...porConcepto.entries()]
    .filter(([, v]) => v.cop > 0)
    .sort((a, b) => b[1].cop - a[1].cop)
    .map(([c, v]) => ({ clave: c, etiqueta: CONCEPTOS[c] ?? c, n: Math.round(v.cop) }));

  return {
    rango: { ...e.rango, dias: largo(e.rango) },
    aspirantes,
    contratados,
    cerrados,
    enCurso: aspirantes - contratados - cerrados,
    contratadosEnPeriodo: e.contrataciones.length,
    clave: {
      hojaVida: { base: delChat.length, n: conHoja, pct: pct(conHoja, delChat.length) },
      asistencia: {
        citas: manejo.length,
        asistieron,
        noAsistieron,
        sinRegistrar: manejo.length - asistieron - noAsistieron,
        pct: pct(asistieron, asistieron + noAsistieron),
      },
      diasHastaContratar,
      antecedentes: { total: totalConsultas, automaticas: auto, persona, reutilizadas, manuales, pctAutomaticas: pct(auto + reutilizadas, totalConsultas), fallidas, enCurso },
      costo: {
        totalUsd,
        totalCop,
        porAspiranteCop: aspirantes ? Math.round(totalCop / aspirantes) : null,
        porContratadoCop: e.contrataciones.length ? Math.round(totalCop / e.contrataciones.length) : null,
        consultasCroma: cobradasCroma.length,
      },
    },
    porEtapa,
    embudo,
    tiempoEnEtapa,
    causasCierre,
    porSemana,
    porDia,
    porCanal,
    asistenciaPorTipo,
    costoPorConcepto,
    antecedentesFilas,
    faltantes: e.faltantes,
  };
}

/** «3,5 días», «18 h», «40 min». */
export function duracionLegible(ms: number | null): string {
  if (ms == null) return "—";
  const h = ms / 3_600_000;
  if (h < 1) return `${Math.max(1, Math.round(ms / 60_000))} min`;
  if (h < 48) return `${Math.round(h)} h`;
  return `${(h / 24).toLocaleString("es-CO", { maximumFractionDigits: 1 })} días`;
}
