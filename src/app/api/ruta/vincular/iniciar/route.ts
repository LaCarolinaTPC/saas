import { ipDe } from "@/lib/pantalla/dispositivos";
import { iniciarVinculo, limiteIniciar } from "@/lib/ruta/tabletas-servidor";

export const dynamic = "force-dynamic";
const SIN_CACHE = { "Cache-Control": "no-store" };

/** La app pide un código de 6 dígitos. Sin sesión: no abre nada hasta que alguien lo escriba en /tabletas. */
export async function POST(req: Request) {
  const ip = ipDe(req);
  if (!limiteIniciar.permite(ip ?? "sin-ip")) return Response.json({ error: "Demasiadas solicitudes. Intente en un minuto." }, { status: 429, headers: SIN_CACHE });
  try {
    return Response.json(await iniciarVinculo(ip), { headers: SIN_CACHE });
  } catch (e) {
    console.error("[ruta] iniciar vinculación:", e);
    return Response.json({ error: "No se pudo generar un código." }, { status: 500, headers: SIN_CACHE });
  }
}
