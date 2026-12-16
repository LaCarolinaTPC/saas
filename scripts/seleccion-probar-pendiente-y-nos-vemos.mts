// Dos casos de soporte del 16-dic-2026:
//  · una persona devolvía el proceso a «Pendiente» y Gestivo lo pasaba otra vez a «Antecedentes»;
//  · «Mañana nos vemos», después de un saludo, no confirmaba la cita y el aspirante quedaba sin cita.
//
// Candidatos del chat de prueba (cédulas 99900134NN): no sale WhatsApp ni se usa la IA. Borra todo al terminar.
//   npx tsx --env-file=.env.local --tsconfig tsconfig.json scripts/seleccion-probar-pendiente-y-nos-vemos.mts
import { createAdminClient } from "@/lib/supabase/admin";
import { ACTOR_SISTEMA, cambiarEstadoProceso, type ActorProceso } from "@/lib/contratacion/servidor";
import { faltaParaCitar, reevaluarPreseleccion } from "@/lib/seleccion/servidor";
import { FALTA_PENDIENTE_A_MANO } from "@/lib/seleccion/fases";
import { guardarRequisitos } from "@/lib/seleccion/inscripcion-servidor";
import { simularCromaProceso } from "@/lib/verificacion/servidor";
import { recogerMensajesPrueba } from "@/lib/seleccion/mensajes-prueba";
import { citasDeProceso, propuestaPendiente, proponerCita } from "@/lib/seleccion/agenda-servidor";
import { procesarRespuestaCita } from "@/lib/seleccion/agenda-ejecutar";
import { fechaBogota } from "@/lib/tesoreria/recobros";

if (process.env.GESTIVO_ENTORNO !== "desarrollo") throw new Error("Solo en desarrollo.");
const db = createAdminClient();
const actor: ActorProceso = { tipo: "usuario", userId: null, userEmail: "prueba-pendiente@gestivo.test" };
const PREFIJO = "99900134";
const TELEFONO = "573000000134";

let ok = 0;
const fallos: string[] = [];
const revisar = (nombre: string, condicion: unknown, detalle?: unknown) => {
  if (condicion) ok++;
  else fallos.push(nombre);
  console.log(`  ${condicion ? "✔" : "✘"} ${nombre}${condicion || detalle === undefined ? "" : ` → ${JSON.stringify(detalle).slice(0, 600)}`}`);
};
const titulo = (t: string) => console.log(`\n── ${t}`);

async function limpiar() {
  const { data: contactos } = await db.from("wa_contactos").select("id").like("telefono", `${TELEFONO}%`);
  const cids = (contactos ?? []).map((c) => c.id as string);
  if (cids.length) {
    const { data: convs } = await db.from("wa_conversaciones").select("id").in("contacto_id", cids);
    const ids = (convs ?? []).map((c) => c.id as string);
    if (ids.length) {
      await db.from("wa_mensajes").delete().in("conversacion_id", ids);
      await db.from("wa_conversaciones").delete().in("id", ids);
    }
    await db.from("wa_contactos").delete().in("id", cids);
  }
  const { data } = await db.from("procesos_contratacion").select("id").like("cedula", `${PREFIJO}%`);
  const ids = (data ?? []).map((p) => p.id as string);
  if (!ids.length) return;
  for (const t of ["seleccion_citas", "verificaciones_externas", "procesos_contratacion_eventos"]) await db.from(t).delete().in("proceso_id", ids);
  await db.from("procesos_contratacion").delete().in("id", ids);
}

const hoy = fechaBogota(new Date().toISOString());
const sumar = (d: number) => new Date(Date.parse(`${hoy}T00:00:00Z`) + d * 86_400_000).toISOString().slice(0, 10);
let n = 0;
async function crear(): Promise<string> {
  n++;
  const nombre = `PRUEBA PENDIENTE ${String(n).padStart(2, "0")}`;
  const { data, error } = await db
    .from("procesos_contratacion")
    .insert({
      fecha_creacion: hoy, nombre, cedula: `${PREFIJO}${String(n).padStart(2, "0")}`, estado: "pendiente", celular: "3000000134", origen: "chat_prueba",
      medio_postulacion: "whatsapp", autorizacion_datos: "si", edad: 35, ciudad_residencia: "Soledad", experiencia_meses: 24, licencia_categoria: "C2",
      hoja_vida_recibida_at: new Date().toISOString(), cedula_fecha_expedicion: "2010-01-01",
    })
    .select("id")
    .single();
  if (error) throw new Error(`crear: ${error.message}`);
  await recogerMensajesPrueba(() => simularCromaProceso(data.id as string, { licencia: "C2", nombre, simit: 0 }, ACTOR_SISTEMA));
  return data.id as string;
}
const estado = async (id: string) => (await db.from("procesos_contratacion").select("estado").eq("id", id).single()).data?.estado as string;

