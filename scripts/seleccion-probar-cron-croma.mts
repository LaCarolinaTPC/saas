// El cron de antecedentes cuando Croma no responde (7-dic-2026), con la red simulada: ni Croma ni la
// página de la Policía reciben nada, y no se gastan créditos. Comprueba que:
//  1. Si Croma no puede con el RNMC, se consulta enseguida en la página de la Policía y el proceso sigue.
//  2. Sin créditos en Croma: el RNMC sale por la página y hay freno (no se insiste en cada pasada).
//  3. Siguió sin una fuente opcional; cuando responde, se le pregunta por la prueba, una sola vez.
//  4. Lo que ya respondió o se revisó a mano no se vuelve a consultar (antecedentes, SIMIT y RUNT).
//  5. Croma en pausa: solo el RNMC, en la página, y nadie se cita solo.
//  6. Fallan los dos: queda el error, con freno. Y los procesos sin nada por consultar no gastan el cupo.
//
// Candidatos del chat de prueba (cédulas 99900134NN). La lista del cron se limita a ellos y los ajustes
// se cambian solo en la respuesta simulada: no se tocan otros procesos ni la configuración. Borra todo al terminar.
//   npx tsx --env-file=.env.local --tsconfig tsconfig.json scripts/seleccion-probar-cron-croma.mts
import type { ActorProceso } from "@/lib/contratacion/servidor";

if (process.env.GESTIVO_ENTORNO !== "desarrollo") throw new Error("Solo en desarrollo.");
process.env.SERVICIOS_SIN_REGISTRO = "1";
process.env.CROMA_API_KEY = "clave-de-prueba";
const PREFIJO = "99900134";

// ── La red simulada ─────────────────────────────────────────────────────────
type Respuesta = "limpio" | "caido" | "sin_creditos";
const croma: Record<string, Respuesta> = {};
let portal: "limpio" | "caido" = "limpio";
let ajustes: Record<string, unknown> = {};
let llamadas: string[] = [];
const NOMBRE = "PRUEBA CRON CROMA";
const SIN_CREDITOS = "Your plan has no credits left for this period. Upgrade at https://platform.usecroma.com/billing?ref=plan_limit";
const DATOS: Record<string, unknown> = {
  policia: { full_name: NOMBRE, has_records: false },
  procuraduria: { found: true, full_name: NOMBRE, has_records: false },
  contraloria: { is_fiscal_responsible: false },
  // Como llega hoy: limpio y sin el nombre.
  rnmc: { found: true, full_name: null, has_pending_measures: false, pending_measures: [], status: "NO TIENE MEDIDAS" },
};
const json = (status: number, cuerpo: unknown) => new Response(JSON.stringify(cuerpo), { status, headers: { "Content-Type": "application/json" } });
const red = globalThis.fetch;
globalThis.fetch = (async (entrada: RequestInfo | URL, init?: RequestInit) => {
  const url = String(entrada instanceof Request ? entrada.url : entrada);
  if (url.includes("policia.gov.co")) {
    if (!init?.method || init.method === "GET") llamadas.push("portal");
    if (portal === "caido") return new Response("", { status: 503 });
    const cuerpo = String(init?.body ?? "").includes("btnConsultar2") ? "<p>La Policía Nacional de Colombia informa: NO TIENE MEDIDAS CORRECTIVAS PENDIENTES POR CUMPLIR</p>" : "";
    return new Response(`<form><input type="hidden" name="__VIEWSTATE" value="x" /></form>${cuerpo}`, { status: 200 });
  }
  const ruta = /\/co\/(policia-rnmc|policia|procuraduria|contraloria|simit|runt)\//.exec(url)?.[1];
  if (ruta) {
    const fuente = ruta === "policia-rnmc" ? "rnmc" : ruta;
    llamadas.push(fuente);
    const r = croma[fuente] ?? "limpio";
    if (r === "sin_creditos") return json(402, { error: { message: SIN_CREDITOS } });
    // «Try again in about…»: conReintentos no insiste (y la prueba no espera).
    if (r === "caido") return json(502, { error: { message: "Source is not answering right now. Try again in about 1 minute(s)." } });
    return json(200, { data: DATOS[fuente] ?? {} });
  }
  if (/usecroma/.test(url)) throw new Error(`llamada a Croma no prevista: ${url}`);
  if (!url.includes("/rest/v1/")) return red(entrada, init);
  // El cron mira los procesos de WhatsApp: aquí, solo los de esta prueba.
  const propia = url.includes("/procesos_contratacion?") && url.includes("origen=eq.whatsapp_agente") ? url.replace("origen=eq.whatsapp_agente", `origen=eq.chat_prueba&cedula=like.${PREFIJO}*`) : null;
  if (propia) return red(propia, init);
  if (url.includes("/seleccion_ajustes?") && (!init?.method || init.method === "GET")) {
    const r = await red(entrada, init);
    const filas = (await r.json()) as { clave: string; valor: unknown }[];
    if (!Array.isArray(filas)) return json(r.status, filas);
    const vistos = new Set(filas.map((f) => f.clave));
    return json(r.status, [...filas.map((f) => (f.clave in ajustes ? { ...f, valor: ajustes[f.clave] } : f)), ...Object.entries(ajustes).filter(([k]) => !vistos.has(k)).map(([clave, valor]) => ({ clave, valor }))]);
  }
  return red(entrada, init);
}) as typeof fetch;

