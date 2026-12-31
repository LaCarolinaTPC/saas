import { estadoVinculo, limiteEstado } from "@/lib/ruta/tabletas-servidor";

export const dynamic = "force-dynamic";
const SIN_CACHE = { "Cache-Control": "no-store" };

/** La app pregunta si ya la vincularon; la clave se entrega una sola vez. El token va en el cuerpo, no en la URL. */
export async function POST(req: Request) {
  const token = ((await req.json().catch(() => null)) as { token?: unknown } | null)?.token;
  if (typeof token !== "string" || !/^[A-Za-z0-9_-]{43}$/.test(token)) return Response.json({ error: "Falta el token." }, { status: 400, headers: SIN_CACHE });
  if (!limiteEstado.permite(token)) return Response.json({ error: "Demasiadas solicitudes." }, { status: 429, headers: SIN_CACHE });
  try {
    const r = await estadoVinculo(token);
    return Response.json(r, { status: r.estado === "desconocida" ? 404 : 200, headers: SIN_CACHE });
  } catch (e) {
    console.error("[ruta] estado de vinculación:", e);
    return Response.json({ error: "No se pudo consultar." }, { status: 500, headers: SIN_CACHE });
  }
}
