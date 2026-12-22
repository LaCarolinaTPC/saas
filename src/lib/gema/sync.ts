import type { SupabaseClient } from "@supabase/supabase-js";
import { createAdminClient } from "@/lib/supabase/admin";
import { queryView, callProc } from "./client";
import { decidirEspejo, llaveIngresoTercero } from "./espejo";
import {
  CAMPOS_VIGILADOS,
  compararCierres,
  fechaLimite,
  hoyBogota,
  llaveCierre,
  resumirCambios,
  type CambioCierre,
  type CierreComparable,
  type ResumenCambios,
} from "./cambios-cierres";
import { diaAbonoAbiertoMasViejo, sincronizarSolicitudesDesdeAbonos } from "@/lib/tesoreria/recobros-solicitudes";
import {
  toStr,
  toNum,
  toBool,
  toCedula,
  toDate,
  toTimestamp,
  estadoConductor,
  normalizeCodigo,
} from "./map";

type Row = Record<string, unknown>;
type Admin = SupabaseClient;

export type SyncResult = {
  dataset: string;
  rows: number;
  error?: string;
  /** Terminó, pero no quedó todo lo que GEMA entregó (ver puntos_virtuales). */
  aviso?: string;
  /**
   * Cierres de días anteriores que GEMA cambió (ver cambios-cierres.ts). No es
   * un aviso: la corrida sigue «ok», el detalle queda en gema_cambios_cierres.
   */
  cambios?: ResumenCambios;
};

const BATCH = 500;

/** Upsert por lotes hacia Supabase. */
export async function upsertBatched(
  db: Admin,
  table: string,
  rows: Row[],
  onConflict: string
): Promise<void> {
  for (let i = 0; i < rows.length; i += BATCH) {
    const chunk = rows.slice(i, i + BATCH);
    const { error } = await db.from(table).upsert(chunk, { onConflict });
    if (error) throw new Error(`upsert ${table}: ${error.message}`);
  }
}

/**
 * Borra de un maestro las filas que el origen ya no reporta, para que la tabla
 * sea un ESPEJO de GEMA y no solo un acumulado.
 *
 * Hacía falta: el upsert nunca borraba, así que una ficha creada con una cédula
 * mal digitada —Contratación crea el conductor al contratar— se quedaba en
 * `ACTIVO` para siempre, como un conductor que no existe. Había 19 así el
 * 2026-10-19 (ver `src/lib/conductores/confirmacion.ts`).
 *
 * Tres guardas, porque un borrado mal hecho vacía el maestro:
 *
 *   1. **Nada si el origen vino corto.** Si la vista trae menos del
 *      `MINIMO_ESPEJO` de lo que hay guardado, es una consulta que falló a
 *      medias, no una baja masiva. Se devuelve el aviso y no se borra.
 *   2. **Nada si habría que borrar demasiado** (`MAXIMO_BORRADO`). Lo mismo:
 *      más vale revisarlo a mano.
 *   3. **Las filas referenciadas no se borran.** `conductores` tiene tres
 *      claves foráneas encima (`accidentes.conductor_id`,
 *      `mantenimiento_reportes.cedula_conductor` NOT NULL y
 *      `revision_preoperacional.cedula_conductor`): el DELETE de una fila usada
 *      falla, y se cuenta aparte en vez de reventar la corrida. El 2026-10-19
 *      eran 2 de 22, las dos con accidentes cargados a la cédula equivocada.
 */
async function borrarLosQueYaNoEstan(
  db: Admin,
  table: string,
  llave: string,
  vigentes: Set<string>,
  /** Columna booleana que marca «solo informativo» en lo que no se pudo borrar. */
  marca?: string
): Promise<{ borradas: number; protegidas: number; aviso?: string }> {
  const { data, error } = await db.from(table).select(llave);
  if (error) throw new Error(`leer ${table} para el espejo: ${error.message}`);
  const guardadas = (data ?? []).map((r) => String((r as unknown as Row)[llave]));

  const plan = decidirEspejo(guardadas, vigentes);
  if (!plan.ok) return { borradas: 0, protegidas: 0, aviso: plan.motivo };
  if (plan.borrar.length === 0) return { borradas: 0, protegidas: 0 };

  // Una por una: el DELETE de una fila referenciada falla, y las demás deben
  // borrarse igual. Son unas pocas decenas en el peor caso.
  let borradas = 0;
  const sobrevivientes: string[] = [];
  for (const k of plan.borrar) {
    const { error: e } = await db.from(table).delete().eq(llave, k);
    if (e) {
      sobrevivientes.push(k);
      continue;
    }
    borradas++;
  }

  // Lo que no se pudo borrar tiene historial colgando, así que se queda —pero
  // marcado, para que ninguna pantalla lo use en un proceso de la compañía.
  if (sobrevivientes.length > 0 && marca) {
    const { error } = await db
      .from(table)
      .update({ [marca]: true })
      .in(llave, sobrevivientes);
    if (error) {
      console.error(`[gema] no se pudo marcar ${table}.${marca}: ${error.message}`);
    }
  }

  return { borradas, protegidas: sobrevivientes.length };
}

/**
 * Última fecha realmente recibida en el rango; si vino vacío devuelve el
 * fallback (inicio del rango) para NO avanzar el marcador. GEMA genera los
 * cierres/liquidaciones con días de atraso: si marcáramos `fin` con 0 filas,
 * esos días quedarían fuera de la ventana incremental para siempre.
 */
function maxFecha(records: Row[], campo: string, fallback: string): string {
  let max = "";
  for (const r of records) {
    const f = r[campo];
    if (typeof f === "string" && f > max) max = f;
  }
  return max || fallback;
}

export async function setState(
  db: Admin,
  dataset: string,
  patch: Record<string, unknown>
): Promise<void> {
  const { error } = await db
    .from("gema_sync_state")
    .update({ ...patch, last_run_at: new Date().toISOString() })
    .eq("dataset", dataset);
  if (error) console.error(`[gema] no se pudo guardar el estado de ${dataset}:`, error.message);
}

/** `syncViajesRecaudados` → `viajes_recaudados`: la clave de `gema_sync_state`. PURO. */
export function datasetDeFuncion(nombre: string): string {
  return nombre
    .replace(/^sync/, "")
    .replace(/([a-z0-9])([A-Z])/g, "$1_$2")
    .toLowerCase();
}

/**
 * Una tabla que falló queda marcada en su estado, con el error. Antes solo
 * iba en la respuesta de la corrida y el estado seguía «ok» con la hora de la
 * última vez que funcionó: una tabla podía fallar todos los días en verde.
 * No toca `last_synced_date`: el dato sigue siendo el de la última corrida buena.
 */
async function marcarFallo(db: Admin, dataset: string, mensaje: string): Promise<void> {
  await setState(db, dataset, { status: "error", error: mensaje.slice(0, 2000) });
}

// ── MAESTROS ────────────────────────────────────────────────────────────────

/**
 * Guarda cada retiro que GEMA reporta (una fila por cédula y fecha de retiro)
 * en `conductores_vinculaciones_anteriores`. Hace falta porque GEMA pisa la
 * fila cuando la persona reingresa (ACTIVO, fecha de ingreso nueva y sin fecha
 * de retiro) y de la vinculación anterior no queda nada: el 7-dic-2026 el Plan
 * Padrino registró como «nuevo» a un reintegro por eso.
 *
 * Además de lo que trae la corrida, guarda lo que la tabla tiene AHORA y la
 * corrida va a pisar (un retiro que entró por otro camino). No tumba la
 * sincronización: sin la migración 20261207151600 solo avisa.
 */
async function guardarVinculacionesAnteriores(db: Admin, records: Row[]): Promise<void> {
  try {
    const filas = new Map<string, Row>();
    // GEMA pone a los activos una fecha de retiro futura (2060, 2080…): eso no es un retiro.
    const hoy = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Bogota" }).format(new Date());
    const anotar = (r: Row, origen: string) => {
      if (!r.cedula || !r.fecha_retiro || String(r.fecha_retiro) > hoy) return;
      const clave = `${r.cedula}|${r.fecha_retiro}`;
      if (!filas.has(clave)) {
        filas.set(clave, { cedula: r.cedula, fecha_ingreso: r.fecha_ingreso ?? null, fecha_retiro: r.fecha_retiro, tipo_conductor: r.tipo_conductor ?? null, origen });
      }
    };
    const PAGE = 1000;
    for (let from = 0; ; from += PAGE) {
      const { data, error } = await db
        .from("conductores")
        .select("cedula, fecha_ingreso, fecha_retiro, tipo_conductor")
        .not("fecha_retiro", "is", null)
        .order("cedula")
        .range(from, from + PAGE - 1);
      if (error) throw new Error(error.message);
      for (const r of data ?? []) anotar(r as Row, "gema");
      if ((data ?? []).length < PAGE) break;
    }
    for (const r of records) anotar(r, "gema");
    const todas = [...filas.values()];
    for (let i = 0; i < todas.length; i += BATCH) {
      const { error } = await db
        .from("conductores_vinculaciones_anteriores")
        .upsert(todas.slice(i, i + BATCH), { onConflict: "cedula,fecha_retiro", ignoreDuplicates: true });
      if (error) throw new Error(error.message);
    }
  } catch (e) {
    console.warn(`[gema] conductores · no se guardaron las vinculaciones anteriores: ${e instanceof Error ? e.message : e}`);
  }
}

