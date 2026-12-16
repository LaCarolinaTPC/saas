// Registrar exámenes con atraso (16-dic-2026): cuenta el día de la ficha y no se cita otra vez a la fase 2.
// Con origen «manual» el freno de desarrollo simula todo: nada le llega al laboratorio (con «chat_prueba» la orden sale
// de verdad, y el número de Rescate en desarrollo es el real). Borra todo al terminar.
//   npx tsx --conditions=react-server --env-file=.env.local scripts/seleccion-probar-examen-atrasado.mts
import { createAdminClient } from "@/lib/supabase/admin";
import type { ActorProceso } from "@/lib/contratacion/servidor";
import { examenesDeProceso, registrarExamen } from "@/lib/seleccion/examenes-servidor";
import { fechaBogota } from "@/lib/tesoreria/recobros";
import { sumarDias } from "@/lib/tesoreria/calendario-pago";

if (process.env.GESTIVO_ENTORNO !== "desarrollo") throw new Error("Solo en desarrollo.");
const db = createAdminClient();
// Sin gastar API: la lectura del laboratorio cae al camino sin modelo (cédula del texto y frase acordada).
const fetchReal = globalThis.fetch;
globalThis.fetch = ((u: RequestInfo | URL, o?: RequestInit) =>
  /openrouter|anthropic|openai|googleapis/.test(String(u instanceof Request ? u.url : u)) ? Promise.reject(new Error("IA apagada en la prueba")) : fetchReal(u, o)) as typeof fetch;
const actor: ActorProceso = { tipo: "usuario", userId: null, userEmail: "prueba-examen-atrasado@gestivo.test" };
const PREFIJO = "99900217";
const hoy = fechaBogota(new Date().toISOString());
let ok = 0;
let mal = 0;
const revisar = (nombre: string, bien: unknown, detalle?: unknown) => {
  if (bien) ok++;
  else mal++;
  console.log(`  ${bien ? "✔" : "✘"} ${nombre}${bien ? "" : ` → ${JSON.stringify(detalle)?.slice(0, 400)}`}`);
};
async function limpiar() {
  const { data } = await db.from("procesos_contratacion").select("id").like("cedula", `${PREFIJO}%`);
  const ids = (data ?? []).map((p) => p.id as string);
  if (!ids.length) return;
  const { data: adj } = await db.from("seleccion_adjuntos").select("ruta").in("proceso_id", ids);
  if (adj?.length) await db.storage.from("seleccion").remove(adj.map((x) => x.ruta as string)).catch(() => undefined);
  await db.from("seleccion_avisos_laboratorio").delete().like("cedula_leida", `${PREFIJO}%`);
  await db.from("seleccion_adjuntos").delete().in("proceso_id", ids);
  for (const t of ["seleccion_examenes", "seleccion_citas", "procesos_contratacion_eventos"]) await db.from(t).delete().in("proceso_id", ids);
  await db.from("procesos_contratacion").delete().in("id", ids);
}
let n = 0;
async function crear(f1: string | null, f2: string | null): Promise<string> {
  n++;
  const { data, error } = await db
    .from("procesos_contratacion")
    .insert({ fecha_creacion: hoy, nombre: `PRUEBA EXAMEN ${n}`, cedula: `${PREFIJO}0${n}`, estado: "en_examenes", origen: "manual", fecha_examenes: f1, fecha_examenes_fase2: f2 })
    .select("id")
    .single();
  if (error) throw new Error(error.message);
  return data.id as string;
}
const ver = async (id: string) => {
  const [{ data: p }, { data: citas }, ex] = await Promise.all([
    db.from("procesos_contratacion").select("estado, fecha_examenes, fecha_examenes_fase2, laboratorio_id").eq("id", id).single(),
    db.from("seleccion_citas").select("tipo, fecha").eq("proceso_id", id),
    examenesDeProceso(id),
  ]);
  return { p: p!, citas: citas ?? [], fechas: (ex ?? []).map((e) => e.fecha) };
};

