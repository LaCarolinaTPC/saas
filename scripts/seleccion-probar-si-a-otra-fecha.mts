// El «sí» vale para la fecha del último mensaje (caso real del 11-dic-2026): dijo «No» al sábado, el
// asistente le ofreció el lunes, contestó «Si» y salió la citación del sábado; después le dijimos que
// una persona le escribiría y su «Ok» confirmó el sábado.
//
// Corre lo que corre el webhook (procesarRespuestaCita) sobre una conversación ficticia enlazada a un
// candidato del chat de prueba (cédulas 99900133NN): no sale WhatsApp. Usa la IA del asistente de verdad
// (unas 5 llamadas pequeñas). Borra todo al terminar.
//   npx tsx --env-file=.env.local --tsconfig tsconfig.json scripts/seleccion-probar-si-a-otra-fecha.mts
import { createAdminClient } from "@/lib/supabase/admin";
import { type ActorProceso } from "@/lib/contratacion/servidor";
import { getAgenteConClaves } from "@/lib/comunicaciones/agente/config";
import { contextoSeleccion, leerReglas, marcarListoParaCitar } from "@/lib/seleccion/servidor";
import { PREFILTRO_VACIO, type DatosPrefiltro } from "@/lib/seleccion/extraccion";
import { simularCromaProceso } from "@/lib/verificacion/servidor";
import { responderSimulado, type ContextoSimulacion } from "@/lib/seleccion/evaluacion/ejecutor";
import type { MensajeSimulado } from "@/lib/seleccion/simulacion";
import { recogerMensajesPrueba } from "@/lib/seleccion/mensajes-prueba";
import {
  citaParaAsistente,
  citaVigenteDeProceso,
  enviarCitacionPendiente,
  propuestaPendiente,
  reprogramarPorAsistente,
} from "@/lib/seleccion/agenda-servidor";
import { procesarRespuestaCita } from "@/lib/seleccion/agenda-ejecutar";
import { fechaEnTexto, horaEnTexto } from "@/lib/seleccion/agenda";
import { fechaBogota } from "@/lib/tesoreria/recobros";

if (process.env.GESTIVO_ENTORNO !== "desarrollo") throw new Error("Solo en desarrollo.");
const db = createAdminClient();
const actor: ActorProceso = { tipo: "usuario", userId: null, userEmail: "prueba-otra-fecha@gestivo.test" };
const PREFIJO = "99900133";
const TELEFONO = "000099900133";

let ok = 0;
const fallos: string[] = [];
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
const titulo = (t: string) => console.log(`\n── ${t}`);

async function limpiar() {
  const { data: cs } = await db.from("wa_contactos").select("id").like("telefono", `${TELEFONO}%`);
  const contactos = (cs ?? []).map((c) => c.id as string);
  if (contactos.length) {
    const { data: vs } = await db.from("wa_conversaciones").select("id").in("contacto_id", contactos);
    const convs = (vs ?? []).map((v) => v.id as string);
    if (convs.length) {
      await db.from("wa_mensajes").delete().in("conversacion_id", convs);
      await db.from("wa_conversaciones").delete().in("id", convs);
    }
    await db.from("wa_contactos").delete().in("id", contactos);
  }
  const { data } = await db.from("procesos_contratacion").select("id").like("cedula", `${PREFIJO}%`);
  const ids = (data ?? []).map((p) => p.id as string);
  if (!ids.length) return;
  await db.from("seleccion_citas").delete().in("proceso_id", ids);
  await db.from("verificaciones_externas").delete().in("proceso_id", ids);
  await db.from("procesos_contratacion_eventos").delete().in("proceso_id", ids);
  await db.from("procesos_contratacion").delete().in("id", ids);
}