export async function syncConductores(db: Admin): Promise<SyncResult> {
  const raw = await queryView("vst_ext_get_conductores");

  // Correo/ciudad no están en la vista de conductores → cruzamos con personal.
  const personal = await queryView("vst_ext_get_personal");
  const correoPorCedula = new Map<string, string>();
  for (const p of personal) {
    const ced = toCedula(p.identificacion);
    const correo = toStr(p.correopersonal);
    if (ced && correo) correoPorCedula.set(ced, correo);
  }

  // Dedup por cédula (origen tiene cédulas repetidas; cedula es UNIQUE en la app).
  const byCedula = new Map<string, Row>();
  for (const r of raw) {
    const cedula = toCedula(r.identificacion);
    if (!cedula) continue;
    byCedula.set(cedula, {
      cedula,
      nombre: toStr(r.nombre) ?? "SIN NOMBRE",
      codigo: normalizeCodigo(r.codigo_personal),
      correo: correoPorCedula.get(cedula) ?? null,
      direccion: toStr(r.direccion),
      celular: toStr(r.celular),
      telefono: toStr(r.telefono),
      tipo_conductor: toStr(r.tipo_coductor),
      licencia: toStr(r.num_licencia),
      venc_licencia: toDate(r.vencimiento_licencia),
      venc_contrato: toDate(r.vencimiento_contrato),
      fecha_ingreso: toDate(r.fecha_ingreso),
      fecha_retiro: toDate(r.fecha_retiro),
      experiencia: toDate(r.fecha_inicio_exp),
      fecha_nacimiento: toDate(r.fecha_nacimiento),
      observacion: toStr(r.observacion),
      eps: toStr(r.eps),
      arl: toStr(r.arl),
      pension: toStr(r.pension),
      compensacion: toStr(r.compensacion),
      tipo_sangre: toStr(r.tipo_sangre),
      nivel_educativo: toStr(r.nivel_educativo),
      num_hijos: toNum(r.num_hijos),
      estado_civil: toStr(r.estado_civil),
      reubicado: toBool(r.reubicado) ? "SI" : null,
      estado: estadoConductor(r.estado),
      // Si GEMA la trae, es real y sirve para todo.
      solo_informativo: false,
    });
  }

  const records = [...byCedula.values()];
  // Con TODAS las filas del origen, no solo la que queda por cédula: cuando GEMA
  // trae dos fichas de la misma persona (código viejo retirado y código nuevo
  // activo), la vieja es justo la vinculación anterior.
  const todas: Row[] = raw.map((r) => ({
    cedula: toCedula(r.identificacion),
    fecha_ingreso: toDate(r.fecha_ingreso),
    fecha_retiro: toBool(r.estado) ? null : toDate(r.fecha_retiro),
    tipo_conductor: toStr(r.tipo_coductor),
  }));
  await guardarVinculacionesAnteriores(db, [...todas, ...records]);
  await upsertBatched(db, "conductores", records, "cedula");

  // Y el espejo: GEMA es el origen, así que lo que ya no está allá se va.
  const espejo = await borrarLosQueYaNoEstan(
    db,
    "conductores",
    "cedula",
    new Set(byCedula.keys()),
    "solo_informativo"
  );
  if (espejo.borradas + espejo.protegidas > 0) {
    console.warn(
      `[gema] conductores · espejo: ${espejo.borradas} borradas` +
        (espejo.protegidas > 0 ? `, ${espejo.protegidas} con historial asociado` : "")
    );
  }
  // Solo una guarda que se disparó cuenta como algo que mirar; un borrado
  // normal no es un error y no debe pintarse como tal en Integraciones.
  if (espejo.aviso) console.warn(`[gema] conductores · ${espejo.aviso}`);

  await setState(db, "conductores", {
    rows_synced: records.length,
    status: "ok",
    error: espejo.aviso ?? null,
  });
  return { dataset: "conductores", rows: records.length };
}

export async function syncPropietarios(db: Admin): Promise<SyncResult> {
  const raw = await queryView("vst_ext_get_propietarios");
  const byCedula = new Map<string, Row>();
  for (const r of raw) {
    const cedula = toCedula(r.identificacion);
    if (!cedula) continue;
    byCedula.set(cedula, {
      cedula,
      codigo: normalizeCodigo(r.codigo_personal),
      nombre: toStr(r.nombre),
      tipo_identificacion: toStr(r.tipo_identificacion),
      tipo_propietario: toStr(r.tipo_propietario),
      plazo_pago: toStr(r.plazo_pago),
      direccion: toStr(r.direccion),
      telefono: toStr(r.telefono),
      celular: toStr(r.celular),
      correo: toStr(r.correopersonal),
      estado: toBool(r.estado) ? "ACTIVO" : "INACTIVO",
    });
  }
  const records = [...byCedula.values()];
  await upsertBatched(db, "propietarios", records, "cedula");
  await setState(db, "propietarios", { rows_synced: records.length, status: "ok", error: null });
  return { dataset: "propietarios", rows: records.length };
}

export async function syncEmpleados(db: Admin): Promise<SyncResult> {
  const raw = await queryView("vst_ext_get_empleados");

  // El correo no está en la vista de empleados → lo traemos de personal.
  const personal = await queryView("vst_ext_get_personal");
  const correoPorCedula = new Map<string, string>();
  for (const p of personal) {
    const ced = toCedula(p.identificacion);
    const correo = toStr(p.correopersonal);
    if (ced && correo) correoPorCedula.set(ced, correo);
  }

  // Resolver/crear departamentos por nombre.
  const { data: depRows } = await db.from("departments").select("id, name");
  const depByName = new Map<string, string>(
    (depRows ?? []).map((d) => [d.name.toUpperCase(), d.id])
  );
  const faltantes = new Set<string>();
  for (const r of raw) {
    const dep = toStr(r.departamento);
    if (dep && !depByName.has(dep.toUpperCase())) faltantes.add(dep);
  }
  if (faltantes.size) {
    const { data: nuevos } = await db
      .from("departments")
      .upsert([...faltantes].map((name) => ({ name, origen: "gema" })), { onConflict: "name" })
      .select("id, name");
    for (const d of nuevos ?? []) depByName.set(d.name.toUpperCase(), d.id);
  }

  const byCodigo = new Map<string, Row>();
  for (const r of raw) {
    const codigo = normalizeCodigo(r.codigo_personal);
    if (!codigo) continue;
    // Los de cargo conductor van al módulo Conductores, no a Empleados.
    if ((toStr(r.cargo) ?? "").toUpperCase().includes("CONDUCTOR")) continue;
    const hireDate = toDate(r.fecha_ingreso); // puede ser null
    const dep = toStr(r.departamento);
    const cedula = toCedula(r.identificacion);
    byCodigo.set(codigo, {
      gema_codigo: codigo,
      source: "gema",
      full_name: toStr(r.nombre) ?? "SIN NOMBRE",
      document_number: cedula,
      email: cedula ? correoPorCedula.get(cedula) ?? null : null,
      phone: toStr(r.celular),
      department_id: dep ? depByName.get(dep.toUpperCase()) ?? null : null,
      position: toStr(r.cargo) ?? "SIN CARGO",
      status: toBool(r.estado) ? "activo" : "retirado",
      hire_date: hireDate,
      end_date: toDate(r.fecha_retiro),
    });
  }
  const records = [...byCodigo.values()];
  await upsertBatched(db, "employees", records, "gema_codigo");
  // Limpiar conductores que hubieran entrado a employees en sincros previas.
  await db
    .from("employees")
    .delete()
    .eq("source", "gema")
    .ilike("position", "%CONDUCTOR%");
  await setState(db, "empleados", { rows_synced: records.length, status: "ok", error: null });
  return { dataset: "empleados", rows: records.length };
}

export async function syncVehiculos(db: Admin): Promise<SyncResult> {
  const raw = await queryView("vst_ext_get_vehiculos");
  const byCodigo = new Map<string, Row>();
  for (const r of raw) {
    const codigo = toStr(r.codigo);
    if (!codigo) continue;
    byCodigo.set(codigo, {
      codigo,
      placa: toStr(r.placa),
      modelo: toStr(r.modelo),
      motor: toStr(r.motor),
      chasis: toStr(r.chasis),
      color: toStr(r.color),
      capacidad_sentado: toNum(r.capacidad_sentado),
      capacidad_en_pie: toNum(r.capacidad_en_pie),
      tarjeta_propiedad: toStr(r.tarjeta_propiedad),
      pasaje_ordinario: toNum(r.pasaje_ordinario),
      pasaje_festivo: toNum(r.pasaje_festivo),
      registro: toNum(r.registro),
      max_factura: toNum(r.max_factura),
      numero_tarjeta_op: toStr(r.numero_tarjeta_op),
      automatico: toBool(r.automatico),
      estado: toNum(r.estado),
      id_unidad: toStr(r.id_unidad),
      vinculado: toBool(r.vinculado),
      parametro_conteo: toStr(r.parametro_conteo),
      activo_cartulina: toBool(r.activo_cartulina),
      activo_poliza: toBool(r.activo_poliza),
      tipo_propietario: toStr(r.tipo_propietario),
      tipo_propietario_op: toStr(r.tipo_propietario_op),
      observacion: toStr(r.observacion),
      tipo_carroceria: toStr(r.tipo_carroceria),
      marca: toStr(r.marca),
      clase: toStr(r.clase),
      grupo_liquidacion: toStr(r.grupo_liquidacion),
      grupo_cu: toStr(r.grupo_cu),
      tipo_gps: toStr(r.tipo_gps),
      conductor_nombre: toStr(r.conductor),
      cedula_conductor: toCedula(r.cedula_conductor),
      propietario_nombre: toStr(r.propietario),
      cedula_propietario: toCedula(r.cedula_propietario),
      propietario_admin: toStr(r.propietario_admin),
      cedula_propietario_admin: toCedula(r.cedula_propietario_admin),
      ruta: toStr(r.ruta),
      nombre_cartulina: toStr(r.nombre_cartulina),
      fecha_tecno: toDate(r.fecha_tecno),
      fecha_tarjeta_op: toDate(r.fecha_tarjeta_op),
      fecha_soat: toDate(r.fecha_soat),
      fecha_contrato: toDate(r.fecha_contrato),
      fecha_srcc: toDate(r.fecha_srcc),
      fecha_srce: toDate(r.fecha_srce),
      fecha_full_amparo: toDate(r.fecha_full_amparo),
      source_file: "GEMA",
      updated_at: new Date().toISOString(),
    });
  }
  const records = [...byCodigo.values()];
  await upsertBatched(db, "vehiculos", records, "codigo");
  await setState(db, "vehiculos", { rows_synced: records.length, status: "ok", error: null });
  return { dataset: "vehiculos", rows: records.length };
}

