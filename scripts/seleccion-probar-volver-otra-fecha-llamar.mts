// Puntos 7, 8 y 9 de la revisión del 28-dic-2026 contra la base de desarrollo:
//  7. «Volver a contactar el…»: el mensaje sale ese día, no se le insiste antes y su «sí» reabre el proceso;
//  8. otra fecha a quien no asistió: se le ofrece, su «sí» mueve la cita y el que calla pasa a «Por llamar»;
//  9. «Por llamar»: entra, se registra la llamada y sale sola cuando se resuelve.
//
// Solo en desarrollo: teléfonos y cédulas inventados, WhatsApp simulado, sin IA ni Croma. Borra todo al terminar.
// Sin la migración 20261228231108 solo comprueba que nada falle.
//   GESTIVO_SIN_ENVIOS_REALES=1 npx tsx --conditions=react-server --env-file=.env.local --tsconfig tsconfig.json scripts/seleccion-probar-volver-otra-fecha-llamar.mts
import { createAdminClient } from "@/lib/supabase/admin";
import { cambiarEstadoProceso, type ActorProceso } from "@/lib/contratacion/servidor";
import { ofrecerOtraFecha, procesarRespuestaCita } from "@/lib/seleccion/agenda-ejecutar";
import { citaParaAsistente, leerAjustesAgenda } from "@/lib/seleccion/agenda-servidor";
import { crearLlamada, leerPorLlamar, llamadaDeProceso, ponerAlDiaPorLlamar, registrarLlamada } from "@/lib/seleccion/por-llamar-servidor";
import { ejecutarVolverAContactar, guardarFechaVolver, leerFechaVolver, procesarVolverAContactar, procesosEnEspera } from "@/lib/seleccion/volver-a-contactar-servidor";
import { enQueVaProceso } from "@/lib/seleccion/en-que-va-servidor";
import { fechaBogota } from "@/lib/tesoreria/recobros";
import { sumarDias } from "@/lib/tesoreria/calendario-pago";

if (process.env.GESTIVO_ENTORNO !== "desarrollo") throw new Error("Solo en desarrollo (WhatsApp simulado).");
const db = createAdminClient();
const actor: ActorProceso = { tipo: "usuario", userId: null, userEmail: "prueba-volver@gestivo.test" };
const PREFIJO = "7990029";
const TEL = "5730000229";
const hoy = fechaBogota(new Date().toISOString());
const ayer = sumarDias(hoy, -1);
/** Hoy a esa hora de Bogotá: el cron se simula con esa hora, sin esperar. */
const alas = (h: string, dia = hoy) => new Date(`${dia}T${h}:00-05:00`);
let ok = 0;
const fallos: string[] = [];
const revisar = (nombre: string, condicion: unknown, detalle?: unknown) => {
  if (condicion) ok++;
  else fallos.push(nombre);
  console.log(`  ${condicion ? "✔" : "✘"} ${nombre}${condicion || detalle === undefined ? "" : ` → ${JSON.stringify(detalle)?.slice(0, 400)}`}`);
};

async function limpiar() {
  const { data } = await db.from("procesos_contratacion").select("id").like("cedula", `${PREFIJO}%`);
  const ids = (data ?? []).map((p) => p.id as string);
  const { data: contactos } = await db.from("wa_contactos").select("id").like("telefono", `${TEL}%`);
  const c = (contactos ?? []).map((x) => x.id as string);
  if (ids.length) await db.from("seleccion_llamadas").delete().in("proceso_id", ids);
  if (c.length) {
    const { data: convs } = await db.from("wa_conversaciones").select("id").in("contacto_id", c);
    const v = (convs ?? []).map((x) => x.id as string);
    if (v.length) await db.from("wa_mensajes").delete().in("conversacion_id", v);
    await db.from("wa_conversaciones").delete().in("contacto_id", c);
    await db.from("wa_contactos").delete().in("id", c);
  }
  if (ids.length) {
    for (const t of ["seleccion_citas", "verificaciones_externas", "procesos_contratacion_eventos"]) await db.from(t).delete().in("proceso_id", ids);
    await db.from("procesos_contratacion").delete().in("id", ids);
  }
}

