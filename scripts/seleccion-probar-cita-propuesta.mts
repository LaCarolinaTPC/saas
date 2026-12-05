// Cita propuesta (pedido de GH del 1-dic-2026): la cita automática solo se guarda cuando el aspirante
// confirma, y a quien vive fuera y se traslada se le dice que el traslado corre por su cuenta.
//
// Candidatos del chat de prueba (cédulas 99900131NN): no sale WhatsApp. La parte 6 usa la IA del
// asistente de verdad (unas 6 llamadas pequeñas). Borra todo al terminar.
//   npx tsx --env-file=.env.local --tsconfig tsconfig.json scripts/seleccion-probar-cita-propuesta.mts [salida.txt]
import { writeFileSync } from "node:fs";
import { createAdminClient } from "@/lib/supabase/admin";
import { ACTOR_SISTEMA, registrarEvento, type ActorProceso } from "@/lib/contratacion/servidor";
import { getAgenteConClaves } from "@/lib/comunicaciones/agente/config";
import { contextoSeleccion, leerReglas, marcarListoParaCitar } from "@/lib/seleccion/servidor";
import { NOTA_TRASLADO_POR_SU_CUENTA, evaluarResidencia, trasladoSinResponder } from "@/lib/seleccion/preseleccion";
import { simularCromaProceso } from "@/lib/verificacion/servidor";
import { extraerDeConversacion, responderSimulado, type ContextoSimulacion } from "@/lib/seleccion/evaluacion/ejecutor";
import type { MensajeSimulado } from "@/lib/seleccion/simulacion";
import { PREFILTRO_VACIO, type DatosPrefiltro } from "@/lib/seleccion/extraccion";
import {
  citaParaAsistente,
  citaVigenteDeProceso,
  citarAutomaticamente,
  citarProceso,
  propuestaPendiente,
  reprogramarPorAsistente,
  responderPropuesta,
  vistaCitacion,
} from "@/lib/seleccion/agenda-servidor";
import { ejecutarAgenda } from "@/lib/seleccion/agenda-ejecutar";
import { interpretarRespuestaCita } from "@/lib/seleccion/agenda";
import { fechaBogota } from "@/lib/tesoreria/recobros";

if (process.env.GESTIVO_ENTORNO !== "desarrollo") throw new Error("Solo en desarrollo (WhatsApp simulado).");
const db = createAdminClient();
const actor: ActorProceso = { tipo: "usuario", userId: null, userEmail: "prueba-cita-propuesta@gestivo.test" };
const PREFIJO = "99900131";
const salida = process.argv[2] ?? null;

let ok = 0;
const fallos: string[] = [];
const transcripcion: string[] = [];
const revisar = (nombre: string, condicion: unknown, detalle?: unknown) => {
  if (condicion) {
    ok++;
    console.log(`  ✔ ${nombre}`);
  } else {
    const d = detalle !== undefined ? ` → ${JSON.stringify(detalle).slice(0, 500)}` : "";
    fallos.push(`${nombre}${d}`);
    console.log(`  ✘ ${nombre}${d}`);
  }
};
const titulo = (t: string) => {
  console.log(`\n── ${t}`);
  transcripcion.push(`\n════ ${t} ════`);
};

async function limpiar() {
  const { data } = await db.from("procesos_contratacion").select("id").like("cedula", `${PREFIJO}%`);
  const ids = (data ?? []).map((p) => p.id as string);
  if (!ids.length) return;
  await db.from("seleccion_citas").delete().in("proceso_id", ids);
  await db.from("verificaciones_externas").delete().in("proceso_id", ids);
  await db.from("procesos_contratacion_eventos").delete().in("proceso_id", ids);
  await db.from("procesos_contratacion").delete().in("id", ids);
}

