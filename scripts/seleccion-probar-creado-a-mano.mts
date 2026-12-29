// Candidatos creados a mano (soporte del 4-dic-2026, DEYBIS TAPIA AMADOR, CC 77091097): Angie lo creó
// en «Citado» con la fecha de la prueba (3-dic) y la de los exámenes (4-dic), pero no salió al
// profesor ni en exámenes, y cuando el laboratorio respondió «apto» no había a quién asignárselo.
// Pedido de GH del mismo día: el manual sigue el mismo camino del asistente y respeta las fases
// («que no haga las citas hasta que no esté lo anterior listo»): datos y RUNT → requisitos y SIMIT
// → antecedentes → cita → prueba → exámenes fase 1 → fase 2 → reconocimiento → contratación (pasos 5 a 9 a mano).
//
// Copias sintéticas (cédulas 99900097NN, origen manual). Croma simulado (no gasta consultas), sin
// hallazgos en los antecedentes (la alerta saldría por correo: en desarrollo el correo sale a todos).
// WhatsApp simulado (los celulares 30000097NN no están en la lista de prueba). Borra todo al terminar.
//   npx tsx --env-file=.env.local --tsconfig tsconfig.json scripts/seleccion-probar-creado-a-mano.mts
import { ESPERAR_FUENTES, fijarAjustes } from "./_ajustes-de-prueba.mjs";
import { createAdminClient } from "@/lib/supabase/admin";
import type { ActorProceso } from "@/lib/contratacion/servidor";
import { avisosPendientes, confirmarAviso } from "@/lib/seleccion/laboratorio-lectura";
import { aplicarFechasManuales } from "@/lib/seleccion/fechas-manuales-servidor";
import { avisoFechasManuales } from "@/lib/seleccion/fechas-manuales";
import { enviarAExamenes, pendientesDelProfesor, planExamenes, registrarPrueba } from "@/lib/seleccion/profesor-servidor";
import { citaVigente, siguienteDiaHabil, type Cita } from "@/lib/seleccion/agenda";
import { citaPropuesta, citarProceso, citasDeProceso, proponerCita } from "@/lib/seleccion/agenda-servidor";
import { faltaParaCitar } from "@/lib/seleccion/servidor";
import {
  decidirNoAptoManual,
  guardarDatos,
  guardarExamen,
  guardarExpedicion,
  guardarReconocimiento,
  guardarRequisitos,
  resultadoAntecedentes,
  resultadoRunt,
  resultadoSimit,
  vistaInscripcion,
} from "@/lib/seleccion/inscripcion-servidor";
import { fechaBogota } from "@/lib/tesoreria/recobros";

if (process.env.GESTIVO_ENTORNO !== "desarrollo") throw new Error("Solo en desarrollo (WhatsApp y Croma simulados).");
fijarAjustes(ESPERAR_FUENTES);
const db = createAdminClient();
const actor: ActorProceso = { tipo: "usuario", userId: null, userEmail: "prueba-creado-a-mano@gestivo.test" };
const PREFIJO = "99900097";

let ok = 0;
const fallos: string[] = [];
const revisar = (nombre: string, condicion: unknown, detalle?: unknown) => {
  if (condicion) {
    ok++;
    console.log(`  ✔ ${nombre}`);
  } else {
    const d = detalle !== undefined ? ` → ${JSON.stringify(detalle).slice(0, 400)}` : "";
    fallos.push(`${nombre}${d}`);
    console.log(`  ✘ ${nombre}${d}`);
  }
};
const titulo = (t: string) => console.log(`\n── ${t}`);