let n = 0;
async function crear(estado: string): Promise<{ id: string; conv: string }> {
  n++;
  const { data, error } = await db
    .from("procesos_contratacion")
    .insert({ fecha_creacion: ayer, nombre: `PRUEBA VOLVER ${n}`, cedula: `${PREFIJO}${n}`, celular: `300002290${n}`, estado, origen: "whatsapp_agente", medio_postulacion: "whatsapp", reingreso: false, autorizacion_datos: "si", edad: 35, ciudad_residencia: "Soledad", licencia_categoria: "C2" })
    .select("id")
    .single();
  if (error) throw new Error(error.message);
  const { data: contacto, error: e1 } = await db.from("wa_contactos").insert({ telefono: `${TEL}0${n}` }).select("id").single();
  if (e1) throw new Error(e1.message);
  // Escribió hace 21 horas: la ventana de 24 h sigue abierta (sale sin plantilla) y ya no está conversando.
  const hace = new Date(Date.now() - 21 * 3_600_000).toISOString();
  const { data: conv, error: e2 } = await db.from("wa_conversaciones").insert({ contacto_id: contacto.id, proceso_id: data.id, ultimo_entrante_at: hace, ultimo_mensaje_at: hace }).select("id").single();
  if (e2) throw new Error(e2.message);
  return { id: data.id as string, conv: conv.id as string };
}
const cita = async (proceso_id: string, extra: Record<string, unknown> = {}) => {
  const { data, error } = await db.from("seleccion_citas").insert({ proceso_id, tipo: "prueba_manejo", fecha: ayer, hora: "13:00", estado: "no_asistio", ...extra }).select("id").single();
  if (error) throw new Error(error.message);
  return data.id as string;
};
const escribe = async (conversacion_id: string, contenido: string) => {
  const { data, error } = await db.from("wa_mensajes").insert({ conversacion_id, direccion: "entrante", contenido, timestamp: new Date().toISOString() }).select("id").single();
  if (error) throw new Error(error.message);
  return data.id as string;
};
const salientes = async (conv: string) => ((await db.from("wa_mensajes").select("contenido").eq("conversacion_id", conv).eq("direccion", "saliente").order("timestamp", { ascending: false })).data ?? []).map((m) => String(m.contenido));
const leerCita = async (id: string) => (await db.from("seleccion_citas").select("*").eq("id", id).single()).data!;

