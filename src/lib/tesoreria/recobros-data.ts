import { createAdminClient } from "@/lib/supabase/admin";
import { getSettingValue } from "@/lib/settings";
import { hoyBogota } from "@/lib/operativo/constants";
import { salioARodar } from "@/lib/biometrico/despacho";
import { avisosRecobros, enAlcanceRecobros, filaBandeja, ordenarViajes, type Aviso, type FlotaBus, type ViajeConductor } from "./recobros-vista";
import {
  TARIFAS_POR_DEFECTO,
  type ClaveResultado, type CobroEstado, type DecisionSubgerencia, type GestionBase, type OrigenSolicitud,
  type ResultadoCatalogo, type ResultadoRevision, type RolRecobros, type SolicitudBase, type Tarifas, type TipoSolicitud,
} from "./recobros";

/**
 * Lecturas del módulo de Recobros. `disponible` es false mientras la
 * migración 20261029184904 no esté aplicada: las pantallas avisan en vez de
 * fallar. Todo pagina con `.range()` porque PostgREST corta en 1.000 filas.
 */

const PAGE = 1000;
const txt = (v: unknown): string | null => (v == null || v === "" ? null : String(v));
const num = (v: unknown): number | null => (v == null || v === "" ? null : Number(v));

export interface Recobro extends SolicitudBase {
  id: string;
  numero: number;
  placa: string | null;
  viaje: number | null;
  vehiculoCodigo: string | null;
  conductorCedula: string | null;
  conductorNombre: string | null;
  ruta: string | null;
  motivoSolicitud: string | null;
  notaSolicitud: string | null;
  solicitadoPorEmail: string | null;
  abonoId: number | null;
  anuladaMotivo: string | null;
  tomadoPorEmail: string | null;
  notaCamaras: string | null;
  resueltoPorEmail: string | null;
  camarasRevisionId: string | null;
  timbradasRegistradora: number | null;
  conteoCamara: number | null;
  diferencia: number | null;
  pasaje: number | null;
  pasajeFuente: "gema" | "tarifa" | null;
  valorRecibido: number;
  subgerenciaNota: string | null;
  subgerenciaPorEmail: string | null;
  cobroValor: number | null;
  cobroFecha: string | null;
  cobroSoporte: string | null;
  cobroPorEmail: string | null;
  incobrableMotivo: string | null;
  incobrableAutorizaNombre: string | null;
  incobrableAutorizaFecha: string | null;
  incobrableSoporte: string | null;
  incobrableAutorizadoPorEmail: string | null;
  incobrableAutorizadoAt: string | null;
  liquidacionConcepto: string | null;
  liquidacionValorDescontado: number | null;
  liquidacionSoporte: string | null;
  liquidacionNota: string | null;
  liquidacionAt: string | null;
  gemaCargueConfirmadoAt: string | null;
  alertas: string[];
  /** Estado del abono «REVISIÓN CÁMARA» en GEMA (0 por gestionar, 1 gestionado = cobrado, 2 anulado); null sin abono. */
  gemaAbonoEstado: number | null;
}

export const SELECT_RECOBRO_V2 =
  "id, fecha_viaje, numero, placa, viaje, vehiculo_codigo, conductor_cedula, conductor_nombre, ruta, " +
  "tipo, origen, motivo_solicitud, nota_solicitud, solicitado_por_email, solicitado_at, abono_id, abono_fecha, " +
  "anulada_at, anulada_motivo, tomado_por_email, tomado_at, estado, resultado, nota_camaras, resuelto_por_email, resuelto_at, " +
  "camaras_revision_id, timbradas_registradora, conteo_camara, diferencia, pasaje, pasaje_fuente, valor_recobro, valor_recibido, " +
  "subgerencia_decision, subgerencia_nota, subgerencia_por_email, subgerencia_at, " +
  "cobro_estado, cobro_valor, cobro_fecha, cobro_at, cobro_soporte, cobro_por_email, incobrable_motivo, incobrable_solicitado_at, " +
  "incobrable_autoriza_nombre, incobrable_autoriza_fecha, incobrable_soporte, incobrable_autorizado_por_email, incobrable_autorizado_at, " +
  "liquidacion_marcada_at, liquidacion_concepto, liquidacion_valor_descontado, liquidacion_soporte, liquidacion_nota, liquidacion_at, " +
  "gema_cargue_confirmado_at, alertas, caja_desde";

