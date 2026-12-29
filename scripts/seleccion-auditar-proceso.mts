/**
 * Mide el proceso de Selección completo, de «creado» a «contratado», sin IA y
 * sin escribir en la base: hasta dónde llega cada persona, cuánto espera en
 * cada etapa, citas, antecedentes, exámenes, mensajes automáticos, trabajo a
 * mano y costo. Los chats se miden aparte (seleccion-auditar-chats.mts).
 *
 *   npx tsx --env-file=.env.local --tsconfig tsconfig.json scripts/seleccion-auditar-proceso.mts <carpeta> [--desde AAAA-MM-DD] [--copia <carpeta de la copia>]
 *
 * <carpeta> debe estar FUERA del repositorio (que es público): lleva datos personales.
 * --copia: carpeta de seleccion-copiar-de-produccion.mts. Con su `ids-prod.json`
 * no cuentan las filas de prueba que solo existen en desarrollo.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { isAbsolute, join, relative, resolve } from "node:path";
import { createAdminClient } from "@/lib/supabase/admin";
import { PROCESO_ESTADOS } from "@/lib/contratacion/constants";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Fila = Record<string, any>;

const args = process.argv.slice(2);
const opcion = (n: string) => (args.indexOf(`--${n}`) >= 0 ? args[args.indexOf(`--${n}`) + 1] : undefined);
const carpeta = args[0];
if (!carpeta || carpeta.startsWith("--")) throw new Error("Indique la carpeta de salida (fuera del repositorio).");
const rel = relative(process.cwd(), resolve(carpeta));
if (!rel.startsWith("..") && !isAbsolute(rel)) throw new Error("La carpeta debe estar fuera del repositorio: lleva datos personales.");
if (process.env.GESTIVO_ENTORNO?.trim().toLowerCase() !== "desarrollo") throw new Error("Solo corre con GESTIVO_ENTORNO=desarrollo.");
const desde = `${opcion("desde") ?? "2026-11-30"}T05:00:00Z`;
const db = createAdminClient();

const copia = opcion("copia");
const archivoIds = copia ? join(copia, "ids-prod.json") : null;
if (archivoIds && !existsSync(archivoIds)) throw new Error(`No está ${archivoIds}: vuelva a correr la copia.`);
const idsProd = archivoIds ? new Map(Object.entries(JSON.parse(readFileSync(archivoIds, "utf8")) as Record<string, string[]>).map(([t, ids]) => [t, new Set(ids)])) : null;

// ── Lectura: de a dos consultas, que es lo que la base atiende sin hacer fila ─
const TABLAS: [string, string, boolean][] = [
  ["procesos_contratacion", "*", false],
  ["procesos_contratacion_eventos", "*", true],
  ["seleccion_citas", "*", false],
  ["seleccion_examenes", "*", false],
  ["seleccion_pruebas_manejo", "*", false],
  ["seleccion_reconocimientos_ruta", "*", false],
  ["seleccion_lecturas", "id, proceso_id, conversacion_id, clase, estado, error, reenvio_pedido_at, revisado_por, created_at", true],
  ["seleccion_carpeta_items", "*", false],
  ["seleccion_avisos_laboratorio", "*", false],
  ["seleccion_notificaciones", "id, tipo, proceso_id, resultado, created_at", true],
  ["verificaciones_externas", "id, proceso_id, cedula, proveedor, fuente, estado, error, consultado_por, created_at", true],
  ["seleccion_consumos", "id, proceso_id, conversacion_id, concepto, costo_usd, created_at", true],
  ["wa_conversaciones", "id, contacto_id, proceso_id, created_at", false],
  ["wa_mensajes", "id, conversacion_id, direccion, contenido, media_tipo, plantilla, enviado_por, generado_por_ia, estado, error_codigo, created_at", true],
];
const datos = new Map<string, Fila[]>();
async function leer(tabla: string, columnas: string, recorte: boolean): Promise<void> {
  const filas: Fila[] = [];
  for (let ultimo: string | null = null; ; ) {
    let q = db.from(tabla).select(columnas).order("id", { ascending: true }).limit(1000);
    if (recorte) q = q.gte("created_at", desde);
    if (ultimo) q = q.gt("id", ultimo);
    const { data, error } = await q;
    if (error) throw new Error(`${tabla}: ${error.message}`);
    const pagina = (data ?? []) as unknown as Fila[];
    if (!pagina.length) break;
    filas.push(...pagina);
    ultimo = String(pagina[pagina.length - 1].id);
  }
  const enProd = idsProd?.get(tabla);
  datos.set(tabla, enProd ? filas.filter((f) => enProd.has(String(f.id))) : filas);
}
const cola = [...TABLAS];
await Promise.all([0, 1].map(async () => { for (let t = cola.shift(); t; t = cola.shift()) await leer(...t); }));
const T = (t: string) => datos.get(t) ?? [];

// ── Utilidades ───────────────────────────────────────────────────────────────
const grupo = <X,>(xs: X[], f: (x: X) => string): [string, number][] => {
  const m = new Map<string, number>();
  for (const x of xs) m.set(f(x), (m.get(f(x)) ?? 0) + 1);
  return [...m].sort((a, b) => b[1] - a[1]);
};
const agrupar = <X,>(xs: X[], f: (x: X) => string): Map<string, X[]> => {
  const m = new Map<string, X[]>();
  for (const x of xs) { const k = f(x); const ya = m.get(k); if (ya) ya.push(x); else m.set(k, [x]); }
  return m;
};
const percentil = (xs: number[], p: number) => (xs.length ? [...xs].sort((a, b) => a - b)[Math.min(xs.length - 1, Math.floor(xs.length * p))] : 0);
const pct = (n: number, d: number) => (d ? `${Math.round((n / d) * 1000) / 10} %` : "—");
const horas = (a: string, b: string) => (Date.parse(b) - Date.parse(a)) / 3_600_000;
const dur = (h: number) => (h < 1 ? `${Math.round(h * 60)} min` : h < 48 ? `${Math.round(h * 10) / 10} h` : `${Math.round((h / 24) * 10) / 10} días`);
const reparto = (xs: number[]) => `n ${xs.length} · p50 ${dur(percentil(xs, 0.5))} · p90 ${dur(percentil(xs, 0.9))} · máx. ${dur(Math.max(0, ...xs))}`;
const horaBogota = (iso: string) => (new Date(iso).getUTCHours() + 19) % 24;
const etiqueta = (e: string) => PROCESO_ESTADOS.find((x) => x.value === e)?.label ?? e;

const ahora = new Date().toISOString();
const out: string[] = [`# Proceso de Selección desde ${desde.slice(0, 10)}`, ""];
const tabla = (titulo: string, pares: [string, number][], total?: number) => out.push(`## ${titulo}`, ...pares.map(([k, v]) => `- ${k}: ${v}${total ? ` (${pct(v, total)})` : ""}`), "");
const lineas = (titulo: string, xs: string[]) => out.push(`## ${titulo}`, ...xs.map((x) => `- ${x}`), "");

// ── Quiénes ──────────────────────────────────────────────────────────────────
const todosP = T("procesos_contratacion").filter((p) => p.origen !== "chat_prueba");
const procesos = todosP.filter((p) => String(p.created_at) >= desde);
const idsP = new Set(procesos.map((p) => String(p.id)));
const eventos = T("procesos_contratacion_eventos").filter((e) => !e.detalle?.regularizacion).sort((a, b) => (a.created_at < b.created_at ? -1 : 1));
const evDe = agrupar(eventos, (e) => String(e.proceso_id));
const delAsistente = procesos.filter((p) => p.origen === "whatsapp_agente");
tabla("Procesos creados, por origen y estado actual", grupo(procesos, (p) => `${p.origen} · ${etiqueta(p.estado)}`), procesos.length);

// ── Hasta dónde llegaron ─────────────────────────────────────────────────────
const paso = (e: Fila) => e.tipo === "estado" || e.tipo === "creado";
const llego = (id: string, estado: string) => (evDe.get(id) ?? []).some((e) => paso(e) && e.estado_nuevo === estado);
const embudo = (ps: Fila[]) => PROCESO_ESTADOS.map((s) => [s.label, ps.filter((p) => llego(String(p.id), s.value)).length] as [string, number]);
tabla(`Pasaron por cada etapa: creados por el asistente (${delAsistente.length})`, embudo(delAsistente), delAsistente.length);
const manuales = procesos.filter((p) => p.origen !== "whatsapp_agente");
tabla(`Pasaron por cada etapa: creados a mano (${manuales.length})`, embudo(manuales), manuales.length);

const cierres = procesos.filter((p) => p.estado === "cierre").map((p) => ({ p, e: [...(evDe.get(String(p.id)) ?? [])].reverse().find((e) => paso(e) && e.estado_nuevo === "cierre") }));
tabla(
  "Dónde y por qué se cierran",
  grupo(cierres, ({ p, e }) => `desde ${etiqueta(e?.estado_anterior ?? "(creado cerrado)")} · ${p.causa_no_contrato ?? "sin causa"} · lo cerró ${e?.actor === "usuario" ? "una persona" : "Gestivo"}`),
  cierres.length
);
const contratados = eventos.filter((e) => paso(e) && e.estado_nuevo === "contratado");
lineas("Contratados en el periodo", [
  `total ${new Set(contratados.map((e) => e.proceso_id)).size}`,
  ...grupo(contratados, (e) => `${e.tipo === "creado" ? "creado ya contratado" : `desde ${etiqueta(e.estado_anterior)}`} · ${e.detalle?.contratado_con_excepcion ? "CON EXCEPCIÓN" : e.detalle?.vinculado_en_gema ? "entró directo en GEMA" : "por la ficha"}`).map(([k, n]) => `${k}: ${n}`),
  `de creado a contratado: ${reparto(contratados.filter((e) => idsP.has(String(e.proceso_id)) && e.tipo !== "creado").map((e) => horas(todosP.find((p) => p.id === e.proceso_id)!.created_at, e.created_at)))}`,
]);

// ── Tiempo en cada etapa ─────────────────────────────────────────────────────
const tiempos = new Map<string, number[]>();
const abiertas = new Map<string, number[]>();
for (const evs of evDe.values()) {
  const ps = evs.filter(paso);
  ps.forEach((e, i) => {
    if (!e.estado_nuevo || ["contratado", "cierre"].includes(e.estado_nuevo)) return;
    const sig = ps[i + 1];
    const m = sig ? tiempos : abiertas;
    m.set(e.estado_nuevo, [...(m.get(e.estado_nuevo) ?? []), horas(e.created_at, sig?.created_at ?? ahora)]);
  });
}
lineas("Tiempo en cada etapa (los que ya salieron)", PROCESO_ESTADOS.filter((s) => tiempos.has(s.value)).map((s) => `${s.label}: ${reparto(tiempos.get(s.value)!)}`));
lineas("Llevan esperando en cada etapa (los que siguen ahí)", PROCESO_ESTADOS.filter((s) => abiertas.has(s.value)).map((s) => `${s.label}: ${reparto(abiertas.get(s.value)!)}`));

// ── Automático o a mano ──────────────────────────────────────────────────────
const cambios = eventos.filter((e) => e.tipo === "estado");
tabla("Cambios de etapa: quién los hizo", grupo(cambios, (e) => `${etiqueta(e.estado_anterior)} → ${etiqueta(e.estado_nuevo)} · ${e.actor === "usuario" ? "a mano" : "solo"}`).slice(0, 40), cambios.length);
tabla("Trabajo a mano por tipo de evento", grupo(eventos.filter((e) => e.actor === "usuario"), (e) => `${e.tipo}${e.tipo === "dato" ? ` (${Object.keys(e.detalle ?? {}).slice(0, 2).join(", ")})` : ""}`).slice(0, 25));
tabla("Avisos a Gestión Humana", grupo(T("seleccion_notificaciones"), (n) => `${n.tipo} · ${n.resultado}`));

// ── Antecedentes ─────────────────────────────────────────────────────────────
const consultas = T("verificaciones_externas");
const motivoError = (m: string | null) =>
  /no credits left/i.test(m ?? "") ? "sin créditos" : /not answering|temporarily unavailable|is busy/i.test(m ?? "") ? "la fuente no responde" : /timeout|aborted|fetch failed/i.test(m ?? "") ? "se demoró" : /Reemplazada/.test(m ?? "") ? "reemplazada a mano" : "otro";
lineas(
  "Consultas por fuente",
  [...agrupar(consultas, (v) => `${v.fuente} · ${v.proveedor}`)].sort((a, b) => b[1].length - a[1].length).map(([k, vs]) => {
    const err = vs.filter((v) => v.estado === "error");
    return `${k}: ${vs.length} · con respuesta ${pct(vs.length - err.length, vs.length)}${err.length ? ` · errores: ${grupo(err, (v) => motivoError(v.error)).map(([m, n]) => `${m} ${n}`).join(", ")}` : ""}`;
  })
);
const sinCreditos = consultas.filter((v) => motivoError(v.error) === "sin créditos");
tabla("Croma sin créditos, por día", grupo(sinCreditos, (v) => String(v.created_at).slice(0, 10)));
const buenas = agrupar(consultas.filter((v) => v.proveedor === "croma" && v.estado !== "error" && v.proceso_id), (v) => `${v.proceso_id}|${v.cedula}|${v.fuente}`);
const repetidas = [...buenas].filter(([, vs]) => vs.length > 1);
const deMas = repetidas.flatMap(([, vs]) => [...vs].sort((a, b) => (a.created_at < b.created_at ? -1 : 1)).slice(1));
lineas("Consultas repetidas con respuesta (misma persona, cédula y fuente)", [
  `de más: ${deMas.length} de ${consultas.filter((v) => v.proveedor === "croma" && v.estado !== "error").length}`,
  `antes del 15-dic: ${deMas.filter((v) => v.created_at < "2026-12-15T17:00").length} · después: ${deMas.filter((v) => v.created_at >= "2026-12-15T17:00").length}`,
  ...grupo(deMas, (v) => v.fuente).map(([k, n]) => `${k}: ${n}`),
]);
const revision = eventos.filter((e) => e.detalle?.revision_antecedentes === true);
const esperaGh = revision.map((e) => {
  const sig = (evDe.get(String(e.proceso_id)) ?? []).find((x) => x.created_at > e.created_at && (x.detalle?.decision_antecedentes || x.detalle?.revision_manual || (x.tipo === "estado" && x.actor === "usuario")));
  return { p: todosP.find((p) => p.id === e.proceso_id), h: horas(e.created_at, sig?.created_at ?? ahora), resuelta: !!sig };
});
lineas("Antecedentes que esperan a una persona", [
  `quedaron en revisión: ${revision.length}`,
  `resueltos por una persona: ${reparto(esperaGh.filter((x) => x.resuelta).map((x) => x.h))}`,
  `sin decisión: ${reparto(esperaGh.filter((x) => !x.resuelta).map((x) => x.h))}`,
  ...grupo(esperaGh.filter((x) => !x.resuelta), (x) => `sin decisión, hoy en ${etiqueta(x.p?.estado ?? "?")}`).map(([k, n]) => `${k}: ${n}`),
]);

// ── Citas ────────────────────────────────────────────────────────────────────
const citas = T("seleccion_citas").filter((c) => String(c.created_at) >= desde);
tabla("Citas por tipo y resultado", grupo(citas, (c) => `${c.tipo} · ${c.estado}`), citas.length);
const pruebas = citas.filter((c) => c.tipo === "prueba_manejo" && ["asistio", "no_asistio"].includes(c.estado));
const inicio = (c: Fila) => `${c.fecha}T${String(c.hora).slice(0, 5)}:00-05:00`;
// La cita puede decir «No asistió» y la prueba estar calificada: el que tiene prueba ese día (o los dos siguientes) sí fue.
const pruebasHechas = T("seleccion_pruebas_manejo");
const fue = (c: Fila) => c.estado === "asistio" || pruebasHechas.some((x) => x.proceso_id === c.proceso_id && x.fecha >= c.fecha && horas(`${c.fecha}T00:00:00Z`, `${x.fecha}T00:00:00Z`) <= 48);
const enZona = (c: Fila) => {
  const ciudad = String(todosP.find((p) => p.id === c.proceso_id)?.ciudad_residencia ?? "").toLowerCase();
  return !ciudad ? "sin dato" : /barranquilla|soledad/.test(ciudad) ? "Barranquilla o Soledad" : "otra ciudad";
};
const porAsistencia = (titulo: string, f: (c: Fila) => string) =>
  lineas(titulo, [...agrupar(pruebas, f)].sort().map(([k, cs]) => `${k}: asistieron ${cs.filter(fue).length} de ${cs.length}`));
const convDe = new Map(T("wa_conversaciones").filter((c) => c.proceso_id).map((c) => [String(c.proceso_id), c]));
const msDe = agrupar(T("wa_mensajes"), (m) => String(m.conversacion_id));
for (const ms of msDe.values()) ms.sort((a, b) => (a.created_at < b.created_at ? -1 : 1));
const mensajesDeProceso = (id: string) => msDe.get(String(convDe.get(id)?.id)) ?? [];
/** ¿Escribió algo entre el recordatorio (o la víspera, si no hubo) y la hora de la cita? */
const contestoAntes = (c: Fila) => {
  const ini = c.recordatorio_at ?? new Date(Date.parse(inicio(c)) - 24 * 3_600_000).toISOString();
  return mensajesDeProceso(String(c.proceso_id)).some((m) => m.direccion === "entrante" && m.created_at >= ini && Date.parse(m.created_at) < Date.parse(inicio(c)));
};
lineas("Figuran «No asistió» y sí presentaron la prueba", [`${pruebas.filter((c) => c.estado === "no_asistio" && fue(c)).length} de ${pruebas.filter(fue).length} que fueron`]);
porAsistencia("Asistencia según dónde vive", enZona);
porAsistencia("Asistencia a la prueba según si confirmó", (c) => (c.confirmada_at ? "confirmó" : "no confirmó"));
porAsistencia("Asistencia según los días entre la citación y la prueba", (c) => { const d = horas(c.created_at, inicio(c)) / 24; return d < 1 ? "a) menos de 1 día" : d < 2 ? "b) 1 día" : d < 4 ? "c) 2 a 3 días" : "d) 4 días o más"; });
porAsistencia("Asistencia según el recordatorio", (c) => (c.recordatorio_at ? "con recordatorio" : "sin recordatorio"));
porAsistencia("Asistencia según si escribió después del recordatorio", (c) => (contestoAntes(c) ? "escribió" : "no escribió nada"));
porAsistencia("Asistencia por semana de la cita", (c) => { const d = new Date(`${c.fecha}T12:00:00Z`); d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7)); return `semana del ${d.toISOString().slice(0, 10)}`; });
porAsistencia("Asistencia según quién creó la cita", (c) => (/@/.test(c.creada_por ?? "") ? "una persona" : String(c.creada_por ?? "?")));
const faltaron = pruebas.filter((c) => !fue(c));
lineas("Qué pasó con quien no asistió", [
  ...grupo(faltaron, (c) => `hoy en ${etiqueta(todosP.find((p) => p.id === c.proceso_id)?.estado ?? "?")}`).map(([k, n]) => `${k}: ${n}`),
  `escribieron después de la cita: ${faltaron.filter((c) => mensajesDeProceso(String(c.proceso_id)).some((m) => m.direccion === "entrante" && Date.parse(m.created_at) > Date.parse(inicio(c)))).length} de ${faltaron.length}`,
  `con otra cita después: ${faltaron.filter((c) => citas.some((x) => x.proceso_id === c.proceso_id && x.tipo === c.tipo && x.created_at > c.created_at)).length} de ${faltaron.length}`,
]);
const propuestas = eventos.filter((e) => e.tipo === "cita" && e.detalle?.accion === "propuesta" && e.detalle?.envio === "enviado");
const respuestaPropuesta = propuestas.map((e) => {
  const evs = (evDe.get(String(e.proceso_id)) ?? []).filter((x) => x.created_at > e.created_at);
  const sig = evs.find((x) => x.tipo === "cita" && ["propuesta", "propuesta_sin_respuesta", "propuesta_otra_fecha", "citado", "pide_otra_fecha"].includes(x.detalle?.accion)) ?? evs.find((x) => x.tipo === "estado");
  return `${e.detalle.clave ?? "?"} → ${!sig ? "sin respuesta aún" : sig.tipo === "estado" ? `pasó a ${etiqueta(sig.estado_nuevo)}` : sig.detalle.accion}`;
});
tabla("Propuestas de fecha: qué siguió", grupo(respuestaPropuesta, (x) => x), propuestas.length);
lineas("De «listo para citar» a la cita", [
  reparto(
    [...agrupar(eventos.filter((e) => e.detalle?.listo_para_citar === true), (e) => String(e.proceso_id))].flatMap(([id, evs]) => {
      const cita = citas.filter((c) => c.proceso_id === id && c.tipo === "prueba_manejo" && c.created_at >= evs[0].created_at).sort((a, b) => (a.created_at < b.created_at ? -1 : 1))[0];
      return cita ? [horas(evs[0].created_at, cita.created_at)] : [];
    })
  ),
  `listos para citar: ${new Set(eventos.filter((e) => e.detalle?.listo_para_citar === true).map((e) => e.proceso_id)).size} · con cita: ${new Set(citas.filter((c) => c.tipo === "prueba_manejo").map((c) => c.proceso_id)).size}`,
]);