await limpiar();
try {
  const d = (dias: number) => sumarDias(hoy, dias);
  console.log("\n── Las dos fases ya se hicieron y se registran con atraso (caso real del 11-dic)");
  const a = await crear(d(-14), d(-4));
  const r = await registrarExamen(a, { fase: 1, resultado: "apto" }, actor);
  let v = await ver(a);
  revisar("no se le cita ni se le escribe", r.ok && r.fase2YaHecha && !r.texto && v.citas.length === 0, { r, v });
  revisar("la fecha de la fase 2 de la ficha no se pisa", v.p.fecha_examenes_fase2 === d(-4), v.p);
  revisar("pasa a la fase 2", v.p.estado === "en_examenes_fase2", v.p);
  await registrarExamen(a, { fase: 2, resultado: "apto" }, actor);
  v = await ver(a);
  revisar("cada fase queda con su día", v.fechas.join() === [d(-14), d(-4)].join(), v.fechas);
  revisar("queda con el laboratorio (solo hay uno activo)", !!v.p.laboratorio_id, v.p);

  console.log("\n── Lo normal: fase 1 hoy, sin fecha de la fase 2");
  const b = await crear(hoy, null);
  const rb = await registrarExamen(b, { fase: 1, resultado: "apto" }, actor);
  v = await ver(b);
  revisar("se le cita y sale el mensaje", rb.ok && !rb.fase2YaHecha && !!rb.texto && v.citas.length === 1 && v.p.fecha_examenes_fase2! > hoy, { rb, v });

  console.log("\n── Una persona ya puso el día de la fase 2, más adelante");
  const c = await crear(d(-1), d(6));
  await registrarExamen(c, { fase: 1, resultado: "apto" }, actor);
  v = await ver(c);
  revisar("se le cita ese día", v.citas[0]?.fecha === d(6) && v.p.fecha_examenes_fase2 === d(6), v);

  console.log("\n── El laboratorio respondió antes del día de la cita");
  const e = await crear(d(1), null);
  await registrarExamen(e, { fase: 1, resultado: "apto" }, actor);
  v = await ver(e);
  revisar("cuenta el día de la respuesta, también en la ficha", v.fechas[0] === hoy && v.p.fecha_examenes === hoy, v);

  console.log("\n── El proceso ya terminó y nadie registró los exámenes");
  for (const estado of ["cierre", "contratado"]) {
    const t = await crear(d(-10), d(-8));
    await db.from("procesos_contratacion").update({ estado }).eq("id", t);
    const r1 = await registrarExamen(t, { fase: 1, resultado: "apto", anotarTerminado: true }, actor);
    const r2 = await registrarExamen(t, { fase: 2, resultado: "apto", anotarTerminado: true }, actor);
    const r3 = await registrarExamen(t, { fase: 2, resultado: "no_apto", observacion: "x", anotarTerminado: true }, actor);
    const r0 = await registrarExamen(t, { fase: 1, resultado: "apto" }, actor);
    revisar(`${estado}: por otra vía (laboratorio, tablero) no se toca`, !r0.ok, r0);
    v = await ver(t);
    revisar(`${estado}: se anotan con su día, sin mover la etapa ni escribir`, r1.soloAnotado && r2.soloAnotado && v.p.estado === estado && !v.citas.length && v.fechas.join() === [d(-10), d(-8)].join(), { r1, r2, v });
    revisar(`${estado}: lo ya registrado no se cambia`, !r3.ok, r3);
  }
  const g = await crear(null, null);
  await db.from("procesos_contratacion").update({ estado: "cierre" }).eq("id", g);
  const rg = await registrarExamen(g, { fase: 1, resultado: "apto", anotarTerminado: true }, actor);
  revisar("sin la fecha en la ficha, la pide", !rg.ok && /fechas de la ficha/.test(rg.error ?? ""), rg);

  console.log("\n── Responde el laboratorio (frase acordada y, aparte, la radiografía)");
  const { leerYGuardarAvisos, citasDeExamenes, avisosPendientes, confirmarAviso } = await import("@/lib/seleccion/laboratorio-lectura");
  const { examenParaAsistente } = await import("@/lib/seleccion/agenda-servidor");
  const { crearCitaSimple } = await import("@/lib/seleccion/agenda-servidor");
  const { data: lab } = await db.from("seleccion_laboratorios").select("id").eq("activo", true).limit(1).single();
  const w = await crear(d(1), null);
  const cedula = `${PREFIJO}0${n}`;
  await db.from("procesos_contratacion").update({ laboratorio_id: lab!.id }).eq("id", w);
  await crearCitaSimple(w, "examen_f1", { fecha: d(1), hora: "06:30" }, actor);
  const t1 = await leerYGuardarAvisos({ texto: `Buen día CC ${cedula} sí puede pasar a fase 2`, laboratorioId: lab!.id as string });
  v = await ver(w);
  revisar("registra el apto y pasa a la fase 2", t1.confirmados.length === 1 && v.p.estado === "en_examenes_fase2", { t1, v });
  const { data: cs } = await db.from("seleccion_citas").select("tipo, estado").eq("proceso_id", w);
  revisar("la cita de la fase 1 queda hecha", cs?.find((x) => x.tipo === "examen_f1")?.estado === "asistio", cs);
  // Los que ya estaban así en la base: la cita de la fase 1 en pie con el resultado puesto.
  await db.from("seleccion_citas").update({ estado: "programada" }).eq("proceso_id", w).eq("tipo", "examen_f1");
  const proximas = (await citasDeExamenes(hoy, d(10))).filter((x) => x.procesoId === w).map((x) => x.tipo);
  revisar("en los próximos días sale solo la fase 2", proximas.join() === "examen_f2", proximas);
  revisar("al aspirante se le habla de la fase 2", (await examenParaAsistente(w))?.fase === 2);
  const ruta = `pruebas/${cedula}.pdf`;
  await db.storage.from("whatsapp").upload(ruta, Buffer.from("%PDF-1.4 prueba"), { upsert: true, contentType: "application/pdf" });
  const t2 = await leerYGuardarAvisos({ texto: "", mediaPath: ruta, mime: "application/pdf", nombreArchivo: `RADIOGRAFIA ${cedula}.pdf`, laboratorioId: lab!.id as string });
  const { data: a2 } = await db.from("seleccion_avisos_laboratorio").select("estado").in("id", t2.ids);
  const { count } = await db.from("seleccion_notificaciones").select("id", { count: "exact", head: true }).in("clave", [...t1.ids, ...t2.ids]);
  revisar("la radiografía va a la carpeta y a nadie se le pide confirmarla", a2?.[0]?.estado === "confirmado" && count === 0, { a2, count });
  await db.storage.from("whatsapp").remove([ruta]);

  console.log("\n── El laboratorio respondió por alguien que ya está contratado o cerrado");
  const z = await crear(d(-3), null);
  const cedZ = `${PREFIJO}0${n}`;
  await db.from("procesos_contratacion").update({ estado: "cierre" }).eq("id", z);
  const { data: av } = await db.from("seleccion_avisos_laboratorio").insert({ texto: "sí pasa", nombre_leido: "X", cedula_leida: cedZ, fase: 1, resultado_propuesto: "apto", simulado: true }).select("id").single();
  const sug = (await avisosPendientes())?.avisos.find((x) => x.id === av!.id);
  revisar("lo sugiere", sug?.procesoId === z, sug);
  const rz = await confirmarAviso(av!.id as string, { procesoId: z, fase: 1, resultado: "apto" }, actor);
  v = await ver(z);
  revisar("al confirmarlo queda el resultado y sigue cerrado", rz.ok && v.p.estado === "cierre" && v.fechas.join() === d(-3) && !v.citas.length, { rz, v });
} finally {
  await limpiar();
}
console.log(`\n${ok} bien, ${mal} mal`);
process.exit(mal ? 1 : 0);
