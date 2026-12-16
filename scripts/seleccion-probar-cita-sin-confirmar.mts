// Cita propuesta sin confirmar (16-dic-2026): el cron reintenta lo que no salió, recuerda a quien no
// confirma y propone otra fecha si ya pasó. Corre el cron de verdad (ejecutarAgenda) solo con las
// personas de prueba, y revisa que la ficha y el resumen digan lo mismo que el cron hace.
//
// Solo en desarrollo: los teléfonos son inventados y WhatsApp está simulado. Borra todo al terminar.
//   npx tsx --conditions=react-server --env-file=.env.local scripts/seleccion-probar-cita-sin-confirmar.mts
import { createAdminClient } from "@/lib/supabase/admin";
import { simularCromaProceso } from "@/lib/verificacion/servidor";
import { propuestaPendiente, responderPropuestaConCitacion } from "@/lib/seleccion/agenda-servidor";
import { ejecutarAgenda } from "@/lib/seleccion/agenda-ejecutar";
import { datosDeVarios } from "@/lib/seleccion/resumen-mes-servidor";
import { resumirEnQueVa } from "@/lib/seleccion/en-que-va";
import { enQueVaProceso } from "@/lib/seleccion/en-que-va-servidor";
import { marcarListoParaCitar } from "@/lib/seleccion/servidor";
import { fechaBogota } from "@/lib/tesoreria/recobros";
import { sumarDias } from "@/lib/tesoreria/calendario-pago";
import type { ActorProceso } from "@/lib/contratacion/servidor";

if (process.env.GESTIVO_ENTORNO !== "desarrollo") throw new Error("Solo en desarrollo (WhatsApp simulado).");
const db = createAdminClient();
const actor: ActorProceso = { tipo: "usuario", userId: null, userEmail: "prueba-cita-sin-confirmar@gestivo.test" };
const PREFIJO = "99900216";
const TEL = "5730000216";
let ok = 0;
const fallos: string[] = [];
const revisar = (nombre: string, condicion: unknown, detalle?: unknown) => {
  if (condicion) ok++;
  else fallos.push(nombre);
  console.log(`  ${condicion ? "✔" : "✘"} ${nombre}${condicion || detalle === undefined ? "" : ` → ${JSON.stringify(detalle).slice(0, 500)}`}`);
};

async function limpiar() {
  const { data } = await db.from("procesos_contratacion").select("id").like("cedula", `${PREFIJO}%`);
  const ids = (data ?? []).map((p) => p.id as string);
  const { data: contactos } = await db.from("wa_contactos").select("id").like("telefono", `${TEL}%`);
  const c = (contactos ?? []).map((x) => x.id as string);
  if (c.length) {
    const { data: convs } = await db.from("wa_conversaciones").select("id").in("contacto_id", c);
    const v = (convs ?? []).map((x) => x.id as string);
    if (v.length) await db.from("wa_mensajes").delete().in("conversacion_id", v);
    await db.from("wa_conversaciones").delete().in("contacto_id", c);
    await db.from("wa_contactos").delete().in("id", c);
  }
  if (!ids.length) return;
  for (const t of ["seleccion_citas", "verificaciones_externas", "procesos_contratacion_eventos"]) await db.from(t).delete().in("proceso_id", ids);
  await db.from("procesos_contratacion").delete().in("id", ids);
}

// El cron corre hoy a las 10 a. m., dentro del horario de los mensajes.
const hoy = fechaBogota(new Date().toISOString());
const ahora = new Date(`${hoy}T10:00:00-05:00`);
const hace = (h: number) => new Date(ahora.getTime() - h * 3_600_000).toISOString();