// ── OPERACIONALES (por rango de fechas) ──────────────────────────────────────

export async function syncCierres(
  db: Admin,
  ini: string,
  fin: string,
  corridaId: number | null = null
): Promise<SyncResult> {
  const raw = await callProc("pa_ext_get_IngresoConductorByFecha", [ini, fin]);

  // Suma tolerante a nulos: null+null = null; en cualquier otro caso, número.
  const sumNum = (a: unknown, b: number | null): number | null => {
    if (a == null && b == null) return null;
    return Number(a ?? 0) + Number(b ?? 0);
  };

  const byKey = new Map<string, Row>();
  for (const r of raw) {
    const cod = normalizeCodigo(r.codigoConductor);
    const fecha = toDate(r.fecha);
    if (!cod || !fecha) continue;
    const ruta = toStr(r.ruta) ?? "";
    const key = `${cod}|${fecha}|${ruta}`;
    const veh = toStr(r.codigoVehiculo);

    const prev = byKey.get(key);
    if (prev) {
      // Varias filas de cierre del mismo conductor/día/ruta (distinto
      // vehículo o turno): GEMA las SUMA. Antes se sobrescribía con la
      // última y se perdía producción (diferencia GEMA vs GESTIVO).
      prev.viajes = sumNum(prev.viajes, toNum(r.viajes));
      prev.timbradas = sumNum(prev.timbradas, toNum(r.timbradas));
      prev.bruto = sumNum(prev.bruto, toNum(r.bruto));
      prev.salario_bruto_dia = sumNum(prev.salario_bruto_dia, toNum(r.salarioBrutoDia));
      prev.salario_neto_dia = sumNum(prev.salario_neto_dia, toNum(r.salarioNetoDia));
      prev.ahorro = sumNum(prev.ahorro, toNum(r.ahorro));
      prev.ahorro_obli = sumNum(prev.ahorro_obli, toNum(r.ahorroObli));
      prev.anticipo = sumNum(prev.anticipo, toNum(r.anticipo));
      // Vehículos distintos, concatenados (informativo).
      const vehs = new Set(
        String(prev.vehiculo ?? "").split(",").map((s) => s.trim()).filter(Boolean)
      );
      if (veh) vehs.add(veh);
      prev.vehiculo = vehs.size ? [...vehs].join(",") : null;
      continue;
    }

    byKey.set(key, {
      cod_conductor: cod,
      conductor_nombre: toStr(r.conductor),
      cedula_conductor: toCedula(r.cedulaConductor),
      fecha,
      tipo_cierre: toStr(r.tipoCierre),
      ruta,
      grupo_liquidacion: toStr(r.grupoLiquidacion),
      vehiculo: veh,
      viajes: toNum(r.viajes),
      timbradas: toNum(r.timbradas),
      // Salario del cierre (por fila/ruta; el día es la suma de filas).
      bruto: toNum(r.bruto),
      salario_bruto_dia: toNum(r.salarioBrutoDia),
      salario_neto_dia: toNum(r.salarioNetoDia),
      ahorro: toNum(r.ahorro),
      ahorro_obli: toNum(r.ahorroObli),
      anticipo: toNum(r.anticipo),
      diff_tim: null,
      prom_tim: toNum(r.promTimbradas),
      pct_indiv: toNum(r.porcentajeInd),
      pct_grupo: toNum(r.porcentajeGrupo),
      pct_total: toNum(r.totalPorcentaje),
      tim_grupo: null,
      viajes_grupo: null,
      prom_grupo: null,
      source_file: "GEMA",
      origen: "gema",
    });
  }
  const records = [...byKey.values()];

  // Lo guardado se lee ANTES del upsert, que lo pisa: sirve para registrar
  // qué cambió GEMA en días anteriores y para el espejo.
  const guardadas = await leerCierresGuardados(db, ini, fin);
  const limite = fechaLimite(hoyBogota());
  const candidatos = compararCierres(
    new Map(guardadas.map((g) => [g.key, g.fila])),
    byKey as unknown as Map<string, CierreComparable>,
    limite
  );

  await upsertBatched(db, "cierres_diarios", records, "cod_conductor,fecha,ruta");
  const espejo = await espejoCierres(db, guardadas, new Set(byKey.keys()), ini, fin);

  // Un «borrado» solo cuenta si el espejo de verdad lo borró.
  const cambios = candidatos.filter((c) => c.tipo !== "borrado" || espejo.borradas.has(llaveCierre(c)));
  const resumen = cambios.length ? resumirCambios(cambios) : null;
  if (cambios.length) await registrarCambiosCierres(db, cambios, corridaId);

  await setState(db, "cierres", {
    rows_synced: records.length, status: "ok", error: espejo.aviso ?? null,
    last_synced_date: maxFecha(records, "fecha", ini),
  });
  return {
    dataset: "cierres",
    rows: records.length,
    ...(espejo.aviso ? { aviso: espejo.aviso } : {}),
    ...(resumen ? { cambios: resumen } : {}),
  };
}

type CierreGuardado = { id: string; key: string; fila: CierreComparable };

/** Los cierres de GEMA guardados en [ini, fin], con lo que hace falta comparar. */
async function leerCierresGuardados(db: Admin, ini: string, fin: string): Promise<CierreGuardado[]> {
  const columnas = ["id", "cod_conductor", "fecha", "ruta", "conductor_nombre", ...CAMPOS_VIGILADOS].join(", ");
  const out: CierreGuardado[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await db
      .from("cierres_diarios")
      .select(columnas)
      .eq("origen", "gema")
      .gte("fecha", ini)
      .lte("fecha", fin)
      .order("id", { ascending: true })
      .range(from, from + 999);
    if (error) throw new Error(`leer cierres_diarios guardados: ${error.message}`);
    const page = (data ?? []) as unknown as (CierreComparable & { id: string })[];
    for (const r of page) out.push({ id: r.id, key: llaveCierre(r), fila: r });
    if (page.length < 1000) break;
  }
  return out;
}

/**
 * Guarda en gema_cambios_cierres lo que GEMA cambió en días anteriores. Nunca
 * lanza: si la migración 20261109151810 no está aplicada o falla la escritura,
 * la sincronización sigue y queda el aviso en el log.
 */
async function registrarCambiosCierres(db: Admin, cambios: CambioCierre[], corridaId: number | null): Promise<void> {
  const filas = cambios.map((c) => ({ ...c, corrida_id: corridaId }));
  for (let i = 0; i < filas.length; i += BATCH) {
    const { error } = await db.from("gema_cambios_cierres").insert(filas.slice(i, i + BATCH));
    if (error) {
      console.warn(`[gema] no se pudieron registrar los cambios en cierres (¿falta la migración 20261109151810?): ${error.message}`);
      return;
    }
  }
  console.log(`[gema] cierres: ${cambios.length} cambios de GEMA en días anteriores registrados`);
}

/**
 * Borra los cierres de GEMA del rango [ini, fin] que GEMA ya no reporta.
 *
 * Hacía falta: el upsert nunca borraba, así que cuando GEMA rehace un cierre
 * (le cambia la ruta o le quita filas) la versión vieja se quedaba al lado de
 * la nueva y la producción del día salía doble. Pasó con los cierres del 27 y
 * 28-oct-2026: 289 filas de más en 135 conductores, $19,3 M de neto inflado en
 * Liquidación Producción y Devengados (respaldo en
 * `cierres_diarios_respaldo_20261106`).
 *
 * Solo toca filas `origen = 'gema'` del rango releído (`guardadas`, leídas
 * antes del upsert), y con las guardas de `decidirEspejo`: si GEMA vino corto
 * o habría que borrar demasiado, no borra y devuelve el aviso. Devuelve las
 * llaves borradas para registrarlas como cambios.
 */
async function espejoCierres(
  db: Admin,
  guardadas: CierreGuardado[],
  vigentes: Set<string>,
  ini: string,
  fin: string
): Promise<{ borradas: Set<string>; aviso?: string }> {
  const plan = decidirEspejo(guardadas.map((g) => g.key), vigentes);
  if (!plan.ok) return { borradas: new Set(), aviso: `cierres: ${plan.motivo}` };
  if (plan.borrar.length === 0) return { borradas: new Set() };

  const sobran = new Set(plan.borrar);
  const ids = guardadas.filter((g) => sobran.has(g.key)).map((g) => g.id);
  for (let i = 0; i < ids.length; i += BATCH) {
    const { error } = await db.from("cierres_diarios").delete().in("id", ids.slice(i, i + BATCH));
    if (error) throw new Error(`espejo cierres_diarios: ${error.message}`);
  }
  console.log(`[gema] cierres: ${ids.length} filas que GEMA ya no reporta borradas (${ini}..${fin})`);
  return { borradas: sobran };
}

