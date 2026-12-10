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
  const { data, error } = await createAdminClient()
    .from("verificaciones_externas")
    .select("created_at")
    .eq("proveedor", "croma")
    .in("estado", ["ok", "hallazgo", "reiniciada"])
    .not("consultado_por", "ilike", "%reutilizada%")
    .gte("created_at", desde)
    .limit(50_000);
  return error ? null : (data ?? []).map((f) => f.created_at as string);
}

/** Gasto del mes en curso frente al tope. null si falta la migración. */
export async function gastoDelMes(ahora = new Date()): Promise<GastoDelMes | null> {
  const db = createAdminClient();
  const desde = inicioMesBogota(ahora);
  const [ajustes, { data, error }, consultasCroma, trmDias, cromaUsd] = await Promise.all([
    leerAjustes().catch(() => []),
    db.from("seleccion_consumos").select("concepto, costo_usd, created_at").gte("created_at", desde).limit(50_000),
    consultasCromaDesde(desde),
    leerTrmDias(desde),
    leerValoresCroma(),
  ]);
  if (error) return null;
  const trm = Number(valorAjuste<unknown>(ajustes, "trm", 3270)) || 3270;
  // Cada gasto en dólares, a pesos con la TRM de su día (10-dic-2026).
  const trmDe = conversorTrm(trmDias, trm);
  const porConcepto: Record<string, number> = {};
  const porConceptoCop: Record<string, number> = {};
  let total = 0;
  let totalCop = 0;
  for (const f of data ?? []) {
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
  return (await gastoDelMes().catch(() => null))?.nivel === "alcanzado";
}