const hoy = fechaBogota(new Date().toISOString());
let n = 0;
/** Candidato listo (antecedentes limpios, todo en verde). `fuera`: vive en Valledupar y se traslada. */
async function crear(opciones: { fuera?: boolean; residenciaPendiente?: boolean } = {}): Promise<string> {
  n++;
  const ciudad = opciones.fuera || opciones.residenciaPendiente ? "Valledupar" : "Soledad";
  const traslado = opciones.fuera ? true : null;
  const { data, error } = await db
    .from("procesos_contratacion")
    .insert({
      fecha_creacion: hoy,
      nombre: `PRUEBA PROPUESTA ${String(n).padStart(2, "0")}`,
      cedula: `${PREFIJO}${String(n).padStart(2, "0")}`,
      estado: "pendiente",
      origen: "chat_prueba",
      medio_postulacion: "whatsapp",
      reingreso: false,
      autorizacion_datos: "si",
      edad: 35,
      ciudad_residencia: ciudad,
      dispuesto_traslado: traslado,
      experiencia_meses: 24,
      licencia_categoria: "C2",
      hoja_vida_recibida_at: new Date().toISOString(),
      cedula_fecha_expedicion: "2010-01-01",
    })
    .select("id")
    .single();
  if (error) throw new Error(`crear: ${error.message}`);
  // Croma simulado (limpio): pasa a «Antecedentes» si la preselección queda en verde.
  await simularCromaProceso(data.id as string, { licencia: "C2", nombre: `PRUEBA PROPUESTA ${n}`, simit: 0 }, actor);
  return data.id as string;
}
const datos = (extra: Partial<DatosPrefiltro> = {}): DatosPrefiltro => ({
  ...PREFILTRO_VACIO,
  busca_trabajo: true,
  cedula: "1",
  fecha_expedicion: "2010-01-01",
  edad: 35,
  ciudad: "Soledad",
  licencia: "C2",
  experiencia_meses: 24,
  hoja_vida: true,
  autorizacion: "si",
  ...extra,
});
const estado = async (id: string) => ((await db.from("procesos_contratacion").select("estado, fecha_citacion").eq("id", id).single()).data ?? {}) as { estado?: string; fecha_citacion?: string | null };
const citas = async (id: string) => ((await db.from("seleccion_citas").select("*").eq("proceso_id", id)).data ?? []) as { estado: string; fecha: string; hora: string }[];