export async function syncViajesPerdidos(db: Admin, ini: string, fin: string): Promise<SyncResult> {
  const raw = await callProc("pa_ext_get_ViajesByFecha", [ini, fin]);
  const records: Row[] = [];
  for (const r of raw) {
    // Viaje perdido = novedad distinta de NORMAL.
    if ((toStr(r.Novedad) ?? "NORMAL").toUpperCase() === "NORMAL") continue;
    const cedula = toCedula(r.ConductorCed);
    const fecha = toDate(r.FechaViaje);
    if (!cedula || !fecha) continue;
    const day = parseInt(fecha.split("-")[2], 10);
    records.push({
      cedula_conductor: cedula,
      tipologia: toStr(r.TipologiaNovedad),
      novedad: toStr(r.Novedad),
      detalle_novedad: toStr(r.DetalleNovedad),
      fecha,
      despacho: toStr(r.Despachador),
      tipo_propietario: toStr(r.TipoPropietario),
      vehiculo: toStr(r.Codigo),
      placa: toStr(r.Placa),
      conductor_nombre: toStr(r.Conductor),
      turno: toStr(r.Turno),
      viaje: toStr(r.Viaje),
      ruta: toStr(r.RutaProgramada) ?? toStr(r.RutaReprogramada),
      planillero: toStr(r.Planillero),
      periodo: fecha.slice(0, 7),
      quincena: day <= 15 ? 1 : 2,
      source_file: "GEMA",
      origen: "gema",
    });
  }
  // El esquema actual no tiene UNIQUE en viajes_perdidos: reemplazamos el rango.
  await db
    .from("viajes_perdidos")
    .delete()
    .eq("origen", "gema")
    .gte("fecha", ini)
    .lte("fecha", fin);
  for (let i = 0; i < records.length; i += BATCH) {
    const { error } = await db.from("viajes_perdidos").insert(records.slice(i, i + BATCH));
    if (error) throw new Error(`insert viajes_perdidos: ${error.message}`);
  }
  await setState(db, "viajes_perdidos", {
    rows_synced: records.length, status: "ok", error: null,
    last_synced_date: maxFecha(records, "fecha", ini),
  });
  return { dataset: "viajes_perdidos", rows: records.length };
}

/**
 * Nombre con que el procedimiento entrega "descuentos otros" (el pago de
 * obligaciones del GAF-R-12). GMAS lo agregó a pa_ext_get_IngresoTerceroByFecha
 * y llega desde el 2026-08-15; cuadra al peso con el GAF-R-12 del 91066003.
 * Se busca sin mayúsculas, espacios ni guiones, y en singular o plural, para
 * que un cambio de nombre en GEMA no deje el campo vacío sin que se note.
 * Nunca "descuento" a secas: esa columna es un conteo, no dinero.
 */
const NOMBRES_DESCUENTOS_OTROS = [
  "descuentosotros", "descuentootro", "descuentootros", "descuentosotro",
  "otrosdescuentos", "otrodescuento", "pagoobligaciones",
];

export function columnaDescuentosOtros(fila: Row | undefined): string | null {
  if (!fila) return null;
  const norma = (k: string) => k.toLowerCase().replace(/[^a-z0-9]/g, "");
  return Object.keys(fila).find((k) => NOMBRES_DESCUENTOS_OTROS.includes(norma(k))) ?? null;
}

/**
 * Nombre con que llega "observacionesDescuento" (GMAS lo agregó el
 * 2026-09-29): el concepto de los descuentos otros, las líneas "PAG FACT …"
 * del recuadro de obligaciones del GAF-R-12. Mismas variantes que arriba.
 */
const NOMBRES_OBSERVACIONES_DESCUENTO = [
  "observacionesdescuento", "observacionesdescuentos", "observaciondescuento", "observaciondescuentos",
  "observacionesdescuentosotros", "observaciondescuentosotros", "obsdescuento", "obsdescuentos",
];

export function columnaObservacionesDescuento(fila: Row | undefined): string | null {
  if (!fila) return null;
  const norma = (k: string) => k.toLowerCase().normalize("NFD").replace(/[^a-z0-9]/g, "");
  return Object.keys(fila).find((k) => NOMBRES_OBSERVACIONES_DESCUENTO.includes(norma(k))) ?? null;
}

/**
 * GEMA manda "N/A" cuando el cierre no tiene descuentos otros (verificado el
 * 2026-09-29: las 6.021 filas en cero lo traen y ninguna con valor). Se guarda
 * NULL para que "sin observación" se lea igual en todas partes.
 */
export function limpiaObservacion(v: unknown): string | null {
  const s = toStr(v);
  return s === null || /^n\s*\/?\s*a$/i.test(s) ? null : s;
}

/** Columnas de ingreso_tercero que dependen de una migración reciente. */
const COLUMNAS_OPCIONALES = ["descuentos_otros", "observaciones_descuento"] as const;

/**
 * `actualizarEstado: false` es para recargar meses viejos: no mueve el
 * marcador de gema_sync_state hacia atrás.
 */
export async function syncIngresoTercero(
  db: Admin,
  ini: string,
  fin: string,
  { actualizarEstado = true }: { actualizarEstado?: boolean } = {}
): Promise<SyncResult> {
  const raw = await callProc("pa_ext_get_IngresoTerceroByFecha", [ini, fin]);
  const colOtros = columnaDescuentosOtros(raw[0]);
  const colObs = columnaObservacionesDescuento(raw[0]);
  if (raw.length && (!colOtros || !colObs)) {
    // Sin la columna no se escribe el campo: el upsert conserva lo que había
    // (NULL = sin dato). No es un fallo de la sincronización: el aviso al
    // usuario va solo en la liquidación de afiliados, que es la que lo usa.
    const falta = [!colOtros && '"descuentos otros"', !colObs && '"observaciones descuento"'].filter(Boolean).join(" ni ");
    console.info(`[gema] pa_ext_get_IngresoTerceroByFecha no trae ${falta}; columnas: ${Object.keys(raw[0]).join(", ")}`);
  }
  const byKey = new Map<string, Row>();
  for (const r of raw) {
    const fecha = toDate(r.fecha);
    if (!fecha) continue;
    const veh = toStr(r.codigoVehiculo) ?? "";
    const ced = toCedula(r.cedulaConductor) ?? "";
    const ruta = toStr(r.ruta) ?? "";
    const grupo = toStr(r.grupoLiquidacion) ?? "";
    // Las 5 columnas de la clave única no pueden ser NULL (Postgres trata
    // los NULL como distintos y duplicaría en cada corrida).
    byKey.set(llaveIngresoTercero({ fecha, codigo_vehiculo: veh, cedula_conductor: ced, ruta, grupo_liquidacion: grupo }), {
      fecha,
      tipo_cierre: toStr(r.tipoCierre),
      ruta,
      grupo_liquidacion: grupo,
      tipo_prom: toStr(r.tipoProm),
      tipo_gps: toStr(r.tipoGps),
      codigo_vehiculo: veh,
      placa: toStr(r.placa),
      cedula_conductor: ced,
      codigo_conductor: normalizeCodigo(r.codigoConductor),
      conductor_nombre: toStr(r.conductor),
      cedula_propietario: toCedula(r.cedulaPropietario),
      propietario_nombre: toStr(r.propietario),
      tipo_propietario: toStr(r.tipoPropietario),
      pasaje: toNum(r.pasaje),
      viajes: toNum(r.viajes),
      timbradas: toNum(r.timbradas),
      timbradas_cu: toNum(r.timbradasCU),
      descuento: toNum(r.descuento),
      fet: toNum(r.fet),
      factor_calidad: toNum(r.factorCalidad),
      valor_camb: toNum(r.valorCAMB),
      bruto: toNum(r.bruto),
      total_cartulina: toNum(r.totalCartulina),
      cartu_admon: toNum(r.cartuAdmon),
      cartu_estudio: toNum(r.cartuEstudio),
      cartu_fondo: toNum(r.cartuFondo),
      cartu_poliza: toNum(r.cartuPoliza),
      cartu_presta: toNum(r.cartuPresta),
      salario: toNum(r.salario),
      anticipo: toNum(r.anticipo),
      factura: toNum(r.factura),
      incentivo_c: toNum(r.incentivoC),
      valor_descuentos: toNum(r.valorDescuentos),
      combustible: toNum(r.combustible),
      sitra: toNum(r.sitra),
      rtica: toNum(r.rtica),
      admon: toNum(r.admon),
      liquido: toNum(r.liquido),
      ...(colOtros ? { descuentos_otros: toNum(r[colOtros]) } : {}),
      ...(colObs ? { observaciones_descuento: limpiaObservacion(r[colObs]) } : {}),
      source_file: "GEMA",
    });
  }
  const records = [...byKey.values()];
  // Lo guardado se lee antes del upsert, para el espejo.
  const guardadas = await leerIngresoTerceroGuardado(db, ini, fin);
  const conflicto = "fecha,codigo_vehiculo,cedula_conductor,ruta,grupo_liquidacion";
  // Migración 20260925213418 o 20260929201023 sin aplicar: la columna no
  // existe. Se quita la que falte y se guarda lo demás, para no frenar la
  // sincronización diaria. PostgREST nombra una columna por error, de ahí el
  // bucle.
  let porGuardar = records;
  for (let intento = 0; ; intento++) {
    try {
      await upsertBatched(db, "ingreso_tercero", porGuardar, conflicto);
      break;
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      const col = COLUMNAS_OPCIONALES.find((c) => msg.includes(c) && porGuardar[0] && c in porGuardar[0]);
      if (!col || intento >= COLUMNAS_OPCIONALES.length) throw e;
      console.warn(`[gema] ingreso_tercero sin columna ${col}: se sincroniza sin ella`);
      porGuardar = porGuardar.map((r) => { const copia = { ...r }; delete copia[col]; return copia; });
    }
  }
  const espejo = await espejoIngresoTercero(db, guardadas, new Set(byKey.keys()), ini, fin);
  if (actualizarEstado) {
    await setState(db, "ingreso_tercero", {
      rows_synced: records.length, status: "ok", error: espejo.aviso ?? null,
      last_synced_date: maxFecha(records, "fecha", ini),
    });
  }
  return { dataset: "ingreso_tercero", rows: records.length, ...(espejo.aviso ? { aviso: espejo.aviso } : {}) };
}