// ── Prueba, exámenes, reconocimiento, correo y carpeta ───────────────────────
tabla("Prueba de manejo: resultado", grupo(T("seleccion_pruebas_manejo").filter((x) => x.created_at >= desde), (x) => String(x.resultado)));
tabla("Reconocimientos de ruta", grupo(T("seleccion_reconocimientos_ruta").filter((x) => x.created_at >= desde), (x) => String(x.resultado)));
const examenes = T("seleccion_examenes").filter((x) => x.created_at >= desde);
lineas("Exámenes médicos", [
  ...grupo(examenes, (x) => `fase ${x.fase} · ${x.resultado} · ${x.propuesto_por_laboratorio ? "leído del laboratorio" : "escrito a mano"}`).map(([k, n]) => `${k}: ${n}`),
  `de la fecha del examen a registrarlo: ${reparto(examenes.filter((x) => x.fecha && x.confirmado_at).map((x) => Math.max(0, horas(`${x.fecha}T12:00:00-05:00`, x.confirmado_at))))}`,
]);
tabla("Avisos del laboratorio", grupo(T("seleccion_avisos_laboratorio"), (x) => `${x.estado} · ${x.proceso_id ? "con proceso" : "sin proceso"}`));
const psico = eventos.filter((e) => e.detalle?.correo_psico);
tabla("Correo para la psicotécnica: personas por paso", grupo([...new Set(psico.map((e) => `${e.detalle.correo_psico}|${e.proceso_id}`))], (x) => x.split("|")[0]));
const itemsVivos = T("seleccion_carpeta_items").filter((i) => idsP.has(String(i.proceso_id)));
tabla("Carpeta: documentos por estado", grupo(itemsVivos, (i) => `${i.item} · ${i.estado}`));
tabla("Lectura de documentos", grupo(T("seleccion_lecturas"), (l) => `${l.clase} · ${l.estado}`), T("seleccion_lecturas").length);

