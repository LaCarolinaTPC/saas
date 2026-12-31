import { aspirantesParaEquipo } from "@/lib/ruta/practicas-servidor";
import { prestamoDeEquipo } from "@/lib/ruta/prestamos-servidor";
import { identificarEquipo, listaParaEquipo } from "@/lib/ruta/tabletas-servidor";

export const dynamic = "force-dynamic";
const SIN_CACHE = { "Cache-Control": "no-store" };

/** Las rutas publicadas, quiénes las están aprendiendo, a quién se le entregó el equipo y de dónde bajar cada archivo. Con 401 la app borra lo que bajó: solo si la clave no vale. */
export async function GET(req: Request) {
  try {
    const equipo = await identificarEquipo(req);
    if (!equipo) return Response.json({ error: "Equipo no autorizado." }, { status: 401, headers: SIN_CACHE });
    const [lista, aspirantes, prestamo] = await Promise.all([listaParaEquipo(), aspirantesParaEquipo(), prestamoDeEquipo(equipo.id)]);
    return Response.json({ ...lista, aspirantes, prestamo }, { headers: SIN_CACHE });
  } catch (e) {
    console.error("[ruta] paquete:", e);
    return Response.json({ error: "No se pudieron preparar las rutas." }, { status: 500, headers: SIN_CACHE });
  }
}