const { createAdminClient } = await import("@/lib/supabase/admin");
const { revisarFuenteManual } = await import("@/lib/contratacion/revision-manual");
const { consultarRuntProceso, consultarSimitProceso, lanzarAntecedentesPendientes, simularCromaProceso } = await import("@/lib/verificacion/servidor");
const { olvidarPausaCroma } = await import("@/lib/verificacion/pausa");
const { propuestaPendiente } = await import("@/lib/seleccion/agenda-servidor");
const { evaluarAntecedentesProceso } = await import("@/lib/seleccion/servidor");

const db = createAdminClient();
const actor: ActorProceso = { tipo: "usuario", userId: null, userEmail: "prueba-cron-croma@gestivo.test" };
let ok = 0;
const fallos: string[] = [];
const revisar = (nombre: string, condicion: unknown, detalle?: unknown) => {
  if (condicion) ok++;
  else fallos.push(nombre);
  console.log(`  ${condicion ? "✔" : "✘"} ${nombre}${!condicion && detalle !== undefined ? ` → ${JSON.stringify(detalle).slice(0, 600)}` : ""}`);
};
const titulo = (t: string) => console.log(`\n── ${t}`);

async function limpiar() {
  const { data } = await db.from("procesos_contratacion").select("id").like("cedula", `${PREFIJO}%`);
  const ids = (data ?? []).map((p) => p.id as string);
  if (!ids.length) return;
  for (const t of ["seleccion_citas", "verificaciones_externas", "procesos_contratacion_eventos"]) await db.from(t).delete().in("proceso_id", ids);
  await db.from("procesos_contratacion").delete().in("id", ids);
}

let n = 0;
/** En «Antecedentes», con el RUNT y el SIMIT limpios y sin consultar los antecedentes. Uno por caso. */
async function crear(extra: Record<string, unknown> = {}): Promise<string> {
  await limpiar();
  n++;
  const { data, error } = await db
    .from("procesos_contratacion")
    .insert({
      fecha_creacion: new Date(Date.now() - 5 * 3_600_000).toISOString().slice(0, 10),
      nombre: NOMBRE, cedula: `${PREFIJO}${String(n).padStart(2, "0")}`, estado: "pendiente", celular: "3000000134", origen: "chat_prueba", medio_postulacion: "whatsapp",
      reingreso: false, autorizacion_datos: "si", edad: 35, ciudad_residencia: "Soledad", experiencia_meses: 24, licencia_categoria: "C2",
      hoja_vida_recibida_at: new Date().toISOString(), cedula_fecha_expedicion: "2010-01-01",
    })
    .select("id")
    .single();
  if (error) throw new Error(`crear: ${error.message}`);
  const id = data.id as string;
  await simularCromaProceso(id, { licencia: "C2", nombre: NOMBRE, simit: 0 }, actor);
  await db.from("verificaciones_externas").delete().eq("proceso_id", id).in("fuente", ["policia", "procuraduria", "contraloria", "rnmc"]);
  await db.from("procesos_contratacion_eventos").delete().eq("proceso_id", id);
  await db.from("procesos_contratacion").update({ estado: "antecedentes", ...extra }).eq("id", id);
  return id;
}
function preparar(red: Partial<typeof croma>, p: typeof portal, aj: Record<string, unknown> = {}) {
  for (const k of Object.keys(croma)) delete croma[k];
  Object.assign(croma, red);
  portal = p;
  // Si una fuente no responde, se espera (salvo que el caso diga otra cosa): no depende de lo que haya en desarrollo.
  const esperar = Object.fromEntries(["policia", "procuraduria", "contraloria", "rnmc"].flatMap((f) => [[`${f}_obligatorio`, true], [`ant_${f}_sin_respuesta`, "espera"]]));
  ajustes = { cita_automatica: true, croma_pausado: false, rnmc_respaldo_portal: true, ...esperar, ...aj };
  olvidarPausaCroma();
}
async function pasada(opciones: { hasta?: number } = {}) {
  llamadas = [];
  const r = await lanzarAntecedentesPendientes(2, opciones);
  return { ...r, llamadas: [...llamadas] };
}
const filas = async (id: string, fuente: string) =>
  ((await db.from("verificaciones_externas").select("estado, proveedor, error").eq("proceso_id", id).eq("fuente", fuente).order("created_at", { ascending: false })).data ?? []) as { estado: string; proveedor: string; error: string | null }[];
