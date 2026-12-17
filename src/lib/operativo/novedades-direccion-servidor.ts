/**
 * Verificación de una dirección con la Address Validation API de Google (17-dic-2026). Solo
 * servidor.
 *
 * La llave va en GOOGLE_MAPS_API_KEY (Google Cloud › APIs y servicios › Credenciales, con la
 * «Address Validation API» habilitada, que es la que tiene el proyecto de la empresa). Sin llave
 * no se verifica y la pantalla lo dice. Google cobra por consulta pasado el cupo gratis del mes,
 * así que no se llama al escribir sino al guardar o al pulsar el botón.
 */
import { consultaGoogle, leerRespuestaGoogle, partesGoogle, SIN_LLAVE_GOOGLE, type DireccionGoogle } from "./novedades-direccion";
import type { DireccionCo } from "@/lib/direccion-colombia";

const URL_VALIDACION = "https://addressvalidation.googleapis.com/v1:validateAddress";
/** Corto: al guardar una novedad no se espera a Google más que esto. */
const TIMEOUT_MS = 6000;

export function googleConfigurado(): boolean {
  return Boolean(process.env.GOOGLE_MAPS_API_KEY?.trim());
}

export type ResultadoGoogle = { ok: true; resultado: DireccionGoogle } | { ok: false; error: string; sinLlave?: boolean };

function errorLegible(status: number, cuerpo: { error?: { message?: string; status?: string } } | null): string {
  const msg = cuerpo?.error?.message ?? "";
  if (/API key not valid/i.test(msg)) return "Google no acepta la llave (GOOGLE_MAPS_API_KEY): revise que esté bien copiada.";
  if (status === 403) return "Google rechazó la consulta: revise que la llave (GOOGLE_MAPS_API_KEY) tenga habilitada la Address Validation API y facturación activa.";
  if (status === 429) return "Google no está recibiendo más consultas por ahora (cupo agotado). Intente más tarde.";
  if (status === 400) return "Google no entendió la dirección.";
  return `Google respondió con error (${status}). Intente otra vez.`;
}

export async function verificarDireccionEnGoogle(
  n: { direccion?: Partial<DireccionCo> | null; lugar?: string | null; ciudad?: string | null },
  por: string | null
): Promise<ResultadoGoogle> {
  const llave = process.env.GOOGLE_MAPS_API_KEY?.trim();
  if (!llave) return { ok: false, error: SIN_LLAVE_GOOGLE, sinLlave: true };
  const p = partesGoogle(n);
  if (!p) return { ok: false, error: "La novedad no tiene dirección para verificar." };
  const address = { regionCode: "CO", addressLines: [p.linea], ...(p.ciudad ? { locality: p.ciudad } : {}), ...(p.departamento ? { administrativeArea: p.departamento } : {}) };
  let status = 0;
  let json: { result?: unknown; error?: { message?: string; status?: string } } | null = null;
  try {
    const r = await fetch(URL_VALIDACION, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Goog-Api-Key": llave },
      body: JSON.stringify({ address }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
      cache: "no-store",
    });
    status = r.status;
    json = await r.json().catch(() => null);
  } catch (e) {
    const tardo = e instanceof Error && (e.name === "TimeoutError" || e.name === "AbortError");
    return { ok: false, error: tardo ? "Google tardó demasiado en responder. Intente otra vez." : "No se pudo consultar a Google. Intente otra vez." };
  }
  if (status !== 200 || !json) {
    console.error("[novedades] Address Validation API:", status, json?.error?.status, json?.error?.message);
    return { ok: false, error: errorLegible(status, json) };
  }
  return { ok: true, resultado: { ...leerRespuestaGoogle(json, p.ciudad || null), consulta: consultaGoogle(n), at: new Date().toISOString(), por } };
}
