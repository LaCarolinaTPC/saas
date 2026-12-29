// Mejoras de la revisión del 28-dic-2026 contra la base de desarrollo:
//  1. registrar la prueba corrige el «No asistió» y no sale «te esperábamos hoy»;
//  2. la cédula corregida reabre lo que cerró el sistema y descarta lo consultado con la otra;
//  5. los borradores de reactivación no marcan el chat para una persona;
//  6. recordatorio de la tarde anterior.
// (La 3 y la 4 son reglas puras: motor.test.ts, datos-escritos.test.ts y a-quien-escribir.test.ts.)
//
// Solo en desarrollo: teléfonos inventados, WhatsApp simulado, sin consultas a Croma. Usa un domingo de
// noviembre para no tocar citas copiadas de producción. Borra todo al terminar.
//   npx tsx --conditions=react-server --env-file=.env.local scripts/seleccion-probar-revision-28-dic.mts
import { createAdminClient } from "@/lib/supabase/admin";
import { cambiarEstadoProceso, type ActorProceso } from "@/lib/contratacion/servidor";
import { avisarInasistencias, ejecutarAgenda } from "@/lib/seleccion/agenda-ejecutar";
import { leerAjustesAgenda } from "@/lib/seleccion/agenda-servidor";
import { enviarMensajeSeleccion } from "@/lib/seleccion/envio";
import { PREFILTRO_VACIO, type DatosPrefiltro } from "@/lib/seleccion/extraccion";
import { reabrirSiVuelve, registrarAspirante, seVuelveAConsultar } from "@/lib/seleccion/proceso-desde-chat";
import { registrarPrueba } from "@/lib/seleccion/profesor-servidor";
import type { MensajeSeleccion } from "@/lib/seleccion/mensajes";

if (process.env.GESTIVO_ENTORNO !== "desarrollo") throw new Error("Solo en desarrollo (WhatsApp simulado).");
const db = createAdminClient();
const actor: ActorProceso = { tipo: "usuario", userId: null, userEmail: "prueba-revision-28@gestivo.test" };
const SISTEMA = { tipo: "sistema" } as ActorProceso;
const PREFIJO = "7990028";
const TEL = "5730000228";
const DIA = "2026-11-08";
let ok = 0;
const fallos: string[] = [];
const revisar = (nombre: string, condicion: unknown, detalle?: unknown) => {
  if (condicion) ok++;
  else fallos.push(nombre);
  console.log(`  ${condicion ? "✔" : "✘"} ${nombre}${condicion || detalle === undefined ? "" : ` → ${JSON.stringify(detalle).slice(0, 400)}`}`);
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
  if (ids.length) {
    for (const t of ["seleccion_pruebas_manejo", "seleccion_citas", "verificaciones_externas", "procesos_contratacion_eventos"]) await db.from(t).delete().in("proceso_id", ids);
    await db.from("procesos_contratacion").delete().in("id", ids);
  }
  await db.from("candidates").delete().like("cedula", `${PREFIJO}%`);
}

let n = 0;
async function crear(estado: string): Promise<{ id: string; conv: string; cedula: string }> {
  n++;
  const cedula = `${PREFIJO}${n}`;
  const { data, error } = await db
    .from("procesos_contratacion")
    .insert({ fecha_creacion: DIA, nombre: `PRUEBA REVISION ${n}`, cedula, celular: `300002280${n}`, estado, origen: "whatsapp_agente", medio_postulacion: "whatsapp", reingreso: false, autorizacion_datos: "si", edad: 35, ciudad_residencia: "Soledad", licencia_categoria: "C2" })
    .select("id")
    .single();
  if (error) throw new Error(error.message);
  const { data: contacto, error: e1 } = await db.from("wa_contactos").insert({ telefono: `${TEL}0${n}` }).select("id").single();
  if (e1) throw new Error(e1.message);
  const { data: conv, error: e2 } = await db.from("wa_conversaciones").insert({ contacto_id: contacto.id, proceso_id: data.id, ultimo_entrante_at: `${DIA}T10:00:00-05:00`, ultimo_mensaje_at: `${DIA}T10:00:00-05:00` }).select("id").single();
  if (e2) throw new Error(e2.message);
  return { id: data.id as string, conv: conv.id as string, cedula };
}
const cita = async (proceso_id: string, extra: Record<string, unknown>) => {
  const { data, error } = await db.from("seleccion_citas").insert({ proceso_id, tipo: "prueba_manejo", fecha: DIA, hora: "13:00", ...extra }).select("id").single();
  if (error) throw new Error(error.message);
  return data.id as string;
};
const leer = async (id: string) => (await db.from("procesos_contratacion").select("*").eq("id", id).single()).data!;
const datos = (d: Partial<DatosPrefiltro>): DatosPrefiltro => ({ ...PREFILTRO_VACIO, busca_trabajo: true, autorizacion: "si", edad: 35, ciudad: "Soledad", ...d });