const hoy = fechaBogota(new Date().toISOString());
const DATOS: DatosPrefiltro = { ...PREFILTRO_VACIO, busca_trabajo: true, cedula: "1", fecha_expedicion: "2010-01-01", edad: 35, ciudad: "Soledad", licencia: "C2", experiencia_meses: 24, hoja_vida: true, autorizacion: "si" };
let n = 0;
/** Candidato sin citar con su conversación y la pregunta «¿Puedes venir el …?» ya enviada. */
async function caso() {
  n++;
  const { data: p, error } = await db
    .from("procesos_contratacion")
    .insert({ fecha_creacion: hoy, nombre: `PRUEBA OTRAFECHA ${n}`, cedula: `${PREFIJO}${String(n).padStart(2, "0")}`, estado: "pendiente", origen: "chat_prueba", medio_postulacion: "whatsapp", reingreso: false, autorizacion_datos: "si", ciudad_residencia: "Soledad", edad: 35, experiencia_meses: 24, licencia_categoria: "C2", hoja_vida_recibida_at: new Date().toISOString(), cedula_fecha_expedicion: "2010-01-01" })
    .select("id")
    .single();
  if (error) throw new Error(error.message);
  const id = p.id as string;
  await simularCromaProceso(id, { licencia: "C2", nombre: `PRUEBA OTRAFECHA ${n}`, simit: 0 }, actor);
  const { data: c, error: e2 } = await db.from("wa_contactos").insert({ telefono: `${TELEFONO}${n}`, nombre: `PRUEBA OTRAFECHA ${n}` }).select("id").single();
  if (e2) throw new Error(e2.message);
  const { data: v, error: e3 } = await db.from("wa_conversaciones").insert({ contacto_id: c.id, proceso_id: id }).select("id").single();
  if (e3) throw new Error(e3.message);
  const conv = v.id as string;
  let reloj = Date.now() - 3600_000;
  const chat: MensajeSimulado[] = [];
  async function guarda(direccion: "entrante" | "saliente", contenido: string, estado: string | null = direccion === "saliente" ? "sent" : null) {
    reloj += 10_000;
    const { data, error: e } = await db
      .from("wa_mensajes")
      .insert({ conversacion_id: conv, direccion, contenido, timestamp: new Date(reloj).toISOString(), ...(estado ? { estado } : {}) })
      .select("id")
      .single();
    if (e) throw new Error(e.message);
    if (estado !== "failed") {
      chat.push({ direccion, contenido, mediaTipo: null });
      console.log(`   ${direccion === "entrante" ? ">>>" : "<<<"} ${contenido.replace(/\n+/g, " ").slice(0, 230)}`);
    }
    return data.id as string;
  }
  /** Lo que hace el webhook con un mensaje, hasta donde le toca al asistente. */
  async function webhook(texto: string) {
    const m = await guarda("entrante", texto);
    const { resultado, mensajes } = await recogerMensajesPrueba(() => procesarRespuestaCita(conv, m));
    for (const x of mensajes) await guarda("saliente", x.texto);
    return { ...resultado, mensajes };
  }
  /** El webhook y, si no lo atendió, el asistente con su marca (como responder.ts). */
  async function escribe(texto: string) {
    const w = await webhook(texto);
    if (w.atendida) return { ...w, ia: null as string | null, marca: null as string | null };
    const { config, claves } = await getAgenteConClaves();
    const [ctx, reglas, cita] = await Promise.all([contextoSeleccion(), leerReglas(), citaParaAsistente(id)]);
    const r = await responderSimulado(chat, {
      config: ctx.respuestaReservada ? { ...config, respuestaReservada: ctx.respuestaReservada } : config,
      claves, autorizacion: ctx.autorizacion, bienvenida: ctx.bienvenida, nombreAsistente: ctx.nombreAsistente, respuestas: ctx.respuestas, requisitos: ctx.requisitos,
      reglas, nombreContacto: "PRUEBA", ahora: new Date(), licenciaVerificada: null, autorizada: true, cita, regreso: null,
    } as ContextoSimulacion);
    let t = r.motivo && !r.texto ? config.mensajeTransferencia.trim() : r.texto;
    let citacion = false;
    if (r.reprogramar && cita && !r.motivo) {
      const movida = await reprogramarPorAsistente(id, r.reprogramar, actor);
      if (!movida.ok) t = "Déjame confirmar ese día con Gestión Humana y te escribimos enseguida para dejar lista tu nueva cita.";
      citacion = movida.ok && movida.citacionPendiente === true;
    }
    await guarda("saliente", t);
    if (citacion) {
      const { mensajes } = await recogerMensajesPrueba(() => enviarCitacionPendiente(id, actor));
      for (const x of mensajes) await guarda("saliente", x.texto);
      w.mensajes.push(...mensajes);
    }
    return { ...w, ia: t, marca: r.reprogramar ?? null };
  }
  const { mensajes } = await recogerMensajesPrueba(() => marcarListoParaCitar(id, DATOS));
  const primera = await propuestaPendiente(id);
  if (!primera) throw new Error("No se le propuso ninguna fecha.");
  for (const x of mensajes) await guarda("saliente", x.texto);
  const humano = async () => Boolean((await db.from("wa_conversaciones").select("requiere_humano").eq("id", conv).single()).data?.requiere_humano);
  return { id, conv, primera, guarda, webhook, escribe, humano };
}
const citas = async (id: string) => ((await db.from("seleccion_citas").select("fecha, estado").eq("proceso_id", id)).data ?? []) as { fecha: string; estado: string }[];

