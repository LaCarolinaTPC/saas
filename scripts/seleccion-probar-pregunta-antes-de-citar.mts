// Preguntar antes de citar (pedido de GH del 4-dic-2026): 1) se le pregunta si puede venir,
// 2) con su «sí» sale la citación, que le pide confirmar que viene, 3) con esa confirmación
// se guarda la cita (doble confirmación, 5-dic-2026).
//
// Candidatos del chat de prueba (cédulas 99900132NN): no sale WhatsApp ni se usa la IA. Borra todo al terminar.
//   npx tsx --env-file=.env.local --tsconfig tsconfig.json scripts/seleccion-probar-pregunta-antes-de-citar.mts
import { createAdminClient } from "@/lib/supabase/admin";
import { ACTOR_SISTEMA, registrarEvento, type ActorProceso } from "@/lib/contratacion/servidor";
import { marcarListoParaCitar } from "@/lib/seleccion/servidor";
import { simularCromaProceso } from "@/lib/verificacion/servidor";
import { PREFILTRO_VACIO, type DatosPrefiltro } from "@/lib/seleccion/extraccion";
import { recogerMensajesPrueba } from "@/lib/seleccion/mensajes-prueba";
import {
  citaParaAsistente,
  citaVigenteDeProceso,
  citarProceso,
  enviarCitacionPendiente,
  marcarNoAsistio,
  preguntaDeProceso,
  proponerCita,
  propuestaPendiente,
  reprogramarPorAsistente,
  responderPropuestaConCitacion,
  vistaPregunta,
} from "@/lib/seleccion/agenda-servidor";
import { interpretarRespuestaCita } from "@/lib/seleccion/agenda";
import { fechaBogota } from "@/lib/tesoreria/recobros";

if (process.env.GESTIVO_ENTORNO !== "desarrollo") throw new Error("Solo en desarrollo.");
const db = createAdminClient();
const actor: ActorProceso = { tipo: "usuario", userId: null, userEmail: "prueba-pregunta-cita@gestivo.test" };
const PREFIJO = "99900132";

let ok = 0;
const fallos: string[] = [];
const revisar = (nombre: string, condicion: unknown, detalle?: unknown) => {
  if (condicion) {
    ok++;
    console.log(`  ✔ ${nombre}`);
  } else {
    const d = detalle !== undefined ? ` → ${JSON.stringify(detalle).slice(0, 600)}` : "";
    fallos.push(`${nombre}${d}`);
    console.log(`  ✘ ${nombre}${d}`);
  }
};
const titulo = (t: string) => console.log(`\n── ${t}`);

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
async function crear(): Promise<string> {
  n++;
  const { data, error } = await db
    .from("procesos_contratacion")
    .insert({
      fecha_creacion: hoy,
      nombre: `PRUEBA PREGUNTA ${String(n).padStart(2, "0")}`,
      cedula: `${PREFIJO}${String(n).padStart(2, "0")}`,
      estado: "pendiente",
      origen: "chat_prueba",
      medio_postulacion: "whatsapp",
      reingreso: false,
      autorizacion_datos: "si",
      edad: 35,
      ciudad_residencia: "Soledad",
      experiencia_meses: 24,
      licencia_categoria: "C2",
      hoja_vida_recibida_at: new Date().toISOString(),
      cedula_fecha_expedicion: "2010-01-01",
    })
    .select("id")
    .single();
  if (error) throw new Error(`crear: ${error.message}`);
  await simularCromaProceso(data.id as string, { licencia: "C2", nombre: `PRUEBA PREGUNTA ${n}`, simit: 0 }, actor);
  return data.id as string;
}
const datos = (): DatosPrefiltro => ({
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
});
const estado = async (id: string) => ((await db.from("procesos_contratacion").select("estado").eq("id", id).single()).data?.estado ?? null) as string | null;
const nCitas = async (id: string) => ((await db.from("seleccion_citas").select("id").eq("proceso_id", id)).data ?? []).length;