/** Un chat del proceso con lo que se escribieron; devuelve cómo añadir un mensaje del aspirante y procesarlo. */
async function chat(procesoId: string) {
  const { data: c, error } = await db.from("wa_contactos").insert({ telefono: `${TELEFONO}${n}`, nombre: "Prueba" }).select("id").single();
  if (error) throw new Error(`contacto: ${error.message}`);
  const { data: conv, error: e2 } = await db
    .from("wa_conversaciones")
    .insert({ contacto_id: c.id, proceso_id: procesoId, estado: "abierta", agente_pausado: true, agente_motivo_pausa: "manual", ultimo_entrante_at: new Date().toISOString() })
    .select("id")
    .single();
  if (e2) throw new Error(`conversación: ${e2.message}`);
  let t = Date.now() - 3_600_000;
  const escribir = async (direccion: "entrante" | "saliente", contenido: string) => {
    t += 10_000;
    const { data, error: e3 } = await db
      .from("wa_mensajes")
      .insert({ conversacion_id: conv.id, direccion, contenido, estado: direccion === "saliente" ? "read" : null, timestamp: new Date(t).toISOString() })
      .select("id")
      .single();
    if (e3) throw new Error(`mensaje: ${e3.message}`);
    return data.id as string;
  };
  return {
    sale: (texto: string) => escribir("saliente", texto),
    llega: async (texto: string) => {
      const id = await escribir("entrante", texto);
      return (await recogerMensajesPrueba(() => procesarRespuestaCita(conv.id as string, id))).resultado;
    },
  };
}

await limpiar();
try {
  titulo("1. «Pendiente» puesto a mano se respeta");
  const p1 = await crear();
  revisar("con los 4 requisitos en verde pasa solo a «Antecedentes»", (await estado(p1)) === "antecedentes", await estado(p1));
  await cambiarEstadoProceso(p1, "pendiente", { actor });
  for (let i = 0; i < 3; i++) await reevaluarPreseleccion(p1);
  revisar("una persona lo devuelve a «Pendiente» y ahí se queda", (await estado(p1)) === "pendiente", await estado(p1));
  const f1 = await faltaParaCitar(p1);
  revisar("la ficha dice por qué no avanza", f1.includes(FALTA_PENDIENTE_A_MANO), f1);
  await cambiarEstadoProceso(p1, "antecedentes", { actor });
  await reevaluarPreseleccion(p1);
  revisar("cuando lo pasa a «Antecedentes», sigue", (await estado(p1)) === "antecedentes" && !(await faltaParaCitar(p1)).includes(FALTA_PENDIENTE_A_MANO));

  titulo("2. Lo que debe seguir avanzando solo");
  await cambiarEstadoProceso(p1, "pendiente", { actor });
  const g = await guardarRequisitos(p1, { fechaNacimiento: null, edad: 35, ciudad: "Soledad", traslado: null, experienciaMeses: 24, hojaVida: true }, actor);
  revisar("«Inscribir a mano» › Requisitos lo hace seguir", g.ok && (await estado(p1)) === "antecedentes", g);
  await cambiarEstadoProceso(p1, "cierre", { actor, causa: "Desistimiento" });
  await cambiarEstadoProceso(p1, "pendiente", { actor });
  await reevaluarPreseleccion(p1);
  revisar("reabierto desde «Cierre», sigue solo", (await estado(p1)) === "antecedentes", await estado(p1));

  titulo("3. «Mañana nos vemos» después de un saludo guarda la cita");
  const casos: [string, number, boolean][] = [["Mañana nos vems", 1, true], ["Mañana nos vemos", 4, false], ["Nos vemos en otro momento", 1, false]];
  for (const [texto, dias, confirma] of casos) {
    const p = await crear();
    await db.from("procesos_contratacion_eventos").delete().eq("proceso_id", p).eq("tipo", "cita");
    const dia = { fecha: sumar(dias), hora: "13:00" };
    const { resultado: prop } = await recogerMensajesPrueba(() => proponerCita(p, dia, actor, { automatica: false }));
    revisar(`se le pregunta por el ${dia.fecha}`, prop.ok, prop);
    const c = await chat(p);
    await c.sale(prop.texto ?? "");
    const r1 = await c.llega("Claro que si");
    const aceptada = await propuestaPendiente(p);
    revisar("«Claro que si»: sale la citación y la cita todavía no se guarda", r1.atendida && aceptada?.acepto === true && !(await citasDeProceso(p)).length, { r1, aceptada });
    await c.sale("¡A ti! Que tengas un excelente día.");
    const r2 = await c.llega(texto);
    const citas = await citasDeProceso(p);
    if (confirma) revisar(`«${texto}»: la cita queda guardada y confirmada`, r2.respuesta === "confirma" && citas[0]?.estado === "confirmada" && citas[0]?.fecha === dia.fecha && (await estado(p)) === "citado", { r2, citas });
    else revisar(`«${texto}» con la cita a ${dias} día(s): no la confirma`, r2.respuesta === null && !citas.length && (await estado(p)) === "antecedentes", { r2, citas });
  }
} finally {
  await limpiar();
}
console.log(`\n${ok} OK · ${fallos.length} fallos`);
if (fallos.length) process.exitCode = 1;