const uno = <T extends string>(v: unknown, validos: readonly T[]): T | null =>
  validos.includes(v as T) ? (v as T) : null;

export function mapRecobroV2(r: Record<string, unknown>): Recobro {
  return {
    id: String(r.id),
    fechaViaje: String(r.fecha_viaje),
    numero: Number(r.numero),
    placa: txt(r.placa),
    viaje: num(r.viaje),
    vehiculoCodigo: txt(r.vehiculo_codigo),
    conductorCedula: txt(r.conductor_cedula),
    conductorNombre: txt(r.conductor_nombre),
    ruta: txt(r.ruta),
    tipo: uno<TipoSolicitud>(r.tipo, ["camara", "cartulina", "caja"]) ?? "camara",
    origen: uno<OrigenSolicitud>(r.origen, ["abono_gema", "cartulina", "mantenimiento", "migracion"]) ?? "cartulina",
    motivoSolicitud: txt(r.motivo_solicitud),
    notaSolicitud: txt(r.nota_solicitud),
    solicitadoPorEmail: txt(r.solicitado_por_email),
    solicitadoAt: String(r.solicitado_at),
    cajaDesde: txt(r.caja_desde),
    abonoId: num(r.abono_id),
    abonoFecha: txt(r.abono_fecha),
    anuladaAt: txt(r.anulada_at),
    anuladaMotivo: txt(r.anulada_motivo),
    tomadoPorEmail: txt(r.tomado_por_email),
    tomadoAt: txt(r.tomado_at),
    estado: r.estado === "resuelto" ? "resuelto" : "pendiente",
    resultado: uno<ResultadoRevision>(r.resultado, ["recobro", "normalidad_timbradas", "sin_conteo"]),
    notaCamaras: txt(r.nota_camaras),
    resueltoPorEmail: txt(r.resuelto_por_email),
    resueltoAt: txt(r.resuelto_at),
    camarasRevisionId: txt(r.camaras_revision_id),
    timbradasRegistradora: num(r.timbradas_registradora),
    conteoCamara: num(r.conteo_camara),
    diferencia: num(r.diferencia),
    pasaje: num(r.pasaje),
    pasajeFuente: uno<"gema" | "tarifa">(r.pasaje_fuente, ["gema", "tarifa"]),
    valorRecobro: num(r.valor_recobro),
    valorRecibido: Number(r.valor_recibido ?? 0),
    subgerenciaDecision: uno<DecisionSubgerencia>(r.subgerencia_decision, ["cobrar", "no_cobrar"]),
    subgerenciaNota: txt(r.subgerencia_nota),
    subgerenciaPorEmail: txt(r.subgerencia_por_email),
    subgerenciaAt: txt(r.subgerencia_at),
    cobroEstado: uno<CobroEstado>(r.cobro_estado, ["cobrado", "incobrable", "liquidacion_definitiva", "cierre_manual"]),
    cobroValor: num(r.cobro_valor),
    cobroFecha: txt(r.cobro_fecha),
    cobroAt: txt(r.cobro_at),
    cobroSoporte: txt(r.cobro_soporte),
    cobroPorEmail: txt(r.cobro_por_email),
    incobrableMotivo: txt(r.incobrable_motivo),
    incobrableSolicitadoAt: txt(r.incobrable_solicitado_at),
    incobrableAutorizaNombre: txt(r.incobrable_autoriza_nombre),
    incobrableAutorizaFecha: txt(r.incobrable_autoriza_fecha),
    incobrableSoporte: txt(r.incobrable_soporte),
    incobrableAutorizadoPorEmail: txt(r.incobrable_autorizado_por_email),
    incobrableAutorizadoAt: txt(r.incobrable_autorizado_at),
    liquidacionMarcadaAt: txt(r.liquidacion_marcada_at),
    liquidacionConcepto: txt(r.liquidacion_concepto),
    liquidacionValorDescontado: num(r.liquidacion_valor_descontado),
    liquidacionSoporte: txt(r.liquidacion_soporte),
    liquidacionNota: txt(r.liquidacion_nota),
    liquidacionAt: txt(r.liquidacion_at),
    gemaCargueConfirmadoAt: txt(r.gema_cargue_confirmado_at),
    alertas: Array.isArray(r.alertas) ? (r.alertas as unknown[]).map(String) : [],
    gemaAbonoEstado: null,
  };
}