// ── Mensajes automáticos ─────────────────────────────────────────────────────
const autom = T("wa_mensajes").filter((m) => m.direccion === "saliente" && !m.generado_por_ia && !/@/.test(m.enviado_por ?? ""));
const respondio = (m: Fila) => (msDe.get(String(m.conversacion_id)) ?? []).some((x) => x.direccion === "entrante" && x.created_at > m.created_at && horas(m.created_at, x.created_at) <= 24);
lineas(
  "Mensajes automáticos: cuántos y a cuántos les contestaron en 24 h",
  [...agrupar(autom, (m) => `${m.enviado_por} · ${m.plantilla ?? "texto"}`)].sort((a, b) => b[1].length - a[1].length).slice(0, 25).map(([k, ms]) => {
    const ok = ms.filter((m) => m.estado !== "failed");
    return `${k}: ${ms.length} · fallidos ${ms.length - ok.length} · contestaron ${pct(ok.filter(respondio).length, ok.length)}`;
  })
);
const corte = "2026-12-17T05:00:00Z";
lineas("Seguimiento y reactivación, antes y después del cambio del 16-dic", ["Seguimiento automático", "sel_reactivacion_1", "sel_reactivacion_2"].map((n) => {
  const ms = autom.filter((m) => m.estado !== "failed" && (m.plantilla === n || (n === "Seguimiento automático" && m.enviado_por === n)));
  const dias = (a: string, b: string) => Math.max(1, horas(a, b) / 24);
  const [a, d] = [ms.filter((m) => m.created_at < corte), ms.filter((m) => m.created_at >= corte)];
  return `${n}: antes ${Math.round(a.length / dias(desde, corte))}/día (contestan ${pct(a.filter(respondio).length, a.length)}) · después ${Math.round(d.length / dias(corte, ahora))}/día (contestan ${pct(d.filter(respondio).length, d.length)})`;
}));
const deNoche = autom.filter((m) => { const h = horaBogota(m.created_at); return h < 7 || h >= 20; });
tabla(`Mensajes automáticos fuera de 7 a. m. a 8 p. m.: ${deNoche.length}`, grupo(deNoche, (m) => `${m.enviado_por} · ${m.plantilla ?? "texto"}`).slice(0, 10));