await limpiar();
try {
  console.log("\n── 1. Asistencia");
  const vino = await crear("citado");
  const cVino = await cita(vino.id, { estado: "no_asistio", inasistencia_at: `${DIA}T13:30:00-05:00` });
  const falto = await crear("citado");
  const cFalto = await cita(falto.id, { estado: "no_asistio", inasistencia_at: `${DIA}T13:30:00-05:00` });
  const p = await registrarPrueba(vino.id, { resultado: "aprobo", fecha: DIA }, actor);
  revisar("se registra la prueba", p.ok, p);
  const { data: c1 } = await db.from("seleccion_citas").select("estado, llego_at").eq("id", cVino).single();
  revisar("la cita que estaba en «No asistió» queda «Llegó»", c1?.estado === "asistio" && c1.llego_at, c1);
  const { data: pm } = await db.from("seleccion_pruebas_manejo").select("cita_id").eq("proceso_id", vino.id).single();
  revisar("la prueba queda unida a su cita", pm?.cita_id === cVino, pm);
  // Aunque alguien la volviera a dejar en «No asistió», con la prueba registrada no se le escribe.
  await db.from("seleccion_citas").update({ estado: "no_asistio" }).eq("id", cVino);
  const a = await leerAjustesAgenda();
  await avisarInasistencias(new Date(`${DIA}T19:00:00-05:00`), DIA, a, "20:00");
  const avisos = async (conv: string) => (await db.from("wa_mensajes").select("contenido").eq("conversacion_id", conv).eq("direccion", "saliente")).data ?? [];
  revisar("a quien presentó la prueba no le sale «te esperábamos hoy»", (await avisos(vino.conv)).length === 0, await avisos(vino.conv));
  const { data: c2 } = await db.from("seleccion_citas").select("aviso_inasistencia_at").eq("id", cFalto).single();
  revisar("a quien sí faltó se le atiende el aviso", c2?.aviso_inasistencia_at, c2);

  console.log("\n── 2. Cédula corregida");
  const mal = await crear("pendiente");
  await db.from("procesos_contratacion").update({ licencia_runt: { cedula: mal.cedula, nombre: "OTRA PERSONA" }, simit: { total: 5_000_000 }, simit_valor: 5_000_000 }).eq("id", mal.id);
  await db.from("verificaciones_externas").insert({ proceso_id: mal.id, fuente: "policia", proveedor: "simulado", cedula: mal.cedula, estado: "hallazgo" });
  await cambiarEstadoProceso(mal.id, "cierre", { actor: SISTEMA, causa: "Multas en el SIMIT por encima del tope", detalle: { motivo: "prueba" } }).catch((e) => console.log("   ", e.message));
  const cerrado = await leer(mal.id);
  revisar("queda cerrado por el sistema", cerrado.estado === "cierre", cerrado.causa_no_contrato);
  revisar("la misma cédula no lo reabre", (await reabrirSiVuelve(cerrado as never, datos({ cedula: mal.cedula }))) !== "reabierto");
  revisar("el asistente sabe que se va a consultar", await seVuelveAConsultar(mal.id));
  const nueva = `${PREFIJO}9`;
  revisar("con otra cédula se reabre", (await reabrirSiVuelve(cerrado as never, datos({ cedula: nueva }))) === "reabierto");
  await registrarAspirante({ datos: datos({ cedula: nueva }), procesoEnlazado: (await leer(mal.id)) as never, celular: null, autorizacionAt: null, autorizacionMensajeId: null, origen: "whatsapp_agente", sinCroma: true });
  const fin = await leer(mal.id);
  revisar("pasa a la cédula nueva, sin el RUNT ni las multas de la otra", fin.cedula === nueva && !fin.licencia_runt && !Number(fin.simit_valor), { c: fin.cedula, s: fin.simit_valor });
  const { data: v } = await db.from("verificaciones_externas").select("estado").eq("proceso_id", mal.id);
  revisar("los antecedentes de la otra cédula ya no cuentan", v?.length === 1 && v[0].estado === "reiniciada", v);
  const adelante = await crear("citado");
  await registrarAspirante({ datos: datos({ cedula: `${PREFIJO}8` }), procesoEnlazado: (await leer(adelante.id)) as never, celular: null, autorizacionAt: null, autorizacionMensajeId: null, origen: "whatsapp_agente", sinCroma: true });
  const { data: h } = await db.from("wa_conversaciones").select("requiere_humano").eq("id", adelante.conv).single();
  revisar("ya citado: no se cambia sola y queda para una persona", (await leer(adelante.id)).cedula === adelante.cedula && h?.requiere_humano === true, h);

  console.log("\n── 5. Borradores de reactivación");
  const callado = await crear("pendiente");
  const m = { clave: "reactivacion_2", texto: "Hola, {nombre}. Todavía tenemos vacantes.", modo: "revisar", variables: ["nombre"], plantilla_nombre: null, plantilla_variables: [], plantilla_estado: null } as unknown as MensajeSeleccion;
  const e = await enviarMensajeSeleccion({ conversacionId: callado.conv, telefono: `${TEL}99`, ultimoEntranteAt: null, mensaje: m, valores: { nombre: "Ana" }, marcarHumano: false });
  const { data: b } = await db.from("wa_conversaciones").select("borrador_sugerido, requiere_humano").eq("id", callado.conv).single();
  revisar("queda el borrador y el chat no entra en «Requieren humano»", e === "borrador" && b?.borrador_sugerido && !b.requiere_humano, b);

  console.log("\n── 6. La víspera");
  const { error: sinColumna } = await db.from("seleccion_citas").select("recordatorio_vispera_at").limit(1);
  const { data: conMensaje } = await db.from("seleccion_mensajes").select("clave").eq("clave", "recordatorio_cita_vispera").maybeSingle();
  if (sinColumna || !conMensaje) console.log("  – sin la migración 20261228221747 en esta base: no se prueba (y el cron no falla)");
  const vis = await crear("citado");
  await cita(vis.id, { fecha: "2026-11-09", estado: "confirmada", created_at: `${DIA}T08:00:00-05:00` });
  // Escribió hace poco: sale como texto aunque Meta no haya aprobado la plantilla.
  await db.from("wa_conversaciones").update({ ultimo_entrante_at: `${DIA}T17:00:00-05:00` }).eq("id", vis.conv);
  const antes = await ejecutarAgenda(new Date(`${DIA}T17:45:00-05:00`), { soloProcesos: [vis.id] });
  revisar("antes de la hora no sale", !antes.recordatoriosVispera, antes);
  const r = await ejecutarAgenda(new Date(`${DIA}T18:05:00-05:00`), { soloProcesos: [vis.id] });
  if (!sinColumna && conMensaje) {
    const t = await avisos(vis.conv);
    // La ventana de 24 h se mide con la hora real; en una fecha pasada queda para la plantilla.
    revisar("a la hora sale, o espera la plantilla de Meta", r.recordatoriosVispera === 1 ? /mañana/.test(t[0]?.contenido ?? "") : t.length === 0, { r, t });
  } else revisar("sin la migración, el cron sigue normal", !r.omitida && !r.recordatoriosVispera, r);
} finally {
  await limpiar();
}
console.log(`\n${ok} bien, ${fallos.length} mal`);
for (const f of fallos) console.log("✘", f);
process.exit(fallos.length ? 1 : 0);