// ── Espejo de tablas operacionales por rango ────────────────────────────────
//
// `ingreso_tercero` y `viajes_recaudados` solo hacían upsert, así que lo que
// GEMA rehacía o borraba se quedaba en Gestivo:
//   - ingreso_tercero: la llave incluye conductor y grupo, y un cierre rehecho
//     con otro conductor o de INDIVIDUAL a CU quedaba dos veces (26-jul-2026:
//     150 filas INDIVIDUAL, $32,8 M de bruto de más; bus 542 el 19-oct-2026).
//   - viajes_recaudados: seis viajes que GEMA anuló seguían en Gestivo (bus 601
//     el 20-nov-2026, 537 el 3-jul-2026…).
// Lo encontró el equipo de BI comparando la Data API con su descarga directa de
// GEMA (22-dic-2026). Correcciones en las migraciones 20261222153345 y
// 20261222155943. Mismo arreglo que `espejoCierres`.

type FilaGuardada = { id: string | number; key: string };

/**
 * Las filas de GEMA guardadas con `columnaFecha` en [ini, fin], con su llave.
 * La fecha tiene que ser la misma por la que filtra el procedimiento de GEMA:
 * si no, el espejo borraría filas que GEMA sí tiene pero no trajo en el rango.
 */
async function leerGuardadas<T>(
  db: Admin,
  tabla: string,
  columnas: string,
  columnaFecha: string,
  columnaId: string,
  llave: (r: T) => string,
  ini: string,
  fin: string
): Promise<FilaGuardada[]> {
  const out: FilaGuardada[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await db
      .from(tabla)
      .select(columnas)
      .eq("source_file", "GEMA")
      .gte(columnaFecha, ini)
      .lte(columnaFecha, fin)
      .order(columnaId, { ascending: true })
      .range(from, from + 999);
    if (error) throw new Error(`leer ${tabla} guardado: ${error.message}`);
    const page = (data ?? []) as unknown as (T & Record<string, string | number>)[];
    for (const r of page) out.push({ id: r[columnaId], key: llave(r) });
    if (page.length < 1000) break;
  }
  return out;
}

/**
 * Borra de `tabla` las filas leídas del rango que GEMA ya no reporta. Con las
 * guardas de `decidirEspejo`: si GEMA vino corto o habría que borrar
 * demasiado, no borra y devuelve el aviso.
 */
async function aplicarEspejo(
  db: Admin,
  tabla: string,
  columnaId: string,
  guardadas: FilaGuardada[],
  vigentes: Set<string>,
  ini: string,
  fin: string
): Promise<{ aviso?: string }> {
  const plan = decidirEspejo(guardadas.map((g) => g.key), vigentes);
  if (!plan.ok) return { aviso: `${tabla}: ${plan.motivo}` };
  if (plan.borrar.length === 0) return {};

  const sobran = new Set(plan.borrar);
  const ids = guardadas.filter((g) => sobran.has(g.key)).map((g) => g.id);
  for (let i = 0; i < ids.length; i += BATCH) {
    const { error } = await db.from(tabla).delete().in(columnaId, ids.slice(i, i + BATCH));
    if (error) throw new Error(`espejo ${tabla}: ${error.message}`);
  }
  console.log(`[gema] ${tabla}: ${ids.length} filas que GEMA ya no reporta borradas (${ini}..${fin})`);
  return {};
}

const leerIngresoTerceroGuardado = (db: Admin, ini: string, fin: string) =>
  leerGuardadas<Parameters<typeof llaveIngresoTercero>[0]>(
    db, "ingreso_tercero", "id, fecha, codigo_vehiculo, cedula_conductor, ruta, grupo_liquidacion",
    "fecha", "id", llaveIngresoTercero, ini, fin
  );

const espejoIngresoTercero = (db: Admin, guardadas: FilaGuardada[], vigentes: Set<string>, ini: string, fin: string) =>
  aplicarEspejo(db, "ingreso_tercero", "id", guardadas, vigentes, ini, fin);

export async function syncViajesRecaudados(db: Admin, ini: string, fin: string): Promise<SyncResult> {
  const raw = await callProc("pa_ext_get_ViajesRecaudadosByFecha", [ini, fin]);
  const byNumero = new Map<number, Row>();
  for (const r of raw) {
    const numero = toNum(r.Numero);
    const fecha = toDate(r.FechaViaje);
    if (numero == null || !fecha) continue;
    byNumero.set(numero, {
      numero,
      fecha_viaje: fecha,
      hora_despacho: toStr(r.HoraDespacho),
      hora_llegada: toStr(r.HoraLlegada),
      codigo_vehiculo: toStr(r.Codigo),
      placa: toStr(r.Placa),
      conductor_nombre: toStr(r.Conductor),
      codigo_conductor: normalizeCodigo(r.ConductorCod),
      cedula_conductor: toCedula(r.ConductorCed),
      viaje: toStr(r.Viaje),
      inicial: toNum(r.Inicial),
      final: toNum(r.Final),
      descuento: toNum(r.Descuento),
      timbradas: toNum(r.Timbradas),
      timbradas_real: toNum(r.TimbradasReal),
      bruto: toNum(r.Bruto),
      anticipo: toNum(r.Anticipo),
      factura: toNum(r.factura),
      ahorro: toNum(r.Ahorro),
      neto: toNum(r.Neto),
      fecha_recaudo: toTimestamp(r.FechaRecaudo),
      is_extemporaneo: toBool(r.isExtemporaneo),
      cajero: toStr(r.Cajero),
      pasaje: toNum(r.Pasaje),
      propietario_nombre: toStr(r.Propietario),
      cedula_propietario: toCedula(r.PropietarioCed),
      estado: toStr(r.Estado),
      novedad: toStr(r.Novedad),
      ruta_programada: toStr(r.RutaProgramada),
      ruta_reprogramada: toStr(r.RutaReprogramada),
      is_viaje_contable: toBool(r.isViajeContable),
      source_file: "GEMA",
    });
  }
  const records = [...byNumero.values()];
  // pa_ext_get_ViajesRecaudadosByFecha filtra por fecha del VIAJE (verificado
  // el 22-dic-2026: de 2.606 viajes de una semana ninguno trae FechaViaje fuera
  // del rango, aunque haya recaudos de otro día o vacíos). Por eso el espejo
  // compara por fecha_viaje.
  const guardadas = await leerGuardadas<{ numero: number }>(
    db, "viajes_recaudados", "numero", "fecha_viaje", "numero", (r) => String(r.numero), ini, fin
  );
  await upsertBatched(db, "viajes_recaudados", records, "numero");
  const espejo = await aplicarEspejo(
    db, "viajes_recaudados", "numero", guardadas, new Set([...byNumero.keys()].map(String)), ini, fin
  );
  await setState(db, "viajes_recaudados", {
    rows_synced: records.length, status: "ok", error: espejo.aviso ?? null,
    last_synced_date: maxFecha(records, "fecha_viaje", ini),
  });
  return { dataset: "viajes_recaudados", rows: records.length, ...(espejo.aviso ? { aviso: espejo.aviso } : {}) };
}

// Umbral de exceso de velocidad reportado por GEMA (mínimo aceptado: 50).
const VELOCIDAD_MIN = Math.max(50, Number(process.env.GEMA_VELOCIDAD_MIN ?? 50));

/**
 * Excesos de velocidad (eventos GPS >= VELOCIDAD_MIN km/h, ~1.300/día).
 * Telemetría append-only: usa su propio marcador en vez de la ventana de
 * re-sincronización de 45 días, re-procesando solo el día del marcador.
 */
/**
 * Opciones de las sincronizaciones que avanzan con marcador propio
 * (velocidades y puntos virtuales). `historico` carga exactamente [ini, fin]
 * sin mirar ni mover el marcador: es lo que usa la carga histórica de
 * scripts/backfill-operacion-gema.ts, para que un relleno de 2025 no haga
 * creer a la corrida nocturna que va atrasada.
 */
export interface OpcionesMarcador {
  historico?: boolean;
}

export async function syncVelocidades(
  db: Admin,
  ini: string,
  fin: string,
  opciones: OpcionesMarcador = {}
): Promise<SyncResult> {
  const { data: state } = await db
    .from("gema_sync_state")
    .select("last_synced_date")
    .eq("dataset", "velocidades")
    .maybeSingle();
  const marcador = (state?.last_synced_date as string | null) ?? null;

  let desde = marcador ?? addDiasISO(fin, -(PV_BACKFILL_DIAS - 1));
  if (!marcador && ini > desde) desde = ini;
  if (opciones.historico) {
    // GEMA rechaza rangos de más de 7 días ("El rango entre las fechas no
    // puede ser mayor a 7 dias"): la carga histórica va por semanas.
    let filas = 0;
    for (let a = ini; a <= fin; a = addDiasISO(a, 7)) {
      const b = addDiasISO(a, 6) < fin ? addDiasISO(a, 6) : fin;
      filas += (await syncVelocidadesRango(db, a, b)).length;
    }
    return { dataset: "velocidades", rows: filas };
  }

  const records = await syncVelocidadesRango(db, desde, fin);
  await setState(db, "velocidades", {
    rows_synced: records.length, status: "ok", error: null,
    last_synced_date: maxFecha(records, "fecha", desde),
  });
  return { dataset: "velocidades", rows: records.length };
}

/** Trae de GEMA y guarda las velocidades de [desde, fin] (máximo 7 días). */
async function syncVelocidadesRango(db: Admin, desde: string, fin: string): Promise<Row[]> {

  const raw = await callProc("pa_ext_get_VelocidadesByFecha", [desde, fin, VELOCIDAD_MIN]);
  const byKey = new Map<string, Row>();
  for (const r of raw) {
    const veh = toStr(r.codigo);
    const fechaHora = toTimestamp(r.fechaHora);
    const fecha = toDate(r.fecha);
    if (!veh || !fechaHora || !fecha) continue;
    byKey.set(`${veh}|${fechaHora}`, {
      codigo_vehiculo: veh,
      fecha_hora: fechaHora,
      fecha,
      hora: toStr(r.hora),
      latitud: toNum(r.latitud),
      longitud: toNum(r.longitud),
      velocidad: toNum(r.velocidad),
      direccion: toStr(r.direccion),
      source_file: "GEMA",
    });
  }
  const records = [...byKey.values()];
  await upsertBatched(db, "velocidades", records, "codigo_vehiculo,fecha_hora");
  return records;
}