await limpiar();
try {
  titulo("1. Queda listo para citar: Gestivo solo le pregunta si puede venir");
  const p1 = await crear();
  const { resultado: listo, mensajes: m1 } = await recogerMensajesPrueba(() => marcarListoParaCitar(p1, datos()));
  const prop1 = await propuestaPendiente(p1);
  revisar("queda «Listo para citar» con una pregunta pendiente desde mañana", listo === true && !!prop1 && prop1.fecha > hoy, { listo, prop1 });
  revisar("la pregunta es «consulta_cita»", prop1?.clave === "consulta_cita", prop1);
  const pregunta = m1.find((m) => m.clave === "consulta_cita");
  revisar("el mensaje pregunta «¿Puedes venir…?» con la fecha y el lugar", !!pregunta && /puedes venir/i.test(pregunta.texto) && /lugar/i.test(pregunta.texto), m1);
  revisar("no trae la citación completa (ni «Pregunta por» ni qué traer)", !!pregunta && !/pregunta por|hoja de vida/i.test(pregunta.texto), pregunta?.texto);
  revisar("no guarda ninguna cita", (await nCitas(p1)) === 0);
  revisar("el asistente sabe que la citación le llega aparte", (await citaParaAsistente(p1))?.citacionAparte === true);

  titulo("2. «Sí, puedo»: sale la citación, pero la cita todavía no se guarda (doble confirmación, 5-dic-2026)");
  revisar("«Sí, puedo» se lee como sí", interpretarRespuestaCita("Sí, puedo") === "confirma");
  const { resultado: r2, mensajes: m2 } = await recogerMensajesPrueba(() => responderPropuestaConCitacion(p1, interpretarRespuestaCita("Sí, puedo"), ACTOR_SISTEMA));
  revisar("responde «aceptada» con la citación", r2.hecho === "aceptada" && !!r2.citacion?.texto, r2);
  revisar("no guarda ninguna cita", (await nCitas(p1)) === 0 && (await citaVigenteDeProceso(p1)) === null);
  revisar("el proceso no pasa a «Citado»", (await estado(p1)) !== "citado", await estado(p1));
  const citacion = m2.find((m) => m.clave === "citacion");
  revisar("sale la citación con el lugar, por quién preguntar y qué traer", !!citacion && /pregunta por/i.test(citacion.texto) && /hoja de vida/i.test(citacion.texto), m2);
  revisar("y le pide confirmar que viene", !!citacion && /confirmas que vienes/i.test(citacion.texto), citacion?.texto);
  revisar("sale una sola vez", m2.filter((m) => m.clave === "citacion").length === 1, m2.map((m) => m.clave));
  const prop2 = await propuestaPendiente(p1);
  revisar("queda esperando la confirmación de la citación, en la misma fecha", prop2?.clave === "citacion" && prop2.acepto === true && prop2.fecha === prop1?.fecha, prop2);

  titulo("3. «Sí, voy» a la citación: ahí se guarda la cita, ya confirmada");
  revisar("«Sí, voy» se lee como sí", interpretarRespuestaCita("Sí, voy") === "confirma");
  const { resultado: r3, mensajes: m3 } = await recogerMensajesPrueba(() => responderPropuestaConCitacion(p1, interpretarRespuestaCita("Sí, voy"), ACTOR_SISTEMA));
  const c3 = await citaVigenteDeProceso(p1);
  revisar("responde «confirmada» y no le reenvía nada", r3.hecho === "confirmada" && r3.citacion === null && m3.length === 0, { r3, m3 });
  revisar("la cita queda «confirmada» en la fecha preguntada", c3?.estado === "confirmada" && c3.fecha === prop1?.fecha, c3);
  revisar("el proceso pasa a «Citado» y ya no hay nada pendiente", (await estado(p1)) === "citado" && (await propuestaPendiente(p1)) === null);

  titulo("3b. Dice que sí a la pregunta y después no puede: no queda ninguna cita");
  const p3 = await crear();
  await marcarListoParaCitar(p3, datos());
  await responderPropuestaConCitacion(p3, "confirma", ACTOR_SISTEMA);
  const r3b = await responderPropuestaConCitacion(p3, interpretarRespuestaCita("Necesito otra fecha"), ACTOR_SISTEMA);
  revisar("queda «otra_fecha», sin cita y sin pasar a «Citado»", r3b.hecho === "otra_fecha" && (await nCitas(p3)) === 0 && (await estado(p3)) !== "citado", r3b);

  titulo("4. Acepta con el asistente (marca): la citación sale después de su respuesta y la cita espera la confirmación");
  const p4 = await crear();
  await marcarListoParaCitar(p4, datos());
  const prop4 = await propuestaPendiente(p4);
  const { resultado: m4, mensajes: sinMensajes } = await recogerMensajesPrueba(() => reprogramarPorAsistente(p4, prop4!.fecha, actor));
  revisar("la marca no guarda la cita y deja la citación pendiente", m4.ok && m4.citacionPendiente === true && (await nCitas(p4)) === 0, m4);
  revisar("no sale nada antes de la respuesta del asistente", sinMensajes.length === 0, sinMensajes);
  const { mensajes: m4b } = await recogerMensajesPrueba(() => enviarCitacionPendiente(p4, actor));
  revisar("después sale la citación", m4b.length === 1 && m4b[0].clave === "citacion" && /confirmas que vienes/i.test(m4b[0].texto), m4b);
  revisar("sigue sin cita y el asistente ya no espera citación aparte", (await nCitas(p4)) === 0 && (await citaParaAsistente(p4))?.citacionAparte !== true);
  const m4c = await reprogramarPorAsistente(p4, prop4!.fecha, actor);
  revisar("al confirmar con el asistente, la cita queda guardada y confirmada", m4c.ok && (await citaVigenteDeProceso(p4))?.estado === "confirmada" && (await estado(p4)) === "citado", m4c);

  titulo("5. Desde «Citar»: preguntar primero o, si ya lo acordaron, citar de una vez");
  const p5 = await crear();
  const pq = await preguntaDeProceso(p5);
  revisar("todavía sin citar: se le puede preguntar", pq.puedePreguntar && !pq.pendiente, pq);
  const dia = { fecha: prop1!.fecha, hora: prop1!.hora };
  const vista5 = await vistaPregunta(p5, dia);
  revisar("la vista del diálogo es la pregunta", !!vista5 && /puedes venir/i.test(vista5.texto) && vista5.canal === "prueba", vista5);
  const r5 = await proponerCita(p5, dia, actor, { automatica: false });
  revisar("«Todavía no» solo pregunta: sin cita y con la pregunta pendiente", r5.ok && r5.preguntada === true && r5.clave === "consulta_cita" && (await nCitas(p5)) === 0, r5);
  const pq5 = await preguntaDeProceso(p5);
  revisar("el diálogo muestra que ya se le preguntó", pq5.pendiente?.fecha === dia.fecha && !pq5.pendiente.otraFecha, pq5);
  const p6 = await crear();
  await marcarListoParaCitar(p6, datos());
  const r6 = await citarProceso(p6, dia, actor);
  revisar("«Sí, ya la acordamos» guarda la cita y envía la citación", r6.ok && !!r6.citaId && r6.clave === "citacion" && /confirmas que vienes/i.test(r6.texto ?? ""), r6);
  revisar("con la cita guardada ya no se pregunta", !(await preguntaDeProceso(p6)).puedePreguntar && (await propuestaPendiente(p6)) === null);
  const na = await marcarNoAsistio(r6.citaId!, actor);
  revisar("citado que no llegó (sin cita en pie): se cita de una vez, no se pregunta", na.ok && !(await preguntaDeProceso(p6)).puedePreguntar, na);

  titulo("6. Preguntas viejas (con la citación completa): como antes");
  const p7 = await crear();
  await registrarEvento(p7, { tipo: "cita", detalle: { accion: "propuesta", tipo: "prueba_manejo", fecha: dia.fecha, hora: dia.hora, envio: "prueba" } }, ACTOR_SISTEMA);
  const { resultado: r7, mensajes: m7 } = await recogerMensajesPrueba(() => responderPropuestaConCitacion(p7, "confirma", ACTOR_SISTEMA));
  revisar("«Sí» la guarda confirmada y no le reenvía la citación", r7.hecho === "confirmada" && r7.citacion === null && m7.length === 0 && (await citaVigenteDeProceso(p7))?.estado === "confirmada", { r7, m7 });
  revisar("el asistente no espera citación aparte", (await citaParaAsistente(p7))?.citacionAparte !== true);
} finally {
  await limpiar();
}

console.log(`\n${ok} OK, ${fallos.length} con problemas`);
if (fallos.length) {
  for (const f of fallos) console.log(`  ✘ ${f}`);
  process.exit(1);
}