// ── Costo ────────────────────────────────────────────────────────────────────
const usd = (xs: Fila[]) => xs.reduce((s, x) => s + Number(x.costo_usd ?? 0), 0);
const consumos = T("seleccion_consumos").filter((c) => !["prueba", "novedades"].includes(c.concepto));
const chatsConProceso = new Set([...convDe.values()].map((c) => String(c.id)));
const nContratados = new Set(contratados.map((e) => e.proceso_id)).size;
lineas("Costo de la IA", [
  `total US$ ${usd(consumos).toFixed(2)} · por aspirante US$ ${(usd(consumos) / Math.max(1, procesos.length)).toFixed(3)} · por contratado US$ ${(usd(consumos) / Math.max(1, nContratados)).toFixed(2)}`,
  ...[...agrupar(consumos, (c) => String(c.concepto))].map(([k, cs]) => `${k}: US$ ${usd(cs).toFixed(2)}`),
  `en chats que nunca llegaron a proceso: US$ ${usd(consumos.filter((c) => !c.proceso_id && !chatsConProceso.has(String(c.conversacion_id)))).toFixed(2)}`,
]);
lineas("Consultas de Croma con respuesta", [
  `total ${consultas.filter((v) => v.proveedor === "croma" && v.estado !== "error").length} · por aspirante ${(consultas.filter((v) => v.proveedor === "croma" && v.estado !== "error").length / Math.max(1, procesos.length)).toFixed(1)}`,
]);