// ── PUNTOS VIRTUALES (telemetría de registradoras) ──────────────────────────

/** Suma `delta` días a una fecha ISO 'YYYY-MM-DD'. */
function addDiasISO(iso: string, delta: number): string {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + delta);
  return d.toISOString().slice(0, 10);
}

// Backfill inicial acotado (el histórico completo serían millones de filas;
// si se necesita más atrás se corre el cron a mano por rangos).
const PV_BACKFILL_DIAS = 7;
/**
 * Telemetría de puntos virtuales: ~90.000 filas por día, por lo que NO usa
 * la ventana de re-sincronización de 45 días de los demás datasets (sería
 * re-upsertear millones de filas en cada corrida). Es append-only en la
 * práctica: se trae desde el marcador propio. Los días anteriores al marcador
 * están completos; el del marcador está a medias o sin traer. Por eso un día
 * que ya cerró en GEMA y quedó entero mueve el marcador al día siguiente: si
 * se quedara en él, la corrida siguiente lo repetiría y, con la base lenta
 * (~150 s por día en dic-2026), se le iba ahí todo el tiempo y no avanzaba
 * nunca (del 12 al 14-dic-2026 no entró un solo evento, con la corrida «ok»).
 *
 * Un día tarda ~60-150s entre GEMA y Supabase, así que en vez de un tope fijo
 * de días la corrida procesa días hasta agotar el deadline que le pasa runSync
 * (mínimo 1) y avisa de los días cerrados que quedaron pendientes. El
 * procedimiento recibe una sola fecha, así que se itera día por día.
 */

/**
 * ¿GEMA ya cerró ese día? A la hora de la corrida automática (3 a. m. de
 * Bogotá del día siguiente) los eventos ya tienen su número definitivo. PURO.
 */
export function diaPvCerrado(dia: string, ahora: Date): boolean {
  return ahora.getTime() >= Date.parse(`${addDiasISO(dia, 1)}T03:00:00-05:00`);
}

/** Días ya cerrados de [desde, fin] que la corrida no alcanzó a traer. PURO. */
export function diasPvPendientes(desde: string, fin: string, ahora: Date): string[] {
  const dias: string[] = [];
  for (let d = desde; d <= fin && diaPvCerrado(d, ahora); d = addDiasISO(d, 1)) dias.push(d);
  return dias;
}

/** Texto del aviso de días cerrados sin traer (se ve en Parámetros y en el MCP). */
export function avisoPvPendientes(dias: string[]): string {
  const cuales = dias.length === 1 ? `el ${dias[0]}` : `del ${dias[0]} al ${dias[dias.length - 1]} (${dias.length} días)`;
  return `Se acabó el tiempo de la corrida y falta traer ${cuales}. Sincronice otra vez para continuar desde ahí.`;
}

/** Eventos de un día en la base (índice por fecha). */
async function contarDiaPv(db: Admin, dia: string): Promise<number> {
  const { count, error } = await db.from("puntos_virtuales").select("numero", { count: "exact", head: true }).eq("fecha", dia);
  if (error) throw new Error(`contar puntos_virtuales ${dia}: ${error.message}`);
  return count ?? 0;
}

/** Texto del aviso de un día incompleto (se ve en Parámetros y en el MCP). */
export function avisoPvDescartados(dia: string, recibidos: number, guardados: number): string {
  const n = (x: number) => x.toLocaleString("es-CO");
  return (
    `${dia}: quedaron ${n(guardados)} de ${n(recibidos)}; ${n(recibidos - guardados)} descartados porque GEMA ` +
    `les dio números provisionales que ya usa otro día. Se completa cuando GEMA cierre el día (corrida de las 3 a. m.).`
  );
}

export async function syncPuntosVirtuales(
  db: Admin,
  ini: string,
  fin: string,
  deadline: number = Date.now() + 200_000,
  opciones: OpcionesMarcador = {}
): Promise<SyncResult> {
  const { data: state } = await db
    .from("gema_sync_state")
    .select("last_synced_date")
    .eq("dataset", "puntos_virtuales")
    .maybeSingle();
  const marcador = (state?.last_synced_date as string | null) ?? null;

  // Se empieza en el día del marcador, que está a medias (se sincronizó a
  // mitad de día) o sin traer; los anteriores ya están completos.
  let desde = marcador ?? addDiasISO(fin, -(PV_BACKFILL_DIAS - 1));
  // En invocación manual (?from) se respeta el rango pedido hacia atrás
  // solo si es más corto que el marcador (evita re-bajar el histórico).
  if (!marcador && ini > desde) desde = ini;
  if (opciones.historico) {
    desde = ini;
    deadline = Number.POSITIVE_INFINITY;
  }

  let total = 0;
  let recibidosTotal = 0;
  const avisos: string[] = [];
  let ultimaFecha = marcador ?? desde;
  let dias = 0;
  let dia = desde;
  for (; dia <= fin; dia = addDiasISO(dia, 1)) {
    // El primer día se procesa siempre para garantizar avance; después solo
    // si queda presupuesto de tiempo (un día más son ~60-150s).
    if (dias > 0 && Date.now() > deadline) break;
    dias += 1;
    // Se mira antes de leer: un día que cierra durante la carga queda a medias.
    const cerrado = diaPvCerrado(dia, new Date());
    const raw = await callProc("pa_ext_get_PuntosVirtualesByFecha", [dia]);
    const byNumero = new Map<number, Row>();
    for (const r of raw) {
      const numero = toNum(r.Numero);
      const fecha = toDate(r.Fecha);
      if (numero == null || !fecha) continue;
      byNumero.set(numero, {
        numero,
        imei: toStr(r.IMEI),
        placa: toStr(r.Vehiculo),
        codigo_vehiculo: toStr(r.Codigo),
        registradora: toNum(r.Registradora),
        pasajeros_dia: toNum(r.PasajerosDia),
        fecha_hora: toTimestamp(r.FechaHora),
        fecha,
        hora: toStr(r.Hora),
        cod_pv: toStr(r.CodPV),
        punto_virtual: toStr(r.PuntoVirtual),
        descripcion: toStr(r.Descripcion),
        estado: toStr(r.Estado),
        bloqueo: toBool(r.Bloqueo),
        velocidad: toNum(r.Velocidad),
        latitud: toNum(r.Latitud),
        longitud: toNum(r.Longitud),
        direccion: toStr(r.Direccion),
        is_base: r.isBase == null ? null : toBool(r.isBase),
        subidas: toNum(r.subidas),
        bajadas: toNum(r.bajadas),
        abordo: toNum(r.abordo),
        subidas_p1: toNum(r.subidasP1),
        subidas_p2: toNum(r.subidasP2),
        subidas_p3: toNum(r.subidasP3),
        bajadas_p1: toNum(r.bajadasP1),
        bajadas_p2: toNum(r.bajadasP2),
        bajadas_p3: toNum(r.bajadasP3),
        numero_despacho: toNum(r.NumeroDespacho),
        viaje_despacho: toStr(r.ViajeDespacho),
        hora_despacho: toStr(r.HoraDespacho),
        source_file: "GEMA",
      });
    }
    const records = [...byNumero.values()];
    await upsertBatched(db, "puntos_virtuales", records, "numero");
    // Materializar los deltas de pasajeros del día (los usa el mapa de calor).
    if (records.length) {
      const { error: eDelta } = await db.rpc("refrescar_pv_deltas", {
        p_desde: dia, p_hasta: dia,
      });
      if (eDelta) throw new Error(`refrescar_pv_deltas ${dia}: ${eDelta.message}`);
    }
    // Lo que de verdad quedó en la base, no lo enviado: el disparador
    // `pv_no_pisar_otro_dia` descarta en silencio el evento cuyo número ya es
    // de otro día (numeración provisional de GEMA en el día en curso; llega
    // con su número definitivo cuando GEMA cierra el día). Sin esto la
    // sincronización decía "55.173 guardados" con 10.002 en la base.
    const guardados = records.length ? await contarDiaPv(db, dia) : 0;
    const descartados = Math.max(0, records.length - guardados);
    recibidosTotal += records.length;
    total += records.length ? Math.min(guardados, records.length) : 0;
    if (descartados > 0) avisos.push(avisoPvDescartados(dia, records.length, guardados));
    if (records.length) {
      ultimaFecha = maxFecha(records, "fecha", ultimaFecha);
      // Cerrado y entero: no se vuelve a traer, la próxima empieza en el siguiente.
      if (cerrado && descartados === 0) ultimaFecha = [ultimaFecha, addDiasISO(dia, 1)].sort()[1];
    }
    // Ir persistiendo el avance: si la corrida muere a mitad, la próxima
    // continúa desde el último día completo en vez de repetir todo.
    if (opciones.historico) continue;
    await setState(db, "puntos_virtuales", {
      rows_synced: total,
      status: avisos.length ? "parcial" : "ok",
      error: avisos.length ? avisos.join(" ") : null,
      last_synced_date: ultimaFecha,
    });
  }
  // Días cerrados que no cupieron en el tiempo: sin este aviso la corrida
  // quedaba «ok» con la telemetría cada vez más atrasada.
  const pendientes = diasPvPendientes(dia, fin, new Date());
  if (pendientes.length) {
    avisos.push(avisoPvPendientes(pendientes));
    if (!opciones.historico) {
      await setState(db, "puntos_virtuales", { status: "parcial", error: avisos.join(" ") });
    }
  }
  return {
    dataset: "puntos_virtuales",
    rows: total,
    ...(avisos.length ? { aviso: `${recibidosTotal.toLocaleString("es-CO")} recibidos de GEMA. ${avisos.join(" ")}` } : {}),
  };
}