export interface Gestion extends GestionBase {
  solicitudId: string;
  observacion: string | null;
  autorizadoPor: string | null;
  rol: "caja" | "operativo" | "directora" | "sistema";
  gemaCargueConfirmado: boolean;
  usuarioEmail: string | null;
}

export const SELECT_GESTION_V2 =
  "id, solicitud_id, fecha, gestion, resultado, compromiso_fecha, valor_recibido, autorizado_por, observacion, rol, " +
  "gema_cargue_confirmado, usuario_email, created_at";

export function mapGestionV2(r: Record<string, unknown>): Gestion {
  return {
    id: String(r.id),
    solicitudId: String(r.solicitud_id),
    fecha: String(r.fecha),
    createdAt: String(r.created_at),
    // Las registradas por la pantalla vieja no traen resultado: son «Otro» con su texto.
    resultado: (txt(r.resultado) ?? "otro") as ClaveResultado,
    compromisoFecha: txt(r.compromiso_fecha),
    valorRecibido: num(r.valor_recibido),
    autorizadoPor: txt(r.autorizado_por),
    observacion: txt(r.observacion) ?? txt(r.gestion),
    rol: uno(r.rol, ["caja", "operativo", "directora", "sistema"] as const) ?? "caja",
    gemaCargueConfirmado: r.gema_cargue_confirmado === true,
    usuarioEmail: txt(r.usuario_email),
  };
}

export interface Correccion {
  id: string;
  solicitudId: string;
  campo: "conteo_camara" | "resultado" | "diferencia" | "valor_recibido";
  gestionId: string | null;
  valorAnterior: string | null;
  valorNuevo: string;
  motivo: string;
  solicitadoPorEmail: string;
  solicitadoAt: string;
  decision: "aprobada" | "rechazada" | null;
  decisionNota: string | null;
  decididoPorEmail: string | null;
  decididoAt: string | null;
}

export const SELECT_CORRECCION =
  "id, solicitud_id, campo, gestion_id, valor_anterior, valor_nuevo, motivo, solicitado_por_email, solicitado_at, " +
  "decision, decision_nota, decidido_por_email, decidido_at";

export function mapCorreccion(r: Record<string, unknown>): Correccion {
  return {
    id: String(r.id),
    solicitudId: String(r.solicitud_id),
    campo: r.campo as Correccion["campo"],
    gestionId: txt(r.gestion_id),
    valorAnterior: txt(r.valor_anterior),
    valorNuevo: String(r.valor_nuevo),
    motivo: String(r.motivo),
    solicitadoPorEmail: String(r.solicitado_por_email),
    solicitadoAt: String(r.solicitado_at),
    decision: uno(r.decision, ["aprobada", "rechazada"] as const),
    decisionNota: txt(r.decision_nota),
    decididoPorEmail: txt(r.decidido_por_email),
    decididoAt: txt(r.decidido_at),
  };
}

