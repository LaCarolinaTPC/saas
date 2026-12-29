/**
 * Copia a la base de DESARROLLO los chats y procesos de Selección de producción
 * para revisarlos. De producción solo lee (GET). Por defecto simula.
 *
 *   npx tsx --env-file=.env.local --tsconfig tsconfig.json scripts/seleccion-copiar-de-produccion.mts <carpeta> [--desde AAAA-MM-DD] [--aplicar]
 *
 * Necesita PROD_SUPABASE_URL y PROD_SUPABASE_SERVICE_ROLE_KEY en el entorno.
 * <carpeta> debe estar FUERA del repositorio (que es público): ahí quedan el
 * respaldo de las filas de desarrollo que cambian y el estado original de los chats.
 *
 * Los chats quedan con el asistente en pausa en desarrollo. No copia archivos,
 * ni toca el canal, la configuración del asistente, los ajustes ni los usuarios.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { isAbsolute, join, relative, resolve } from "node:path";
import { createClient } from "@supabase/supabase-js";

type Fila = Record<string, unknown>;

const args = process.argv.slice(2);
const aplicar = args.includes("--aplicar");
const iDesde = args.indexOf("--desde");
const desde = iDesde >= 0 ? args[iDesde + 1] : "2026-11-13";
const carpeta = args[0];
if (!carpeta || carpeta.startsWith("--")) throw new Error("Indique la carpeta de trabajo (fuera del repositorio).");
const rel = relative(process.cwd(), resolve(carpeta));
if (!rel.startsWith("..") && !isAbsolute(rel)) throw new Error("La carpeta debe estar fuera del repositorio: lleva datos personales.");
if (!/^\d{4}-\d{2}-\d{2}$/.test(desde)) throw new Error("--desde va como AAAA-MM-DD.");

if (process.env.GESTIVO_ENTORNO?.trim().toLowerCase() !== "desarrollo") throw new Error("Solo corre con GESTIVO_ENTORNO=desarrollo.");
const urlDev = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const urlProd = process.env.PROD_SUPABASE_URL!;
if (!urlProd || !process.env.PROD_SUPABASE_SERVICE_ROLE_KEY) throw new Error("Faltan PROD_SUPABASE_URL y PROD_SUPABASE_SERVICE_ROLE_KEY.");
if (new URL(urlDev).host === new URL(urlProd).host) throw new Error("Desarrollo y producción son la misma base: no se copia nada.");

const opciones = { auth: { autoRefreshToken: false, persistSession: false } };
// Candado: con este cliente cualquier cosa que no sea leer falla antes de salir.
const soloLeer: typeof fetch = (url, init) => {
  const metodo = (init?.method ?? "GET").toUpperCase();
  if (metodo !== "GET" && metodo !== "HEAD") throw new Error(`Producción es solo lectura (${metodo}).`);
  return fetch(url, init);
};
const prod = createClient(urlProd, process.env.PROD_SUPABASE_SERVICE_ROLE_KEY, { ...opciones, global: { fetch: soloLeer } });
const dev = createClient(urlDev, process.env.SUPABASE_SERVICE_ROLE_KEY!, opciones);

interface Tabla {
  nombre: string;
  /** Solo las filas creadas desde la fecha (tablas grandes). */
  recortar?: boolean;
  /** Catálogo: solo inserta lo que no exista en desarrollo. */
  soloFaltantes?: boolean;
  /** Columna → tabla a la que apunta. `obligatoria`: sin el padre la fila no se copia. */
  padres?: Record<string, { tabla: string; obligatoria?: boolean }>;
  /** Se deja en nulo y se completa al final (dependencia circular). */
  alFinal?: string;
  /** Llave de la tabla cuando no es `id`. */
  llave?: string;
  /** Configuración: queda en un archivo para compararla y no se escribe en desarrollo. */
  soloArchivo?: boolean;
}