// ── OPERACIÓN TAL CUAL (reemplazo por día) ───────────────────────────────────
//
// Timbradas descontadas, tickets transfer, anotaciones de viaje y planilla de
// cumplimientos se guardan con los mismos nombres de columna de GEMA. No traen
// una llave estable, así que cada día se reemplaza completo y de forma atómica
// (gema_reemplazar_dia) según la fecha que filtra su procedimiento.

/** Días ISO de [ini, fin], ambos incluidos. */
function diasEntre(ini: string, fin: string): string[] {
  const dias: string[] = [];
  for (let d = ini; d <= fin; d = addDiasISO(d, 1)) dias.push(d);
  return dias;
}

/** GEMA entrega algunos JSON como texto, a veces codificado dos veces. */
function toJson(v: unknown): unknown {
  let valor = v;
  for (let i = 0; i < 3 && typeof valor === "string"; i++) {
    try {
      valor = JSON.parse(valor);
    } catch {
      return null;
    }
  }
  return valor ?? null;
}

/**
 * Reemplaza de forma atómica las filas de un día de una tabla «tal cual»
 * (gema_reemplazar_dia, que solo acepta las tablas de su lista blanca y
 * revierte si llega una fila de otro día). Devuelve las filas insertadas.
 */
export async function reemplazarDia(db: Admin, tabla: string, dia: string, filas: Row[]): Promise<number> {
  const { data, error } = await db.rpc("gema_reemplazar_dia", { p_tabla: tabla, p_dia: dia, p_filas: filas });
  if (error) throw new Error(`reemplazo ${tabla} ${dia}: ${error.message}`);
  return Number(data ?? 0);
}

async function reemplazarPorDia(
  db: Admin,
  tabla: string,
  filas: Row[],
  campoDia: string,
  ini: string,
  fin: string,
  opciones: { permitirRangoVacio: boolean }
): Promise<number> {
  const dias = diasEntre(ini, fin);
  // Un rango de varios días sin ninguna fila en un dataset que siempre tiene
  // movimiento indica una falla del lado de GEMA: no se borra nada.
  if (filas.length === 0 && dias.length > 1 && !opciones.permitirRangoVacio) {
    throw new Error(`${tabla}: GEMA devolvió 0 filas para ${ini}…${fin}; no se reemplaza por precaución`);
  }

  const porDia = new Map<string, Row[]>();
  for (const fila of filas) {
    const dia = String(fila[campoDia] ?? "").slice(0, 10);
    if (!dia) continue;
    porDia.set(dia, [...(porDia.get(dia) ?? []), fila]);
  }

  let total = 0;
  // Solo los días del rango pedido: de un día fuera del rango GEMA no devolvió
  // todas sus filas y reemplazarlo borraría las demás.
  for (const dia of dias) total += await reemplazarDia(db, tabla, dia, porDia.get(dia) ?? []);

  await setState(db, tabla, {
    rows_synced: total,
    status: "ok",
    error: null,
    last_synced_date: fin,
  });
  return total;
}

export async function syncTimbradasDescontadas(db: Admin, ini: string, fin: string): Promise<SyncResult> {
  const raw = await callProc("pa_ext_get_TimbradasDescontadasByFecha", [ini, fin]);
  const filas: Row[] = [];
  for (const r of raw) {
    const idViaje = toNum(r.id_viaje);
    const generacion = toTimestamp(r.fecha_generacion);
    if (idViaje == null || !generacion) continue;
    filas.push({
      id_viaje: idViaje,
      fecha_viaje: toDate(r.fecha_viaje),
      num_viaje: toNum(r.num_viaje),
      codigo_vehiculo: toStr(r.codigo_vehiculo),
      placa_vehiculo: toStr(r.placa_vehiculo),
      conductor: toStr(r.conductor),
      identificacion_conductor: toCedula(r.identificacion_conductor),
      tim_descuento: toNum(r.tim_descuento),
      motivo_descuento: toStr(r.motivo_descuento),
      observacion: toStr(r.observacion),
      fecha_generacion: generacion,
      usuario_generacion: toStr(r.usuario_generacion),
    });
  }
  const total = await reemplazarPorDia(db, "timbradas_descontadas", filas, "fecha_generacion", ini, fin, {
    permitirRangoVacio: false,
  });
  return { dataset: "timbradas_descontadas", rows: total };
}

export async function syncTicketsTransfer(db: Admin, ini: string, fin: string): Promise<SyncResult> {
  const raw = await callProc("pa_ext_get_TicketsTransferByFecha", [ini, fin]);
  const filas: Row[] = [];
  for (const r of raw) {
    const idViaje = toNum(r.id_viaje);
    const generacion = toTimestamp(r.fecha_generacion);
    if (idViaje == null || !generacion) continue;
    filas.push({
      id_viaje: idViaje,
      fecha_viaje: toDate(r.fecha_viaje),
      num_viaje: toNum(r.num_viaje),
      codigo_vehiculo: toStr(r.codigo_vehiculo),
      placa_vehiculo: toStr(r.placa_vehiculo),
      cantidad_total: toNum(r.cantidad_total),
      cantidad_descuento: toNum(r.cantidad_descuento),
      cantidad_incentivo: toNum(r.cantidad_incentivo),
      tickets: toStr(r.tickets),
      tickets_detalles: toJson(r.tickets_detalles),
      estado: toNum(r.estado),
      fecha_generacion: generacion,
      usuario_generacion: toStr(r.usuario_generacion),
      fecha_anulacion: toTimestamp(r.fecha_anulacion),
      usuario_anulacion: toStr(r.usuario_anulacion),
    });
  }
  // Los tickets transfer son pocos (unos 6 por día) y hay rangos sin ninguno.
  const total = await reemplazarPorDia(db, "tickets_transfer", filas, "fecha_generacion", ini, fin, {
    permitirRangoVacio: true,
  });
  return { dataset: "tickets_transfer", rows: total };
}

export async function syncAnotacionesViajes(db: Admin, ini: string, fin: string): Promise<SyncResult> {
  const raw = await callProc("pa_ext_get_AnotacionesViajesByFecha", [ini, fin]);
  const filas: Row[] = [];
  for (const r of raw) {
    const idViaje = toNum(r.id_viaje);
    const fechaViaje = toDate(r.fecha_viaje);
    if (idViaje == null || !fechaViaje) continue;
    filas.push({
      id_viaje: idViaje,
      fecha_viaje: fechaViaje,
      num_viaje: toNum(r.num_viaje),
      codigo_vehiculo: toStr(r.codigo_vehiculo),
      placa_vehiculo: toStr(r.placa_vehiculo),
      conductor: toStr(r.conductor),
      ruta_programada: toStr(r.ruta_programada),
      ruta_reprogramada: toStr(r.ruta_reprogramada),
      cod_novedad: toNum(r.cod_novedad),
      novedad: toStr(r.novedad),
      observacion: toStr(r.observacion),
      estado: toNum(r.estado),
      fecha_generacion: toTimestamp(r.fecha_generacion),
      usuario_generacion: toStr(r.usuario_generacion),
    });
  }
  const total = await reemplazarPorDia(db, "anotaciones_viajes", filas, "fecha_viaje", ini, fin, {
    permitirRangoVacio: false,
  });
  return { dataset: "anotaciones_viajes", rows: total };
}

export async function syncCumplimientos(db: Admin, ini: string, fin: string): Promise<SyncResult> {
  const raw = await callProc("pa_ext_get_CumplimientosByFecha", [ini, fin]);
  const filas: Row[] = [];
  for (const r of raw) {
    const idViaje = toNum(r.id_viaje);
    const fechaViaje = toDate(r.fecha_viaje);
    if (idViaje == null || !fechaViaje) continue;
    filas.push({
      id_viaje: idViaje,
      fecha_viaje: fechaViaje,
      turno: toNum(r.turno),
      num_viaje: toNum(r.num_viaje),
      codigo_vehiculo: toStr(r.codigo_vehiculo),
      placa_vehiculo: toStr(r.placa_vehiculo),
      ruta: toStr(r.ruta),
      hora_despacho: toStr(r.hora_despacho),
      punto_control: toStr(r.punto_control),
      abreviatura: toStr(r.abreviatura),
      hora_cumplimiento: toStr(r.hora_cumplimiento),
      hora_llegada: toStr(r.hora_llegada),
      min_diferencia: toNum(r.min_diferencia),
    });
  }
  const total = await reemplazarPorDia(db, "cumplimientos", filas, "fecha_viaje", ini, fin, {
    permitirRangoVacio: false,
  });
  return { dataset: "cumplimientos", rows: total };
}

/**
 * Histórico de despacho completo (pa_ext_get_ViajesByFecha), tal cual: todos los
 * viajes del día y sus 31 columnas. viajes_perdidos sigue aparte con su
 * subconjunto de novedades, porque lo usan las pantallas de Rotación.
 */
export async function syncHistoricoDespacho(db: Admin, ini: string, fin: string): Promise<SyncResult> {
  const raw = await callProc("pa_ext_get_ViajesByFecha", [ini, fin]);
  const filas: Row[] = [];
  for (const r of raw) {
    const numero = toNum(r.Numero);
    const fechaViaje = toDate(r.FechaViaje);
    if (numero == null || !fechaViaje) continue;
    filas.push({
      numero,
      fecha_viaje: fechaViaje,
      hora_procesado: toStr(r.HoraProcesado),
      hora_despacho: toStr(r.HoraDespacho),
      hora_llegada: toStr(r.HoraLlegada),
      fecha_recaudo: toTimestamp(r.FechaRecaudo),
      codigo: toStr(r.Codigo),
      placa: toStr(r.Placa),
      conductor_cod: normalizeCodigo(r.ConductorCod),
      conductor: toStr(r.Conductor),
      conductor_ced: toCedula(r.ConductorCed),
      turno: toNum(r.Turno),
      viaje: toNum(r.Viaje),
      estado: toStr(r.Estado),
      ruta_reprogramada: toStr(r.RutaReprogramada),
      ruta_programada: toStr(r.RutaProgramada),
      novedad: toStr(r.Novedad),
      sigla_novedad: toStr(r.SiglaNovedad),
      tipologia_novedad: toStr(r.TipologiaNovedad),
      detalle_novedad: toStr(r.DetalleNovedad),
      despachador: toStr(r.Despachador),
      planillero: toStr(r.Planillero),
      tipo_paquete: toStr(r.TipoPaquete),
      is_ruleta: toBool(r.isRuleta),
      is_cuna: toBool(r.isCuna),
      tipo_propietario: toStr(r.TipoPropietario),
      propietario: toStr(r.Propietario),
      propietario_ced: toCedula(r.PropietarioCed),
      timbradas: toNum(r.Timbradas),
      is_pago: toBool(r.isPago),
      tipo_gps: toStr(r.TipoGps),
    });
  }
  const total = await reemplazarPorDia(db, "historico_despacho", filas, "fecha_viaje", ini, fin, {
    permitirRangoVacio: false,
  });
  return { dataset: "historico_despacho", rows: total };
}

