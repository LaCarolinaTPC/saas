"use server";

/** Tesorería › Parámetros: a qué correos se avisa cuando falla una sincronización. */
import { revalidatePath } from "next/cache";
import { canAccess, getCurrentPermissions, tienePermiso } from "@/lib/permissions";
import { logTesoreriaAudit } from "@/lib/devengados/audit";
import { setSettingValue } from "@/lib/settings";
import { CLAVE_CORREOS, leerCorreos } from "./aviso";
import { SISTEMAS, type Problema } from "./problemas";
import { correosAviso, enviarPrueba, problemasActuales } from "./servidor";

const MAX_CORREOS = 20;

export interface AvisosSincronizacion {
  /** null si no se pudieron leer: la pantalla no deja guardar encima a ciegas. */
  correos: string[] | null;
  /** Lo que hay por resolver ahora; null si no se pudo revisar. */
  sistemas: { id: string; nombre: string; problemas: Pick<Problema, "clave" | "titulo" | "queHacer">[] }[] | null;
  puedeEditar: boolean;
}

async function permisos() {
  const perms = await getCurrentPermissions();
  const tesoreria = canAccess(perms, "tesoreria");
  return {
    perms,
    ver: tesoreria && tienePermiso(perms, "tesoreria.parametros.ver"),
    editar: tesoreria && tienePermiso(perms, "tesoreria.parametros.editar"),
  };
}

export async function getAvisosSincronizacion(): Promise<AvisosSincronizacion> {
  const { ver, editar } = await permisos();
  if (!ver) return { correos: null, sistemas: null, puedeEditar: false };
  const anotar = (e: unknown): null => {
    console.error("[avisos sincronización]", e);
    return null;
  };
  const [correos, problemas] = await Promise.all([correosAviso().catch(anotar), problemasActuales().catch(anotar)]);
  // El detalle técnico va solo en el correo.
  const sistemas =
    problemas &&
    Object.entries(SISTEMAS).map(([id, nombre]) => ({
      id,
      nombre,
      problemas: problemas.filter((p) => p.sistema === id).map(({ clave, titulo, queHacer }) => ({ clave, titulo, queHacer })),
    }));
  return { correos, sistemas, puedeEditar: editar };
}

export async function guardarCorreosSincronizacion(texto: string): Promise<{ ok: boolean; texto: string; correos?: string[] }> {
  try {
    const { perms, editar } = await permisos();
    if (!editar) return { ok: false, texto: "No tiene permiso para cambiar los parámetros." };
    const { correos, malos } = leerCorreos(String(texto ?? ""));
    if (malos.length) return { ok: false, texto: `Revise ${malos.length === 1 ? "este correo" : "estos correos"}: ${malos.join(", ")}` };
    if (correos.length > MAX_CORREOS) return { ok: false, texto: `Son demasiados correos (máximo ${MAX_CORREOS}).` };
    await setSettingValue(CLAVE_CORREOS, correos.join(", "), perms.userId ?? undefined);
    await logTesoreriaAudit({ accion: "sincronizacion_avisos_correos", modulo: "sincronizacion", resultado: "exitoso", rol: perms.rol, detalle: { correos } });
    revalidatePath("/tesoreria/devengados/parametros");
    return {
      ok: true,
      correos,
      texto: correos.length
        ? `Guardado. Se avisará a ${correos.length === 1 ? "1 correo" : `${correos.length} correos`}.`
        : "Guardado. No se avisará a nadie hasta que escriba un correo.",
    };
  } catch (e) {
    return { ok: false, texto: e instanceof Error ? e.message : "No se pudo guardar." };
  }
}

export async function probarCorreosSincronizacion(): Promise<{ ok: boolean; texto: string }> {
  try {
    const { perms, editar } = await permisos();
    if (!editar) return { ok: false, texto: "No tiene permiso para enviar la prueba." };
    return await enviarPrueba(perms.userEmail ?? null);
  } catch (e) {
    return { ok: false, texto: e instanceof Error ? e.message : "No se pudo enviar." };
  }
}
