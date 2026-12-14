/**
 * Revisa las sincronizaciones y avisa por correo (reglas en problemas.ts y
 * aviso.ts). Solo servidor. La llama /api/cron/vigilar-sincronizaciones cada
 * hora: va aparte de los crons que sincronizan, porque si uno no arranca o se
 * corta tampoco podría avisar.
 */
import { createAdminClient } from "@/lib/supabase/admin";
import { enviarCorreo } from "@/lib/correo/enviar";
import { urlApp } from "@/lib/seleccion/notificaciones-servidor";
import { setSettingValue } from "@/lib/settings";
import type { CorridaGema } from "@/lib/gema/corridas";
import {
  CLAVE_CORREOS,
  CLAVE_ESTADO,
  armarCorreo,
  decidirAviso,
  leerCorreos,
  leerEstadoAviso,
  type EstadoAviso,
  type TipoAviso,
} from "./aviso";
import {
  CLAVE_PASOS,
  SISTEMAS,
  diasTimbradas,
  leerPasos,
  problemasDeBiometrico,
  problemasDeGema,
  problemasDeGps,
  problemasDeMgx,
  problemasDePasos,
  problemasDeRiesgo,
  problemasDeTimbradas,
  problemasDeTrm,
  type CorridaMgx,
  type EstadoTabla,
  type PasosGema,
  type Problema,
  type Sistema,
  type TablaMgx,
} from "./problemas";

const enDesarrollo = () => process.env.GESTIVO_ENTORNO?.trim().toLowerCase() === "desarrollo";
const urlParametros = () => `${urlApp()}/tesoreria/devengados/parametros`;

/**
 * Lee los ajustes sin callar el error (getSettingValue devuelve null): un fallo
 * de lectura no puede parecer «nunca se ha avisado» y repetir el correo.
 */
async function leerAjustesAviso(): Promise<{ correos: string[]; estado: EstadoAviso | null }> {
  const { data, error } = await createAdminClient().from("app_settings").select("key, value").in("key", [CLAVE_CORREOS, CLAVE_ESTADO]);
  if (error) throw new Error(`leer avisos de sincronización: ${error.message}`);
  const valor = (k: string) => ((data ?? []).find((x) => x.key === k)?.value as string | null | undefined) ?? "";
  return { correos: leerCorreos(valor(CLAVE_CORREOS)).correos, estado: leerEstadoAviso(valor(CLAVE_ESTADO)) };
}

export async function correosAviso(): Promise<string[]> {
  return (await leerAjustesAviso()).correos;
}

// ── Lecturas, una por sistema ───────────────────────────────────────────────

/** Lo leído, o el error de la base como excepción. */
async function leer<T>(consulta: PromiseLike<{ data: unknown; error: { message: string } | null }>): Promise<T> {
  const { data, error } = await consulta;
  if (error) throw new Error(error.message);
  return data as T;
}

type Db = ReturnType<typeof createAdminClient>;
const hace = (ahora: Date, horas: number) => new Date(ahora.getTime() - horas * 3_600_000).toISOString();

const corridasGema = (db: Db, ahora: Date) =>
  leer<CorridaGema[]>(
    db.from("gema_corridas").select("*").gte("iniciada_at", hace(ahora, 48)).order("iniciada_at", { ascending: false }).limit(100)
  );
const tablasGema = (db: Db) => leer<EstadoTabla[]>(db.from("gema_sync_state").select("dataset, last_synced_date, last_run_at, status, error"));

const REVISIONES: Record<Sistema, (db: Db, ahora: Date) => Promise<Problema[]>> = {
  async gema(db, ahora) {
    const [corridas, tablas] = await Promise.all([corridasGema(db, ahora), tablasGema(db)]);
    return problemasDeGema({ ahora, corridas, tablas });
  },
  async pasos(db, ahora) {
    const [corridas, pasos] = await Promise.all([
      corridasGema(db, ahora),
      leer<{ value: string | null } | null>(db.from("app_settings").select("value").eq("key", CLAVE_PASOS).maybeSingle()),
    ]);
    return problemasDePasos({ ahora, corridas, pasos: leerPasos(pasos?.value) });
  },
  async riesgo(db, ahora) {
    const corridas = await leer<{ ejecutada_at: string; estado: string; error: string | null }[]>(
      db.from("riesgo_corridas").select("ejecutada_at, estado, error").gte("ejecutada_at", hace(ahora, 48)).order("ejecutada_at", { ascending: false }).limit(50)
    );
    return problemasDeRiesgo({ ahora, corridas });
  },
  async timbradas(db, ahora) {
    const fotos = await leer<{ fecha_viaje: string; calculado_at: string }[]>(
      db.from("tesoreria_revision_timbradas_dias").select("fecha_viaje, calculado_at").in("fecha_viaje", diasTimbradas(ahora))
    );
    return problemasDeTimbradas({ ahora, fotos });
  },
  async mgx(db, ahora) {
    const [corridas, tablas] = await Promise.all([
      leer<CorridaMgx[]>(
        db
          .from("mgx_corridas")
          .select("iniciada_at, actualizada_at, origen, estado, error")
          .gte("iniciada_at", hace(ahora, 48))
          .order("iniciada_at", { ascending: false })
          .limit(100)
      ),
      leer<TablaMgx[]>(db.from("mgx_tablas").select("empresa, tabla, activa, estado, ultima_corrida_at, error").order("empresa").order("tabla").limit(1000)),
    ]);
    return problemasDeMgx({ ahora, corridas, tablas });
  },
  async gps(db, ahora) {
    return problemasDeGps({ ahora, tablas: await tablasGema(db) });
  },
  async biometrico(db, ahora) {
    const [envio, huella] = await Promise.all([
      leer<{ recibido_at: string; error: string | null; agente: string | null } | null>(
        db.from("biometrico_envios").select("recibido_at, error, agente").order("recibido_at", { ascending: false }).limit(1).maybeSingle()
      ),
      leer<{ momento: string } | null>(db.from("biometrico_marcaciones").select("momento").order("momento", { ascending: false }).limit(1).maybeSingle()),
    ]);
    return problemasDeBiometrico({ ahora, envio, ultimaHuellaAt: huella?.momento ?? null });
  },
  async trm(db, ahora) {
    const [ajuste, ultima] = await Promise.all([
      leer<{ valor: unknown } | null>(db.from("seleccion_ajustes").select("valor").eq("clave", "trm_automatica").maybeSingle()),
      leer<{ desde: string } | null>(db.from("trm_diaria").select("desde").order("desde", { ascending: false }).limit(1).maybeSingle()),
    ]);
    const automatica = !ajuste || ajuste.valor === true || ajuste.valor === "true";
    return problemasDeTrm({ ahora, automatica, ultima: ultima ? String(ultima.desde).slice(0, 10) : null });
  },
};

