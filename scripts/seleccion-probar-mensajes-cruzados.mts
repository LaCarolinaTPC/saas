// Mensajes que llegan mientras la IA piensa o envía (14-dic-2026): quedaban sin contestar.
// Corre responderConAgente como el webhook: cada entrante lanza su propia respuesta.
//
// Solo en desarrollo y con teléfonos inventados: WhatsApp queda simulado. Usa la IA de verdad (unos centavos).
// Borra todo al terminar.
//   npx tsx --env-file=.env.local --tsconfig tsconfig.json scripts/seleccion-probar-mensajes-cruzados.mts
import { createAdminClient } from "@/lib/supabase/admin";
import { whatsappDePruebaPermitido } from "@/lib/entorno-pruebas";
import { getAgenteConfig } from "@/lib/comunicaciones/agente/config";
import { registrarSaliente } from "@/lib/comunicaciones/registro";

if (process.env.GESTIVO_ENTORNO !== "desarrollo") throw new Error("Solo en desarrollo.");
const { responderConAgente } = (await import("@/lib/comunicaciones/agente/responder")) as typeof import("@/lib/comunicaciones/agente/responder");
const db = createAdminClient();
const PREFIJO = "570000078";
const { esperaSegundos } = await getAgenteConfig();
const dormir = (s: number) => new Promise((r) => setTimeout(r, s * 1000));
let ok = 0;
const fallos: string[] = [];
const revisar = (nombre: string, condicion: unknown) => {
  if (condicion) ok++;
  else fallos.push(nombre);
  console.log(`  ${condicion ? "✔" : "✘"} ${nombre}`);
};

async function limpiar() {
  const { data: contactos } = await db.from("wa_contactos").select("id").like("telefono", `${PREFIJO}%`);
  const ids = (contactos ?? []).map((c) => c.id as string);
  if (!ids.length) return;
  const { data: convs } = await db.from("wa_conversaciones").select("id").in("contacto_id", ids);
  const cids = (convs ?? []).map((c) => c.id as string);
  if (cids.length) {
    await db.from("wa_agente_ejecuciones").delete().in("conversacion_id", cids);
    await db.from("wa_mensajes").delete().in("conversacion_id", cids);
    await db.from("wa_conversaciones").delete().in("id", cids);
  }
  await db.from("wa_contactos").delete().in("id", ids);
}

let n = 0;
async function crear(): Promise<string> {
  const telefono = `${PREFIJO}${String(++n).padStart(3, "0")}`;
  if (await whatsappDePruebaPermitido(telefono)) throw new Error("El teléfono de la prueba recibe de verdad.");
  const { data: contacto, error } = await db.from("wa_contactos").insert({ telefono, nombre: "Cato" }).select("id").single();
  if (error) throw new Error(error.message);
  const ahora = new Date().toISOString();
  const { data: conv, error: e2 } = await db
    .from("wa_conversaciones")
    .insert({ contacto_id: contacto.id, estado: "abierta", agente_pausado: false, ultimo_mensaje_at: ahora, ultimo_entrante_at: ahora })
    .select("id")
    .single();
  if (e2) throw new Error(e2.message);
  const at = (s: number) => new Date(Date.now() - s * 1000).toISOString();
  for (const [direccion, hace, contenido] of [
    ["entrante", 240, "¡Hola! Quiero más información."],
    ["saliente", 230, "¡Hola! Te saluda Angie, de Transportes La Carolina. ¿En qué ciudad vives actualmente: Barranquilla, Soledad u otra?"],
    ["entrante", 200, "Soy de Armenia, Quindío"],
    ["saliente", 190, "Gracias por contarme, Cato. Armenia está fuera de Barranquilla y Soledad: ¿te trasladarías a Barranquilla o Soledad por tus propios medios? La empresa no cubre ese gasto."],
  ] as const) {
    const ia = direccion === "saliente";
    const { error: e3 } = await db.from("wa_mensajes").insert({ conversacion_id: conv.id, direccion, contenido, enviado_por: ia ? "Agente IA" : null, generado_por_ia: ia, estado: ia ? "read" : null, timestamp: at(hace) });
    if (e3) throw new Error(e3.message);
  }
  return conv.id as string;
}