/** Lee una tabla completa por páginas; null si la consulta falla (migración sin aplicar). */
async function todas<T>(
  tabla: string,
  select: string,
  orden: string[],
  map: (r: Record<string, unknown>) => T,
): Promise<T[] | null> {
  const db = createAdminClient();
  const out: T[] = [];
  for (let from = 0; ; from += PAGE) {
    let q = db.from(tabla).select(select);
    for (const c of orden) q = q.order(c);
    const { data, error } = await q.range(from, from + PAGE - 1);
    if (error) return null;
    const rows = (data ?? []) as unknown as Record<string, unknown>[];
    out.push(...rows.map(map));
    if (rows.length < PAGE) break;
  }
  return out;
}

export interface DatosRecobros {
  disponible: boolean;
  recobros: Recobro[];
  /** Gestiones por solicitud, en orden de registro. */
  gestiones: Map<string, Gestion[]>;
  correcciones: Map<string, Correccion[]>;
  catalogo: ResultadoCatalogo[];
}

const agrupar = <T extends { solicitudId: string }>(xs: T[]) => {
  const m = new Map<string, T[]>();
  for (const x of xs) {
    const l = m.get(x.solicitudId);
    if (l) l.push(x);
    else m.set(x.solicitudId, [x]);
  }
  return m;
};

/**
 * Estado en GEMA de los abonos (copia `abonos`, al día por el refresco):
 * 0 por gestionar, 1 gestionado (cobrado), 2 anulado. Vacío si falla.
 */
async function getEstadosAbonos(ids: number[]): Promise<Map<number, number>> {
  const db = createAdminClient();
  const out = new Map<number, number>();
  const unicos = [...new Set(ids)];
  for (let i = 0; i < unicos.length; i += 300) {
    const { data, error } = await db.from("abonos").select("id_abono, estado").in("id_abono", unicos.slice(i, i + 300));
    if (error) return out;
    for (const r of data ?? []) if (r.estado != null) out.set(Number(r.id_abono), Number(r.estado));
  }
  return out;
}

/** Todo lo que la página de Recobros necesita, en tres lecturas paginadas. */
export async function getDatosRecobros(): Promise<DatosRecobros> {
  const [recobros, gestiones, correcciones, catalogo] = await Promise.all([
    todas("tesoreria_camaras_solicitudes", SELECT_RECOBRO_V2, ["solicitado_at", "id"], mapRecobroV2),
    todas("tesoreria_camaras_recobro_gestiones", SELECT_GESTION_V2, ["fecha", "created_at", "id"], mapGestionV2),
    todas("tesoreria_recobro_correcciones", SELECT_CORRECCION, ["solicitado_at", "id"], mapCorreccion),
    getCatalogoResultados(false),
  ]);
  if (!recobros || !gestiones || !correcciones) {
    return { disponible: false, recobros: [], gestiones: new Map(), correcciones: new Map(), catalogo: [] };
  }
  const estados = await getEstadosAbonos(recobros.map((r) => r.abonoId).filter((n): n is number => n != null));
  for (const r of recobros) r.gemaAbonoEstado = r.abonoId != null ? estados.get(r.abonoId) ?? null : null;
  return { disponible: true, recobros, gestiones: agrupar(gestiones), correcciones: agrupar(correcciones), catalogo };
}

export async function getCatalogoResultados(soloActivos: boolean): Promise<ResultadoCatalogo[]> {
  const db = createAdminClient();
  let q = db
    .from("tesoreria_recobro_resultados")
    .select("clave, nombre, exige_compromiso, exige_valor, exige_observacion, exige_autorizado_por, cierra, registra, activo")
    .order("orden");
  if (soloActivos) q = q.eq("activo", true);
  const { data, error } = await q;
  if (error) return [];
  return (data ?? []).map((r) => ({
    clave: String(r.clave),
    nombre: String(r.nombre),
    exigeCompromiso: !!r.exige_compromiso,
    exigeValor: !!r.exige_valor,
    exigeObservacion: !!r.exige_observacion,
    exigeAutorizadoPor: !!r.exige_autorizado_por,
    cierra: !!r.cierra,
    registra: r.registra === "operativo" ? "operativo" : "caja",
    activo: !!r.activo,
  }));
}

