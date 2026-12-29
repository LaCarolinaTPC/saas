/**
 * Costo del asistente y tope mensual (entrega 3, NF1): registro y lectura
 * (solo servidor). Reglas puras en ./consumos. Nada de aquí impide la
 * operación que lo origina: sin la migración de la entrega 3 solo no se registra.
 */
import { createAdminClient } from "@/lib/supabase/admin";
import { CONCEPTOS_APARTE, costoUsd, estadoTope, inicioMesBogota, type EstadoTope } from "./consumos";
import { leerAjustes, valorAjuste } from "./servidor";
import { conversorTrm } from "./trm";
import { leerTrmDias } from "./trm-servidor";
import { leerValoresCroma } from "@/lib/verificacion/creditos-croma-servidor";
import { valorCromaDelDia } from "./valor-croma";
import { cargarPreciosIa } from "./precios-ia-servidor";

/** «prueba» y «novedades» (10-dic-2026, migración 20261210180425): aparte, fuera del costo de la selección y del tope. */
export type ConceptoConsumo = "asistente" | "extraccion" | "lectura" | "transcripcion" | "antecedentes" | "laboratorio" | "whatsapp" | "prueba" | "novedades";

export async function registrarConsumo(d: {
  concepto: ConceptoConsumo;
  proveedor?: string | null;
  modelo?: string | null;
  tokensEntrada?: number | null;
  tokensSalida?: number | null;
  /** Si ya se conoce (una consulta con tarifa fija); si no, se calcula por tokens. */
  costoUsd?: number;
  procesoId?: string | null;
  conversacionId?: string | null;
}): Promise<void> {
  // Con los precios al día (10-dic-2026), si el costo no vino calculado.
  if (d.costoUsd == null) await cargarPreciosIa();
  const costo = d.costoUsd ?? costoUsd(d.modelo, d.tokensEntrada, d.tokensSalida);
  const { error } = await createAdminClient().from("seleccion_consumos").insert({
    concepto: d.concepto,
    proveedor: d.proveedor ?? null,
    modelo: d.modelo ?? null,
    tokens_entrada: Math.max(0, Math.round(Number(d.tokensEntrada) || 0)),
    tokens_salida: Math.max(0, Math.round(Number(d.tokensSalida) || 0)),
    costo_usd: costo,
    proceso_id: d.procesoId ?? null,
    conversacion_id: d.conversacionId ?? null,
  });
  if (error && !/seleccion_consumos/.test(error.message)) console.error("[seleccion] consumo:", error.message);
}

export interface GastoDelMes extends EstadoTope {
  /** Gasto por concepto, en dólares. */
  porConcepto: Record<string, number>;
  /** Gasto por concepto en pesos, cada gasto con la TRM de su día (10-dic-2026). */
  porConceptoCop: Record<string, number>;
  /** La TRM de hoy. */
  trm: number;
  /** Consultas reales a Croma en el mes (se cuentan aunque su valor esté en 0). */
  consultasCroma: number;
}

/**
 * Consultas reales a Croma desde `desde`: las que respondieron (también las de
 * candidatos reiniciados), sin las reutilizadas de la caché, las simuladas ni
 * las revisiones a mano. Las que dieron error no cuentan (no se sabe si Croma
 * las cobra). null si no se pudo contar.
 */
/** Las consultas cobradas desde esa fecha (cuándo se hizo cada una, para cobrarla con el valor de su día). */
async function consultasCromaDesde(desde: string): Promise<string[] | null> {
  const filas = await todasLasFilas<{ created_at: string }>((i, f) =>
    createAdminClient()
      .from("verificaciones_externas")
      .select("created_at")
      .eq("proveedor", "croma")
      .in("estado", ["ok", "hallazgo", "reiniciada"])
      .not("consultado_por", "ilike", "%reutilizada%")
      .gte("created_at", desde)
      .order("created_at")
      .order("id")
      .range(i, f)
  );
  return filas && filas.map((f) => f.created_at);
}

/**
 * La base entrega máximo 1.000 filas por consulta aunque se pidan más (28-dic-2026:
 * el gasto de diciembre se sumaba con 1.000 de 21.900 consumos). null si falla.
 */