/** Como si hubiera pasado el tiempo desde las consultas guardadas. */
async function pasaElTiempo(id: string, minutos: number) {
  const { data } = await db.from("verificaciones_externas").select("id, created_at").eq("proceso_id", id);
  for (const f of data ?? []) await db.from("verificaciones_externas").update({ created_at: new Date(Date.parse(f.created_at as string) - minutos * 60_000).toISOString() }).eq("id", f.id);
}
const preguntas = async (id: string) => ((await db.from("procesos_contratacion_eventos").select("id").eq("proceso_id", id).eq("detalle->>accion", "propuesta")).data ?? []).length;
const veces = (l: string[], f: string) => l.filter((x) => x === f).length;

try {
  titulo("1. Croma no puede con el RNMC: enseguida la página de la Policía");
  preparar({ rnmc: "caido" }, "limpio");
  const a = await crear();
  const a1 = await pasada();
  const fa = await filas(a, "rnmc");
  revisar("un solo intento en Croma y, en la misma pasada, la página", veces(a1.llamadas, "rnmc") === 1 && veces(a1.llamadas, "portal") === 1, a1.llamadas);
  revisar("el RNMC queda respondido por la página, sin un error en la lista", fa.length === 1 && fa[0].estado === "ok" && fa[0].proveedor === "policia_portal", fa);
  revisar("el proceso sigue: se le pregunta por la prueba", (await propuestaPendiente(a)) !== null);
  await pasaElTiempo(a, 200);
  const a2 = await pasada();
  revisar("en la pasada siguiente no se consulta nada ni se pregunta otra vez", a2.llamadas.length === 0 && (await preguntas(a)) === 1, { l: a2.llamadas, p: await preguntas(a) });

  titulo("2. Croma sin créditos");
  preparar({ policia: "sin_creditos", procuraduria: "sin_creditos", contraloria: "sin_creditos", rnmc: "sin_creditos" }, "limpio");
  const b = await crear();
  const b1 = await pasada();
  revisar("el RNMC sale por la página aunque el error no sea pasajero", (await filas(b, "rnmc"))[0]?.proveedor === "policia_portal", b1.llamadas);
  revisar("no avanza: faltan las otras tres", (await propuestaPendiente(b)) === null && (await evaluarAntecedentesProceso(b))?.veredicto === "pendiente");
  const b2 = await pasada();
  revisar("a los pocos minutos no se insiste (antes, cada 15 min sin freno)", b2.llamadas.length === 0, b2.llamadas);
  preparar({}, "limpio");
  await pasaElTiempo(b, 31);
  const b3 = await pasada();
  revisar("con créditos otra vez, consulta solo las tres que faltaban", b3.llamadas.sort().join() === "contraloria,policia,procuraduria", b3.llamadas);
  revisar("y el proceso sigue solo", (await propuestaPendiente(b)) !== null);

  titulo("3. Siguió sin una fuente opcional y la fuente respondió después");
  const opcionales = Object.fromEntries(["policia", "procuraduria", "contraloria", "rnmc"].flatMap((f) => [[`${f}_obligatorio`, false], [`ant_${f}_sin_respuesta`, "pasa"]]));
  preparar({ procuraduria: "caido" }, "limpio", opcionales);
  const c = await crear();
  await pasada();
  const { data: listo } = await db.from("procesos_contratacion_eventos").select("detalle").eq("proceso_id", c).eq("detalle->>listo_para_citar", "true");
  revisar("queda listo con la observación de lo que falta, sin citarse solo", listo?.length === 1 && JSON.stringify(listo[0].detalle).includes("procuraduria") && (await propuestaPendiente(c)) === null, listo);
  preparar({}, "limpio", opcionales);
  await pasaElTiempo(c, 31);
  const c2 = await pasada();
  revisar("solo se vuelve a consultar la que falló", c2.llamadas.join() === "procuraduria", c2.llamadas);
  revisar("ya completo, se le pregunta por la prueba", (await propuestaPendiente(c)) !== null);
  await pasada();
  revisar("una sola vez", (await preguntas(c)) === 1, await preguntas(c));

  titulo("4. Revisado a mano: no se vuelve a consultar");
  preparar({ rnmc: "caido" }, "caido");
  const d = await crear();
  const d1 = await pasada();
  const fd = await filas(d, "rnmc");
  revisar("fallan Croma y la página: queda el error con los dos motivos", fd.length === 1 && fd[0].estado === "error" && /respaldo del portal/.test(fd[0].error ?? ""), { fd, l: d1.llamadas });
  revisar("y el freno: no se insiste enseguida", (await pasada()).llamadas.length === 0);
  await pasaElTiempo(d, 31);
  const d2 = await pasada();
  revisar("a la media hora se reintenta solo el RNMC, por las dos vías", d2.llamadas.join() === "rnmc,portal", d2.llamadas);
  const rev = await revisarFuenteManual(d, "rnmc", { hallazgo: false, nota: "Sin novedad (prueba)" }, actor);
  await pasaElTiempo(d, 200);
  revisar("revisado a mano, no se consulta más", rev.ok && (await pasada()).llamadas.length === 0, rev);
  // Un «Reintentar en Croma» que falló después de la revisión: sigue valiendo la revisión.
  await db.from("verificaciones_externas").insert({ proceso_id: d, cedula: `${PREFIJO}${String(n).padStart(2, "0")}`, proveedor: "croma", fuente: "rnmc", estado: "error", error: "timeout", created_at: new Date(Date.now() - 60 * 60_000).toISOString() });
  revisar("ni siquiera si un reintento posterior falló", (await pasada()).llamadas.length === 0 && (await evaluarAntecedentesProceso(d))?.veredicto === "limpio");
  llamadas = [];
  const simit = await consultarSimitProceso(d, actor);
  revisar("el SIMIT que ya respondió tampoco", simit.modo === "consultado" && llamadas.length === 0, { simit, llamadas });
  await revisarFuenteManual(d, "runt", { hallazgo: false, licencia: { categoria: "C2", vence: "2030-01-01", restricciones: null } }, actor);
  llamadas = [];
  const runt = await consultarRuntProceso(d, actor, { nombreRegistro: NOMBRE });
  revisar("ni el RUNT verificado a mano", runt.modo === "consultado" && llamadas.length === 0, { runt, llamadas });

  titulo("5. Croma en pausa");
  preparar({}, "limpio", { croma_pausado: true });
  const e = await crear();
  const e1 = await pasada();
  revisar("solo se busca el RNMC, en la página de la Policía", e1.llamadas.join() === "portal" && (await filas(e, "rnmc"))[0]?.proveedor === "policia_portal", e1.llamadas);
  revisar("nadie se cita solo", (await propuestaPendiente(e)) === null);
  revisar("y no se repite", (await pasada()).llamadas.length === 0);
  preparar({}, "limpio", { croma_pausado: true, rnmc_respaldo_portal: false });
  await crear();
  revisar("sin el respaldo activado, en pausa no se consulta nada", (await pasada()).llamadas.length === 0);

  titulo("6. El cupo y el tiempo de la pasada");
  preparar({}, "limpio");
  const f = await crear({ cedula_fecha_expedicion: null });
  const f1 = await pasada();
  revisar("sin la fecha de expedición consulta las otras tres", f1.llamadas.sort().join() === "contraloria,policia,procuraduria" && f1.revisados === 1, f1);
  const f2 = await pasada();
  revisar("después no gasta el cupo: no hay nada por consultar", f2.revisados === 0 && f2.llamadas.length === 0, f2);
  await db.from("procesos_contratacion").update({ cedula_fecha_expedicion: "2010-01-01" }).eq("id", f);
  const f3 = await pasada({ hasta: Date.now() - 1 });
  revisar("con el tiempo de la pasada agotado, espera a la siguiente", f3.llamadas.length === 0, f3);
  const f4 = await pasada();
  revisar("cuando da la fecha, se consulta el RNMC y sigue", f4.llamadas.join() === "rnmc" && (await propuestaPendiente(f)) !== null, f4);
} finally {
  await limpiar();
}
console.log(`\n${ok} OK · ${fallos.length} con fallas`);
for (const x of fallos) console.log(`  ✘ ${x}`);
process.exit(fallos.length ? 1 : 0);