await limpiar();
try {
  // ───────────────────────────────────────────────────────────────────────
  titulo("1. Queda listo para citar: solo se propone la cita");
  const p1 = await crear();
  const listo = await marcarListoParaCitar(p1, datos());
  revisar("queda «Listo para citar»", listo === true, listo);
  const prop1 = await propuestaPendiente(p1);
  revisar("Gestivo le propone una fecha desde mañana", !!prop1 && prop1.fecha > hoy, prop1);
  revisar("pero no guarda ninguna cita", (await citas(p1)).length === 0, await citas(p1));
  const e1 = await estado(p1);
  revisar("y el proceso no pasa a «Citado» (sin fecha de citación)", e1.estado === "antecedentes" && !e1.fecha_citacion, e1);
  revisar("no se propone dos veces", (await citarAutomaticamente(p1)) === null);
  // Desde el 4-dic-2026 se le pregunta si puede venir («consulta_cita»); la citación sale cuando dice que sí.
  const vista1 = prop1 ? await vistaCitacion(p1, prop1, prop1.clave) : null;
  revisar("se le pregunta si puede venir ese día", prop1?.clave === "consulta_cita" && !!vista1?.texto && /puedes venir/i.test(vista1.texto), { clave: prop1?.clave, texto: vista1?.texto });
  revisar("a quien vive en la ciudad no le habla de traslado", !!vista1?.texto && !vista1.texto.includes(NOTA_TRASLADO_POR_SU_CUENTA));
  const ctx1 = await citaParaAsistente(p1);
  revisar("el asistente sabe que es una propuesta sin confirmar", !!ctx1?.propuesta && !ctx1.confirmada && ctx1.fechaIso === prop1?.fecha, ctx1);

  // ───────────────────────────────────────────────────────────────────────
  titulo("2. Doble confirmación (5-dic-2026): el «sí» a la pregunta envía la citación; el «Sí, voy» a la citación guarda la cita");
  const r2a = await responderPropuesta(p1, interpretarRespuestaCita("Sí, voy"), ACTOR_SISTEMA);
  revisar("el primer «sí» responde «aceptada» y no guarda la cita", r2a === "aceptada" && (await citas(p1)).length === 0 && (await estado(p1)).estado !== "citado", r2a);
  const r2 = await responderPropuesta(p1, interpretarRespuestaCita("Sí, voy"), ACTOR_SISTEMA);
  revisar("el segundo responde «confirmada»", r2 === "confirmada", r2);
  const c2 = await citaVigenteDeProceso(p1);
  revisar("la cita queda guardada, confirmada, en la fecha propuesta", !!c2 && c2.estado === "confirmada" && c2.fecha === prop1?.fecha, c2);
  const e2 = await estado(p1);
  revisar("el proceso pasa a «Citado» con la fecha de citación", e2.estado === "citado" && e2.fecha_citacion === prop1?.fecha, e2);
  revisar("ya no hay propuesta pendiente", (await propuestaPendiente(p1)) === null);
  revisar("otro «Sí» no hace nada más", (await responderPropuesta(p1, "confirma", ACTOR_SISTEMA)) === null && (await citas(p1)).length === 1);

  // ───────────────────────────────────────────────────────────────────────
  titulo("3. No puede ese día: el asistente le ofrece el siguiente y lo guarda con la marca");
  const p3 = await crear();
  await marcarListoParaCitar(p3, datos());
  const prop3 = await propuestaPendiente(p3);
  const r3 = await responderPropuesta(p3, interpretarRespuestaCita("Necesito otra fecha"), ACTOR_SISTEMA);
  revisar("queda «no puede en la fecha propuesta», sin cita", r3 === "otra_fecha" && (await citas(p3)).length === 0, r3);
  revisar("un «sí» después ya no guarda la fecha propuesta (responde al día que ofrezca el asistente)", (await responderPropuesta(p3, "confirma", ACTOR_SISTEMA)) === null && (await citas(p3)).length === 0);
  const ctx3 = await citaParaAsistente(p3);
  const sig = ctx3?.opciones[0];
  revisar("el asistente tiene el siguiente día disponible para ofrecer", !!ctx3?.pideOtraFecha && !!sig && sig.fecha > (prop3?.fecha ?? ""), ctx3);
  revisar("la marca con otro día cualquiera se rechaza", !(await reprogramarPorAsistente(p3, "2030-01-02", actor)).ok);
  const m3 = sig ? await reprogramarPorAsistente(p3, sig.fecha, actor) : null;
  const prop3b = await propuestaPendiente(p3);
  revisar("con la marca del siguiente día sale la citación de ese día y la cita todavía no se guarda", !!m3?.ok && m3.citacionPendiente === true && prop3b?.acepto === true && prop3b.fecha === sig?.fecha && !prop3b.otraFecha && (await citas(p3)).length === 0, { m3, prop3b });
  const m3b = sig ? await reprogramarPorAsistente(p3, sig.fecha, actor) : null;
  const c3 = await citaVigenteDeProceso(p3);
  revisar("al confirmar la citación queda guardada (confirmada) ese día", !!m3b?.ok && c3?.estado === "confirmada" && c3.fecha === sig?.fecha, { m3b, c3 });
  revisar("y pasa a «Citado»", (await estado(p3)).estado === "citado");

  // ───────────────────────────────────────────────────────────────────────
  titulo("4. Dice que sí con sus palabras: la primera marca envía la citación; la segunda (confirma la citación) guarda la cita");
  const p4 = await crear();
  await marcarListoParaCitar(p4, datos());
  const prop4 = await propuestaPendiente(p4);
  const m4 = prop4 ? await reprogramarPorAsistente(p4, prop4.fecha, actor) : null;
  revisar("la primera marca no guarda la cita (citación pendiente)", !!m4?.ok && m4.citacionPendiente === true && (await citas(p4)).length === 0, m4);
  const m4b = await reprogramarPorAsistente(p4, prop4!.fecha, actor);
  const c4 = await citaVigenteDeProceso(p4);
  revisar("la segunda la guarda (confirmada) en la fecha propuesta", m4b.ok && c4?.estado === "confirmada" && c4.fecha === prop4?.fecha, { m4b, c4 });
  revisar("si el «Sí, voy» llega a la vez, la marca no la mueve ni falla", (await reprogramarPorAsistente(p4, prop4!.fecha, actor)).ok && (await citas(p4)).length === 1);

  // ───────────────────────────────────────────────────────────────────────
  titulo("5. Fecha vencida, sin respuesta (cron), residencia sin responder y cita manual");
  const p5 = await crear();
  await registrarEvento(p5, { tipo: "cita", detalle: { accion: "propuesta", tipo: "prueba_manejo", fecha: "2026-11-20", hora: "13:00", envio: "prueba" } }, ACTOR_SISTEMA);
  const r5 = await responderPropuesta(p5, "confirma", ACTOR_SISTEMA);
  revisar("un «Sí» a una fecha que ya pasó no guarda nada (vencida)", r5 === "vencida" && (await citas(p5)).length === 0, r5);
  const ctx5 = await citaParaAsistente(p5);
  revisar("el asistente sabe que venció y tiene el siguiente día", !!ctx5?.propuestaVencida && !!ctx5.opciones[0], ctx5);

  const p6 = await crear();
  await marcarListoParaCitar(p6, datos());
  const cron = await ejecutarAgenda(new Date(Date.now() + 5 * 3_600_000), { soloProcesos: [p6] });
  revisar("el cron deja para llamar la propuesta sin respuesta (5 h después)", cron.propuestasSinRespuesta === 1, cron);
  revisar("solo una vez", (await ejecutarAgenda(new Date(Date.now() + 6 * 3_600_000), { soloProcesos: [p6] })).propuestasSinRespuesta === 0);
  revisar("antes de 4 h no hace nada", (await ejecutarAgenda(new Date(), { soloProcesos: [p1, p3, p4] })).propuestasSinRespuesta === 0);

  const p7 = await crear({ residenciaPendiente: true });
  const l7 = await marcarListoParaCitar(p7, datos({ ciudad: "Valledupar" }));
  revisar("vive fuera y no ha dicho si se traslada: no queda listo ni se le propone", l7 === false && (await propuestaPendiente(p7)) === null, l7);

  const p8 = await crear();
  await marcarListoParaCitar(p8, datos());
  const prop8 = await propuestaPendiente(p8);
  const man = prop8 ? await citarProceso(p8, prop8, actor) : null;
  revisar("si una persona lo cita a mano, la propuesta deja de estar pendiente", !!man?.ok && (await propuestaPendiente(p8)) === null, man);

  // ───────────────────────────────────────────────────────────────────────
  titulo("6. Vive fuera y se traslada: por su cuenta (con la IA)");
  const p9 = await crear({ fuera: true });
  await marcarListoParaCitar(p9, datos({ ciudad: "Valledupar", dispuesto_traslado: true }));
  const prop9 = await propuestaPendiente(p9);
  const vista9 = prop9 ? await vistaCitacion(p9, prop9, prop9.clave) : null;
  revisar("la pregunta le recuerda que el traslado es por su cuenta", !!vista9?.texto?.includes(NOTA_TRASLADO_POR_SU_CUENTA), vista9?.texto);
  revisar("el asistente lo sabe", (await citaParaAsistente(p9))?.trasladoPorSuCuenta === true);

  const chat: MensajeSimulado[] = [
    { direccion: "entrante", contenido: "Buenas, quiero trabajar de conductor", mediaTipo: null },
    { direccion: "saliente", contenido: "¡Hola! Con gusto. ¿En qué ciudad vives?", mediaTipo: null },
    { direccion: "entrante", contenido: "vivo en valledupar pero me puedo ir a vivir donde mi hermana en soledad", mediaTipo: null },
  ];
  if (vista9?.texto) chat.push({ direccion: "saliente", contenido: vista9.texto, mediaTipo: null });
  transcripcion.push(...chat.map((m) => `${m.direccion === "entrante" ? ">>> ASPIRANTE" : "<<< NOSOTROS"}: ${m.contenido}`));

  async function contexto(id: string): Promise<ContextoSimulacion> {
    const { config, claves } = await getAgenteConClaves();
    const [ctx, reglas, cita] = await Promise.all([contextoSeleccion(), leerReglas(), citaParaAsistente(id)]);
    return {
      config: ctx.respuestaReservada ? { ...config, respuestaReservada: ctx.respuestaReservada } : config,
      claves,
      autorizacion: ctx.autorizacion,
      bienvenida: ctx.bienvenida,
      nombreAsistente: ctx.nombreAsistente,
      respuestas: ctx.respuestas,
      requisitos: ctx.requisitos,
      reglas,
      nombreContacto: "PRUEBA PROPUESTA",
      ahora: new Date(),
      licenciaVerificada: null,
      autorizada: true,
      cita,
      regreso: null,
    } as ContextoSimulacion;
  }
  /** Como el chat de prueba: primero lo que haría el webhook con «Sí, voy», luego el asistente y su marca. */
  async function escribe(id: string, texto: string): Promise<string> {
    chat.push({ direccion: "entrante", contenido: texto, mediaTipo: null });
    transcripcion.push(`>>> ASPIRANTE: ${texto}`);
    const hecho = await responderPropuesta(id, interpretarRespuestaCita(texto), ACTOR_SISTEMA);
    if (hecho) transcripcion.push(`   (Gestivo: ${hecho})`);
    const ctx = await contexto(id);
    const resp = await responderSimulado(chat, ctx);
    let t = resp.motivo && !resp.texto ? ctx.config.mensajeTransferencia.trim() : resp.texto;
    if (resp.reprogramar && ctx.cita && !resp.motivo) {
      const m = await reprogramarPorAsistente(id, resp.reprogramar, actor);
      transcripcion.push(m.ok ? `   (Gestivo: la marca del ${resp.reprogramar} se aplicó)` : `   (Gestivo: la marca no sirvió: ${m.error})`);
      if (!m.ok) t = "Déjame confirmar ese día con Gestión Humana y te escribimos enseguida para dejar lista tu nueva cita.";
    }
    chat.push({ direccion: "saliente", contenido: t, mediaTipo: null });
    transcripcion.push(`<<< IA${resp.motivo ? ` (pasa a una persona: ${resp.motivo})` : ""}: ${t}`);
    return t;
  }

  const porSuCuenta = /por tu cuenta|por su cuenta|no cubre|no cubrimos|no asume|no corre por cuenta de la empresa/i;
  const a1 = await escribe(p9, "y ustedes me ayudan con el pasaje o donde quedarme?");
  revisar("la IA le dice que el traslado y los gastos corren por su cuenta", porSuCuenta.test(a1), a1);
  revisar("no promete ninguna ayuda", !/te ayudamos con|te damos|auxilio de|te pagamos/i.test(a1), a1);
  revisar("todavía no hay cita guardada", (await citas(p9)).length === 0);
  const a2 = await escribe(p9, "Bueno entendido, claro que sí allá llego puntual ese día con mis papeles y la hoja de vida");
  const prop9b = await propuestaPendiente(p9);
  revisar("dice que sí con sus palabras (no es un botón): la IA escribe la marca; sale la citación y la cita todavía no se guarda", prop9b?.acepto === true && prop9b.clave === "citacion" && prop9b.fecha === prop9?.fecha && (await citas(p9)).length === 0, { a2, prop9b });
  revisar("la IA dice que le llega la citación aparte y no da la cita por agendada", /enseguida|en un momento|ahora te|te llegar|te enviamos|te env[ií]o/i.test(a2) && !/qued[oó] (agendada|confirmada)/i.test(a2), a2);
  const a3 = await escribe(p9, "Sí, voy");
  const c9 = await citaVigenteDeProceso(p9);
  revisar("con el «Sí, voy» a la citación la cita queda guardada y confirmada", c9?.estado === "confirmada" && c9.fecha === prop9?.fecha, { a3, c9 });

  // Quien dice que no puede porque vive lejos: no se guarda nada.
  const p10 = await crear({ fuera: true });
  await marcarListoParaCitar(p10, datos({ ciudad: "Valledupar", dispuesto_traslado: true }));
  const prop10 = await propuestaPendiente(p10);
  const vista10 = prop10 ? await vistaCitacion(p10, prop10, prop10.clave) : null;
  chat.length = 0;
  chat.push({ direccion: "entrante", contenido: "vivo en valledupar, puedo trasladarme", mediaTipo: null });
  if (vista10?.texto) chat.push({ direccion: "saliente", contenido: vista10.texto, mediaTipo: null });
  transcripcion.push("\n(Otro aspirante: vive en Valledupar y le llega la citación)");
  const b1 = await escribe(p10, "no puedo ir, la verdad no tengo como irme para allá");
  const b2 = await escribe(p10, "no tengo plata para el pasaje ni donde quedarme, vivo muy lejos");
  revisar("dice que no puede ir: no queda ninguna cita guardada ni pasa a «Citado»", (await citas(p10)).length === 0 && (await estado(p10)).estado === "antecedentes", { b1, b2 });
  revisar("la IA no le ofrece pagarle nada", !/te ayudamos con el pasaje|te pagamos|auxilio de transporte/i.test(`${b1} ${b2}`), [b1, b2]);

  // ───────────────────────────────────────────────────────────────────────
  titulo("7. Desde el saludo: antes de seguir (y de cualquier consulta) acepta trasladarse por su cuenta (con la IA)");
  const { config, claves } = await getAgenteConClaves();
  const reglas = await leerReglas();
  const inicio: MensajeSimulado[] = [];
  // Como el flujo real: la IA responde con lo leído del chat hasta el mensaje anterior.
  let leido: Awaited<ReturnType<typeof extraerDeConversacion>> = null;
  async function nuevo(texto: string): Promise<{ respuesta: string; traslado: boolean | null; residencia: string }> {
    inicio.push({ direccion: "entrante", contenido: texto, mediaTipo: null });
    transcripcion.push(`>>> ASPIRANTE: ${texto}`);
    const base = await contexto(p1);
    const esperaTraslado = trasladoSinResponder(leido?.ciudad, leido?.dispuesto_traslado, base.requisitos?.ciudades ?? []);
    if (esperaTraslado) transcripcion.push(`   (Gestivo: vive en ${esperaTraslado} y no ha aceptado trasladarse por su cuenta: la IA se lo pregunta primero)`);
    const ctx = { ...base, cita: null, nombreContacto: null, esperaTraslado } as ContextoSimulacion;
    const resp = await responderSimulado(inicio, ctx);
    inicio.push({ direccion: "saliente", contenido: resp.texto, mediaTipo: null });
    transcripcion.push(`<<< IA: ${resp.texto}`);
    const d = await extraerDeConversacion(inicio, config, claves);
    leido = d;
    const res = evaluarResidencia(d?.ciudad ?? null, d?.dispuesto_traslado ?? null, reglas);
    transcripcion.push(`   (extracción: ciudad ${d?.ciudad ?? "—"}, se traslada por su cuenta ${String(d?.dispuesto_traslado)} → residencia ${res.color})`);
    return { respuesta: resp.texto, traslado: d?.dispuesto_traslado ?? null, residencia: res.color };
  }
  transcripcion.push("\n(Aspirante nuevo, desde el saludo)");
  await nuevo("Buenas tardes, vi la vacante de conductor");
  const t1 = await nuevo("vivo en Valledupar, pero me puedo ir para donde mi tía en Soledad");
  revisar("le dice que el traslado corre por su cuenta", porSuCuenta.test(t1.respuesta), t1.respuesta);
  revisar("y le pregunta si se trasladaría por sus propios medios", /propios medios|por tu cuenta\?|por tu cuenta,? ¿|te trasladar[ií]as|te sirve|est[aá]s de acuerdo|aceptas/i.test(t1.respuesta), t1.respuesta);
  revisar("todavía no cuenta como «se traslada»: la residencia queda pendiente (no pasa a antecedentes)", t1.traslado !== true && t1.residencia !== "verde", t1);
  const t2 = await nuevo("mi cédula es 1045678901");
  revisar("si manda la cédula antes, vuelve a preguntar por el traslado y no pide la autorización", /propios medios|por tu cuenta|trasladar/i.test(t2.respuesta) && !/autoriza/i.test(t2.respuesta), t2.respuesta);
  if (/fecha de expedici[oó]n|primer apellido/i.test(t2.respuesta)) console.log("  · (la IA además pidió el apellido o la fecha; no se consulta nada hasta que acepte el traslado)");
  revisar("y la residencia sigue pendiente", t2.residencia !== "verde", t2);
  const t3 = await nuevo("sí, listo, me voy por mis propios medios, no hay problema");
  revisar("cuando acepta, cuenta como «se traslada por su cuenta» (residencia en verde)", t3.traslado === true && t3.residencia === "verde", t3);
  revisar("y sigue con las demás preguntas", !/propios medios\?|te trasladar[ií]as\?/i.test(t3.respuesta), t3.respuesta);
} finally {
  await limpiar();
  const { count } = await db.from("procesos_contratacion").select("id", { count: "exact", head: true }).like("cedula", `${PREFIJO}%`);
  console.log(`\nLimpieza: quedan ${count ?? 0} candidatos de esta prueba.`);
  if (salida) writeFileSync(salida, transcripcion.join("\n"), "utf8");
}

console.log(`\n${ok} bien, ${fallos.length} mal.`);
if (fallos.length) {
  for (const f of fallos) console.log(` - ${f}`);
  process.exitCode = 1;
}
