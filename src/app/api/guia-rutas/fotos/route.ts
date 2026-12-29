import { NextRequest, NextResponse } from "next/server";
import { revalidatePath } from "next/cache";
import { getCurrentPermissions, mensajeSinPermiso, tienePermiso } from "@/lib/permissions";
import { FOTO_MAX_BYTES, subirFotoGuia } from "@/lib/ruta/guia-servidor";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Foto de un punto de marcación, de la salida de una ruta o de un aviso (Gestivo Ruta).
 * Va por ruta y no por server action, como el KML: es un archivo.
 *
 * multipart/form-data: archivo (ya reducido en el navegador, WebP o JPEG) y
 * uno de punto_id, salida_ruta o aviso_id; opcionales ancho, alto y tomada_at.
 */
export async function POST(req: NextRequest) {
  const perms = await getCurrentPermissions();
  if (!perms.isAdmin && !tienePermiso(perms, "guia_rutas.editar")) {
    return NextResponse.json({ ok: false, error: mensajeSinPermiso(perms, "No tienes permiso para editar la guía de las rutas.") }, { status: 403 });
  }

  let form: FormData;
  try {
    form = await req.formData();
  } catch {
    return NextResponse.json({ ok: false, error: "No se pudo leer el formulario." }, { status: 400 });
  }
  const puntoId = String(form.get("punto_id") ?? "").trim();
  const salidaRuta = String(form.get("salida_ruta") ?? "").trim();
  const avisoId = String(form.get("aviso_id") ?? "").trim();
  if ([puntoId, salidaRuta, avisoId].filter(Boolean).length !== 1 || (puntoId && !UUID.test(puntoId)) || (avisoId && !UUID.test(avisoId)) || salidaRuta.length > 120) {
    return NextResponse.json({ ok: false, error: "Indique el punto, la salida o el aviso de la foto." }, { status: 400 });
  }
  const archivo = form.get("archivo");
  if (!(archivo instanceof File) || archivo.size === 0) {
    return NextResponse.json({ ok: false, error: "Adjunte la foto." }, { status: 400 });
  }
  if (archivo.size > FOTO_MAX_BYTES) {
    return NextResponse.json({ ok: false, error: "La foto pesa demasiado después de reducirla." }, { status: 413 });
  }
  const entero = (k: string) => {
    const n = Math.trunc(Number(form.get(k)));
    return Number.isFinite(n) && n > 0 && n < 20000 ? n : null;
  };
  const tomada = new Date(String(form.get("tomada_at") ?? ""));

  try {
    await subirFotoGuia({
      destino: puntoId ? { puntoId } : avisoId ? { avisoId } : { salidaRuta },
      archivo: Buffer.from(await archivo.arrayBuffer()),
      ancho: entero("ancho"),
      alto: entero("alto"),
      tomadaAt: Number.isNaN(tomada.getTime()) ? null : tomada.toISOString(),
      email: perms.userEmail,
    });
    revalidatePath("/guia-rutas", "layout");
    return NextResponse.json({ ok: true });
  } catch (e) {
    return NextResponse.json({ ok: false, error: e instanceof Error ? e.message : String(e) }, { status: 400 });
  }
}