const PROCESO = { proceso_id: { tabla: "procesos_contratacion", obligatoria: true } };
const PROCESO_OPCIONAL = { proceso_id: { tabla: "procesos_contratacion" } };
const TABLAS: Tabla[] = [
  { nombre: "seleccion_ajustes", llave: "clave", soloArchivo: true },
  { nombre: "seleccion_mensajes", llave: "clave", soloArchivo: true },
  { nombre: "wa_seguimiento", soloArchivo: true },
  { nombre: "wa_agente", soloArchivo: true },
  { nombre: "vacancies", soloFaltantes: true },
  { nombre: "seleccion_laboratorios", soloFaltantes: true },
  { nombre: "seleccion_rutas_reconocimiento", soloFaltantes: true },
  { nombre: "wa_contactos" },
  { nombre: "candidates" },
  {
    nombre: "procesos_contratacion",
    padres: {
      candidate_id: { tabla: "candidates" },
      created_by: { tabla: "profiles" },
      vacancy_id: { tabla: "vacancies" },
      laboratorio_id: { tabla: "seleccion_laboratorios" },
    },
    alFinal: "autorizacion_mensaje_id",
  },
  { nombre: "wa_conversaciones", padres: { contacto_id: { tabla: "wa_contactos", obligatoria: true }, ...PROCESO_OPCIONAL } },
  { nombre: "wa_mensajes", recortar: true, padres: { conversacion_id: { tabla: "wa_conversaciones", obligatoria: true } } },
  { nombre: "wa_agente_ejecuciones", recortar: true, padres: { conversacion_id: { tabla: "wa_conversaciones" } } },
  { nombre: "procesos_contratacion_eventos", recortar: true, padres: PROCESO },
  { nombre: "seleccion_citas", padres: PROCESO },
  { nombre: "seleccion_pruebas_manejo", padres: { ...PROCESO, cita_id: { tabla: "seleccion_citas" } } },
  { nombre: "seleccion_clases_escuela", padres: PROCESO },
  { nombre: "seleccion_reconocimientos_ruta", padres: PROCESO },
  { nombre: "seleccion_examenes", padres: PROCESO },
  { nombre: "seleccion_adjuntos", padres: PROCESO },
  { nombre: "seleccion_lecturas", padres: { ...PROCESO_OPCIONAL, adjunto_id: { tabla: "seleccion_adjuntos" } } },
  { nombre: "seleccion_carpeta_items", padres: PROCESO },
  { nombre: "seleccion_referencias", padres: PROCESO },
  { nombre: "seleccion_consumos", recortar: true, padres: PROCESO_OPCIONAL },
  { nombre: "seleccion_envios_laboratorio", padres: { laboratorio_id: { tabla: "seleccion_laboratorios" } } },
  { nombre: "seleccion_avisos_laboratorio", padres: { ...PROCESO_OPCIONAL, laboratorio_id: { tabla: "seleccion_laboratorios" } } },
  { nombre: "verificaciones_externas", padres: PROCESO_OPCIONAL },
  { nombre: "seleccion_cambios", recortar: true },
  { nombre: "seleccion_observaciones_profesor", padres: PROCESO },
  { nombre: "seleccion_disponibilidad_profesor", llave: "fecha" },
  { nombre: "seleccion_notificaciones", recortar: true, padres: PROCESO_OPCIONAL },
  { nombre: "seleccion_examenes_historico" },
  { nombre: "correo_envios", recortar: true },
];
const LLAVES = new Map(TABLAS.map((t) => [t.nombre, t.llave ?? "id"]));

const PAGINA = 1000;
/** Lee por llave (llave > última) y no por desplazamiento: en producción siguen entrando filas. */
async function leer(db: typeof prod, tabla: string, columnas: string, recorte: boolean): Promise<Fila[]> {
  const llave = LLAVES.get(tabla) ?? "id";
  const filas: Fila[] = [];
  let ultimo: string | null = null;
  for (;;) {
    let q = db.from(tabla).select(columnas).order(llave, { ascending: true }).limit(PAGINA);
    if (recorte) q = q.gte("created_at", `${desde}T05:00:00Z`);
    if (ultimo) q = q.gt(llave, ultimo);
    const { data, error } = await q;
    if (error) throw new Error(`${tabla}: ${error.message}`);
    const pagina = (data ?? []) as unknown as Fila[];
    filas.push(...pagina);
    if (pagina.length === 0) return filas;
    ultimo = String(pagina[pagina.length - 1][llave]);
  }
}