/** Claves de `app_settings` del módulo. */
export const CLAVE_TARIFA_NORMAL = "recobros_tarifa_normal";
export const CLAVE_TARIFA_DOMINGO_FESTIVO = "recobros_tarifa_domingo_festivo";

/**
 * Valor de la timbrada cuando GEMA no trae el pasaje. Por defecto $3.700 y
 * $3.800 (domingos y festivos); Tesorería lo puede cambiar sin desplegar.
 */
export async function getTarifas(): Promise<Tarifas> {
  const [n, d] = await Promise.all([getSettingValue(CLAVE_TARIFA_NORMAL), getSettingValue(CLAVE_TARIFA_DOMINGO_FESTIVO)]);
  const valido = (v: string | null, def: number) => {
    const x = Number(v);
    return Number.isInteger(x) && x > 0 ? x : def;
  };
  return {
    normal: valido(n, TARIFAS_POR_DEFECTO.normal),
    domingoFestivo: valido(d, TARIFAS_POR_DEFECTO.domingoFestivo),
  };
}

/**
 * Cédulas de conductores retirados (conductores.estado = 'RETIRADO') entre las
 * dadas: su saldo pendiente va a la liquidación definitiva.
 */
export async function getConductoresRetirados(cedulas: string[]): Promise<string[]> {
  const db = createAdminClient();
  const unicas = [...new Set(cedulas.filter(Boolean))];
  const out: string[] = [];
  for (let i = 0; i < unicas.length; i += 300) {
    const { data, error } = await db.from("conductores").select("cedula").in("cedula", unicas.slice(i, i + 300)).eq("estado", "RETIRADO");
    if (error) return out;
    out.push(...(data ?? []).map((r) => String(r.cedula)));
  }
  return out;
}

/**
 * Avisos de Recobros para un rol (Revisión cartulina y Cámaras › Solicitudes).
 * Calcula el estado de cada recobro con las mismas reglas de la página; lista
 * vacía si la migración no está o el rol no atiende nada.
 */
export async function getAvisosRecobros(rol: RolRecobros): Promise<Aviso[]> {
  if (!Object.values(rol).some(Boolean)) return [];
  const datos = await getDatosRecobros();
  if (!datos.disponible) return [];
  const hoy = hoyBogota();
  const filas = datos.recobros
    .map((s) => filaBandeja(s, datos.gestiones.get(s.id) ?? [], datos.correcciones.get(s.id) ?? [], (c) => c, hoy))
    .filter(enAlcanceRecobros);
  return avisosRecobros(filas, rol);
}

/**
 * Solicitudes de revisión de cámara sin resolver (pestaña Solicitudes de
 * Cámaras y sensores). 0 si la consulta falla.
 */
export async function contarSolicitudesCamaraPendientes(): Promise<number> {
  const db = createAdminClient();
  const { count, error } = await db
    .from("tesoreria_camaras_solicitudes")
    .select("id", { count: "exact", head: true })
    .eq("tipo", "camara")
    .eq("estado", "pendiente")
    .is("anulada_at", null);
  return error ? 0 : count ?? 0;
}

const SELECT_VIAJE = "numero, fecha_viaje, codigo, placa, viaje, hora_despacho, ruta_programada, ruta_reprogramada, conductor_ced, estado, timbradas";

type FilaViaje = {
  numero: number | string; fecha_viaje: string; codigo: string | number | null; placa: string | null; viaje: number | null;
  hora_despacho: string | null; ruta_programada: string | null; ruta_reprogramada: string | null;
  conductor_ced: string | number | null; estado: string | null; timbradas: number | null;
};

const aViaje = (f: FilaViaje): ViajeConductor => ({
  numero: Number(f.numero),
  fecha: String(f.fecha_viaje).slice(0, 10),
  codigo: txt(f.codigo),
  placa: txt(f.placa),
  viaje: num(f.viaje),
  hora: f.hora_despacho ? String(f.hora_despacho).slice(0, 5) : null,
  ruta: txt(f.ruta_reprogramada) ?? txt(f.ruta_programada),
});