async function todasLasFilas<T>(pagina: (desde: number, hasta: number) => PromiseLike<{ data: unknown; error: { message: string } | null }>): Promise<T[] | null> {
  const filas: T[] = [];
  for (let i = 0; ; i += 1000) {
    const { data, error } = await pagina(i, i + 999);
    if (error) return null;
    const lote = (data ?? []) as T[];
    filas.push(...lote);
    if (lote.length < 1000) return filas;
  }
}

/** Lo gastado en IA por día y concepto: lo suma la base (migración 20261229002320); sin la función, fila por fila. */
async function consumosDesde(desde: string): Promise<{ concepto: string; costo_usd: number; created_at: string }[] | null> {
  const db = createAdminClient();
  const { data, error } = await db.rpc("seleccion_consumos_por_dia", { p_desde: desde });
  if (!error) {
    return ((data ?? []) as { dia: string; concepto: string; costo_usd: number | string }[]).map((f) => ({ concepto: f.concepto, costo_usd: Number(f.costo_usd) || 0, created_at: `${f.dia}T12:00:00-05:00` }));
  }
  return todasLasFilas((i, f) => db.from("seleccion_consumos").select("concepto, costo_usd, created_at").gte("created_at", desde).order("created_at").order("id").range(i, f));
}

/** Gasto del mes en curso frente al tope. null si falta la migración. */
export async function gastoDelMes(ahora = new Date()): Promise<GastoDelMes | null> {
  const desde = inicioMesBogota(ahora);
  const [ajustes, data, consultasCroma, trmDias, cromaUsd] = await Promise.all([
    leerAjustes().catch(() => []),
    consumosDesde(desde),
    consultasCromaDesde(desde),
    leerTrmDias(desde),
    leerValoresCroma(),
  ]);
  if (!data) return null;
  const trm = Number(valorAjuste<unknown>(ajustes, "trm", 3270)) || 3270;
  // Cada gasto en dólares, a pesos con la TRM de su día (10-dic-2026).
  const trmDe = conversorTrm(trmDias, trm);
  const porConcepto: Record<string, number> = {};
  const porConceptoCop: Record<string, number> = {};
  let total = 0;
  let totalCop = 0;
  for (const f of data) {
    // Pruebas y novedades de Operativo (10-dic-2026): aparte, no cuentan para el tope.
    if (CONCEPTOS_APARTE.includes(f.concepto as string)) continue;
    const v = Number(f.costo_usd) || 0;
    const cop = v * trmDe(f.created_at as string);
    total += v;
    totalCop += cop;
    porConcepto[f.concepto as string] = (porConcepto[f.concepto as string] ?? 0) + v;
    porConceptoCop[f.concepto as string] = (porConceptoCop[f.concepto as string] ?? 0) + cop;
  }
  const tope = Number(valorAjuste<unknown>(ajustes, "tope_mensual_cop", 0)) || 0;
  // Croma (10-dic-2026): cada consulta con el valor de su día y la TRM de su día, como la TRM;
  // si nunca se conoció el valor del plan, el escrito a mano en pesos (si lo hay).
  const copManual = Number(valorAjuste<unknown>(ajustes, "croma_costo_consulta", 0)) || 0;
  for (const at of consultasCroma ?? []) {
    const u = valorCromaDelDia(cromaUsd, at);
    const usd = u ?? copManual / trmDe(at);
    const cop = u != null ? u * trmDe(at) : copManual;
    if (!(cop > 0)) continue;
    total += usd;
    totalCop += cop;
    porConcepto.antecedentes = (porConcepto.antecedentes ?? 0) + usd;
    porConceptoCop.antecedentes = (porConceptoCop.antecedentes ?? 0) + cop;
  }
  return { ...estadoTope(total, tope, trm, totalCop), porConcepto, porConceptoCop, trm, consultasCroma: consultasCroma?.length ?? 0 };
}

/** ¿Ya se gastó el tope del mes? Al 100 % se detiene lo automático. Sin datos, no. */
export async function topeAlcanzado(): Promise<boolean> {
  // Se pregunta en cada respuesta del asistente: si no se había alcanzado, vale por unos minutos.
  if (Date.now() < libreHasta) return false;
  const alcanzado = (await gastoDelMes().catch(() => null))?.nivel === "alcanzado";
  libreHasta = alcanzado ? 0 : Date.now() + 5 * 60_000;
  return alcanzado;
}
let libreHasta = 0;
