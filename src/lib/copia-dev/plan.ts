/**
 * Copia de producción a desarrollo: qué se copia de cada tabla (15-dic-2026).
 *
 * Las tablas pesadas de operación (GEMA, GPS, biométrico, MGX y registros) se
 * vacían en desarrollo y se cargan solo con el rango de fechas escogido, para
 * que la base no crezca. Las demás pasan completas.
 *
 * PURO: lo usan el servidor, la pantalla y las pruebas.
 */

/** Filas por petición: el tope de PostgREST en esta instalación. */
export const FILAS_POR_PAGINA = 1000;
/** Más rango que esto llenaría la base de desarrollo. */
export const MAX_DIAS = 93;
/** Documentos de MGX por petición (van en la dirección). */
const DOCS_POR_PARTE = 50;

interface Recorte {
  columna: string;
  /** La columna es fecha y hora, no solo fecha. */
  momento?: boolean;
  /** Tabla grande: se pide día por día para no paginar sobre millones de filas. */
  porDia?: boolean;
}

/** Tablas que solo pasan el rango de fechas. */
export const POR_RANGO: Readonly<Record<string, Recorte>> = {
  puntos_virtuales: { columna: "fecha", porDia: true },
  pv_deltas: { columna: "fecha", porDia: true },
  gps_eventos: { columna: "fecha", porDia: true },
  cumplimientos: { columna: "fecha_viaje", porDia: true },
  velocidades: { columna: "fecha", porDia: true },
  gps_bloqueos: { columna: "fecha" },
  gps_kilometraje: { columna: "fecha" },
  historico_despacho: { columna: "fecha_viaje" },
  viajes_recaudados: { columna: "fecha_viaje" },
  timbradas_descontadas: { columna: "fecha_viaje" },
  anotaciones_viajes: { columna: "fecha_viaje" },
  viajes_perdidos: { columna: "fecha" },
  programacion: { columna: "fecha" },
  cierres_diarios: { columna: "fecha" },
  ingreso_tercero: { columna: "fecha" },
  abonos: { columna: "dia_abono" },
  totales_cajero: { columna: "fecha" },
  biometrico_marcaciones: { columna: "fecha" },
  mgx_co_cabeza: { columna: "fecha" },
  mgx_no_cabeza: { columna: "fecha" },
  mgx_in_cabeza: { columna: "fecha" },
  api_request_logs: { columna: "created_at", momento: true },
  servicios_llamadas: { columna: "created_at", momento: true },
};

/** El detalle de los documentos de MGX no trae fecha confiable: se pide por los documentos del rango. */
export const POR_DOCUMENTO: Readonly<Record<string, string>> = {
  mgx_co_cuerpo: "mgx_co_cabeza",
  mgx_no_cuerpo: "mgx_no_cabeza",
  mgx_in_cuerpo: "mgx_in_cabeza",
};

/**
 * Lo que nunca se copia. Las sesiones de Supabase viven en el esquema `auth`,
 * que esta copia no toca; aquí se protege lo demás que deja entrar.
 */
const NUNCA = new Set([
  // Usuarios, roles y permisos: pisarlos dejaría por fuera a quien entra a desarrollo.
  "profiles",
  "user_types",
  "roles",
  "rol_permisos",
  "usuario_roles",
  "usuario_permisos",
  "permisos",
  "permisos_discrepancias",
  "permisos_incidencias",
  "permisos_metricas_dia",
  // Ingreso de afiliados, televisores y aplicaciones conectadas.
  "afiliado_cuentas",
  "afiliado_accesos",
  "afiliado_portal_config",
  "pantalla_dispositivos",
  "pantalla_vinculaciones",
  "ruta_practicas", "ruta_prestamos", "ruta_tabletas",
  "ruta_vinculaciones",
  "api_keys",
  "oauth_clientes",
  "oauth_codigos",
  "oauth_concesiones",
  "oauth_tokens",
  // Canal de WhatsApp y avisos a otros sistemas: traen las llaves de producción.
  "wa_canal",
  "wa_agente",
  "webhook_configs",
  "webhook_logs",
  "dev_copia_estado",
]);
/** Las de la otra aplicación que comparte la base (tlm_) y los respaldos puntuales. */
const NUNCA_PATRON = /^tlm_|_respaldo_\d+$/;

/**
 * Ajustes que conservan el valor de desarrollo: a quién le llegan correos y
 * WhatsApp, las llaves de IA y lo del sistema de permisos. Sus tablas se
 * actualizan pero no se vacían.
 */
