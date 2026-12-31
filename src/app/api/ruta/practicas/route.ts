import { leerPractica } from "@/lib/ruta/practica-reglas";
import { guardarPractica } from "@/lib/ruta/practicas-servidor";
import { identificarEquipo } from "@/lib/ruta/tabletas-servidor";

export const dynamic = "force-dynamic";
const SIN_CACHE = { "Cache-Control": "no-store" };
const RECORRIDO_MAX = 2 * 1024 * 1024;

/**
 * Una práctica con su recorrido. Repetirla no la duplica. Con 200, 400 o 410 la
 * tableta la quita de su cola; con cualquier otra cosa la vuelve a mandar.
 */
export async function POST(req: Request) {
  const responder = (cuerpo: object, status = 200) => Response.json(cuerpo, { status, headers: SIN_CACHE });
  try {
    const equipo = await identificarEquipo(req);
    if (!equipo) return responder({ error: "Equipo no autorizado." }, 401);
    const texto = await req.text();
    let cuerpo: { practica?: unknown; recorrido?: unknown } | null = null;
    try {
      cuerpo = JSON.parse(texto);
    } catch {
      // Se cortó a la mitad: que lo mande de nuevo.
      return responder({ error: "Llegó incompleta." }, 422);
    }
    const practica = leerPractica(cuerpo?.practica);
    const r = cuerpo?.recorrido ?? null;
    const recorrido = typeof r === "string" ? Buffer.from(r, "base64") : null;
    // 1f 8b: gzip.
    const malo = r !== null && (!recorrido || recorrido.length > RECORRIDO_MAX || recorrido[0] !== 0x1f || recorrido[1] !== 0x8b);
    if (!practica || malo) return responder({ error: "Práctica no válida." }, 400);
    const quedo = await guardarPractica(equipo.id, practica, recorrido);
    return quedo === "guardada" ? responder({ ok: true }) : responder({ error: "Ese aspirante ya no está en Gestivo." }, 410);
  } catch (e) {
    console.error("[ruta] practicas:", e);
    return responder({ error: "No se pudo guardar." }, 500);
  }
}