/** Como el webhook: guarda el entrante (WhatsApp da la hora en segundos y lo entrega ~1 s después) y lanza su respuesta. */
async function llega(conv: string, contenido: string, escritoHace = 1.2): Promise<{ tarea: Promise<void> }> {
  const timestamp = new Date(Math.floor((Date.now() - escritoHace * 1000) / 1000) * 1000).toISOString();
  const { data, error } = await db.from("wa_mensajes").insert({ conversacion_id: conv, direccion: "entrante", contenido, timestamp }).select("id").single();
  if (error) throw new Error(error.message);
  return { tarea: responderConAgente(conv, data.id as string) };
}
/** Lo que pasó después del arranque, en orden de llegada. */
async function chat(conv: string) {
  const { data } = await db.from("wa_mensajes").select("direccion, contenido, generado_por_ia, created_at").eq("conversacion_id", conv).order("created_at").range(4, 40);
  for (const m of data ?? []) console.log(`     ${m.direccion === "entrante" ? "Persona" : m.generado_por_ia ? "IA     " : "Equipo "}: ${m.contenido?.replace(/\n+/g, " ")}`);
  return data ?? [];
}
const salidaDe = async (conv: string, desde = 0) => {
  for (let i = 0; i < 80; i++) {
    const { count } = await db.from("wa_mensajes").select("id", { count: "exact", head: true }).eq("conversacion_id", conv).eq("generado_por_ia", true);
    if ((count ?? 0) > 2 + desde) return;
    await dormir(0.25);
  }
  throw new Error("La IA no contestó en 20 s.");
};

console.log(`Espera antes de contestar: ${esperaSegundos} s`);
await limpiar();
try {
  console.log("\n── 1. Se cruza con la respuesta (caso Cato)");
  const a = await crear();
  const a1 = await llega(a, "Yo estoy avisando si puedo viajar");
  await salidaDe(a);
  const a2 = await llega(a, "No cuento con el dinero", 2);
  await Promise.all([a1.tarea, a2.tarea]);
  const ca = await chat(a);
  revisar("el segundo mensaje recibe respuesta", ca.at(-1)?.generado_por_ia && ca.filter((m) => m.generado_por_ia).length === 2);

  // Con varios tiempos, porque la lectura previa y el modelo tardan distinto cada vez.
  console.log("\n── 2. Llega mientras la IA piensa o envía");
  const tiempos = [0.8, 1.4, 2, 2.6, 3.2, 3.8];
  const chats = await Promise.all(
    tiempos.map(async (t) => {
      const b = await crear();
      const b1 = await llega(b, "Sí claro, llego el 26 de diciembre");
      await dormir(esperaSegundos + t);
      const b2 = await llega(b, "Regálame la dirección");
      await Promise.all([b1.tarea, b2.tarea]);
      return b;
    })
  );
  for (const [k, b] of chats.entries()) {
    console.log(`   a los ${tiempos[k]} s de empezar a contestar:`);
    const cb = await chat(b);
    const pos = cb.findIndex((m) => m.contenido === "Regálame la dirección");
    const salidas = cb.filter((m) => m.generado_por_ia);
    revisar("le contesta la dirección", /direcci[oó]n|soledad|sede/i.test(salidas.at(-1)?.contenido ?? ""));
    // Dos solo si la primera ya había salido cuando escribió.
    revisar("no contesta doble", salidas.length === 1 || (salidas.length === 2 && cb.findIndex((m) => m.generado_por_ia) <= pos + 1));
  }

  console.log("\n── 3. Ráfaga de tres mensajes seguidos");
  const c = await crear();
  const tareas = [];
  for (const t of ["Sí", "me puedo trasladar", "tengo 42 años"]) {
    tareas.push((await llega(c, t)).tarea);
    await dormir(0.8);
  }
  await Promise.all(tareas);
  const cc = await chat(c);
  revisar("una sola respuesta", cc.filter((m) => m.generado_por_ia).length === 1 && cc.at(-1)?.generado_por_ia);

  console.log("\n── 4. Una persona del equipo contesta mientras la IA piensa");
  const d = await crear();
  const d1 = await llega(d, "¿Dónde quedan ustedes?");
  await dormir(esperaSegundos + 0.8);
  await registrarSaliente(d, { ok: true, wamid: `simulado-cruce-${Date.now()}` } as never, { contenido: "Estamos en Soledad, ya le comparto la ubicación." }, "persona@gestivo.test");
  await d1.tarea;
  const cd = await chat(d);
  revisar("la IA no escribe encima", cd.every((m) => !m.generado_por_ia));

  console.log("\n── 5. Un solo mensaje, como siempre");
  const e = await crear();
  await (await llega(e, "Sí, me traslado por mi cuenta")).tarea;
  const ce = await chat(e);
  revisar("una respuesta", ce.filter((m) => m.generado_por_ia).length === 1);
} finally {
  await limpiar();
}
console.log(`\n${ok} OK${fallos.length ? ` · ${fallos.length} con fallo: ${fallos.join("; ")}` : ""}`);
process.exit(fallos.length ? 1 : 0);
