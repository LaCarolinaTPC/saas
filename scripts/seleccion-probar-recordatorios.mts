// Recordatorios a quien no contesta (16-dic-2026): uno a las 4 h, no dos el mismo día y un tope por semana.
// Corre el cron de verdad (ejecutarSeguimiento) en una fecha futura, donde solo existen los chats de prueba:
// así no toca los demás chats de la base de desarrollo.
//
// Solo en desarrollo: los teléfonos son inventados y WhatsApp está simulado. Borra todo al terminar.
//   npx tsx --conditions=react-server --env-file=.env.local scripts/seleccion-probar-recordatorios.mts
import { createAdminClient } from "@/lib/supabase/admin";
import { ejecutarSeguimiento, leerConfigSeguimiento } from "@/lib/comunicaciones/seguimiento-ejecutar";
import { FIRMA_SEGUIMIENTO } from "@/lib/comunicaciones/insistencias";

if (process.env.GESTIVO_ENTORNO !== "desarrollo") throw new Error("Solo en desarrollo (WhatsApp simulado).");
const db = createAdminClient();
const TEL = "5730000217";
const ahora = new Date("2027-06-15T10:00:00-05:00");
const hace = (h: number) => new Date(ahora.getTime() - h * 3_600_000).toISOString();
let ok = 0;
let mal = 0;
const revisar = (nombre: string, condicion: boolean, detalle?: unknown) => {
  if (condicion) ok++;
  else mal++;
  console.log(`  ${condicion ? "✔" : "✘"} ${nombre}${condicion ? "" : ` → ${JSON.stringify(detalle)}`}`);
};

async function limpiar() {
  const { data } = await db.from("wa_contactos").select("id").like("telefono", `${TEL}%`);
  const ids = (data ?? []).map((x) => x.id as string);
  if (!ids.length) return;
  const { data: convs } = await db.from("wa_conversaciones").select("id").in("contacto_id", ids);
  const v = (convs ?? []).map((x) => x.id as string);
  if (v.length) await db.from("wa_mensajes").delete().in("conversacion_id", v);
  await db.from("wa_conversaciones").delete().in("contacto_id", ids);
  await db.from("wa_contactos").delete().in("id", ids);
}

/** Escribió hace `entrante` h, le contestamos hace `nuestro` h y ya se le había insistido hace `antes` h. */
let n = 0;
async function crear(entrante: number, nuestro: number, antes: { h: number; plantilla?: string; estado?: string }[] = []) {
  const { data: c, error } = await db.from("wa_contactos").insert({ telefono: `${TEL}${String(++n).padStart(2, "0")}` }).select("id").single();
  if (error) throw new Error(error.message);
  const { data: conv, error: e2 } = await db
    .from("wa_conversaciones")
    .insert({ contacto_id: c.id, ultimo_entrante_at: hace(entrante), ultimo_mensaje_at: hace(nuestro), seguimiento_enviado_at: antes.length ? hace(Math.min(...antes.map((a) => a.h))) : null, seguimiento_conteo: antes.length ? 1 : 0 })
    .select("id")
    .single();
  if (e2) throw new Error(e2.message);
  const { error: e3 } = await db.from("wa_mensajes").insert([
    ...antes.map((a) => ({ conversacion_id: conv.id, direccion: "saliente", contenido: "¿Sigues ahí?", timestamp: hace(a.h), estado: a.estado ?? "read", enviado_por: a.plantilla ? "Selección automática" : FIRMA_SEGUIMIENTO, plantilla: a.plantilla ?? null })),
    { conversacion_id: conv.id, direccion: "entrante", contenido: "Hola, buenos días", timestamp: hace(entrante), estado: null, enviado_por: null, plantilla: null },
    { conversacion_id: conv.id, direccion: "saliente", contenido: "¿En qué ciudad vives?", timestamp: hace(nuestro), estado: "read", enviado_por: "Agente IA", plantilla: null },
  ]);
  if (e3) throw new Error(e3.message);
  return conv.id as string;
}
const recibio = async (id: string) => {
  const { data } = await db.from("wa_conversaciones").select("seguimiento_enviado_at").eq("id", id).single();
  return !!data?.seguimiento_enviado_at && Date.parse(data.seguimiento_enviado_at as string) === ahora.getTime();
};

await limpiar();
try {
  const { config } = await leerConfigSeguimiento();
  console.log(`── Configuración: ${config.horasEspera} h, ${config.maxRecordatorios} vez`);
  const casos: [string, string, boolean][] = [
    ["lleva 5 h callado: se le recuerda", await crear(5.2, 5), true],
    ["lleva 3 h callado: todavía no", await crear(3.2, 3), false],
    ["ya se le recordó hoy, contestó y se calló: otra vez no", await crear(5.2, 5, [{ h: 9 }]), false],
    ["se le recordó ayer, contestó y se calló: sí", await crear(5.2, 5, [{ h: 26 }]), true],
    ["tres en la semana (uno de reactivación): no más", await crear(5.2, 5, [{ h: 30 }, { h: 80, plantilla: "sel_reactivacion_1" }, { h: 150 }]), false],
    ["el que no salió no cuenta", await crear(5.2, 5, [{ h: 30 }, { h: 80, plantilla: "sel_reactivacion_1", estado: "failed" }, { h: 150 }]), true],
  ];
  const r = await ejecutarSeguimiento(ahora);
  for (const [nombre, id, esperado] of casos) revisar(nombre, (await recibio(id)) === esperado, r);
  const r2 = await ejecutarSeguimiento(new Date(ahora.getTime() + 5 * 3_600_000));
  revisar("cinco horas después, al mismo silencio no se le repite (solo entra el que llevaba 3 h)", r2.recordados === 1, r2);
} finally {
  await limpiar();
}
console.log(`\n${ok} bien, ${mal} mal`);
process.exit(mal ? 1 : 0);
