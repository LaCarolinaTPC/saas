import { leerInforme } from "@/lib/ruta/tabletas-reglas";
import { identificarEquipo, recibirInforme } from "@/lib/ruta/tabletas-servidor";

export const dynamic = "force-dynamic";
const SIN_CACHE = { "Cache-Control": "no-store" };

/** Con qué quedó el equipo después de actualizar: es lo que muestra /tabletas. */
export async function POST(req: Request) {
  try {
    const equipo = await identificarEquipo(req);
    if (!equipo) return Response.json({ error: "Equipo no autorizado." }, { status: 401, headers: SIN_CACHE });
    const informe = leerInforme(await req.json().catch(() => null));
    if (!informe) return Response.json({ error: "Informe no válido." }, { status: 400, headers: SIN_CACHE });
    await recibirInforme(equipo.id, informe);
    return Response.json({ ok: true }, { headers: SIN_CACHE });
  } catch (e) {
    console.error("[ruta] informe:", e);
    return Response.json({ error: "No se pudo guardar." }, { status: 500, headers: SIN_CACHE });
  }
}