/**
 * Los problemas de este momento. Una lectura que falla dos veces se avisa como
 * un problema más y no impide revisar lo demás; si fallan todas, la base no
 * responde y se lanza (no se puede decir ni que hay ni que no hay problemas).
 */
export async function problemasActuales(ahora: Date = new Date()): Promise<Problema[]> {
  const db = createAdminClient();
  const sistemas = Object.keys(REVISIONES) as Sistema[];
  const resultados = await Promise.all(
    sistemas.map(async (s): Promise<{ problemas: Problema[]; error?: string }> => {
      try {
        return { problemas: await REVISIONES[s](db, ahora).catch(() => REVISIONES[s](db, ahora)) };
      } catch (e) {
        const error = e instanceof Error ? e.message : String(e);
        console.error(`[sincronización] revisar ${s}:`, error);
        return {
          error,
          problemas: [
            {
              sistema: s,
              clave: `${s}:lectura`,
              titulo: `No se pudo revisar: ${SISTEMAS[s]}`,
              detalle: `Gestivo no pudo leer su estado, así que no sabe si está al día. Detalle técnico: ${error.slice(0, 300)}`,
              queHacer: "Si el aviso sigue mañana, avise a Sistemas.",
            },
          ],
        };
      }
    })
  );
  if (resultados.every((r) => r.error)) throw new Error(`revisar sincronizaciones: ${resultados[0].error}`);
  return resultados.flatMap((r) => r.problemas);
}

/** Lo llama el cron sync-gema al terminar lo que corre después de los datos. Nunca lanza. */
export async function registrarPasosGema(errores: PasosGema["errores"]): Promise<void> {
  try {
    await setSettingValue(CLAVE_PASOS, JSON.stringify({ at: new Date().toISOString(), errores } satisfies PasosGema));
  } catch (e) {
    console.error("[sincronización] registrar los pasos de GEMA:", e);
  }
}

export interface Revision {
  problemas: string[];
  aviso: TipoAviso | null;
  destinatarios: number;
  motivo?: string;
}

async function guardarEstado(estado: EstadoAviso | null): Promise<void> {
  const { error } = await createAdminClient()
    .from("app_settings")
    .upsert({ key: CLAVE_ESTADO, value: estado ? JSON.stringify(estado) : "", updated_at: new Date().toISOString() }, { onConflict: "key" });
  if (error) throw new Error(`guardar el último aviso de sincronización: ${error.message}`);
}

/** Revisa y, si toca, escribe. Si el correo no sale, no lo da por avisado: la siguiente revisión lo reintenta. */
export async function revisarYAvisar(ahora: Date = new Date()): Promise<Revision> {
  const [{ correos, estado }, problemas] = await Promise.all([leerAjustesAviso(), problemasActuales(ahora)]);
  const claves = problemas.map((p) => p.clave);
  if (!correos.length) return { problemas: claves, aviso: null, destinatarios: 0, motivo: "sin correos configurados" };

  const abierto = estado?.claves.length ? estado : null;
  const tipo = decidirAviso(estado, problemas, ahora);
  if (!tipo) {
    // Se resolvió una parte: se anota, para volver a avisar si esa reaparece.
    if (abierto && abierto.claves.length !== claves.length) await guardarEstado({ ...abierto, claves });
    return { problemas: claves, aviso: null, destinatarios: correos.length };
  }
  const r = await enviarCorreo({
    para: correos,
    ...armarCorreo(tipo, problemas, { url: urlParametros(), desarrollo: enDesarrollo(), desdeAt: abierto?.desdeAt }),
  });
  if (!r.ok) throw new Error(`no salió el aviso de sincronización: ${r.error}`);
  const iso = ahora.toISOString();
  await guardarEstado(tipo === "resuelto" ? null : { claves, desdeAt: abierto?.desdeAt ?? iso, avisoAt: iso });
  return { problemas: claves, aviso: tipo, destinatarios: correos.length };
}

export async function enviarPrueba(enviadaPor: string | null): Promise<{ ok: boolean; texto: string }> {
  const correos = await correosAviso();
  if (!correos.length) return { ok: false, texto: "Primero guarde al menos un correo." };
  const r = await enviarCorreo({ para: correos, ...armarCorreo("prueba", [], { url: urlParametros(), desarrollo: enDesarrollo(), enviadaPor }) });
  return r.ok ? { ok: true, texto: `Prueba enviada a ${correos.join(", ")}.` } : { ok: false, texto: `No salió: ${r.error}` };
}
