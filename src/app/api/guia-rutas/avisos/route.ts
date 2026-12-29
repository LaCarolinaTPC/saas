import { NextRequest, NextResponse } from "next/server";
import { revalidatePath } from "next/cache";
import { getCurrentPermissions, mensajeSinPermiso, tienePermiso } from "@/lib/permissions";
import { guardarAviso } from "@/lib/ruta/avisos-servidor";
import { AUDIO_MAX_BYTES, type EntradaAviso } from "@/lib/ruta/avisos-reglas";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Crea o cambia un aviso propio de una ruta (Gestivo Ruta). Va por ruta y no
 * por server action porque puede traer la grabación de la voz: es un archivo.
 *
 * multipart/form-data: `datos` (JSON: ruta, id o null, y el aviso) y,
 * opcionales, `audio` (grabación ya lista en el navegador) con `audio_seg`.
 */
export async function POST(req: NextRequest) {
  const perms = await getCurrentPermissions();
  if (!perms.isAdmin && !tienePermiso(perms, "guia_rutas.editar")) {
    return NextResponse.json({ ok: false, error: mensajeSinPermiso(perms, "No tienes permiso para editar la guía de las rutas.") }, { status: 403 });
  }

  let form: FormData;
  let datos: { ruta?: unknown; id?: unknown; aviso?: unknown };
  try {
    form = await req.formData();
    datos = JSON.parse(String(form.get("datos") ?? ""));
  } catch {
    return NextResponse.json({ ok: false, error: "No se pudo leer el formulario." }, { status: 400 });
  }
  const ruta = typeof datos.ruta === "string" ? datos.ruta.trim() : "";
  const id = datos.id == null || datos.id === "" ? null : String(datos.id);
  if (!ruta || ruta.length > 120 || (id && !UUID.test(id)) || !datos.aviso || typeof datos.aviso !== "object") {
    return NextResponse.json({ ok: false, error: "Faltan datos del aviso." }, { status: 400 });
  }
  const audio = form.get("audio");
  if (audio != null && (!(audio instanceof File) || audio.size === 0)) {
    return NextResponse.json({ ok: false, error: "El audio llegó vacío." }, { status: 400 });
  }
  if (audio instanceof File && audio.size > AUDIO_MAX_BYTES) {
    return NextResponse.json({ ok: false, error: "El audio pesa demasiado." }, { status: 413 });
  }

  try {
    const nuevo = await guardarAviso({
      ruta,
      id,
      entrada: datos.aviso as EntradaAviso,
      audio: audio instanceof File ? { archivo: Buffer.from(await audio.arrayBuffer()), seg: Number(form.get("audio_seg")) } : null,
      email: perms.userEmail,
    });
    revalidatePath("/guia-rutas", "layout");
    return NextResponse.json({ ok: true, id: nuevo });
  } catch (e) {
    return NextResponse.json({ ok: false, error: e instanceof Error ? e.message : String(e) }, { status: 400 });
  }
}
