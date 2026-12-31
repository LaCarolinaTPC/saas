import { aspirantesParaEquipo } from "@/lib/ruta/practicas-servidor";
import { identificarEquipo, listaParaEquipo } from "@/lib/ruta/tabletas-servidor";

export const dynamic = "force-dynamic";
const SIN_CACHE = { "Cache-Control": "no-store" };

/** Las rutas publicadas, quiénes las están aprendiendo y de dónde bajar cada archivo. Con 401 la app borra lo que bajó: solo si la clave no vale. */
export async function GET(req: Request) {
  try {
    if (!(await identificarEquipo(req))) return Response.json({ error: "Equipo no autorizado." }, { status: 401, headers: SIN_CACHE });
    const [lista, aspirantes] = await Promise.all([listaParaEquipo(), aspirantesParaEquipo()]);
    return Response.json({ ...lista, aspirantes }, { headers: SIN_CACHE });
  } catch (e) {
    console.error("[ruta] paquete:", e);
    return Response.json({ error: "No se pudieron preparar las rutas." }, { status: 500, headers: SIN_CACHE });
  }
}