interface Caso {
  fecha: string;
  envio: string | null;
  atHace: number;
  entranteHace?: number;
  mensajeHace?: number;
  texto?: string;
  nuestro?: string;
  otraFecha?: boolean;
  acepto?: boolean;
  pausado?: boolean;
  borrador?: boolean;
  anteriores?: { hace: number; fecha: string }[];
}
let n = 0;
async function crear(caso: Caso): Promise<{ id: string; conv: string }> {
  n++;
  const dd = String(n).padStart(2, "0");
  const { data, error } = await db
    .from("procesos_contratacion")
    .insert({
      fecha_creacion: hoy, nombre: `PRUEBA RECORDAR ${dd}`, cedula: `${PREFIJO}${dd}`, estado: "pendiente", origen: "chat_prueba", medio_postulacion: "whatsapp", reingreso: false,
      autorizacion_datos: "si", edad: 35, ciudad_residencia: "Soledad", experiencia_meses: 24, licencia_categoria: "C2", hoja_vida_recibida_at: new Date().toISOString(), cedula_fecha_expedicion: "2010-01-01",
    })
    .select("id")
    .single();
  if (error) throw new Error(`crear: ${error.message}`);
  const id = data.id as string;
  await simularCromaProceso(id, { licencia: "C2", nombre: `PRUEBA RECORDAR ${dd}`, simit: 0 }, actor);
  await marcarListoParaCitar(id);
  // Lo que se haya propuesto solo al crearlo no cuenta: cada caso pone su historia.
  await db.from("procesos_contratacion_eventos").delete().eq("proceso_id", id).eq("tipo", "cita");
  await db.from("procesos_contratacion").update({ origen: "whatsapp_agente", celular: `${TEL}${dd}` }).eq("id", id);
  const { data: contacto, error: e1 } = await db.from("wa_contactos").insert({ telefono: `${TEL}${dd}` }).select("id").single();
  if (e1) throw new Error(e1.message);
  const entrante = hace(caso.entranteHace ?? 30);
  const ultimo = hace(caso.mensajeHace ?? Math.min(caso.entranteHace ?? 30, caso.atHace));
  const { data: conv, error: e2 } = await db
    .from("wa_conversaciones")
    .insert({
      contacto_id: contacto.id, proceso_id: id, ultimo_entrante_at: entrante, ultimo_mensaje_at: ultimo, agente_pausado: !!caso.pausado,
      ...(caso.borrador ? { borrador_sugerido: { clave: "citacion", texto: "Te esperamos…", plantilla: null, parametros: null, creado_at: hace(caso.atHace) } } : {}),
    })
    .select("id")
    .single();
  if (e2) throw new Error(e2.message);
  await db.from("wa_mensajes").insert([
    { conversacion_id: conv.id, direccion: "entrante", contenido: caso.texto ?? "Gracias", timestamp: entrante },
    ...(caso.nuestro ? [{ conversacion_id: conv.id, direccion: "saliente", contenido: caso.nuestro, timestamp: ultimo, estado: "read" }] : []),
  ]).then(({ error: e }) => { if (e) throw new Error(e.message); });
  const evento = (h: number, detalle: Record<string, unknown>) => ({ proceso_id: id, tipo: "cita", actor: "sistema", detalle, created_at: hace(h) });
  const { error: e3 } = await db.from("procesos_contratacion_eventos").insert([
    ...(caso.anteriores ?? []).map((a) => evento(a.hace, { accion: "propuesta", clave: "consulta_cita", fecha: a.fecha, hora: "13:00", envio: "enviado" })),
    evento(caso.atHace, { accion: "propuesta", tipo: "prueba_manejo", clave: caso.acepto ? "citacion" : "consulta_cita", fecha: caso.fecha, hora: "13:00", envio: caso.envio, ...(caso.acepto ? { acepto: true } : {}) }),
    ...(caso.otraFecha ? [evento(caso.atHace - 1, { accion: "propuesta_otra_fecha", fecha: caso.fecha, hora: "13:00" })] : []),
  ]);
  if (e3) throw new Error(e3.message);
  return { id, conv: conv.id as string };
}
const nuevos = async (conv: string) => ((await db.from("wa_mensajes").select("contenido, plantilla, wamid").eq("conversacion_id", conv).like("wamid", "simulado-%")).data ?? []) as { contenido: string; plantilla: string | null; wamid: string }[];

