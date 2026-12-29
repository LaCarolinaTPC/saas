// Puntos 10, 11, 13 y 15 de la revisión del 28-dic-2026 contra la base de desarrollo:
//  10. el RUNT no muestra la licencia y la persona insiste: no se cierra solo, y si ya se cerró, se reabre;
//  11. vive lejos: se le pregunta qué día llega, su respuesta propone la cita y el que calla pasa a «Por llamar»;
//  13. cerrar en exámenes por «Le queda lejos» queda como desistimiento con esa causa;
//  15 y 16: con pruebas unitarias (reintentos.test.ts) y en las otras baterías.
//
// Solo en desarrollo: teléfonos y cédulas inventados, WhatsApp simulado, sin IA ni Croma. Borra todo al terminar.
// El mensaje «pregunta_llegada» se simula si la migración 20261229000513 no está aplicada.
//   GESTIVO_SIN_ENVIOS_REALES=1 npx tsx --conditions=react-server --env-file=.env.local --tsconfig tsconfig.json scripts/seleccion-probar-puntos-10-a-16.mts
import { ESPERAR_FUENTES, fijarAjustes } from "./_ajustes-de-prueba.mjs";
import { createAdminClient } from "@/lib/supabase/admin";
import { cambiarEstadoProceso, registrarEvento, ACTOR_SISTEMA, type ActorProceso } from "@/lib/contratacion/servidor";
import { CAUSAS_PRESELECCION } from "@/lib/contratacion/constants";
import { citarAutomaticamente, esperandoLlegada, procesarLlegada, propuestaPendiente } from "@/lib/seleccion/agenda-servidor";
import { cerrarNoPreseleccionados, leerMensaje, licenciaVerificadaDeConversacion } from "@/lib/seleccion/servidor";
import { insistioEnLicencia, revisarSiInsisteEnChat } from "@/lib/seleccion/insiste-licencia-servidor";
import { leerPendientesDeGh } from "@/lib/seleccion/detenidos-servidor";
import { enQueVaProceso } from "@/lib/seleccion/en-que-va-servidor";
import { llamadaDeProceso } from "@/lib/seleccion/por-llamar-servidor";
import { simularCromaProceso } from "@/lib/verificacion/servidor";
import { fechaBogota } from "@/lib/tesoreria/recobros";
import { sumarDias } from "@/lib/tesoreria/calendario-pago";

if (process.env.GESTIVO_ENTORNO !== "desarrollo") throw new Error("Solo en desarrollo (WhatsApp simulado).");
process.env.CROMA_API_KEY = "clave-de-prueba";
fijarAjustes({ ...ESPERAR_FUENTES, cita_automatica: true, croma_pausado: false, ant_licencia_accion: "descarta" });
const db = createAdminClient();
const actor: ActorProceso = { tipo: "usuario", userId: null, userEmail: "prueba-puntos@gestivo.test" };
const PREFIJO = "7990031";
const TEL = "5730000331";
const hoy = fechaBogota(new Date().toISOString());
let ok = 0;
const fallos: string[] = [];
const revisar = (nombre: string, condicion: unknown, detalle?: unknown) => {
  if (condicion) ok++;
  else fallos.push(nombre);
  console.log(`  ${condicion ? "✔" : "✘"} ${nombre}${condicion || detalle === undefined ? "" : ` → ${JSON.stringify(detalle)?.slice(0, 500)}`}`);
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
    for (const t of ["seleccion_examenes", "seleccion_citas", "verificaciones_externas", "procesos_contratacion_eventos"]) await db.from(t).delete().in("proceso_id", ids);
    await db.from("procesos_contratacion").delete().in("id", ids);
  }
}
let n = 0;
async function crear(extra: Record<string, unknown> = {}): Promise<{ id: string; conv: string }> {
  n++;
  const { data, error } = await db
    .from("procesos_contratacion")
    .insert({
      fecha_creacion: hoy, nombre: `PRUEBA PUNTOS ${n}`, cedula: `${PREFIJO}${n}`, celular: `300003310${n}`, estado: "pendiente", origen: "whatsapp_agente", medio_postulacion: "whatsapp",
      reingreso: false, autorizacion_datos: "si", edad: 35, ciudad_residencia: "Soledad", experiencia_meses: 24, licencia_categoria: "C2",
      hoja_vida_recibida_at: new Date().toISOString(), cedula_fecha_expedicion: "2010-01-01", ...extra,
    })
    .select("id")
    .single();
  if (error) throw new Error(error.message);
  const { data: contacto, error: e1 } = await db.from("wa_contactos").insert({ telefono: `${TEL}0${n}` }).select("id").single();
  if (e1) throw new Error(e1.message);
  const hace = new Date(Date.now() - 2 * 3_600_000).toISOString();
  const { data: conv, error: e2 } = await db.from("wa_conversaciones").insert({ contacto_id: contacto.id, proceso_id: data.id, ultimo_entrante_at: hace, ultimo_mensaje_at: hace }).select("id").single();
  if (e2) throw new Error(e2.message);
  return { id: data.id as string, conv: conv.id as string };
}
const escribe = async (conversacion_id: string, contenido: string, at = new Date()) => {
  const { data, error } = await db.from("wa_mensajes").insert({ conversacion_id, direccion: "entrante", contenido, timestamp: at.toISOString() }).select("id").single();
  if (error) throw new Error(error.message);
  return data.id as string;
};
const salientes = async (conv: string) => ((await db.from("wa_mensajes").select("contenido").eq("conversacion_id", conv).eq("direccion", "saliente").order("timestamp", { ascending: false })).data ?? []).map((m) => String(m.contenido));
const estado = async (id: string) => (await db.from("procesos_contratacion").select("estado").eq("id", id).single()).data?.estado as string;