const hoy = fechaBogota(new Date().toISOString());
const ayer = (() => {
  const d = new Date(`${hoy}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10);
})();
const manana = siguienteDiaHabil(hoy);

async function limpiar() {
  const { data } = await db.from("procesos_contratacion").select("id").like("cedula", `${PREFIJO}%`);
  const ids = (data ?? []).map((p) => p.id as string);
  await db.from("seleccion_avisos_laboratorio").delete().like("cedula_leida", `${PREFIJO}%`);
  if (!ids.length) return;
  // Las conversaciones de WhatsApp (simuladas) quedan, sin el proceso.
  await db.from("wa_conversaciones").update({ proceso_id: null }).in("proceso_id", ids);
  await db.from("seleccion_avisos_laboratorio").delete().in("proceso_id", ids);
  await db.from("seleccion_envios_laboratorio").delete().overlaps("proceso_ids", ids);
  await db.from("seleccion_adjuntos").delete().in("proceso_id", ids);
  await db.from("seleccion_examenes").delete().in("proceso_id", ids);
  await db.from("seleccion_pruebas_manejo").delete().in("proceso_id", ids);
  await db.from("seleccion_citas").delete().in("proceso_id", ids);
  await db.from("verificaciones_externas").delete().in("proceso_id", ids);
  await db.from("procesos_contratacion_eventos").delete().in("proceso_id", ids);
  await db.from("procesos_contratacion").delete().in("id", ids);
}

/** Como lo creó Angie: manual, «Citado», sin RUNT, SIMIT ni antecedentes; solo las fechas. */
async function creadoAMano(n: string, nombre: string, extra: Record<string, unknown>): Promise<string> {
  const { data, error } = await db
    .from("procesos_contratacion")
    .insert({ nombre, cedula: `${PREFIJO}${n}`, celular: `30000097${n}`, estado: "citado", origen: "manual", medio_postulacion: "whatsapp", fecha_creacion: ayer, fecha_citacion: ayer, ...extra })
    .select("id")
    .single();
  if (error) throw new Error(`No se pudo crear ${nombre}: ${error.message}`);
  return data.id as string;
}

/** Con «Inscribir a mano», paso a paso y con Croma simulado: hasta los antecedentes (o hasta `hasta`). */
async function inscrito(n: string, hasta: "datos" | "antecedentes" = "antecedentes"): Promise<string> {
  const d = await guardarDatos({ cedula: `${PREFIJO}${n}`, primerApellido: "PRUEBA", nombre: `INSCRITO PRUEBA ${n}`, celular: `30000097${n}`, autorizacion: true, recomendado: false }, actor);
  if (!d.ok) throw new Error(`Paso 1 (${n}): ${d.error}`);
  const id = d.procesoId;
  if (hasta === "datos") return id;
  const pasos = [
    await resultadoRunt(id, "simular", { categorias: "C2", vence: "2030-01-01", activa: true }, actor),
    await guardarRequisitos(id, { fechaNacimiento: null, edad: 35, ciudad: "Barranquilla", traslado: null, experienciaMeses: 24, hojaVida: true }, actor),
    await resultadoSimit(id, "simular", 0, null, actor),
    await guardarExpedicion(id, "2010-05-20", actor),
    await resultadoAntecedentes(id, "simular", { simulado: { policia: "limpio", procuraduria: "limpio", contraloria: "limpio", rnmc: "limpio" } }, actor),
  ];
  const mal = pasos.find((p) => !p.ok) as { ok: false; error: string } | undefined;
  if (mal) throw new Error(`Inscripción (${n}): ${mal.error}`);
  return id;
}

const proceso = async (id: string) =>
  (await db.from("procesos_contratacion").select("estado, laboratorio_id, fecha_examenes_fase2").eq("id", id).single()).data as { estado: string; laboratorio_id: string | null; fecha_examenes_fase2: string | null };
const vigentes = async (id: string, tipo: Cita["tipo"]) => (await citasDeProceso(id)).filter((c) => c.tipo === tipo && citaVigente(c));

/** Un laboratorio por correo: su orden la manda el cron (los de WhatsApp de prueba sí reciben en desarrollo). */
async function labCorreo(): Promise<{ id: string } | null> {
  const { data } = await db.from("seleccion_laboratorios").select("id").eq("activo", true).eq("canal", "correo").limit(1).maybeSingle();
  return (data as { id: string } | null) ?? null;
}

/** Un aviso del laboratorio que llegó cuando el aspirante no estaba en exámenes (sin proceso_id). */
async function avisoSinAspirante(d: { cedula: string | null; nombre: string; texto: string; resultado: string | null }): Promise<string> {
  const lab = await labCorreo();
  const { data, error } = await db
    .from("seleccion_avisos_laboratorio")
    .insert({ proceso_id: null, texto: d.texto, nombre_leido: d.nombre, cedula_leida: d.cedula, fase: 1, resultado_propuesto: d.resultado, estado: "pendiente", laboratorio_id: lab?.id ?? null })
    .select("id")
    .single();
  if (error) throw new Error(`No se pudo crear el aviso: ${error.message}`);
  return data.id as string;
}

await limpiar();
try {
  // ── 1. El caso de producción, con las fases ───────────────────────────────
  titulo("1. Como en producción: «Citado» sin RUNT ni antecedentes, prueba ayer y exámenes hoy");
  const id1 = await creadoAMano("01", "PRUEBA MANUAL UNO AMADOR", { fecha_prueba_manejo: ayer, fecha_examenes: hoy });
  const pasos1 = await aplicarFechasManuales(id1, actor);
  revisar("las fechas no citan: falta la fase anterior (prueba y exámenes en espera)", pasos1.map((p) => p.tipo).join(",") === "espera,espera", pasos1);
  const aviso1 = avisoFechasManuales(pasos1) ?? "";
  revisar("el aviso al guardar dice qué falta (RUNT, antecedentes…) y que los exámenes esperan la prueba", /no se citó/.test(aviso1) && /antecedentes/i.test(aviso1) && /Aprobar la prueba/.test(aviso1), aviso1);
  revisar("sin citas y sigue en «Citado»", (await citasDeProceso(id1)).length === 0 && (await proceso(id1)).estado === "citado");
  const faltan1 = await faltaParaCitar(id1, null, { citadoSinCita: true });
  revisar("faltaParaCitar lo explica en orden (primero la autorización)", /autorización/.test(faltan1[0] ?? ""), faltan1);

  titulo("1b. El laboratorio responde «apto» antes de la prueba: se guarda, pero no se salta la prueba");
  const avisoNombre = await avisoSinAspirante({ cedula: null, nombre: "PRUEBA MANUAL UNO", texto: "Buen dia\nPRUEBA MANUAL UNO\nsi pasa para segunda fase", resultado: "apto" });
  const lista = await avisosPendientes();
  revisar("el aspirante sale en el selector aunque esté en «Citado»", lista?.procesos.some((p) => p.id === id1), lista?.procesos.length);
  revisar("el aviso solo con el nombre viene sugerido para él", lista?.avisos.find((a) => a.id === avisoNombre)?.procesoId === id1);
  const r1 = await confirmarAviso(avisoNombre, { procesoId: id1, fase: 1, resultado: "apto" }, actor);
  revisar("confirmar el apto de la fase 1 funciona", r1.ok, r1);
  const p1 = await proceso(id1);
  revisar("pero sigue en «Citado» (falta la prueba de manejo)", p1.estado === "citado", p1);
  revisar("sin cita de la fase 2", (await vigentes(id1, "examen_f2")).length === 0);
  revisar("el laboratorio del aviso queda como el suyo", !!p1.laboratorio_id, p1);
  const { data: ex1 } = await db.from("seleccion_examenes").select("fase, resultado").eq("proceso_id", id1);
  revisar("la fase 1 queda apta", ex1?.length === 1 && ex1[0].resultado === "apto", ex1);

  titulo("1c. El profesor aprueba la prueba: «Listo para exámenes» sigue derecho a la fase 2");
  const pr1 = await registrarPrueba(id1, { resultado: "aprobo", rutaEscrita: "si", partesMotor: "si" }, actor);
  revisar("la prueba se guarda (desde «Citado»)", pr1.ok, pr1);
  const plan1 = await planExamenes(id1);
  revisar("el plan avisa que la fase 1 ya está apta (no propone otra cita en el laboratorio)", plan1.fase1Apta === true, plan1);
  const ex1b = await enviarAExamenes(id1, actor);
  revisar("«Listo para exámenes» funciona", ex1b.ok, ex1b);
  const p1c = await proceso(id1);
  revisar("queda en «Fase 2 y reconocimiento de ruta»", p1c.estado === "en_examenes_fase2", p1c);
  revisar("con una cita de la fase 2 y ninguna de la fase 1", (await vigentes(id1, "examen_f2")).length === 1 && (await vigentes(id1, "examen_f1")).length === 0);
  revisar("le sale el mensaje de la fase 2 (simulado)", !!ex1b.envio, ex1b.envio);
  const { data: ev1 } = await db.from("procesos_contratacion_eventos").select("detalle").eq("proceso_id", id1).eq("tipo", "estado").eq("estado_nuevo", "en_examenes").maybeSingle();
  revisar("el historial dice que la fase 1 ya estaba apta", /ya estaba apta/.test(JSON.stringify(ev1?.detalle ?? {})), ev1);

  // ── 2. Inscribir a mano, completo ─────────────────────────────────────────
  titulo("2. «Inscribir a mano» con Croma simulado: datos → RUNT → requisitos → SIMIT → antecedentes → cita");
  const id2 = await inscrito("02");
  revisar("con todo limpio llega a «Antecedentes» y no le falta nada para citar", (await proceso(id2)).estado === "antecedentes" && (await faltaParaCitar(id2)).length === 0, await faltaParaCitar(id2));
  const v2 = await vistaInscripcion(id2);
  revisar("el asistente lo deja en el paso de la cita", v2?.paso === "cita", v2?.paso);
  revisar("los antecedentes se aceptan (simulados, sin hallazgos)", v2?.antecedentes?.permite === true, v2?.antecedentes);
  revisar("con la propuesta de cita automática registrada (enviada o en borrador, nunca sin decirlo)", !v2?.pregunta || typeof v2.pregunta.envio === "string", v2?.pregunta);
  const cuando2 = await citaPropuesta(new Date(), true);
  const c2 = await citarProceso(id2, cuando2, actor);
  revisar("una persona lo cita («Sí, ya la acordamos»)", c2.ok && (await proceso(id2)).estado === "citado", c2);
  const v2b = await vistaInscripcion(id2);
  revisar("con la cita en pie el asistente pasa a la prueba de manejo", v2b?.paso === "prueba", v2b?.paso);
  const pr2 = await registrarPrueba(id2, { resultado: "aprobo", rutaEscrita: "si", partesMotor: "si" }, actor);
  revisar("el profesor aprueba la prueba", pr2.ok, pr2);
  const plan2 = await planExamenes(id2);
  revisar("sin fase 1 previa, el plan propone la cita en el laboratorio", plan2.fase1Apta === false && !!plan2.fecha, plan2);
  const ex2 = await enviarAExamenes(id2, actor);
  revisar("«Listo para exámenes» lo cita a la fase 1 (camino normal)", ex2.ok && (await proceso(id2)).estado === "en_examenes" && (await vigentes(id2, "examen_f1")).length === 1, ex2);

  titulo("2b. Las demás fases a mano (pasos 6 a 9), cada una solo con la anterior lista");
  const f2Antes = await guardarExamen(id2, { fase: 2, resultado: "apto" }, actor);
  revisar("la fase 2 antes de la fase 1: no", !f2Antes.ok && /fase 1/.test(f2Antes.error ?? ""), f2Antes);
  const recoAntes = await guardarReconocimiento(id2, { salidas: [{ ruta: "R1", resultado: "aprendida" }] }, actor);
  revisar("el reconocimiento antes de la fase 2: no", !recoAntes.ok && /fase 2/.test(recoAntes.error ?? ""), recoAntes);
  revisar("el asistente va en «Exámenes fase 1»", (await vistaInscripcion(id2))?.paso === "examenes1");
  const noAptoSinMotivo = await guardarExamen(id2, { fase: 1, resultado: "no_apto" }, actor);
  revisar("un no apto sin lo que dice el laboratorio: no", !noAptoSinMotivo.ok, noAptoSinMotivo);
  const f1 = await guardarExamen(id2, { fase: 1, resultado: "apto", observacion: "PRUEBA: apto" }, actor);
  revisar("fase 1 apta a mano → fase 2 con su cita", f1.ok && (await proceso(id2)).estado === "en_examenes_fase2" && (await vigentes(id2, "examen_f2")).length === 1, f1);
  const v2c = await vistaInscripcion(id2);
  revisar("el asistente va en la fase 2 y deja abrir el reconocimiento (van a la par)", v2c?.paso === "examenes2" && v2c?.pasoMaximo === "reconocimiento", { paso: v2c?.paso, max: v2c?.pasoMaximo });
  const ruta = v2c?.despues?.rutas[0] ?? "Ruta de prueba";
  const reco = await guardarReconocimiento(id2, { salidas: [{ ruta, resultado: "aprendida" }], observacion: "PRUEBA" }, actor);
  revisar("el reconocimiento se guarda en la fase 2", reco.ok, reco);
  // Sin no apto ni aplazado aquí: avisan por correo a quien recibe «Exámenes» (en desarrollo, de verdad).
  const sinNoApto = await decidirNoAptoManual(id2, true, "PRUEBA: no hay no apto que revisar.", actor);
  revisar("la revisión manual sin un no apto: no", !sinNoApto.ok, sinNoApto);
  const f2 = await guardarExamen(id2, { fase: 2, resultado: "apto", observacion: "PRUEBA: apto" }, actor);
  revisar("fase 2 apta a mano → reconocimiento de ruta", f2.ok && ["reconocimiento_ruta", "listo_contratar"].includes((await proceso(id2)).estado), { f2, estado: (await proceso(id2)).estado });
  const v2d = await vistaInscripcion(id2);
  revisar("el asistente muestra las salidas y las condiciones para contratar", (v2d?.despues?.salidas.length ?? 0) === 1 && !!v2d?.despues?.contratacion, v2d?.despues?.contratacion?.faltan);
  revisar("y deja abrir la contratación", v2d?.pasoMaximo === "contratacion", v2d?.pasoMaximo);

  // ── 3. Sin lo anterior, no se cita ────────────────────────────────────────
  titulo("3. Solo los datos (sin RUNT, requisitos ni antecedentes): no se cita por ningún lado");
  const id3 = await inscrito("03", "datos");
  const faltan3 = await faltaParaCitar(id3);
  revisar("faltaParaCitar dice qué falta", faltan3.length > 0 && faltan3.some((f) => /Faltan datos/.test(f)), faltan3);
  const cuando3 = await citaPropuesta(new Date(), true);
  const c3 = await citarProceso(id3, cuando3, actor);
  revisar("citarProceso lo rechaza con lo que falta", !c3.ok && /Todavía no se puede citar/.test(c3.error ?? "") && (c3.faltan?.length ?? 0) > 0, c3);
  const q3 = await proponerCita(id3, cuando3, actor, { automatica: false });
  revisar("proponerCita (preguntar si puede venir) también", !q3.ok && (q3.faltan?.length ?? 0) > 0, q3);
  await db.from("procesos_contratacion").update({ fecha_prueba_manejo: manana }).eq("id", id3);
  const pasos3 = await aplicarFechasManuales(id3, actor);
  revisar("la fecha de la prueba puesta en la ficha queda en espera", pasos3.map((p) => p.tipo).join(",") === "espera", pasos3);
  revisar("sin citas", (await citasDeProceso(id3)).length === 0);
  const v3 = await vistaInscripcion(id3);
  revisar("el asistente lo deja en el paso 1 (falta el RUNT)", v3?.paso === "datos", v3?.paso);

  // ── 4. Con todo listo, la fecha de la ficha sí cita ───────────────────────
  titulo("4. Con todo listo: la fecha de la prueba en la ficha lo cita y el profesor lo ve ese día");
  const id4 = await inscrito("04");
  // La cita automática pudo dejar una pregunta: la fecha de la ficha manda (quien la puso ya habló con él).
  await db.from("procesos_contratacion").update({ fecha_prueba_manejo: manana }).eq("id", id4);
  const pasos4 = await aplicarFechasManuales(id4, actor);
  revisar("cita la prueba", pasos4.map((p) => p.tipo).join(",") === "citar_prueba", pasos4);
  revisar("pasa a «Citado» con la cita ese día", (await proceso(id4)).estado === "citado" && (await vigentes(id4, "prueba_manejo")).some((c) => c.fecha === manana));
  const prof4 = await pendientesDelProfesor(manana);
  revisar("sale en la agenda del profesor de ese día", JSON.stringify(prof4.citas).includes(id4), prof4.citas.length);
  revisar("guardar otra vez no crea otra cita", (await aplicarFechasManuales(id4, actor)).length === 0 && (await vigentes(id4, "prueba_manejo")).length === 1);
  await db.from("procesos_contratacion").update({ fecha_examenes: manana }).eq("id", id4);
  const pasos4b = await aplicarFechasManuales(id4, actor);
  revisar("la fecha de exámenes espera a que apruebe la prueba", pasos4b.map((p) => p.tipo).join(",") === "espera" && (await vigentes(id4, "examen_f1")).length === 0, pasos4b);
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