/**
 * Viajes que salieron a rodar en GEMA (`historico_despacho`) por conductor y
 * día: para contrastar la gestión «No vino a trabajar» (se cuentan) y para
 * mostrar en «Cargado a otro viaje» la buseta y el n.º de despacho. Clave
 * `cedula|fecha`; los pares sin viajes quedan con lista vacía. Mapa vacío si
 * falla.
 */
/**
 * Días de [desde, hasta] en que el conductor ya tiene cierre en GEMA
 * (`cierres_diarios`, que trae la sincronización de las 3 a. m.). Un día
 * cerrado ya no admite cargarle un recobro. `null` si falla la consulta.
 */
export async function getDiasConCierre(cedula: string, desde: string, hasta: string): Promise<Set<string> | null> {
  const db = createAdminClient();
  const out = new Set<string>();
  for (let i = 0; ; i += PAGE) {
    const { data, error } = await db
      .from("cierres_diarios")
      .select("fecha")
      .eq("cedula_conductor", cedula)
      .gte("fecha", desde)
      .lte("fecha", hasta)
      .order("fecha")
      .range(i, i + PAGE - 1);
    if (error) return null;
    const filas = (data ?? []) as { fecha: string }[];
    for (const f of filas) out.add(String(f.fecha).slice(0, 10));
    if (filas.length < PAGE) break;
  }
  return out;
}

export async function getViajesConductorPorDia(pares: { cedula: string; fecha: string }[]): Promise<Map<string, ViajeConductor[]>> {
  const out = new Map<string, ViajeConductor[]>();
  const porFecha = new Map<string, Set<string>>();
  for (const p of pares) {
    if (!p.cedula) continue;
    out.set(`${p.cedula}|${p.fecha}`, []);
    const s = porFecha.get(p.fecha) ?? new Set<string>();
    s.add(p.cedula);
    porFecha.set(p.fecha, s);
  }
  const db = createAdminClient();
  for (const [fecha, set] of porFecha) {
    const cedulas = [...set];
    for (let i = 0; i < cedulas.length; i += 300) {
      // Paginado: 300 conductores con varios viajes cada uno pasan de 1.000 filas.
      for (let desde = 0; ; desde += PAGE) {
        const { data, error } = await db
          .from("historico_despacho")
          .select(SELECT_VIAJE)
          .eq("fecha_viaje", fecha)
          .in("conductor_ced", cedulas.slice(i, i + 300))
          .order("numero")
          .range(desde, desde + PAGE - 1);
        if (error) return new Map();
        const filas = (data ?? []) as unknown as FilaViaje[];
        for (const f of filas) {
          if (f.conductor_ced == null || !salioARodar(f)) continue;
          const lista = out.get(`${String(f.conductor_ced).trim()}|${fecha}`);
          if (lista) lista.push(aViaje(f));
        }
        if (filas.length < PAGE) break;
      }
    }
  }
  for (const [k, v] of out) out.set(k, ordenarViajes(v));
  return out;
}

/**
 * Cédula del conductor de cada viaje según el despacho de GEMA (`numero` →
 * `conductor_ced`). Hace falta porque los recobros de Revisión cartulina
 * guardan en `conductor_cedula` el código del conductor en GEMA, no la cédula.
 * Mapa vacío si falla.
 */
export async function getCedulasDeViajes(numeros: number[]): Promise<Map<number, string>> {
  const out = new Map<number, string>();
  for (const [n, d] of await getDatosDeViajes(numeros)) if (d.cedula) out.set(n, d.cedula);
  return out;
}