const guardar = (nombre: string, datos: unknown) => writeFileSync(join(carpeta, nombre), JSON.stringify(datos), "utf8");
mkdirSync(carpeta, { recursive: true });

// Ids que hay (o habrá) en desarrollo, para revisar los padres.
const ids = new Map<string, Set<string>>();
const idsDe = async (tabla: string) => {
  if (!ids.has(tabla)) ids.set(tabla, new Set((await leer(dev, tabla, LLAVES.get(tabla) ?? "id", false)).map((f) => String(f[LLAVES.get(tabla) ?? "id"]))));
  return ids.get(tabla)!;
};

/** Guarda por lotes; si un lote choca, lo parte hasta aislar la fila que no entra. */
async function subir(tabla: string, filas: Fila[], rechazadas: { id: unknown; motivo: string }[]): Promise<void> {
  if (!filas.length) return;
  const { error } = await dev.from(tabla).upsert(filas, { onConflict: LLAVES.get(tabla) ?? "id" });
  if (!error) return;
  if (filas.length === 1) {
    rechazadas.push({ id: filas[0][LLAVES.get(tabla) ?? "id"], motivo: `${error.code ?? ""} ${error.message}` });
    return;
  }
  const mitad = filas.length >> 1;
  await subir(tabla, filas.slice(0, mitad), rechazadas);
  await subir(tabla, filas.slice(mitad), rechazadas);
}

/** Igual sin importar el orden de las llaves de los JSON. */
const huella = (v: unknown): string =>
  JSON.stringify(v, (_, x) => (x && typeof x === "object" && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => (a < b ? -1 : 1))) : x));

console.log(`${aplicar ? "COPIANDO" : "SIMULACIÓN (nada se escribe)"} · desde ${desde} · ${new URL(urlProd).host} → ${new URL(urlDev).host}\n`);
/** Ids que hay en producción: para medir sin las filas de prueba que solo existen en desarrollo. */
const idsProd: Record<string, string[]> = {};
const finales: { tabla: string; columna: string; filas: Fila[] }[] = [];