const FILTRO_FIJO: Readonly<Record<string, string>> = {
  seleccion_ajustes: "clave=not.in.(whatsapp_prueba_desarrollo,reporte_diario_correos,notif_defecto_correos,chats_por_retomar)",
  app_settings: "key=not.like.*api_key*&key=not.like.permisos.*&key=not.like.sincronizacion.*&key=not.like.modo_mantenimiento.*&key=not.like.padrino_aprobacion_*",
};

export type TipoCopia = "rango" | "completa";

/** Cómo se copia una tabla, o null si no se copia. */
export function tipoDeCopia(tabla: string): TipoCopia | null {
  if (NUNCA.has(tabla) || NUNCA_PATRON.test(tabla)) return null;
  return tabla in POR_RANGO || tabla in POR_DOCUMENTO ? "rango" : "completa";
}

/**
 * ¿Se vacía antes de cargar? Las de rango siempre (es lo que borra lo viejo);
 * las completas solo si se pidió dejarlas iguales a producción, o si no tienen
 * llave y volver a cargarlas las duplicaría.
 */
export function seVacia(tabla: string, reemplazar: boolean, tieneLlave: boolean): boolean {
  if (tabla in FILTRO_FIJO) return false;
  return tipoDeCopia(tabla) === "rango" || reemplazar || !tieneLlave;
}

// ── Tablas nuevas: lo que hay que revisar ────────────────────────────────────

/** Desde aquí una tabla completa ya pesa en desarrollo. Hoy la mayor (wa_mensajes) va por 50.000. */
export const FILAS_PESADA = 100_000;

/** Columnas y nombres que suelen guardar llaves o accesos («tokens_entrada» es consumo de IA; «api_key_id», una referencia). */
const COLUMNA_DE_LLAVE = /token(?!s_)|secret|passw|contrase|credencial|api_?key(?!_id)|cifrad|_hash$/i;
const TABLA_DE_ACCESO = /token|sesion|oauth|api_?key|credencial|secret|webhook|_accesos?$|_cuentas$/i;

/** Ya revisadas: parecen traer llaves o pesar, pero van completas a propósito. */
const REVISADAS = new Set([
  // El enlace para validar el correo del aspirante: solo la huella, y vence.
  "procesos_contratacion",
]);

export interface PorRevisar {
  tipo: "llaves" | "pesada";
  motivo: string;
}

/**
 * Una tabla que nadie ha clasificado y no conviene copiar sin mirar. La
 * pantalla la muestra sin escoger; al clasificarla (POR_RANGO, NUNCA o
 * REVISADAS) deja de salir.
 */
export function porRevisar(tabla: string, columnas: string[], filas: number | null): PorRevisar | null {
  if (tipoDeCopia(tabla) !== "completa" || REVISADAS.has(tabla) || tabla in FILTRO_FIJO) return null;
  const llaves = columnas.filter((c) => COLUMNA_DE_LLAVE.test(c));
  if (llaves.length || TABLA_DE_ACCESO.test(tabla)) {
    return {
      tipo: "llaves",
      motivo: `Nueva, sin clasificar: puede traer llaves o accesos de producción${llaves.length ? ` (${llaves.join(", ")})` : ""}.`,
    };
  }
  if (filas !== null && filas >= FILAS_PESADA) {
    return { tipo: "pesada", motivo: `Nueva, sin clasificar: son unas ${filas.toLocaleString("es-CO")} filas y pasaría completa.` };
  }
  return null;
}

type Esquema = Readonly<Record<string, readonly string[]>>;

/** Lo que producción ya tiene y a desarrollo le falta: casi siempre, una migración sin aplicar. */
export function faltaEnDesarrollo(prod: Esquema, dev: Esquema): { tablas: string[]; columnas: { tabla: string; columnas: string[] }[] } {
  const tablas: string[] = [];
  const columnas: { tabla: string; columnas: string[] }[] = [];
  for (const [tabla, cols] of Object.entries(prod)) {
    if (NUNCA_PATRON.test(tabla)) continue;
    if (!dev[tabla]) {
      tablas.push(tabla);
      continue;
    }
    const suyas = new Set(dev[tabla]);
    const faltan = cols.filter((c) => !suyas.has(c));
    if (faltan.length) columnas.push({ tabla, columnas: faltan });
  }
  return { tablas: tablas.sort(), columnas: columnas.sort((a, b) => a.tabla.localeCompare(b.tabla)) };
}

// ── Rango ────────────────────────────────────────────────────────────────────

export interface Rango {
  desde: string;
  hasta: string;
}

const FECHA = /^\d{4}-\d{2}-\d{2}$/;
const DIA = 86_400_000;

function sumarDias(fecha: string, n: number): string {
  return new Date(Date.parse(`${fecha}T00:00:00Z`) + n * DIA).toISOString().slice(0, 10);
}