mkdirSync(carpeta, { recursive: true });
writeFileSync(join(carpeta, "resumen-proceso.md"), out.join("\n"), "utf8");
console.log(out.join("\n"));

// ── Una línea de tiempo por proceso (con datos personales, para leerlas) ─────
const dir = join(carpeta, "procesos");
mkdirSync(dir, { recursive: true });
const fechaHora = (iso: string) => new Intl.DateTimeFormat("sv-SE", { timeZone: "America/Bogota", dateStyle: "short", timeStyle: "short" }).format(new Date(iso));
const citasDe = agrupar(T("seleccion_citas"), (c) => String(c.proceso_id));
const examenesDe = agrupar(T("seleccion_examenes"), (x) => String(x.proceso_id));
const enAlcance = new Set([...idsP, ...eventos.filter((e) => paso(e)).map((e) => String(e.proceso_id))]);
for (const p of todosP.filter((x) => enAlcance.has(String(x.id)))) {
  const id = String(p.id);
  const linea = [
    ...(evDe.get(id) ?? []).map((e) => ({ at: e.created_at, t: `EVENTO ${e.tipo} (${e.usuario_email ?? e.actor}) ${e.estado_nuevo ? `${e.estado_anterior ?? ""} → ${e.estado_nuevo} ` : ""}${e.causa ?? ""} ${JSON.stringify(e.detalle ?? {}).slice(0, 300)}` })),
    ...mensajesDeProceso(id).map((m) => ({ at: m.created_at, t: `${m.direccion === "entrante" ? "ASPIRANTE" : m.generado_por_ia ? "IA" : /@/.test(m.enviado_por ?? "") ? "PERSONA DEL EQUIPO" : `AUTOMÁTICO${m.plantilla ? ` (${m.plantilla})` : ""}`}: ${m.media_tipo ? `[${m.media_tipo}] ` : ""}${m.estado === "failed" ? "[NO SALIÓ] " : ""}${(m.contenido ?? "").trim()}` })),
  ].sort((a, b) => (a.at < b.at ? -1 : 1));
  writeFileSync(
    join(dir, `${p.estado}-${id}.txt`),
    [
      `PROCESO ${id} · ${p.origen} · creado ${fechaHora(p.created_at)} · estado ${p.estado} · causa ${p.causa_no_contrato ?? "-"}`,
      ...(citasDe.get(id) ?? []).map((c) => `Cita ${c.tipo} ${c.fecha} ${c.hora} · ${c.estado} · confirmada ${c.confirmada_at ? fechaHora(c.confirmada_at) : "no"} · recordatorio ${c.recordatorio_at ? fechaHora(c.recordatorio_at) : "no"}`),
      ...(examenesDe.get(id) ?? []).map((x) => `Examen fase ${x.fase} ${x.fecha ?? "-"} · ${x.resultado} · registrado ${x.confirmado_at ? fechaHora(x.confirmado_at) : "no"}`),
      "",
      ...linea.map((l) => `${fechaHora(l.at)} ${l.t}`),
    ].join("\n"),
    "utf8"
  );
}
