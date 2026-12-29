// El reingreso se aprueba al citar (7-dic-2026): quien trabajó antes en la empresa no se cita
// solo, pero con los antecedentes limpios (también los revisados a mano) una persona lo aprueba
// en «Citar» y el proceso sigue igual que los demás, hasta guardar la cita.
//
// Candidatos del chat de prueba (cédulas 99900133NN): no sale WhatsApp ni se usa la IA. Borra todo al terminar.
//   npx tsx --env-file=.env.local --tsconfig tsconfig.json scripts/seleccion-probar-reingreso-al-citar.mts
import { ESPERAR_FUENTES, fijarAjustes } from "./_ajustes-de-prueba.mjs";
import { createAdminClient } from "@/lib/supabase/admin";
import { ACTOR_SISTEMA, type ActorProceso } from "@/lib/contratacion/servidor";
import { revisarFuenteManual } from "@/lib/contratacion/revision-manual";
import { aprobarReingresoAlCitar, faltaParaCitar, reingresoAprobado } from "@/lib/seleccion/servidor";
import { soloFaltaReingreso } from "@/lib/seleccion/fases";
import { reingresoPorAprobar } from "@/lib/seleccion/vinculo-servidor";
import { vistaInscripcion } from "@/lib/seleccion/inscripcion-servidor";
import { simularCromaProceso } from "@/lib/verificacion/servidor";
import { recogerMensajesPrueba } from "@/lib/seleccion/mensajes-prueba";
import { citaPropuesta, citaVigenteDeProceso, citarProceso, proponerCita, propuestaPendiente, responderPropuestaConCitacion } from "@/lib/seleccion/agenda-servidor";
import { fechaBogota } from "@/lib/tesoreria/recobros";

if (process.env.GESTIVO_ENTORNO !== "desarrollo") throw new Error("Solo en desarrollo.");
fijarAjustes(ESPERAR_FUENTES);
const db = createAdminClient();
const actor: ActorProceso = { tipo: "usuario", userId: null, userEmail: "prueba-reingreso@gestivo.test" };
const PREFIJO = "99900133";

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
/** Con todo limpio en Croma (simulado), menos el RNMC, que no respondió. */
async function crear(reingreso: boolean): Promise<string> {
  n++;
  const nombre = `PRUEBA REINGRESO ${String(n).padStart(2, "0")}`;
  const { data, error } = await db
    .from("procesos_contratacion")
    .insert({
      fecha_creacion: hoy,
      nombre,
      cedula: `${PREFIJO}${String(n).padStart(2, "0")}`,
      estado: "pendiente",
      celular: "3000000133",
      origen: "chat_prueba",
      medio_postulacion: "whatsapp",
      reingreso,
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
  const id = data.id as string;
  await simularCromaProceso(id, { licencia: "C2", nombre, simit: 0 }, actor);
  // La simulación deja todo limpio y puede haber preguntado ya: se vuelve al momento en que faltaba el RNMC.
  await db.from("verificaciones_externas").update({ estado: "error", resultado: null, error: "Croma no respondió (prueba)" }).eq("proceso_id", id).eq("fuente", "rnmc");
  await db.from("procesos_contratacion_eventos").delete().eq("proceso_id", id);
  return id;
}
const estado = async (id: string) => ((await db.from("procesos_contratacion").select("estado").eq("id", id).single()).data?.estado ?? null) as string | null;
const esperar = (ms: number) => new Promise((r) => setTimeout(r, ms));
const sinNovedad = (id: string) => revisarFuenteManual(id, "rnmc", { hallazgo: false, nota: "Sin novedad (prueba)" }, actor);

await limpiar();
try {
  const dia = await citaPropuesta(new Date(), true);

  titulo("1. Reingreso con el RNMC sin responder: falta más que el reingreso");
  const p1 = await crear(true);
  const f0 = await faltaParaCitar(p1);
  revisar("queda en «Antecedentes» y faltan el reingreso y los antecedentes", (await estado(p1)) === "antecedentes" && f0.length === 2 && !soloFaltaReingreso(f0), { estado: await estado(p1), f0 });
  await aprobarReingresoAlCitar(p1, actor);
  revisar("con algo más pendiente no se registra la aprobación", !(await reingresoAprobado(p1)));

  titulo("2. «Lo revisé a mano: sin novedad»: solo falta aprobar el reingreso");
  const { resultado: rev, mensajes: m1 } = await recogerMensajesPrueba(() => sinNovedad(p1));
  await esperar(1500);
  const f1 = await faltaParaCitar(p1);
  revisar("la revisión queda guardada", rev.ok, rev);
  revisar("solo falta el reingreso", soloFaltaReingreso(f1), f1);
  revisar("Gestivo no le pregunta solo", m1.length === 0 && (await propuestaPendiente(p1)) === null, m1);
  revisar("la ventana tiene qué mostrar para decidir", Boolean(await reingresoPorAprobar(p1, f1)));
  const v = await vistaInscripcion(p1);
  revisar("«Inscribir a mano» lo deja en el paso de la cita", v?.paso === "cita", v?.paso);
  const sin = await proponerCita(p1, dia, actor, { automatica: false });
  revisar("sin aprobarlo no se le pregunta", !sin.ok && /reingreso/.test(sin.error ?? ""), sin);

  titulo("3. Aprobar y preguntar: sigue como los demás hasta guardar la cita");
  await aprobarReingresoAlCitar(p1, actor);
  const { resultado: r3, mensajes: m3 } = await recogerMensajesPrueba(() => proponerCita(p1, dia, actor, { automatica: false }));
  revisar("queda aprobado y ya no falta nada", (await reingresoAprobado(p1)) && (await faltaParaCitar(p1)).length === 0);
  revisar("sale una sola pregunta", r3.ok && r3.preguntada === true && m3.length === 1, { r3, m3 });
  const a = await responderPropuestaConCitacion(p1, "confirma", ACTOR_SISTEMA);
  revisar("«Sí, puedo»: sale la citación", a.hecho === "aceptada", a);
  const b = await responderPropuestaConCitacion(p1, "confirma", ACTOR_SISTEMA);
  const c = await citaVigenteDeProceso(p1);
  revisar("«Sí, voy»: la cita queda confirmada y pasa a «Citado»", b.hecho === "confirmada" && c?.estado === "confirmada" && (await estado(p1)) === "citado", { b, c });

  titulo("4. Aprobar y citar de una vez (ya acordaron la fecha)");
  const p2 = await crear(true);
  await sinNovedad(p2);
  await aprobarReingresoAlCitar(p2, actor);
  const r4 = await citarProceso(p2, dia, actor);
  revisar("guarda la cita y pasa a «Citado»", r4.ok && (await estado(p2)) === "citado", r4);

  titulo("5. Quien no es reingreso: como antes");
  const p3 = await crear(false);
  revisar("con el RNMC sin responder, falta solo eso", (await faltaParaCitar(p3)).length === 1 && !soloFaltaReingreso(await faltaParaCitar(p3)), await faltaParaCitar(p3));
  await sinNovedad(p3);
  for (let i = 0; i < 10 && !(await propuestaPendiente(p3)); i++) await esperar(1000);
  revisar("al revisarlo a mano, Gestivo le pregunta solo", (await propuestaPendiente(p3)) !== null);
  revisar("no hay reingreso que aprobar", (await reingresoPorAprobar(p3, await faltaParaCitar(p3))) === null);
} finally {
  await limpiar();
}

console.log(`\n${ok} OK, ${fallos.length} con problemas`);
if (fallos.length) {
  for (const f of fallos) console.log(`  ✘ ${f}`);
  process.exit(1);
}