await limpiar();
try {
  const { error: sin } = await db.from("seleccion_llamadas").select("id").limit(1);
  const a = await leerAjustesAgenda();
  // Los mensajes del aspirante son de la hora real: las ofertas se piden «ahora», con la hora del ajuste ya cumplida.
  const ya = { ...a, otraFechaActiva: true, otraFechaHora: "00:00" };
  if (sin) {
    console.log("── Sin la migración 20261228231108: nada debe fallar");
    const p = await crear("citado");
    await cita(p.id);
    const o = await ofrecerOtraFecha(new Date(), hoy, ya, new Set(), [p.id]);
    revisar("no se ofrece otra fecha", o.ofrecidas === 0 && o.porLlamar === 0, o);
    revisar("volver a contactar se omite", !!(await ejecutarVolverAContactar(alas("10:00"), { soloProcesos: [p.id] })).omitida);
    revisar("nadie queda en espera", (await procesosEnEspera()).size === 0);
    await crearLlamada({ procesoId: p.id, motivo: "promesa" });
    revisar("la lista responde sin datos", (await leerPorLlamar()) === null && !!(await ponerAlDiaPorLlamar(24)).omitida);
    revisar("la ficha no ofrece la fecha", (await leerFechaVolver(p.id)) === null && (await llamadaDeProceso(p.id)) === null);
    const g = await guardarFechaVolver(p.id, sumarDias(hoy, 10), null, actor);
    revisar("al guardar dice qué falta", !g.ok && /migración/.test(g.error ?? ""), g);
    revisar("un mensaje suyo sigue el camino de siempre", (await procesarVolverAContactar(p.conv, await escribe(p.conv, "Sí"))) === null && !(await procesarRespuestaCita(p.conv, await escribe(p.conv, "Hola"))).atendida);
    revisar("«En qué va» sigue como antes", /Falta darle otra fecha/.test((await enQueVaProceso(p.id))?.detalle ?? ""), await enQueVaProceso(p.id));
  } else {
    console.log("── 8. Otra fecha");
    const falto = await crear("citado");
    const cFalto = await cita(falto.id);
    const temprano = await ofrecerOtraFecha(alas("08:30"), hoy, a, new Set(), [falto.id]);
    revisar("antes de la hora no sale", temprano.ofrecidas === 0, temprano);
    const o = await ofrecerOtraFecha(new Date(), hoy, ya, new Set(), [falto.id]);
    const c1 = await leerCita(cFalto);
    const [t1] = await salientes(falto.conv);
    revisar("se le ofrece una fecha desde mañana", o.ofrecidas === 1 && c1.oferta_paso === 1 && c1.oferta_fecha > hoy && /¿Puedes venir el/.test(t1 ?? ""), { o, c1, t1 });
    revisar("no se repite en la siguiente vuelta", (await ofrecerOtraFecha(new Date(), hoy, ya, new Set(), [falto.id])).ofrecidas === 0);
    revisar("el asistente ofrece esa misma fecha", (await citaParaAsistente(falto.id))?.opciones?.[0]?.fecha === c1.oferta_fecha);
    revisar("«En qué va» dice qué se le ofreció", /Se le ofreció/.test((await enQueVaProceso(falto.id))?.detalle ?? ""));
    const si = await procesarRespuestaCita(falto.conv, await escribe(falto.conv, "Sí, puedo"));
    const { data: nuevas } = await db.from("seleccion_citas").select("fecha, estado").eq("proceso_id", falto.id).neq("id", cFalto);
    revisar("su «sí» mueve la cita, ya confirmada", si.respuesta === "confirma" && nuevas?.length === 1 && nuevas[0].estado === "confirmada" && nuevas[0].fecha === c1.oferta_fecha && (await leerCita(cFalto)).estado === "reprogramada", { si, nuevas });

    const no = await crear("citado");
    const cNo = await cita(no.id);
    await ofrecerOtraFecha(new Date(), hoy, ya, new Set(), [no.id]);
    const ofrecida = (await leerCita(cNo)).oferta_fecha as string;
    const r = await procesarRespuestaCita(no.conv, await escribe(no.conv, "Necesito otra fecha"));
    const otra = (await citaParaAsistente(no.id))?.opciones?.[0]?.fecha;
    revisar("si no puede, el asistente le ofrece una después", r.respuesta === "pide_otra_fecha" && !r.atendida && !!otra && otra > ofrecida, { r, ofrecida, otra });

    const calla = await crear("citado");
    const cCalla = await cita(calla.id, { oferta_paso: a.otraFechaIntentos, oferta_at: new Date(Date.now() - 72 * 3_600_000).toISOString(), oferta_fecha: ayer });
    const l = await ofrecerOtraFecha(new Date(), hoy, ya, new Set(), [calla.id]);
    revisar("agotados los intentos pasa a «Por llamar»", l.porLlamar === 1 && (await llamadaDeProceso(calla.id))?.motivo === "otra_fecha" && (await leerCita(cCalla)).oferta_paso === 99, l);
    revisar("y no se repite", (await ofrecerOtraFecha(new Date(), hoy, ya, new Set(), [calla.id])).porLlamar === 0);

    console.log("\n── 7. Volver a contactar");
    const v = await crear("antecedentes");
    await db.from("wa_conversaciones").update({ prefiltro: { desiste: true, busca_trabajo: true } }).eq("id", v.conv);
    revisar("no acepta una fecha pasada", !(await guardarFechaVolver(v.id, ayer, null, actor)).ok);
    revisar("guarda la fecha", (await guardarFechaVolver(v.id, sumarDias(hoy, 3), "Termina contrato", actor)).ok && (await leerFechaVolver(v.id))?.nota === "Termina contrato");
    revisar("hasta ese día no se le insiste", (await procesosEnEspera(new Date(), v.id)).has(v.id));
    revisar("«En qué va» lo dice", /volver a contactarlo/.test((await enQueVaProceso(v.id))?.titulo ?? ""));
    await cambiarEstadoProceso(v.id, "cierre", { actor, causa: "Desistimiento" });
    await db.from("procesos_contratacion").update({ licencia_runt: { nombre: "PRUEBA VOLVER" }, volver_a_contactar: hoy }).eq("id", v.id);
    const antes = await ejecutarVolverAContactar(alas("08:30"), { soloProcesos: [v.id] });
    revisar("antes de la hora no sale", antes.escritos === 0, antes);
    const e = await ejecutarVolverAContactar(alas("10:00"), { soloProcesos: [v.id] });
    revisar("ese día le escribe, aunque esté cerrado", e.escritos === 1 && /volver a escribirte/.test((await salientes(v.conv))[0] ?? ""), e);
    revisar("una sola vez", (await ejecutarVolverAContactar(alas("10:15"), { soloProcesos: [v.id] })).escritos === 0);
    revisar("un saludo no reabre", (await procesarVolverAContactar(v.conv, await escribe(v.conv, "Buenos días"))) === null);
    const reabre = await procesarVolverAContactar(v.conv, await escribe(v.conv, "Sí, quiero continuar"));
    const { data: pv } = await db.from("procesos_contratacion").select("estado, licencia_runt").eq("id", v.id).single();
    const { data: cv } = await db.from("wa_conversaciones").select("prefiltro").eq("id", v.conv).single();
    revisar("su «sí» reabre el proceso y se vuelve a consultar", reabre === "reabierto" && pv?.estado === "pendiente" && !pv.licencia_runt && (cv?.prefiltro as { desiste?: boolean })?.desiste === false, { reabre, pv, cv });

    const lejos = await crear("en_examenes");
    await cambiarEstadoProceso(lejos.id, "cierre", { actor, causa: "Desistimiento" });
    await db.from("procesos_contratacion").update({ volver_a_contactar: ayer, volver_a_contactar_at: new Date().toISOString() }).eq("id", lejos.id);
    const queda = await procesarVolverAContactar(lejos.conv, await escribe(lejos.conv, "Sí"));
    revisar("si iba más adelante, lo llama una persona", queda === "por_llamar" && (await llamadaDeProceso(lejos.id))?.motivo === "volver", queda);

    console.log("\n── 9. Por llamar");
    const pr = await crear("antecedentes");
    await db.from("wa_conversaciones").update({ requiere_humano: true }).eq("id", pr.conv);
    await crearLlamada({ conversacionId: pr.conv, motivo: "promesa", detalle: "Le dijimos: «te llamamos»" });
    await crearLlamada({ procesoId: pr.id, motivo: "espera" });
    const { data: filas } = await db.from("seleccion_llamadas").select("id, motivo").eq("proceso_id", pr.id);
    revisar("una sola pendiente por persona", filas?.length === 1 && filas[0].motivo === "promesa", filas);
    const enLista = (await leerPorLlamar())?.pendientes.find((x) => x.procesoId === pr.id);
    revisar("sale en la lista con su teléfono", enLista?.celular?.length === 10 && enLista.nombre.startsWith("PRUEBA"), enLista);
    const id = filas![0].id as string;
    revisar("«No contestó» la deja con el intento", (await registrarLlamada(id, "no_contesto", null, actor)).ok && (await llamadaDeProceso(pr.id))?.intentos === 1);
    revisar("«Contestó» la saca y libera el chat", (await registrarLlamada(id, "contesto", "Viene el lunes", actor)).ok && (await llamadaDeProceso(pr.id)) === null && (await db.from("wa_conversaciones").select("requiere_humano").eq("id", pr.conv).single()).data?.requiere_humano === false);
    revisar("no se registra dos veces", !(await registrarLlamada(id, "contesto", null, actor)).ok);

    const sola = await crear("antecedentes");
    await db.from("wa_conversaciones").update({ requiere_humano: true }).eq("id", sola.conv);
    await crearLlamada({ procesoId: sola.id, motivo: "promesa" });
    await db.from("wa_mensajes").insert({ conversacion_id: sola.conv, direccion: "saliente", contenido: "Hola, te escribo de Gestión Humana", enviado_por: "persona@gestivo.test", timestamp: new Date(Date.now() + 1000).toISOString() });
    const espera = await crear("antecedentes");
    await db.from("wa_conversaciones").update({ requiere_humano: true, ultimo_entrante_at: new Date(Date.now() - 30 * 3_600_000).toISOString() }).eq("id", espera.conv);
    // Recorre toda la base de desarrollo, como el cron; se borra después lo que agregó de otros chats.
    const inicio = new Date().toISOString();
    const dia = await ponerAlDiaPorLlamar(24);
    revisar("si una persona le escribió, sale sola", (await llamadaDeProceso(sola.id)) === null, dia);
    revisar("quien espera hace más de 24 horas entra", (await llamadaDeProceso(espera.id))?.motivo === "espera", dia);
    await db.from("seleccion_llamadas").delete().gte("created_at", inicio).eq("motivo", "espera");
  }
} finally {
  await limpiar();
}
console.log(`\n${ok} bien, ${fallos.length} mal`);
for (const f of fallos) console.log("✘", f);
process.exit(fallos.length ? 1 : 0);