await limpiar();
try {
  const pasado = sumarDias(hoy, -2);
  let futura = sumarDias(hoy, 2);
  if (new Date(`${futura}T12:00:00Z`).getUTCDay() === 0) futura = sumarDias(futura, 1);
  const C = {
    callado: await crear({ fecha: futura, envio: "enviado", atHace: 24 }),
    escribio: await crear({ fecha: futura, envio: "enviado", atHace: 25, entranteHace: 23, texto: "Bueno", nuestro: "¿Me confirmas si puedes venir?" }),
    conversa: await crear({ fecha: futura, envio: "enviado", atHace: 25, entranteHace: 2 }),
    vencida: await crear({ fecha: pasado, envio: "enviado", atHace: 70, entranteHace: 60 }),
    borrador: await crear({ fecha: pasado, envio: "borrador", atHace: 300, entranteHace: 299, borrador: true }),
    otraFecha: await crear({ fecha: futura, envio: "enviado", atHace: 24, entranteHace: 22, otraFecha: true, texto: "Ese día no puedo" }),
    acepto: await crear({ fecha: futura, envio: "enviado", atHace: 24, entranteHace: 24.1, acepto: true }),
    aceptoSinSalir: await crear({ fecha: futura, envio: null, atHace: 3, entranteHace: 3.1, acepto: true }),
    quedo: await crear({ fecha: pasado, envio: "enviado", atHace: 70, entranteHace: 60, otraFecha: true, nuestro: "Buen viaje. Cuando regreses, escríbenos por aquí." }),
    noSigue: await crear({ fecha: futura, envio: "enviado", atHace: 30, entranteHace: 25, texto: "Ya no me interesa, gracias" }),
    pausado: await crear({ fecha: pasado, envio: "enviado", atHace: 70, entranteHace: 60, pausado: true }),
    limite: await crear({ fecha: pasado, envio: "enviado", atHace: 60, entranteHace: 300, anteriores: [{ hace: 84, fecha: pasado }, { hace: 120, fecha: sumarDias(pasado, -2) }, { hace: 150, fecha: sumarDias(pasado, -2) }] }),
  };
  const ids = Object.values(C).map((c) => c.id);

  console.log("\n── Lo que dice la ficha antes de que corra el cron");
  const { data: filas } = await db.from("procesos_contratacion").select("*").in("id", ids);
  const varios = await datosDeVarios(filas as Parameters<typeof datosDeVarios>[0], ahora);
  for (const [k, c] of Object.entries(C)) {
    const v = await enQueVaProceso(c.id, ahora);
    const r = resumirEnQueVa(varios.get(c.id)!.d);
    console.log(`  · ${k}: [${v?.deQuien}] ${v?.titulo} — ${v?.detalle}`);
    revisar(`${k}: ficha y resumen dicen lo mismo`, v?.titulo === r.titulo && v?.detalle === r.detalle && v?.deQuien === r.deQuien, r);
  }

  console.log("\n── El cron");
  const r = await ejecutarAgenda(ahora, { soloProcesos: ids });
  revisar("repitió 7 y 3 con otra fecha", r.propuestasRepetidas === 7 && r.propuestasNuevaFecha === 3, r);
  const prop = async (k: keyof typeof C) => ({ p: await propuestaPendiente(C[k].id), m: await nuevos(C[k].conv) });
  const sale = async (k: keyof typeof C, fecha: "misma" | "otra") => {
    const { p, m } = await prop(k);
    revisar(`${k}: sale un mensaje`, m.length === 1 && p?.envio === "enviado", { p, m });
    revisar(`${k}: ${fecha === "misma" ? "conserva la fecha" : "con otra fecha, de mañana en adelante"}`, fecha === "misma" ? p?.fecha === futura : !!p && p.fecha > hoy, p);
    return { p, m };
  };
  await sale("callado", "misma");
  await sale("escribio", "misma");
  await sale("vencida", "otra");
  await sale("borrador", "otra");
  const { data: b } = await db.from("wa_conversaciones").select("borrador_sugerido").eq("id", C.borrador.conv).single();
  revisar("borrador: se quita el de la fecha vieja", b?.borrador_sugerido === null, b);
  const otra = await sale("otraFecha", "otra");
  revisar("otraFecha: después de la que no podía", !!otra.p && otra.p.fecha > futura, otra.p);
  const ac = await sale("acepto", "misma");
  revisar("acepto: le llega la citación, no la pregunta", ac.p?.clave === "citacion" && ac.p.acepto && /confirmas que vienes|Te esperamos/.test(ac.m[0]?.contenido ?? ""), ac.m);
  await sale("aceptoSinSalir", "misma");
  for (const k of ["conversa", "quedo", "noSigue", "pausado", "limite"] as const) revisar(`${k}: no se le escribe`, (await nuevos(C[k].conv)).length === 0);

  console.log("\n── Otra vuelta enseguida no repite nada");
  const r2 = await ejecutarAgenda(new Date(ahora.getTime() + 15 * 60_000), { soloProcesos: ids });
  revisar("cero", !r2.propuestasRepetidas, r2);

  console.log("\n── Contesta a la fecha nueva");
  const si = await responderPropuestaConCitacion(C.vencida.id, "confirma", actor);
  revisar("dice que sí → le sale la citación", si.hecho === "aceptada" && si.citacion?.envio === "enviado", si);
  const si2 = await responderPropuestaConCitacion(C.vencida.id, "confirma", actor);
  const { data: p } = await db.from("procesos_contratacion").select("estado").eq("id", C.vencida.id).single();
  revisar("la confirma → «Citado»", si2.hecho === "confirmada" && p?.estado === "citado", { si2, p });
} finally {
  await limpiar();
}
console.log(`\n${ok} bien, ${fallos.length} mal`);
for (const f of fallos) console.log("✘", f);
process.exit(fallos.length ? 1 : 0);