await limpiar();
try {
  titulo("1. La conversación del caso, con la IA");
  const a = await caso();
  revisar("se le preguntó si puede venir, desde mañana", a.primera.clave === "consulta_cita" && a.primera.fecha > hoy, a.primera);
  const otro = (await citaParaAsistente(a.id))?.opciones[0];
  if (!otro) throw new Error("Sin siguiente día para ofrecer en desarrollo.");
  const r1 = await a.escribe("No es muy pronto para ese día");
  revisar("«es muy pronto» queda como que no puede ese día", r1.respuesta === "pide_otra_fecha" && (await propuestaPendiente(a.id))?.otraFecha === true, r1);
  await a.escribe("Por los pasajes");
  const r2 = await a.escribe("No");
  if (!r2.ia?.includes(otro.texto)) {
    console.log("  · (la IA todavía no ofreció el otro día: se pone el mensaje que salió en producción)");
    await a.guarda("saliente", `Entiendo. Te ofrecemos otra opción: el ${otro.texto} a la ${otro.hora} en La Carolina. ¿Podrías venir ese día?`);
  }
  const r3 = await a.escribe("Si");
  const p3 = await propuestaPendiente(a.id);
  revisar("su «Si» lo atiende el asistente, con la marca del día que le ofreció", !r3.atendida && r3.marca === otro.fecha, r3);
  revisar("sale una sola citación, la del otro día (antes salía la del primero)", r3.mensajes.length === 1 && r3.mensajes[0].texto.includes(otro.texto) && !r3.mensajes[0].texto.includes(fechaEnTexto(a.primera.fecha)), r3.mensajes);
  revisar("queda esperando la confirmación de ese día, sin cita guardada", p3?.fecha === otro.fecha && p3.acepto && (await citas(a.id)).length === 0, p3);
  const r4 = await a.webhook("No me sirve");
  revisar("«No me sirve» queda como que no puede", r4.respuesta === "pide_otra_fecha", r4);
  await a.guarda("saliente", "Entiendo. Como ese día no te sirve, una persona de Gestión Humana te escribirá para acordar la cita.");
  const r5 = await a.webhook("Ok");
  revisar("el «Ok» a «una persona te escribirá» no confirma nada", !r5.respuesta && (await citas(a.id)).length === 0 && (await db.from("procesos_contratacion").select("estado").eq("id", a.id).single()).data?.estado === "antecedentes", r5);

  titulo("2. Quien acepta el otro día y confirma su citación queda citado ese día");
  const b = await caso();
  await b.webhook("No puedo ese día");
  await b.guarda("saliente", `Te ofrecemos otra opción: el ${otro.texto} a la ${otro.hora} en La Carolina. ¿Podrías venir ese día?`);
  await b.escribe("Si");
  await b.webhook("Sí, voy");
  const cb = await citaVigenteDeProceso(b.id);
  revisar("la cita queda confirmada en el otro día", cb?.fecha === otro.fecha && cb.estado === "confirmada" && (await citas(b.id)).length === 1, cb);

  titulo("3. El camino normal no cambia");
  const c = await caso();
  const c1 = await c.webhook("Sí, puedo");
  revisar("«Sí, puedo» a la pregunta: sale la citación de esa fecha", c1.atendida && c1.mensajes.length === 1, c1);
  await c.guarda("saliente", `Te ofrecemos el ${otro.texto}.`, "failed");
  await c.webhook("Sí, voy");
  const cc = await citaVigenteDeProceso(c.id);
  revisar("«Sí, voy» la confirma (un mensaje que no salió no cuenta)", cc?.fecha === c.primera.fecha && cc.estado === "confirmada", cc);

  titulo("4. Con el asistente pausado, la duda queda para una persona");
  const d = await caso();
  await db.from("wa_conversaciones").update({ agente_pausado: true, requiere_humano: false }).eq("id", d.conv);
  await d.guarda("saliente", `Hola, ¿te queda bien el ${otro.texto} a la ${otro.hora}?`);
  const d1 = await d.webhook("Si");
  revisar("no sale ninguna citación y el chat pide una persona", !d1.atendida && d1.mensajes.length === 0 && (await d.humano()), d1);
  console.log(`   (fechas usadas: ${fechaEnTexto(a.primera.fecha)} ${horaEnTexto(a.primera.hora)} y ${otro.texto} ${otro.hora})`);
} finally {
  await limpiar();
  const { count } = await db.from("procesos_contratacion").select("id", { count: "exact", head: true }).like("cedula", `${PREFIJO}%`);
  console.log(`\nLimpieza: quedan ${count ?? 0} candidatos de esta prueba.`);
}
console.log(`\n${ok} bien, ${fallos.length} mal.`);
if (fallos.length) {
  for (const f of fallos) console.log(` - ${f}`);
  process.exitCode = 1;
}
