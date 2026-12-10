/**
 * El último saldo de créditos de Croma guardado en servicios_llamadas (10-dic-2026),
 * evaluado con los ajustes. Solo servidor: va aparte de creditos-croma.ts porque
 * proveedores.ts (que llega al navegador por lectura-cedula.ts) importa las
 * funciones puras de allá, y esto carga la base y los ajustes de Selección.
 */
import { AVISO_PCT_POR_DEFECTO, evaluarCreditos, leerEncabezadosCreditos, type CreditosCroma, type SaldoCroma } from "./creditos-croma";
import { anotarValorCroma, normalizarValoresCroma, type ValorCromaDia } from "@/lib/seleccion/valor-croma";

/** Cada cuánto, como mucho, se pregunta el saldo sin consultar si no hubo consultas reales. */
const SALDO_VIEJO_MS = 6 * 3_600_000;
/** No insistir si la pregunta falló hace poco (Croma caído o sin la columna). */
const REINTENTO_MS = 30 * 60_000;
let ultimoIntentoMs = 0;
/** La pregunta en curso: dos pantallas que leen a la vez comparten una sola (en dev quedaban dos filas). */
let enCurso: Promise<(SaldoCroma & { at: string }) | null> | null = null;

/**
 * El saldo sin gastar créditos (10-dic-2026, probado ese día): una consulta con el cuerpo vacío
 * responde 400 con los encabezados del saldo y no cobra. Se guarda en servicios_llamadas como
 * fuente «saldo» (no cuenta en las estadísticas de Proveedores). null si no hay clave o no
 * respondió.
 */
export async function preguntarSaldoCroma(): Promise<(SaldoCroma & { at: string }) | null> {
  const { configCroma } = await import("./proveedores");
  const config = configCroma();
  if (!config) return null;
  ultimoIntentoMs = Date.now();
  try {
    const res = await fetch(`${config.url}/co/simit/account-status/v1`, {
      method: "POST",
      headers: { Authorization: `Bearer ${config.clave}`, "Content-Type": "application/json" },
      body: "{}",
      signal: AbortSignal.timeout(15_000),
    });
    await res.body?.cancel().catch(() => undefined);
    const saldo = leerEncabezadosCreditos(res.headers);
    if (!saldo) return null;
    const at = new Date().toISOString();
    const { createAdminClient } = await import("@/lib/supabase/admin");
    await createAdminClient()
      .from("servicios_llamadas")
      .insert({ servicio: "croma", proveedor: "croma", fuente: "saldo", ok: true, status: res.status, duracion_ms: 0, creditos_restantes: saldo.restantes, creditos_limite: saldo.limite, creditos_reinicio: saldo.reinicioAt });
    return { ...saldo, at };
  } catch {
    return null;
  }
}

/**
 * El último saldo conocido de Croma, evaluado con los ajustes. Si no se conoce o tiene más de 6 horas
 * (no hubo consultas), lo pregunta sin gastar créditos. null si no se pudo saber. Nunca lanza.
 */
export async function leerCreditosCroma(ahora = new Date()): Promise<CreditosCroma | null> {
  try {
    const { createAdminClient } = await import("@/lib/supabase/admin");
    const { leerAjustes, valorAjuste } = await import("@/lib/seleccion/servidor");
    const [fila, ajustes] = await Promise.all([
      createAdminClient()
        .from("servicios_llamadas")
        .select("creditos_restantes, creditos_limite, creditos_reinicio, created_at")
        .eq("servicio", "croma")
        .not("creditos_restantes", "is", null)
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle(),
      leerAjustes().catch(() => []),
    ]);
    let f = fila.data as { creditos_restantes: number; creditos_limite: number | null; creditos_reinicio: string | null; created_at: string } | null;
    if (fila.error) return null;
    const viejo = !f || ahora.getTime() - Date.parse(f.created_at) > SALDO_VIEJO_MS;
    if (viejo && (enCurso || Date.now() - ultimoIntentoMs > REINTENTO_MS)) {
      if (!enCurso) {
        ultimoIntentoMs = Date.now();
        enCurso = preguntarSaldoCroma().finally(() => {
          enCurso = null;
        });
      }
      const nuevo = await enCurso;
      if (nuevo) f = { creditos_restantes: nuevo.restantes, creditos_limite: nuevo.limite, creditos_reinicio: nuevo.reinicioAt, created_at: nuevo.at };
    }
    if (!f) return null;
    return evaluarCreditos(
      { restantes: Number(f.creditos_restantes), limite: f.creditos_limite != null ? Number(f.creditos_limite) : null, reinicioAt: f.creditos_reinicio, at: f.created_at },
      {
        avisoPct: Number(valorAjuste<unknown>(ajustes, "croma_creditos_aviso_pct", AVISO_PCT_POR_DEFECTO)),
        planUsd: Number(valorAjuste<unknown>(ajustes, "croma_plan_usd", 0)),
        trm: Number(valorAjuste<unknown>(ajustes, "trm", 0)),
        ahora,
      }
    );
  } catch {
    return null;
  }
}

/**
 * Lo que vale una consulta a Croma en dólares (10-dic-2026): el plan que se paga al mes
 * (`croma_plan_usd`) entre las consultas que trae (créditos del plan ÷ 10, de los encabezados de
 * Croma). null si falta el plan o todavía no se conocen los créditos: entonces se usa el valor en
 * pesos escrito a mano (`croma_costo_consulta`), si lo hay. Nunca lanza.
 */
export async function valorConsultaCroma(): Promise<number | null> {
  const c = await leerCreditosCroma();
  return c?.usdConsulta != null && c.usdConsulta > 0 ? c.usdConsulta : null;
}

const CLAVE_VALORES = "croma_valor_consulta_dias";

/**
 * El valor de la consulta a Croma por día (10-dic-2026), como la TRM: guarda el de hoy si cambió
 * (en app_settings) y devuelve todos, para cobrar cada consulta con el de su día. Vacío si nunca se
 * conoció (falta el plan o los créditos). Nunca lanza.
 */
export async function leerValoresCroma(): Promise<ValorCromaDia[]> {
  try {
    const { getSettingValue, setSettingValue } = await import("@/lib/settings");
    const [crudo, hoyUsd] = await Promise.all([getSettingValue(CLAVE_VALORES), valorConsultaCroma()]);
    let lista: ValorCromaDia[] = [];
    try {
      lista = normalizarValoresCroma(crudo ? JSON.parse(crudo) : []);
    } catch {
      lista = [];
    }
    if (hoyUsd == null) return lista;
    const hoy = new Date(Date.now() - 5 * 3_600_000).toISOString().slice(0, 10);
    const nueva = anotarValorCroma(lista, hoy, hoyUsd);
    if (nueva !== lista) await setSettingValue(CLAVE_VALORES, JSON.stringify(nueva)).catch(() => undefined);
    return nueva;
  } catch {
    return [];
  }
}