/**
 * Abonos a viajes (pa_ext_get_AbonosByFecha), tal cual. GEMA filtra por la
 * fecha del abono, no por la del viaje: el día se reemplaza según fecha_abono.
 * id_viaje es historico_despacho.numero.
 */
export async function syncAbonos(db: Admin, ini: string, fin: string): Promise<SyncResult> {
  const raw = await callProc("pa_ext_get_AbonosByFecha", [ini, fin]);
  const filas: Row[] = [];
  for (const r of raw) {
    const idAbono = toNum(r.id_abono);
    const fechaAbono = toTimestamp(r.fecha_abono);
    if (idAbono == null || !fechaAbono) continue;
    filas.push({
      id_abono: idAbono,
      id_viaje: toNum(r.id_viaje),
      valor_abono: toNum(r.valor_abono),
      fecha_abono: fechaAbono,
      concepto_abono: toStr(r.concepto_abono),
      estado: toNum(r.estado),
      estado_texto: toStr(r.estado_texto),
      fecha_viaje: toDate(r.fecha_viaje),
      num_viaje: toNum(r.num_viaje),
      codigo_vehiculo: toStr(r.codigo_vehiculo),
      placa_vehiculo: toStr(r.placa_vehiculo),
      usuario_generacion: toStr(r.usuario_generacion),
    });
  }
  const total = await reemplazarPorDia(db, "abonos", filas, "fecha_abono", ini, fin, {
    permitirRangoVacio: false,
  });
  return { dataset: "abonos", rows: total };
}

/**
 * Programación del despacho (pa_ext_get_ProgramacionByFecha), tal cual: un
 * turno por fila con su ruta y su bus. GEMA solo la tiene hasta el día en curso.
 */
export async function syncProgramacion(db: Admin, ini: string, fin: string): Promise<SyncResult> {
  const raw = await callProc("pa_ext_get_ProgramacionByFecha", [ini, fin]);
  const filas: Row[] = [];
  for (const r of raw) {
    const fecha = toDate(r.fecha);
    if (!fecha) continue;
    filas.push({
      fecha,
      fecha_format: toStr(r.fecha_format),
      id_ruta: toNum(r.id_ruta),
      ruta: toStr(r.ruta),
      turno: toNum(r.turno),
      codigo_vehiculo: toStr(r.codigo_vehiculo),
      placa_vehiculo: toStr(r.placa_vehiculo),
      conductor_asignado: toStr(r.conductor_asignado),
      es_cuna: toBool(r.es_cuna),
      tipo_cuna: toStr(r.tipo_cuna),
      es_ruleta: toBool(r.es_ruleta),
    });
  }
  const total = await reemplazarPorDia(db, "programacion", filas, "fecha", ini, fin, {
    permitirRangoVacio: false,
  });
  return { dataset: "programacion", rows: total };
}

/**
 * Totales por cajero (pa_ext_get_TotalesCajeroByFecha), tal cual. A diferencia
 * de los demás procedimientos recibe un solo día y no devuelve la fecha, así
 * que se llama día por día y la fecha es la pedida. Cada cajero trae una fila
 * de arqueo (datos_valores) y una de recaudo por es_extemporaneo.
 */
export async function syncTotalesCajero(db: Admin, ini: string, fin: string): Promise<SyncResult> {
  const filas: Row[] = [];
  for (const fecha of diasEntre(ini, fin)) {
    const raw = await callProc("pa_ext_get_TotalesCajeroByFecha", [fecha]);
    for (const r of raw) {
      filas.push({
        fecha,
        identificacion_cajero: toCedula(r.identificacion_cajero),
        nombre_cajero: toStr(r.nombre_cajero),
        es_extemporaneo: toStr(r.es_extemporaneo),
        viajes: toNum(r.viajes),
        timbradas: toNum(r.timbradas),
        transfers: toNum(r.transfers),
        bruto: toNum(r.bruto),
        anticipo: toNum(r.anticipo),
        factura: toNum(r.factura),
        ahorro: toNum(r.ahorro),
        neto: toNum(r.neto),
        datos_valores: toJson(r.datos_valores),
      });
    }
  }
  const total = await reemplazarPorDia(db, "totales_cajero", filas, "fecha", ini, fin, {
    permitirRangoVacio: false,
  });
  return { dataset: "totales_cajero", rows: total };
}

// ── ORQUESTADOR ──────────────────────────────────────────────────────────────

const OPERACIONALES = [
  syncCierres,
  syncViajesPerdidos,
  syncIngresoTercero,
  syncViajesRecaudados,
  syncVelocidades,
] as const;

const OPERACION_TAL_CUAL = [
  syncTimbradasDescontadas,
  syncTicketsTransfer,
  syncAnotacionesViajes,
  syncCumplimientos,
  syncAbonos,
  syncProgramacion,
  syncTotalesCajero,
] as const;

// La operación tal cual se reemplaza día por día, así que la corrida diaria
// solo repasa los últimos días (las anotaciones y anulaciones llegan con poco
// atraso). La carga histórica la hace scripts/backfill-operacion-gema.ts.
const DIAS_OPERACION_TAL_CUAL = Math.max(1, Number(process.env.GEMA_OPERACION_DIAS ?? 10));

// Presupuesto total de la corrida. maxDuration es 300s (tope del plan Hobby
// de Vercel); se reservan ~100s de margen para que el último día de
// puntos_virtuales que arranque alcance a terminar y persistir su estado.
const RUN_BUDGET_MS = Number(process.env.GEMA_SYNC_BUDGET_MS ?? 200_000);

/**
 * Sincroniza maestros (refresco completo) + datos operacionales del rango
 * [ini, fin]. Cada dataset se aísla: un fallo registra el error en
 * gema_sync_state pero no aborta el resto. `presupuestoMs` permite acortar la
 * corrida cuando otra tarea ya gastó parte de los 300 s (el botón de
 * Parámetros sincroniza antes el GPS). `corridaId` enlaza los cambios que
 * se detecten en cierres con su corrida de la bitácora.
 */
export async function runSync(
  ini: string,
  fin: string,
  presupuestoMs: number = RUN_BUDGET_MS,
  { corridaId = null }: { corridaId?: number | null } = {}
): Promise<SyncResult[]> {
  const deadline = Date.now() + Math.max(30_000, presupuestoMs);
  const db = createAdminClient();
  const results: SyncResult[] = [];

  const fallo = async (dataset: string, e: unknown) => {
    const msg = e instanceof Error ? e.message : String(e);
    results.push({ dataset, rows: 0, error: msg });
    await marcarFallo(db, dataset, msg);
  };

  const maestros = [syncConductores, syncEmpleados, syncPropietarios, syncVehiculos];
  for (const fn of maestros) {
    try {
      results.push(await fn(db));
    } catch (e) {
      await fallo(datasetDeFuncion(fn.name), e);
    }
  }
  for (const fn of OPERACIONALES) {
    try {
      results.push(fn === syncCierres ? await syncCierres(db, ini, fin, corridaId) : await fn(db, ini, fin));
    } catch (e) {
      await fallo(datasetDeFuncion(fn.name), e);
    }
  }
  const iniTalCual = [ini, addDiasISO(fin, -(DIAS_OPERACION_TAL_CUAL - 1))].sort()[1];
  for (const fn of OPERACION_TAL_CUAL) {
    try {
      results.push(await fn(db, iniTalCual, fin));
    } catch (e) {
      await fallo(datasetDeFuncion(fn.name), e);
    }
  }
  // Recobros: cada abono «REVISIÓN CÁMARA» de la ventana abre su solicitud a
  // Cámaras (apagado hasta que se fije la fecha de arranque). Nunca lanza.
  // Los abonos abiertos más viejos que la ventana se vuelven a leer: GEMA los
  // pasa a GESTIONADO (cobrado) días después.
  {
    let desde = iniTalCual;
    try {
      const abierto = await diaAbonoAbiertoMasViejo(fin, db);
      if (abierto && abierto < iniTalCual) {
        results.push(await syncAbonos(db, abierto, addDiasISO(iniTalCual, -1)));
        desde = abierto;
      }
    } catch (e) {
      await fallo("abonos", e);
    }
    const s = await sincronizarSolicitudesDesdeAbonos(desde, fin);
    results.push({ dataset: "recobros_solicitudes", rows: s.creadas + s.vinculadas + s.anuladas + s.cobradas, error: s.error });
  }
  // El histórico de despacho repasa la ventana completa: el recaudo y el pago
  // de un viaje cambian después del día, igual que en viajes_recaudados.
  try {
    results.push(await syncHistoricoDespacho(db, ini, fin));
  } catch (e) {
    await fallo("historico_despacho", e);
  }
  // puntos_virtuales va al final con el tiempo que quede de presupuesto:
  // procesa tantos días como alcancen antes del deadline.
  try {
    results.push(await syncPuntosVirtuales(db, ini, fin, deadline));
  } catch (e) {
    await fallo("puntos_virtuales", e);
  }
  return results;
}