/** El RUNT dijo que no tiene licencia hace dos horas. */
async function sinLicencia() {
  const p = await crear({
    requisito_incumplido: CAUSAS_PRESELECCION.licencia,
    licencia_runt: { registrado: true, tieneLicencia: false, categorias: [], restricciones: [], cedula: `${PREFIJO}${n + 1}`, nombre: null },
    preseleccion: { global: "no_cumple", incumplido: "licencia", edad: { color: "verde", motivo: "" }, residencia: { color: "verde", motivo: "" }, simit: { color: "verde", motivo: "" }, licencia: { color: "rojo", motivo: "No tiene licencia de conducción en el RUNT." } },
  });
  await registrarEvento(p.id, { tipo: "preseleccion", detalle: { global: "no_cumple", incumplido: "licencia" } }, ACTOR_SISTEMA);
  await db.from("procesos_contratacion_eventos").update({ created_at: new Date(Date.now() - 2 * 3_600_000).toISOString() }).eq("proceso_id", p.id);
  return p;
}
const enUnaHora = () => new Date(Date.now() + 3_600_000);

await limpiar();
try {
  console.log("── 10. Insiste en que tiene la licencia");
  const a = await sinLicencia();
  await escribe(a.conv, "Ok, gracias");
  const b = await sinLicencia();
  await escribe(b.conv, "Claro que la tengo, la renové hace poco");
  revisar("el asistente todavía no sabe que insiste", !(await licenciaVerificadaDeConversacion(b.conv))?.insiste);
  await cerrarNoPreseleccionados(enUnaHora(), [a.id, b.id]);
  revisar("quien no insiste se cierra solo, como siempre", (await estado(a.id)) === "cierre");
  revisar("quien insiste no se cierra", (await estado(b.id)) === "pendiente" && (await insistioEnLicencia(b.id)));
  revisar("el asistente lo sabe", (await licenciaVerificadaDeConversacion(b.conv))?.insiste === true);
  revisar("«En qué va» se lo pide a Gestión Humana", /Dice que sí tiene la licencia/.test((await enQueVaProceso(b.id))?.titulo ?? ""), await enQueVaProceso(b.id));
  revisar("sale en el recordatorio diario", (await leerPendientesDeGh(new Date(Date.now() + 3 * 86_400_000))).some((x) => x.id === b.id));
  revisar("y el chat queda para una persona", (await db.from("wa_conversaciones").select("requiere_humano").eq("id", b.conv).single()).data?.requiere_humano === true);
  revisar("cerrado solo y vuelve insistiendo: se reabre", (await revisarSiInsisteEnChat(a.conv, "Pero si mi licencia está vigente")) && (await estado(a.id)) === "pendiente");
  const c = await sinLicencia();
  await cambiarEstadoProceso(c.id, "cierre", { actor, causa: CAUSAS_PRESELECCION.licencia });
  revisar("cerrado por una persona: no se toca", !(await revisarSiInsisteEnChat(c.conv, "Claro que la tengo")) && (await estado(c.id)) === "cierre");
  const d = await sinLicencia();
  fijarAjustes({ licencia_insiste_revision: false });
  await escribe(d.conv, "Claro que la tengo");
  await cerrarNoPreseleccionados(enUnaHora(), [d.id]);
  // Sin la migración el ajuste no existe en la base y no se puede apagar.
  const hayAjuste = !!(await db.from("seleccion_ajustes").select("clave").eq("clave", "licencia_insiste_revision").maybeSingle()).data;
  if (hayAjuste) revisar("con el ajuste en «no», se cierra como los demás", (await estado(d.id)) === "cierre");

  console.log("\n── 11. Vive lejos");
  const mensaje = await leerMensaje("pregunta_llegada").catch(() => null);
  const lejos = async () => {
    const p = await crear({ ciudad_residencia: "Bogotá", dispuesto_traslado: true });
    // Los antecedentes, ya respondidos y limpios (sin consultar nada).
    const nombre = `PRUEBA PUNTOS ${n}`;
    const fila = (fuente: string, resultado: Record<string, unknown>) => ({ proceso_id: p.id, cedula: `${PREFIJO}${n}`, proveedor: "manual", fuente, estado: "ok", resultado: { manual: true, ...resultado }, consultado_por: "prueba" });
    await db.from("verificaciones_externas").insert([fila("policia", { has_records: false }), fila("procuraduria", { found: true, full_name: nombre, has_records: false }), fila("contraloria", { is_fiscal_responsible: false }), fila("rnmc", { found: true, full_name: nombre, has_pending_measures: false })]);
    await simularCromaProceso(p.id, { licencia: "C2", nombre: `PRUEBA PUNTOS ${n}`, simit: 0 }, actor);
    await db.from("procesos_contratacion").update({ estado: "antecedentes" }).eq("id", p.id);
    return p;
  };
  const e = await lejos();
  if (!(await db.from("procesos_contratacion_eventos").select("id").eq("proceso_id", e.id).eq("detalle->>accion", "pregunta_llegada").limit(1)).data?.length) await citarAutomaticamente(e.id);
  if (!mensaje) {
    revisar("sin la migración: se le propone la cita como antes", (await propuestaPendiente(e.id)) !== null, await salientes(e.conv));
    console.log("  (el resto de este punto necesita la migración 20261229000513)");
  } else {
    revisar("se le pregunta qué día llega, sin proponer cita", /qué día estarías/.test((await salientes(e.conv))[0] ?? "") && (await propuestaPendiente(e.id)) === null, await salientes(e.conv));
    revisar("el asistente sabe que falta esa respuesta", (await esperandoLlegada(e.conv)) === e.id);
    revisar("una sola vez", (await citarAutomaticamente(e.id), (await salientes(e.conv)).length === 1), await salientes(e.conv));
    revisar("lo que no es una fecha lo conversa el asistente", !(await procesarLlegada(e.conv, await escribe(e.conv, "¿Pagan el pasaje?"))).atendida);
    const llega = sumarDias(hoy, 12);
    const dia = `el ${Number(llega.slice(8))} de ${["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"][Number(llega.slice(5, 7)) - 1]}`;
    const r = await procesarLlegada(e.conv, await escribe(e.conv, `Llego ${dia}`));
    const prop = await propuestaPendiente(e.id);
    revisar("dice el día y se le propone la cita desde esa fecha", r.atendida && !!prop && prop.fecha >= llega, { r, prop, llega, s: (await salientes(e.conv))[0] });
    revisar("ya no falta esa respuesta", (await esperandoLlegada(e.conv)) === null);
    const f = await lejos();
    if (!(await salientes(f.conv)).length) await citarAutomaticamente(f.id);
    const viejo = new Date(Date.now() - 20 * 86_400_000).toISOString();
    await db.from("procesos_contratacion_eventos").update({ created_at: viejo }).eq("proceso_id", f.id).eq("detalle->>accion", "pregunta_llegada");
    await citarAutomaticamente(f.id);
    revisar("sin respuesta a los días del ajuste, se le pregunta otra vez", (await salientes(f.conv)).length === 2, await salientes(f.conv));
    await db.from("procesos_contratacion_eventos").update({ created_at: viejo }).eq("proceso_id", f.id).eq("detalle->>accion", "pregunta_llegada");
    await citarAutomaticamente(f.id);
    revisar("y después pasa a «Por llamar»", (await llamadaDeProceso(f.id))?.motivo === "llegada" && (await salientes(f.conv)).length === 2, await llamadaDeProceso(f.id));
  }

  console.log("\n── 13. La causa del cierre");
  const g = await crear({ estado: "en_examenes", fecha_examenes: hoy });
  await cambiarEstadoProceso(g.id, "cierre", { actor, causa: "Le queda lejos" });
  const { data: ex } = await db.from("seleccion_examenes").select("resultado, causa").eq("proceso_id", g.id).maybeSingle();
  revisar("en exámenes queda «desistió» con esa causa", ex?.resultado === "desistio" && ex.causa === "Le queda lejos", ex);
} finally {
  await limpiar();
}
console.log(`\n${ok} bien, ${fallos.length} mal`);
if (fallos.length) process.exit(1);
