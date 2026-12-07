// Reactivar la IA en un chat (pedido de GH del 7-dic-2026): actúa de una vez, sin esperar a que escriban.
// Reproduce el caso de soporte (chat pasado a un reclutador; la persona volvió a escribir y nadie contestó).
//
// Solo en desarrollo y con teléfonos inventados: WhatsApp queda simulado. Usa la IA de verdad (unos centavos).
// Borra todo al terminar.
//   npx tsx --env-file=.env.local --tsconfig tsconfig.json scripts/seleccion-probar-reactivar-ia.mts
import { createAdminClient } from "@/lib/supabase/admin";
import { whatsappDePruebaPermitido } from "@/lib/entorno-pruebas";
import { retomarChat } from "@/lib/comunicaciones/retomar-servidor";

if (process.env.GESTIVO_ENTORNO !== "desarrollo") throw new Error("Solo en desarrollo.");
const db = createAdminClient();
const PREFIJO = "570000077";
let ok = 0;
const fallos: string[] = [];
const revisar = (nombre: string, condicion: unknown, detalle?: unknown) => {
  if (condicion) ok++;
  else fallos.push(nombre);
  console.log(`  ${condicion ? "✔" : "✘"} ${nombre}${condicion || detalle === undefined ? "" : ` → ${JSON.stringify(detalle).slice(0, 500)}`}`);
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

type M = ["entrante" | "saliente", number, string, string?];
let n = 0;
/** Crea el chat; cada mensaje lleva los minutos que hace que se escribió. */
async function crear(mensajes: M[]): Promise<string> {
  const telefono = `${PREFIJO}${String(++n).padStart(3, "0")}`;
  if (await whatsappDePruebaPermitido(telefono)) throw new Error("El teléfono de la prueba recibe de verdad.");
  const at = (min: number) => new Date(Date.now() - min * 60_000).toISOString();
  const { data: contacto, error: e1 } = await db.from("wa_contactos").insert({ telefono, nombre: "Ecf" }).select("id").single();
  if (e1) throw new Error(e1.message);
  const entrantes = mensajes.filter((m) => m[0] === "entrante");
  const { data: conv, error: e2 } = await db
    .from("wa_conversaciones")
    .insert({ contacto_id: contacto.id, estado: "abierta", agente_pausado: false, ultimo_mensaje_at: at(mensajes.at(-1)![1]), ultimo_entrante_at: at(entrantes.at(-1)![1]) })
    .select("id")
    .single();
  if (e2) throw new Error(e2.message);
  const { error: e3 } = await db.from("wa_mensajes").insert(
    mensajes.map(([direccion, min, contenido, enviado_por]) => ({ conversacion_id: conv.id, direccion, contenido, enviado_por: enviado_por ?? null, generado_por_ia: enviado_por === "Agente IA", estado: direccion === "saliente" ? "read" : null, timestamp: at(min) }))
  );
  if (e3) throw new Error(e3.message);
  return conv.id as string;
}
async function nuevos(id: string, desde: number) {
  const { data } = await db.from("wa_mensajes").select("direccion, contenido, plantilla, enviado_por, estado, wamid").eq("conversacion_id", id).order("timestamp", { ascending: true });
  return (data ?? []).slice(desde);
}
const estado = async (id: string) => (await db.from("wa_conversaciones").select("agente_pausado, requiere_humano, reactivacion_paso, reactivacion_ultimo_at").eq("id", id).single()).data!;

const PREVIA = (b: number): M[] => [
  ["entrante", b + 8, "¡Hola! Quiero más información."],
  ["saliente", b + 7, "¡Hola! Soy Angie, de Transportes La Carolina. ¿En qué ciudad vives actualmente: Barranquilla, Soledad u otra?", "Agente IA"],
  ["entrante", b + 6, "Me gustaría saber sobre el sueldo y horarios"],
  ["entrante", b + 5, "Barranquilla"],
  ["saliente", b + 4, "La información del salario se brinda durante el proceso de la prueba de manejo. Sobre los horarios, le orientará un reclutador.\nGracias por su paciencia. Le paso su mensaje a un reclutador del equipo, que le responderá por este mismo WhatsApp.", "Agente IA"],
];
const PASA_A_PERSONA = /reclutador|te (va a |van a )?(responder|llamar)[aá]?n? (alguien|una persona)|paso (tu|su) mensaje/i;

await limpiar();
try {
  console.log("\n── 1. El caso: escribió hace dos días y la ventana está cerrada");
  const a = await crear([...PREVIA(27 * 1440), ["entrante", 53 * 60, "¡Hola! Quiero más información."]]);
  const ra = await retomarChat(a, "agente");
  console.log(`     Aviso: ${ra.aviso}`);
  const ma = await nuevos(a, 6);
  console.log(`     Le llega: ${ma[0]?.contenido}`);
  revisar("sale un mensaje de una vez", ma.length === 1 && !ra.tarea, ma);
  revisar("es la plantilla aprobada que invita a preguntar", ma[0]?.plantilla === "sel_reactivacion_2", ma[0]);
  revisar("quedó simulado (no salió de verdad)", String(ma[0]?.wamid).startsWith("simulado-"), ma[0]);
  const ea = await estado(a);
  revisar("cuenta como aviso de la reactivación automática", ea.reactivacion_paso === 2 && ea.reactivacion_ultimo_at, ea);
  revisar("la IA sigue activa", !ea.agente_pausado && !ea.requiere_humano, ea);
  const otra = await retomarChat(a, "manual");
  console.log(`     Segundo clic: ${otra.aviso}`);
  revisar("pausar y reactivar no lo repite", (await nuevos(a, 6)).length === 1);

  console.log("\n── 2. Dos clics a la vez");
  const b = await crear([...PREVIA(27 * 1440), ["entrante", 53 * 60, "¡Hola! Quiero más información."]]);
  await Promise.all([retomarChat(b, "agente"), retomarChat(b, "agente")]);
  revisar("sale un solo mensaje", (await nuevos(b, 6)).length === 1, await nuevos(b, 6));

  const conIa = async (titulo: string, mensajes: M[], motivo: string) => {
    console.log(`\n── ${titulo}`);
    const id = await crear(mensajes);
    const r = await retomarChat(id, motivo);
    console.log(`     Aviso: ${r.aviso}`);
    await r.tarea?.();
    const m = await nuevos(id, mensajes.length);
    for (const x of m) console.log(`     IA: ${x.contenido}`);
    const e = await estado(id);
    revisar("la IA escribe", m.length >= 1 && m[0].enviado_por === "Agente IA", m);
    revisar("no lo vuelve a pasar a una persona", !e.agente_pausado && !m.some((x) => PASA_A_PERSONA.test(x.contenido ?? "")), { e, m });
    return m;
  };
  await conIa("3. Igual, pero con la ventana abierta (escribió hace 20 min)", [...PREVIA(27 * 1440), ["entrante", 20, "¡Hola! Quiero más información."]], "agente");
  await conIa("4. La IA se despidió hace 4 min y la persona no ha vuelto a escribir", PREVIA(0), "agente");
  await conIa("5. Pidió hablar con un asesor y el equipo se lo devolvió a la IA", [...PREVIA(27 * 1440).slice(0, 2), ["entrante", 30, "Barranquilla"], ["entrante", 29, "quiero hablar con un asesor"]], "solicitud");

  console.log("\n── 6. Alguien del equipo le acaba de escribir");
  const f = await crear([...PREVIA(60), ["saliente", 3, "Buenas tardes, ¿tiene licencia C2?", "persona@gestivo.test"]]);
  const rf = await retomarChat(f, "manual");
  console.log(`     Aviso: ${rf.aviso}`);
  revisar("no le escribe encima", !rf.tarea && (await nuevos(f, 6)).length === 0);
} finally {
  await limpiar();
}
console.log(`\n${ok} OK, ${fallos.length} con fallo${fallos.length ? `:\n - ${fallos.join("\n - ")}` : ""}`);
process.exit(fallos.length ? 1 : 0);