for (const t of TABLAS) {
  const llave = t.llave ?? "id";
  if (t.soloArchivo) {
    // Las llaves de los servicios no salen de producción, ni cifradas.
    const filas = (await leer(prod, t.nombre, "*", false)).map((f) => Object.fromEntries(Object.entries(f).filter(([k]) => !/api_key|token|secret/i.test(k))));
    guardar(`config-prod-${t.nombre}.json`, filas);
    console.log(`${t.nombre}: ${filas.length} filas de prod en archivo (no se escribe en dev)`);
    continue;
  }
  // Son dos servidores distintos: leerlos a la vez no carga más a ninguno.
  const [origen, filasDev, existentes] = await Promise.all([leer(prod, t.nombre, "*", !!t.recortar), leer(dev, t.nombre, "*", !!t.recortar), idsDe(t.nombre)]);
  idsProd[t.nombre] = origen.map((f) => String(f[llave]));
  const actuales = new Map(filasDev.map((f) => [String(f[llave]), f]));
  const sinPadre: Record<string, number> = {};
  const enNulo: Record<string, number> = {};
  let filas: Fila[] = [];

  for (const original of origen) {
    if (t.soloFaltantes && existentes.has(String(original[llave]))) continue;
    const fila = { ...original };
    let copiar = true;
    for (const [columna, padre] of Object.entries(t.padres ?? {})) {
      const valor = fila[columna];
      if (valor == null || (await idsDe(padre.tabla)).has(String(valor))) continue;
      if (padre.obligatoria) {
        copiar = false;
        sinPadre[columna] = (sinPadre[columna] ?? 0) + 1;
        break;
      }
      fila[columna] = null;
      enNulo[columna] = (enNulo[columna] ?? 0) + 1;
    }
    if (copiar) filas.push(fila);
  }

  if (t.nombre === "wa_conversaciones") {
    guardar("conversaciones-original.json", origen);
    // En desarrollo nadie debe recibir una respuesta automática de un chat copiado.
    filas = filas.map((f) => ({ ...f, agente_pausado: true, agente_motivo_pausa: "manual", agente_pausado_at: f.agente_pausado_at ?? new Date().toISOString() }));
  }
  if (t.alFinal) {
    const columna = t.alFinal;
    finales.push({ tabla: t.nombre, columna, filas: filas.filter((f) => f[columna]).map((f) => ({ id: f.id, valor: f[columna] })) });
    filas = filas.map((f) => ({ ...f, [columna]: (actuales.get(String(f.id))?.[columna] as string | null) ?? null }));
  }

  const nuevas = filas.filter((f) => !existentes.has(String(f[llave])));
  const cambian = filas.filter((f) => {
    const a = actuales.get(String(f[llave]));
    return a && Object.keys(f).some((k) => huella(f[k]) !== huella(a[k]));
  });
  const masRecientes = cambian.filter((f) => {
    const a = actuales.get(String(f[llave]))!;
    return a.updated_at && f.updated_at && Date.parse(String(a.updated_at)) > Date.parse(String(f.updated_at));
  });
  guardar(`respaldo-dev-${t.nombre}.json`, cambian.map((f) => actuales.get(String(f[llave]))));

  const rechazadas: { id: unknown; motivo: string }[] = [];
  const porSubir = [...nuevas, ...cambian];
  if (aplicar) for (let i = 0; i < porSubir.length; i += 500) await subir(t.nombre, porSubir.slice(i, i + 500), rechazadas);
  const fuera = new Set(rechazadas.map((r) => String(r.id)));
  for (const f of nuevas) if (!fuera.has(String(f[llave]))) existentes.add(String(f[llave]));
  if (rechazadas.length) guardar(`rechazadas-${t.nombre}.json`, rechazadas);

  const notas = [
    masRecientes.length ? `${masRecientes.length} con cambios más nuevos en dev` : "",
    ...Object.entries(sinPadre).map(([c, n]) => `${n} sin copiar (falta ${c})`),
    ...Object.entries(enNulo).map(([c, n]) => `${n} con ${c} en nulo`),
    rechazadas.length ? `${rechazadas.length} RECHAZADAS: ${[...new Set(rechazadas.map((r) => r.motivo))].slice(0, 3).join(" | ")}` : "",
  ].filter(Boolean);
  console.log(`${t.nombre}: ${origen.length} en prod · ${nuevas.length} nuevas · ${cambian.length} cambian${notas.length ? ` · ${notas.join(" · ")}` : ""}`);

  // En la simulación se revisan a mano los choques de valores únicos conocidos.
  if (!aplicar) {
    const unico = { candidates: "document_number", wa_contactos: "telefono", wa_mensajes: "wamid", wa_conversaciones: "contacto_id" }[t.nombre];
    if (unico) {
      const enDev = new Map([...actuales.values()].filter((f) => f[unico]).map((f) => [String(f[unico]), String(f.id)]));
      const choques = nuevas.filter((f) => f[unico] && enDev.has(String(f[unico])));
      if (choques.length) console.log(`   choques de ${unico} con datos de dev: ${choques.length} (esas filas no entrarían)`);
    }
  }
}

guardar("ids-prod.json", idsProd);
for (const { tabla, columna, filas } of finales) {
  const mensajes = await idsDe("wa_mensajes");
  const validas = filas.filter((f) => mensajes.has(String(f.valor)));
  let fallos = 0;
  if (aplicar) {
    for (let i = 0; i < validas.length; i += 20) {
      const r = await Promise.all(validas.slice(i, i + 20).map((f) => dev.from(tabla).update({ [columna]: f.valor }).eq("id", f.id as string)));
      fallos += r.filter((x) => x.error).length;
    }
  }
  console.log(`${tabla}.${columna}: ${validas.length} de ${filas.length} enlaces${fallos ? ` · ${fallos} fallaron` : ""}`);
}