function fechaValida(f: string): boolean {
  return FECHA.test(f) && !Number.isNaN(Date.parse(`${f}T00:00:00Z`)) && sumarDias(f, 0) === f;
}

/** El último mes: desde el mismo día del mes anterior (o el último que exista) hasta hoy. */
export function rangoPorDefecto(hoy: string): Rango {
  const [a, m, d] = hoy.split("-").map(Number);
  const ultimo = new Date(Date.UTC(a, m - 1, 0)).getUTCDate();
  return { desde: new Date(Date.UTC(a, m - 2, Math.min(d, ultimo))).toISOString().slice(0, 10), hasta: hoy };
}

/** Por qué no sirve el rango, o null si está bien. */
export function problemaDelRango({ desde, hasta }: Rango): string | null {
  if (!fechaValida(desde) || !fechaValida(hasta)) return "Escriba las dos fechas del rango.";
  if (desde > hasta) return "La fecha inicial va después de la final.";
  const dias = (Date.parse(`${hasta}T00:00:00Z`) - Date.parse(`${desde}T00:00:00Z`)) / DIA + 1;
  if (dias > MAX_DIAS) return `El rango es de ${dias} días y el máximo son ${MAX_DIAS}, para no llenar la base de desarrollo. Acerque la fecha inicial.`;
  return null;
}

/**
 * Los filtros de PostgREST que cubren el rango, sin repetir ni dejar huecos.
 * Si el rango llega hasta hoy, la última parte queda abierta: la programación
 * trae días futuros.
 */
export function partesDelRango(tabla: string, { desde, hasta }: Rango, hoy: string): string[] {
  const { columna, momento, porDia } = POR_RANGO[tabla];
  const borde = (f: string) => (momento ? `${f}T00:00:00-05:00` : f);
  const abierto = hasta >= hoy;
  const parte = (ini: string, fin: string | null) =>
    `${columna}=gte.${borde(ini)}` + (fin ? `&${columna}=lt.${borde(fin)}` : "");
  if (!porDia) return [parte(desde, abierto ? null : sumarDias(hasta, 1))];
  const salida: string[] = [];
  for (let d = desde; d <= hasta; d = sumarDias(d, 1)) {
    salida.push(parte(d, d === hasta && abierto ? null : sumarDias(d, 1)));
  }
  return salida;
}

/** Los filtros del detalle de MGX: por empresa, de a pocos documentos. */
export function partesPorDocumento(cabezas: { empresa: string; llave_doc: string | null }[]): string[] {
  const porEmpresa = new Map<string, Set<string>>();
  for (const c of cabezas) {
    if (!c.llave_doc) continue;
    if (!porEmpresa.has(c.empresa)) porEmpresa.set(c.empresa, new Set());
    porEmpresa.get(c.empresa)!.add(c.llave_doc);
  }
  const salida: string[] = [];
  for (const [empresa, docs] of porEmpresa) {
    const lista = [...docs];
    for (let i = 0; i < lista.length; i += DOCS_POR_PARTE) {
      const valores = lista
        .slice(i, i + DOCS_POR_PARTE)
        .map((d) => `"${d.replace(/["\\]/g, "\\$&")}"`)
        .join(",");
      salida.push(`empresa=eq.${encodeURIComponent(empresa)}&llave_doc=in.(${encodeURIComponent(valores)})`);
    }
  }
  return salida;
}

/** El filtro de una tabla completa ("" = todo). */
export const filtroCompleta = (tabla: string): string => FILTRO_FIJO[tabla] ?? "";

// ── Avance ───────────────────────────────────────────────────────────────────

/** Por dónde va una tabla. Lo guarda la pantalla entre paso y paso. */
export interface Cursor {
  parte: number;
  pagina: number;
  filas: number;
  rechazadas: number;
  motivo: string | null;
}

export const CURSOR_INICIAL: Cursor = { parte: 0, pagina: 0, filas: 0, rechazadas: 0, motivo: null };

const entero = (n: unknown): n is number => Number.isSafeInteger(n) && (n as number) >= 0;

export function cursorValido(c: unknown): c is Cursor {
  const x = c as Cursor | null;
  return !!x && entero(x.parte) && entero(x.pagina) && entero(x.filas) && entero(x.rechazadas);
}

/** Filas de una respuesta de PostgREST según su Content-Range («0-999/*», «*\/*» = ninguna). */
export function filasDelRango(contentRange: string | null): number {
  const m = /^(\d+)-(\d+)\//.exec(contentRange ?? "");
  return m ? Number(m[2]) - Number(m[1]) + 1 : 0;
}