/** Cédula del conductor y buseta de cada viaje según el despacho de GEMA. Mapa vacío si falla. */
export async function getDatosDeViajes(numeros: number[]): Promise<Map<number, { cedula: string | null; codigo: string | null }>> {
  const out = new Map<number, { cedula: string | null; codigo: string | null }>();
  const unicos = [...new Set(numeros.filter((n) => Number.isFinite(n)))];
  const db = createAdminClient();
  for (let i = 0; i < unicos.length; i += 500) {
    const { data, error } = await db
      .from("historico_despacho")
      .select("numero, conductor_ced, codigo")
      .in("numero", unicos.slice(i, i + 500));
    if (error) return new Map();
    for (const f of (data ?? []) as { numero: number | string; conductor_ced: string | number | null; codigo: string | number | null }[]) {
      out.set(Number(f.numero), { cedula: txt(f.conductor_ced)?.trim() || null, codigo: txt(f.codigo)?.trim() || null });
    }
  }
  return out;
}

/**
 * Flota (AFILIADO / EMPRESA, de `tipo_propietario_op`, la misma que usa
 * Financiera) y cédula del propietario de cada buseta, para la regla del
 * cargue a otro viaje. El maestro guarda el dueño de hoy. Mapa vacío si falla.
 */
export async function getFlotaBuses(codigos: (string | null | undefined)[]): Promise<Map<string, FlotaBus>> {
  const out = new Map<string, FlotaBus>();
  const unicos = [...new Set(codigos.map((c) => c?.trim()).filter((c): c is string => !!c))];
  const db = createAdminClient();
  for (let i = 0; i < unicos.length; i += 500) {
    const { data, error } = await db
      .from("vehiculos")
      .select("codigo, tipo_propietario_op, cedula_propietario")
      .in("codigo", unicos.slice(i, i + 500));
    if (error) return new Map();
    for (const r of (data ?? []) as { codigo: string; tipo_propietario_op: string | null; cedula_propietario: string | null }[]) {
      const t = (r.tipo_propietario_op ?? "").trim().toUpperCase();
      out.set(String(r.codigo).trim(), {
        flota: t === "AFILIADO" || t === "EMPRESA" ? t : null,
        propietario: txt(r.cedula_propietario)?.trim() || null,
      });
    }
  }
  return out;
}

/** Si el conductor está retirado en el maestro (`conductores.estado = 'RETIRADO'`); null si no se pudo leer. */
export async function conductorRetirado(cedula: string): Promise<boolean | null> {
  const { data, error } = await createAdminClient().from("conductores").select("estado").eq("cedula", cedula).limit(1);
  if (error) return null;
  return String(data?.[0]?.estado ?? "").trim().toUpperCase() === "RETIRADO";
}

/**
 * Último viaje que salió a rodar de cada conductor entre `desde` y `hasta`
 * (inclusive), para decir en qué buseta venía trabajando cuando hoy no tiene
 * viajes. Mapa vacío si falla.
 */
export async function getUltimoViajeConductores(cedulas: string[], desde: string, hasta: string): Promise<Map<string, ViajeConductor>> {
  const out = new Map<string, ViajeConductor>();
  const unicas = [...new Set(cedulas.filter(Boolean))];
  if (!unicas.length) return out;
  const db = createAdminClient();
  for (let i = 0; i < unicas.length; i += 300) {
    for (let ini = 0; ; ini += PAGE) {
      const { data, error } = await db
        .from("historico_despacho")
        .select(SELECT_VIAJE)
        .gte("fecha_viaje", desde)
        .lte("fecha_viaje", hasta)
        .in("conductor_ced", unicas.slice(i, i + 300))
        .order("numero")
        .range(ini, ini + PAGE - 1);
      if (error) return new Map();
      const filas = (data ?? []) as unknown as FilaViaje[];
      for (const f of filas) {
        if (f.conductor_ced == null || !salioARodar(f)) continue;
        const ced = String(f.conductor_ced).trim();
        const v = aViaje(f);
        const prev = out.get(ced);
        // El más reciente: el último al ordenar por fecha y hora.
        if (!prev || ordenarViajes([prev, v])[1] === v) out.set(ced, v);
      }
      if (filas.length < PAGE) break;
    }
  }
  return out;
}
