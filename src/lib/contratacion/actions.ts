"use server";

import { after } from "next/server";
import { confirmacionBorrado } from "./borrado";
import { revalidatePath } from "next/cache";
import { createAdminClient } from "@/lib/supabase/admin";
import { soloLoCambiado } from "./solo-lo-cambiado";
import { firmarMedios } from "@/lib/comunicaciones/medios";
import { getCurrentPermissions, mensajeSinPermiso, canAccess, puedeEditarEn, tienePermiso } from "@/lib/permissions";
import { CAUSA_ANTECEDENTES, ESTADOS_REVISION_REINGRESO, FALTA_RECOMENDADO, FILTRO_ANTECEDENTES, FILTRO_APADRINADOS, FILTRO_REINGRESOS, campoFecha, type ProcesoContratacion } from "@/lib/contratacion/constants";
import { idsApadrinadosSinPadrino } from "@/lib/padrino/datos";
import { vinculoConEmpresa } from "@/lib/seleccion/vinculo-servidor";
import type { VinculoEmpresa } from "@/lib/seleccion/vinculo";
import { enlazarPrerregistro, sincronizarConProceso } from "@/lib/padrino/servidor";
import {
  actorUsuario,
  asegurarAltaContratado,
  asegurarCandidato,
  cambiarEstadoProceso,
  cambiarIngresoContratado,
  errorDuplicado,
  ingresoDelContratado,
  type IngresoContratado,
  procesoAbiertoPorCedula,
  registrarEvento,
  vincularCandidatoVacante,
} from "@/lib/contratacion/servidor";
import {
  avisarCierrePorAntecedentes, evaluarAntecedentesProceso, leerAjustes, marcarListoParaCitar, marcarRevisionAntecedentes, motivoIdentidad, reevaluarPreseleccion, reglasAntecedentes, valorAjuste,
  type EvaluacionProceso,
} from "@/lib/seleccion/servidor";
import type { ReglasAntecedentes } from "@/lib/seleccion/antecedentes";
import { consultarAntecedentesProceso, consultarSimitProceso, revalidarRnmcSinNombre, type ResultadoConsultaSimit } from "@/lib/verificacion/servidor";
import { revisarFuenteManual, type DatosRevisionManual, type FuenteRevision } from "./revision-manual";
import type { LecturaCertificado } from "@/lib/verificacion/lectura-certificado";
import { revisarListoContratar } from "@/lib/seleccion/listo-contratar-revisar";
import { aplicarFechasManuales } from "@/lib/seleccion/fechas-manuales-servidor";
import { avisoFechasManuales } from "@/lib/seleccion/fechas-manuales";
import { errorCelular } from "./celular";
import { archivosDePracticas, borrarRecorridos } from "@/lib/ruta/practicas-servidor";
import { errorFechas } from "./fechas";
import { revisarCambioFechaContrato } from "@/lib/seleccion/contratacion";

export interface ProcesoInput {
  fecha_creacion: string;
  nombre: string;
  cedula: string;
  vacancy_id: string | null;
  celular: string | null;
  reingreso: boolean;
  estado: string;
  causa_no_contrato: string | null;
  observacion: string | null;
  simit: string | null;
  simit_valor: number;
  antecedentes: string | null;
  licencia_categoria: string | null;
  medio_postulacion: string | null;
  fecha_citacion: string | null;
  fecha_examenes: string | null;
  fecha_examenes_fase2: string | null;
  fecha_prueba_manejo: string | null;
  fecha_contrato: string | null;
  // Prefiltro (entrega 1 de selección). Opcionales: sin la migración no se envían.
  edad?: number | null;
  ciudad_residencia?: string | null;
  dispuesto_traslado?: boolean | null;
  experiencia_meses?: number | null;
  licencia_verificada_runt?: boolean;
  /** Viene recomendado por alguien de la empresa (apadrinado). Opcionales: sin la migración 20261121181420 no se envían. */
  recomendado?: boolean | null;
  recomendado_por?: string | null;
  /** Por qué se cambia la marca (obligatorio al cambiarla; queda en el historial). */
  recomendado_motivo?: string | null;
  /** Causa del cambio de la fecha de contratación de un proceso ya contratado (obligatoria; queda en el historial). */
  fecha_contrato_motivo?: string | null;
  /**
   * Con ese cambio, ¿también se cambia la fecha de ingreso del conductor o empleado en Gestivo?
   * Se pregunta solo si esa fecha es de Gestivo (la de GEMA se corrige en GEMA).
   */
  actualizar_ingreso?: boolean | null;
}

/**
 * Permiso para corregir «viene recomendado» (Salud Ocupacional, 21-nov-2026).
 * 1-dic-2026: las funciones del catálogo van con su acción (`.editar`); con la
 * clave sin ella nadie que no fuera super podía marcarlo.
 */
const PERMISO_RECOMENDADO = "candidatos.padrino_aprobacion.editar";
/**
 * Sin chat (creado a mano, 1-dic-2026), nadie más lo responde: también puede
 * corregirlo quien registra en el Plan Padrino, en un proceso manual.
 */
const PERMISO_RECOMENDADO_MANUAL = "candidatos.padrino_registro.editar";

/** ¿Puede marcar «viene recomendado» en este proceso? (`antes` null: lo está creando). */
function puedeMarcarRecomendado(perms: Awaited<ReturnType<typeof getCurrentPermissions>>, antes: Record<string, unknown> | null): boolean {
  // Al crearlo es obligatorio (29-dic-2026): lo responde quien crea, aunque no tenga permisos del Plan Padrino.
  if (antes == null) return true;
  if (tienePermiso(perms, PERMISO_RECOMENDADO)) return true;
  const manual = antes.origen === "manual" || antes.origen == null;
  return manual && tienePermiso(perms, PERMISO_RECOMENDADO_MANUAL);
}

/**
 * Corrección de «viene recomendado» desde el formulario. Solo con el permiso
 * «Plan Padrino · aprobación» y, si cambia la marca, con motivo. Sin el
 * permiso los campos se ignoran (el resto del formulario se guarda igual).
 * La hora de la respuesta en el chat se conserva: es la que cuenta para R13
 * aunque un «no» se corrija a «sí». Devuelve el detalle del evento si cambió
 * la marca; quita del `row` lo que no se debe escribir.
 */
function correccionRecomendado(
  row: FilaProceso,
  antes: Record<string, unknown> | null,
  motivo: string | null | undefined,
  perms: Awaited<ReturnType<typeof getCurrentPermissions>>
): Record<string, unknown> | null {
  if (!("recomendado" in row)) return null;
  const quitar = () => {
    delete row.recomendado;
    delete row.recomendado_por;
    delete row.recomendado_at;
  };
  const antesRec = (antes?.recomendado as boolean | null | undefined) ?? null;
  const nuevo = row.recomendado ?? null;
  const cambiaMarca = nuevo !== antesRec;
  const cambiaPor = (row.recomendado_por ?? null) !== ((antes?.recomendado_por as string | null | undefined) ?? null);
  if (!cambiaMarca && !cambiaPor) {
    quitar();
    return null;
  }
  if (!puedeMarcarRecomendado(perms, antes)) {
    quitar();
    return null;
  }
  if (!cambiaMarca) {
    delete row.recomendado;
    delete row.recomendado_at;
    return null;
  }
  // Al crear el proceso a mano no hay nada que corregir: se marca sin motivo.
  if (antes == null) {
    row.recomendado_at = nuevo == null ? null : new Date().toISOString();
    return nuevo == null ? null : { anterior: null, nuevo, motivo: motivo?.trim().slice(0, 300) || "Marcado al crear el proceso a mano.", origen: "creacion" };
  }
  const porque = motivo?.trim();
  if (!porque) throw new Error("Escriba el motivo del cambio de «viene recomendado»: queda en el historial.");
  row.recomendado_at = (antes?.recomendado_at as string | null | undefined) ?? (nuevo == null ? null : new Date().toISOString());
  return { anterior: antesRec, nuevo, motivo: porque.slice(0, 300), origen: "correccion" };
}

async function assertEditor() {
  const perms = await getCurrentPermissions();
  if (!canAccess(perms, "candidatos") || !puedeEditarEn(perms, "candidatos")) {
    throw new Error(mensajeSinPermiso(perms, "No tienes permisos para gestionar procesos de contratación."));
  }
  return perms;
}

/**
 * Lo que devuelven las acciones que llaman la tabla, el tablero y el formulario.
 * En producción Next.js oculta el texto de los errores lanzados desde una server
 * action («An error occurred in the Server Components render…»), así que el
 * motivo —por ejemplo, qué falta para contratar— se devuelve como valor.
 */
export type ResultadoProceso<T extends object = object> = ({ ok: true } & T) | { ok: false; error: string };

async function comoResultado<T extends object>(fn: () => Promise<T>): Promise<ResultadoProceso<T>> {
  try {
    return { ok: true, ...(await fn()) };
  } catch (e) {
    return { ok: false, error: e instanceof Error && e.message ? e.message : "No se pudo completar." };
  }
}

const entero = (v: unknown): number | null => {
  const n = Number(v);
  return v === null || v === undefined || v === "" || !Number.isFinite(n) ? null : Math.round(n);
};

/** Id que no existe: para que un filtro sin coincidencias devuelva vacío. */
const ID_NINGUNO = "00000000-0000-0000-0000-000000000000";

/** Columnas de «viene recomendado» (migración 20261121181420). */
const COLUMNAS_RECOMENDADO = ["recomendado", "recomendado_at", "recomendado_por"] as const;

/** Columnas del prefiltro agregadas en la migración 20261113205625 (y, después, las de recomendado). */
const COLUMNAS_PREFILTRO = ["edad", "ciudad_residencia", "dispuesto_traslado", "experiencia_meses", "licencia_verificada_runt", ...COLUMNAS_RECOMENDADO] as const;

interface FilaProceso {
  fecha_creacion: string;
  nombre: string;
  cedula: string;
  vacancy_id: string | null;
  celular: string | null;
  reingreso: boolean;
  estado: string;
  causa_no_contrato: string | null;
  observacion: string | null;
  simit: string | null;
  simit_valor: number;
  antecedentes: string | null;
  licencia_categoria: string | null;
  medio_postulacion: string | null;
  fecha_citacion: string | null;
  fecha_examenes: string | null;
  fecha_examenes_fase2: string | null;
  fecha_prueba_manejo: string | null;
  fecha_contrato: string | null;
  edad?: number | null;
  ciudad_residencia?: string | null;
  dispuesto_traslado?: boolean | null;
  experiencia_meses?: number | null;
  licencia_verificada_runt?: boolean;
  recomendado?: boolean | null;
  recomendado_at?: string | null;
  recomendado_por?: string | null;
}

function sanitize(input: ProcesoInput): FilaProceso {
  const row: FilaProceso = {
    fecha_creacion: input.fecha_creacion,
    nombre: input.nombre.trim().toUpperCase(),
    cedula: input.cedula.trim(),
    vacancy_id: input.vacancy_id || null,
    celular: input.celular?.trim() || null,
    reingreso: input.reingreso,
    estado: input.estado,
    causa_no_contrato: input.estado === "cierre" ? input.causa_no_contrato?.trim() || null : null,
    observacion: input.observacion?.trim() || null,
    simit: input.simit || null,
    simit_valor: Number.isFinite(input.simit_valor) ? input.simit_valor : 0,
    antecedentes: input.antecedentes || null,
    licencia_categoria: input.licencia_categoria?.trim() || null,
    medio_postulacion: input.medio_postulacion || null,
    fecha_citacion: input.fecha_citacion || null,
    fecha_examenes: input.fecha_examenes || null,
    fecha_examenes_fase2: input.fecha_examenes_fase2 || null,
    fecha_prueba_manejo: input.fecha_prueba_manejo || null,
    fecha_contrato: input.fecha_contrato || null,
  };
  // Solo se escriben si el formulario los trae, para no pisar lo que dejó el asistente.
  if ("edad" in input) row.edad = entero(input.edad);
  if ("ciudad_residencia" in input) row.ciudad_residencia = input.ciudad_residencia?.trim() || null;
  if ("dispuesto_traslado" in input) row.dispuesto_traslado = input.dispuesto_traslado ?? null;
  if ("experiencia_meses" in input) row.experiencia_meses = entero(input.experiencia_meses);
  if ("licencia_verificada_runt" in input) row.licencia_verificada_runt = Boolean(input.licencia_verificada_runt);
  if ("recomendado" in input) {
    row.recomendado = input.recomendado ?? null;
    row.recomendado_por = row.recomendado ? input.recomendado_por?.trim().slice(0, 120) || null : null;
  }
  return row;
}

/** Sin la migración 20261121181420 no existen esas columnas: se guarda lo demás. */
function sinRecomendado<T extends object>(fila: T): T {
  const copia = { ...fila } as Record<string, unknown>;
  for (const c of COLUMNAS_RECOMENDADO) delete copia[c];
  return copia as T;
}

function sinPrefiltro<T extends object>(fila: T): T {
  const copia = { ...fila } as Record<string, unknown>;
  for (const c of COLUMNAS_PREFILTRO) delete copia[c];
  return copia as T;
}

/** Columnas que se comparan para dejar en el historial qué se editó. */
const CAMPOS_HISTORIAL = [
  "nombre", "cedula", "celular", "vacancy_id", "reingreso", "simit", "simit_valor", "antecedentes", "licencia_categoria",
  "medio_postulacion", "fecha_citacion", "fecha_examenes", "fecha_examenes_fase2", "fecha_prueba_manejo", "fecha_contrato",
  "edad", "ciudad_residencia", "dispuesto_traslado", "experiencia_meses", "licencia_verificada_runt", "observacion",
  "recomendado", "recomendado_por",
];

/** Crea el proceso (y el candidato si no existe). Devuelve el id del proceso, o el error como valor. */
export async function createProceso(input: ProcesoInput): Promise<ResultadoProceso<{ id: string; aviso?: string | null }>> {
  return comoResultado(() => crearProceso(input));
}

async function crearProceso(input: ProcesoInput): Promise<{ id: string; aviso?: string | null }> {
  const perms = await assertEditor();
  if (!input.nombre.trim() || !input.cedula.trim()) {
    throw new Error("Nombre y cédula son obligatorios.");
  }
  const sinCelular = errorCelular(input.celular);
  if (sinCelular) throw new Error(sinCelular);
  if (typeof input.recomendado !== "boolean") throw new Error(FALTA_RECOMENDADO);
  const row = sanitize(input);
  const malFecha = errorFechas({ ...row });
  if (malFecha) throw new Error(malFecha);
  if (row.estado !== "contratado" && row.estado !== "cierre" && (await procesoAbiertoPorCedula(row.cedula))) {
    throw new Error(`Ya hay un proceso abierto para la cédula ${row.cedula}. Ciérrelo o edítelo en lugar de crear otro.`);
  }
  // Un proceso nuevo no tiene exámenes, rutas ni carpeta: no puede nacer contratado
  // mientras se exijan las condiciones (entrega 3), salvo con el permiso de excepción.
  if (row.estado === "contratado" && !tienePermiso(perms, "candidatos.contratar_con_excepcion")) {
    const exigir = valorAjuste<unknown>(await leerAjustes(), "contratar_exige_condiciones", false) !== false;
    if (exigir) throw new Error("Un proceso nuevo no puede crearse como «Contratado»: créelo en su etapa y páselo a Contratado cuando cumpla las condiciones (o pídaselo a quien tenga el permiso «contratar con excepción»).");
  }
  const admin = createAdminClient();
  const correccion = correccionRecomendado(row, null, input.recomendado_motivo, perms);
  const candidateId = await asegurarCandidato(row);
  let { data, error } = await admin
    .from("procesos_contratacion")
    .insert({ ...row, candidate_id: candidateId, created_by: perms.userId })
    .select("id")
    .single();
  // Sin la migración 20261121181420: sin las columnas de recomendado.
  if (error && /column|schema cache/i.test(error.message)) {
    ({ data, error } = await admin
      .from("procesos_contratacion")
      .insert({ ...sinRecomendado(row), candidate_id: candidateId, created_by: perms.userId })
      .select("id")
      .single());
  }
  // Sin la migración 20261113205625: guarda solo las columnas de siempre.
  if (error && /column|schema cache/i.test(error.message)) {
    ({ data, error } = await admin
      .from("procesos_contratacion")
      .insert({ ...sinPrefiltro(row), candidate_id: candidateId, created_by: perms.userId })
      .select("id")
      .single());
  }
  if (error || !data) throw errorDuplicado(error ?? { message: "No se pudo crear el proceso." }, row.cedula);
  const id = data.id as string;
  const actor = actorUsuario(perms);
  await registrarEvento(id, { tipo: "creado", estadoNuevo: row.estado, causa: row.causa_no_contrato }, actor);
  if (correccion) await registrarEvento(id, { tipo: "recomendado", detalle: correccion }, actor);
  await vincularCandidatoVacante(candidateId, row.vacancy_id, row.estado);
  // Plan Padrino: si un padrino prerregistró esta cédula, el registro se enlaza solo.
  await enlazarPrerregistro(id, perms);
  if (row.estado === "contratado") {
    await asegurarAltaContratado({ ...row, candidate_id: candidateId });
    await sincronizarConProceso(id, perms);
  }
  await reevaluarPreseleccion(id);
  // Creado a mano con la fecha de la prueba o de los exámenes: las citas y la etapa que siguen (4-dic-2026).
  const aviso = avisoFechasManuales(await aplicarFechasManuales(id, actor));
  revalidatePath("/candidatos");
  return { id, aviso };
}

/**
 * La fecha de ingreso del conductor o empleado de un proceso contratado y si
 * viene de GEMA, para preguntar al cambiar la fecha de contratación (1-dic-2026).
 */
export async function ingresoDeContratado(id: string): Promise<IngresoContratado | null> {
  await assertEditor();
  const { data } = await createAdminClient().from("procesos_contratacion").select("estado, fecha_contrato").eq("id", id).maybeSingle();
  if (data?.estado !== "contratado") return null;
  return ingresoDelContratado(id, (data.fecha_contrato as string | null) ?? null);
}

/**
 * Guarda el formulario del proceso. El error vuelve como valor (ver `ResultadoProceso`).
 * `original`: el formulario como estaba al abrir la ficha. Con él solo se guarda lo que
 * la persona cambió; lo demás queda como esté en la base (24-nov-2026: con la ficha
 * abierta, una acción del panel —«sigue», «no sigue», citar, pasar a exámenes— cambia
 * el estado o las fechas, y «Guardar cambios» lo devolvía a lo que mostraba el formulario).
 */
export async function updateProceso(id: string, input: ProcesoInput, original?: ProcesoInput | null): Promise<ResultadoProceso<{ aviso?: string | null }>> {
  return comoResultado(async () => {
    const aviso = await actualizarProceso(id, input, original ?? null);
    return { aviso };
  });
}

/** Devuelve lo que no se pudo hacer con las fechas puestas a mano (fases), para avisarlo; null si nada. */
async function actualizarProceso(id: string, input: ProcesoInput, original: ProcesoInput | null): Promise<string | null> {
  const perms = await assertEditor();
  const admin = createAdminClient();
  const { data: antes } = await admin.from("procesos_contratacion").select("*").eq("id", id).maybeSingle();
  if (!antes) throw new Error("El proceso no existe.");
  const row = soloLoCambiado(sanitize(input), original ? sanitize(original) : null, antes as Record<string, unknown>);
  if (row.estado === "cierre" && !row.causa_no_contrato) {
    throw new Error("Para cerrar el proceso hay que indicar la causa.");
  }
  const malFecha = errorFechas({ ...row }, antes as Record<string, unknown>);
  if (malFecha) throw new Error(malFecha);
  // El celular no se puede borrar ni dejar mal escrito (los que no lo tenían siguen guardando lo demás).
  if (String(row.celular ?? "") !== String(antes.celular ?? "")) {
    const malCelular = errorCelular(row.celular);
    if (malCelular) throw new Error(malCelular);
  }
  if (row.estado !== "contratado" && row.estado !== "cierre" && (await procesoAbiertoPorCedula(row.cedula, id))) {
    throw new Error(`Ya hay otro proceso abierto para la cédula ${row.cedula}.`);
  }

  const correccion = correccionRecomendado(row, antes as Record<string, unknown>, input.recomendado_motivo, perms);
  // 1-dic-2026 (GH): ya contratado, cambiar la fecha de contratación pide la causa.
  const cambioFecha = revisarCambioFechaContrato(
    { estado: antes.estado as string, antes: (antes.fecha_contrato as string | null) ?? null, despues: row.fecha_contrato, motivo: input.fecha_contrato_motivo },
    new Intl.DateTimeFormat("en-CA", { timeZone: "America/Bogota" }).format(new Date())
  );
  if (cambioFecha && "error" in cambioFecha) throw new Error(cambioFecha.error);
  let ingreso: IngresoContratado | null = null;
  if (cambioFecha) {
    if (!tienePermiso(perms, "candidatos.cambiar_fecha_contrato")) {
      throw new Error(mensajeSinPermiso(perms, "No tienes permiso para cambiar la fecha de contratación de alguien ya contratado (Selección · cambiar la fecha de contratación)."));
    }
    ingreso = await ingresoDelContratado(id, (antes.fecha_contrato as string | null) ?? null);
    if (ingreso && !ingreso.deGema && ingreso.fecha !== cambioFecha.despues && typeof input.actualizar_ingreso !== "boolean") {
      throw new Error(`Indique si también cambia la fecha de ingreso del ${ingreso.tipo} en Gestivo.`);
    }
  }
  const candidateId = await asegurarCandidato(row);
  // El estado se cambia aparte, para que quede en el historial con su causa.
  const { estado, causa_no_contrato, ...resto } = row;
  let { error } = await admin
    .from("procesos_contratacion")
    .update({ ...resto, candidate_id: candidateId, updated_by: perms.userId })
    .eq("id", id);
  // Sin la migración 20261121181420: sin las columnas de recomendado.
  if (error && /column|schema cache/i.test(error.message)) {
    ({ error } = await admin
      .from("procesos_contratacion")
      .update({ ...sinRecomendado(resto), candidate_id: candidateId, updated_by: perms.userId })
      .eq("id", id));
  }
  if (error) {
    // Sin la migración 20261113205625: guarda solo las columnas de siempre.
    if (/column|schema cache/i.test(error.message)) {
      const r2 = await admin.from("procesos_contratacion").update({ ...sinPrefiltro(resto), candidate_id: candidateId }).eq("id", id);
      if (r2.error) throw errorDuplicado(r2.error, row.cedula);
    } else {
      throw errorDuplicado(error, row.cedula);
    }
  }

  const actor = actorUsuario(perms);
  const fila = row as unknown as Record<string, unknown>;
  const cambios = CAMPOS_HISTORIAL.filter((c) => c in fila && String(antes[c] ?? "") !== String(fila[c] ?? ""));
  if (cambios.length) {
    await registrarEvento(id, { tipo: "dato", detalle: { campos: cambios } }, actor);
  }
  if (correccion) await registrarEvento(id, { tipo: "recomendado", detalle: correccion }, actor);
  if (cambioFecha) {
    const ingresoCambiado = ingreso && input.actualizar_ingreso === true ? await cambiarIngresoContratado(ingreso, cambioFecha.despues) : null;
    await registrarEvento(
      id,
      {
        tipo: "dato",
        detalle: {
          fecha_contrato_cambiada: {
            ...cambioFecha,
            ingreso: ingreso ? { tipo: ingreso.tipo, campo: ingreso.campo, de_gema: ingreso.deGema, fecha: ingreso.fecha, cambiada: !!ingresoCambiado } : null,
          },
        },
      },
      actor
    );
  }
  const estadoActual = antes.estado as string;
  if (estado !== estadoActual) {
    await cambiarEstadoProceso(id, estado, { actor, causa: causa_no_contrato, puedeExcepcion: tienePermiso(perms, "candidatos.contratar_con_excepcion") });
  } else {
    if (estado === "cierre" && causa_no_contrato !== antes.causa_no_contrato) {
      await admin.from("procesos_contratacion").update({ causa_no_contrato }).eq("id", id);
    }
    await vincularCandidatoVacante(candidateId, row.vacancy_id, estado);
    if (estado === "contratado") {
      await asegurarAltaContratado({ ...row, candidate_id: candidateId });
      await sincronizarConProceso(id, perms);
    }
  }
  // Por si se corrigió la cédula del proceso y ahora coincide con un prerregistro.
  await enlazarPrerregistro(id, perms);
  await reevaluarPreseleccion(id);
  // Puso o cambió la fecha de la prueba o de los exámenes (o lo pasó a «Citado»): las citas y la etapa que siguen (4-dic-2026).
  const aviso =
    cambios.includes("fecha_prueba_manejo") || cambios.includes("fecha_examenes") || (estado !== estadoActual && estado === "citado")
      ? avisoFechasManuales(await aplicarFechasManuales(id, actor))
      : null;
  // Marcó la licencia como verificada en el RUNT o corrigió el nombre: un RNMC que quedó en
  // error por venir sin el nombre puede valer ya, con la respuesta guardada (4-dic-2026).
  if (cambios.includes("licencia_verificada_runt") || cambios.includes("nombre")) {
    const valido = await revalidarRnmcSinNombre(id, actor).catch((e) => {
      console.error("[seleccion] rnmc sin nombre:", e);
      return false;
    });
    if (valido) {
      await evaluarAntecedentesProceso(id).catch(() => null);
      await marcarListoParaCitar(id).catch(() => false);
      await marcarRevisionAntecedentes(id).catch(() => null);
    }
  }
  // Cerrado por antecedentes desde la ficha: aviso sin el motivo (una sola vez).
  if (estado === "cierre" && causa_no_contrato?.trim() === CAUSA_ANTECEDENTES) {
    await avisarCierrePorAntecedentes(id).catch((e) => console.error("[seleccion] aviso de cierre por antecedentes:", e));
  }
  revalidatePath("/candidatos");
  return aviso;
}

/**
 * Cambio rápido de estado desde la tabla o el tablero (sin abrir el
 * formulario). Al cerrar hay que dar la causa. Si no se puede (por ejemplo,
 * faltan condiciones para contratar), devuelve el motivo como valor.
 */
export async function updateProcesoEstado(id: string, estado: string, causa?: string | null, observaciones?: string | null): Promise<ResultadoProceso> {
  return comoResultado(async () => {
    const perms = await assertEditor();
    // 27-nov-2026: las observaciones del cierre (diálogo del tablero) quedan en el historial y en la observación.
    const motivo = estado === "cierre" ? String(observaciones ?? "").trim().slice(0, 1500) : "";
    await cambiarEstadoProceso(id, estado, { actor: actorUsuario(perms), causa, puedeExcepcion: tienePermiso(perms, "candidatos.contratar_con_excepcion"), ...(motivo ? { detalle: { motivo } } : {}) });
    // Cierre por antecedentes: al aspirante se le dice solo que no pasó el proceso, sin el motivo.
    if (estado === "cierre" && causa?.trim() === CAUSA_ANTECEDENTES) {
      await avisarCierrePorAntecedentes(id).catch((e) => console.error("[seleccion] aviso de cierre por antecedentes:", e));
    }
    revalidatePath("/candidatos");
    return {};
  });
}

/** Botón «Consultar SIMIT» de la ficha (Croma si está configurado; si no, modo manual). */
export async function consultarSimit(id: string): Promise<ResultadoConsultaSimit> {
  const perms = await assertEditor();
  const r = await consultarSimitProceso(id, actorUsuario(perms), { forzar: true });
  revalidatePath("/candidatos");
  return r;
}

export interface EventoProcesoVista {
  id: string;
  tipo: string;
  estado_anterior: string | null;
  estado_nuevo: string | null;
  causa: string | null;
  detalle: Record<string, unknown> | null;
  actor: "usuario" | "agente" | "sistema";
  usuario_email: string | null;
  created_at: string;
}

/** Historial del proceso, del más reciente al más antiguo. */
/**
 * El proceso completo, para abrir la ficha de Candidatos desde otra pantalla
 * (Comunicaciones, 26-nov-2026) sin salir de ella. Leer exige ver Candidatos;
 * editar sigue exigiendo editar Candidatos en cada acción. Abrir o guardar la
 * ficha no pausa al asistente de la conversación.
 */
export async function procesoParaFicha(id: string): Promise<ProcesoContratacion | null> {
  const perms = await getCurrentPermissions();
  if (!canAccess(perms, "candidatos")) throw new Error(mensajeSinPermiso(perms, "No tienes permiso para ver los candidatos."));
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
  const { data } = await createAdminClient().from("procesos_contratacion").select("*").eq("id", id).maybeSingle();
  return (data as ProcesoContratacion | null) ?? null;
}

/**
 * El proceso completo, para abrir su ficha desde el tablero (27-nov-2026): el
 * tablero solo trae lo que muestra la tarjeta.
 */
export async function procesoCompleto(id: string): Promise<ProcesoContratacion | null> {
  const perms = await getCurrentPermissions();
  if (!canAccess(perms, "candidatos")) throw new Error(mensajeSinPermiso(perms, "Sin permisos para ver candidatos."));
  const { data, error } = await createAdminClient().from("procesos_contratacion").select("*, vacancies(title)").eq("id", id).maybeSingle();
  if (error) throw new Error(error.message);
  return (data as ProcesoContratacion | null) ?? null;
}

export async function listarEventosProceso(id: string): Promise<EventoProcesoVista[]> {
  const perms = await getCurrentPermissions();
  if (!canAccess(perms, "candidatos")) throw new Error(mensajeSinPermiso(perms, "Sin permisos para ver candidatos."));
  const { data, error } = await createAdminClient()
    .from("procesos_contratacion_eventos")
    .select("id, tipo, estado_anterior, estado_nuevo, causa, detalle, actor, usuario_email, created_at")
    .eq("proceso_id", id)
    .order("created_at", { ascending: false })
    .limit(200);
  if (error) return [];
  return (data ?? []) as EventoProcesoVista[];
}

export interface ConsultaExternaVista {
  id: string;
  fuente: string;
  proveedor: string;
  estado: string;
  valor: number | null;
  /** Respuesta completa de la fuente (Croma), tal como llegó. */
  resultado: unknown;
  error: string | null;
  consultado_por: string | null;
  created_at: string;
  /** Certificado adjunto en una revisión manual (URL firmada de una hora). */
  pdf_url?: string | null;
}

/** ¿La cédula del proceso ya está en Gestivo como conductor (activo o retirado, con la causa de retiro)? */
export async function vinculoEmpresaProceso(id: string): Promise<VinculoEmpresa | null> {
  const perms = await getCurrentPermissions();
  if (!canAccess(perms, "candidatos")) throw new Error(mensajeSinPermiso(perms, "Sin permisos para ver candidatos."));
  const { data } = await createAdminClient().from("procesos_contratacion").select("cedula").eq("id", id).maybeSingle();
  return vinculoConEmpresa((data?.cedula as string | null) ?? null);
}

/** Consultas a fuentes externas (Croma: RUNT, SIMIT…) del proceso, de la más reciente a la más antigua. */
export async function listarConsultasExternas(id: string): Promise<ConsultaExternaVista[]> {
  const perms = await getCurrentPermissions();
  if (!canAccess(perms, "candidatos")) throw new Error(mensajeSinPermiso(perms, "Sin permisos para ver candidatos."));
  const { data, error } = await createAdminClient()
    .from("verificaciones_externas")
    .select("id, fuente, proveedor, estado, valor, resultado, error, consultado_por, created_at, pdf_path")
    .eq("proceso_id", id)
    .order("created_at", { ascending: false })
    // Eran 30: con una fuente caída, sus reintentos (hubo 61) tapaban las respuestas de las demás.
    .limit(300);
  if (error) return [];
  const urls = await firmarMedios((data ?? []).map((f) => (f.pdf_path as string | null) ?? "").filter(Boolean));
  return (data ?? []).map(({ pdf_path, ...f }) => ({ ...f, pdf_url: pdf_path ? (urls.get(pdf_path as string) ?? null) : null })) as ConsultaExternaVista[];
}

export type { FuenteRevision } from "./revision-manual";

/**
 * Visto bueno de una persona cuando Croma no respondió una fuente y la revisó
 * a mano en el portal oficial (pedido de GH del 18-nov-2026). Queda como una
 * consulta más del proceso, marcada «revisión manual», con la nota y el
 * certificado en PDF si lo adjunta (por ejemplo, el del RNMC). Desde ahí esa
 * fuente cuenta como respondida: ni el cron ni el asistente la vuelven a
 * consultar en Croma para este proceso.
 */
export async function revisarFuenteAMano(
  procesoId: string,
  fuente: FuenteRevision,
  d: DatosRevisionManual
): Promise<{ ok: boolean; error?: string }> {
  try {
    const perms = await assertEditor();
    const r = await revisarFuenteManual(procesoId, fuente, d, actorUsuario(perms));
    if (r.ok) revalidatePath("/candidatos");
    return r;
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "No se pudo guardar la revisión." };
  }
}

/**
 * Lee con la IA el certificado adjunto en «Lo revisé a mano» (26-nov-2026) para
 * llenar la revisión; no guarda nada: la persona revisa y guarda. Exige editar
 * Candidatos, como la revisión.
 */
export async function leerCertificadoAMano(
  procesoId: string,
  fuente: FuenteRevision,
  pdf: { base64: string; nombre?: string | null }
): Promise<{ ok: true; lectura: LecturaCertificado } | { ok: false; error: string }> {
  try {
    await assertEditor();
    const { data: p } = await createAdminClient().from("procesos_contratacion").select("cedula, nombre").eq("id", procesoId).maybeSingle();
    if (!p) return { ok: false, error: "El proceso no existe." };
    const { leerCertificado } = await import("@/lib/verificacion/lectura-certificado-servidor");
    const hoy = new Date(Date.now() - 5 * 3_600_000).toISOString().slice(0, 10);
    return await leerCertificado({ fuente, base64: pdf.base64, nombre: pdf.nombre, cedulaProceso: (p.cedula as string | null) ?? null, nombreProceso: (p.nombre as string | null) ?? null, procesoId, hoy });
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "No se pudo leer el certificado." };
  }
}

export interface AntecedentesVista {
  evaluacion: EvaluacionProceso | null;
  /** Quién decidió sobre el hallazgo, cuándo y por qué. */
  decisionPor: string | null;
  decisionAt: string | null;
  justificacion: string | null;
  /** Tiene el permiso `candidatos.decidir_antecedentes`. */
  puedeDecidir: boolean;
}

/**
 * Los antecedentes del proceso tal como los ve el servidor: con las reglas de
 * Gestión Humana, la identidad confirmada por el RUNT y las fuentes opcionales.
 * La ficha lo pide aquí en vez de evaluar por su cuenta, para no contradecirlo.
 */
export async function antecedentesDelProceso(id: string): Promise<AntecedentesVista> {
  const perms = await getCurrentPermissions();
  if (!canAccess(perms, "candidatos")) throw new Error(mensajeSinPermiso(perms, "Sin permisos para ver candidatos."));
  const [evaluacion, { data }] = await Promise.all([
    evaluarAntecedentesProceso(id),
    createAdminClient()
      .from("procesos_contratacion")
      .select("antecedentes_decision_por, antecedentes_decision_at, antecedentes_decision_justificacion")
      .eq("id", id)
      .maybeSingle(),
  ]);
  return {
    evaluacion,
    decisionPor: (data?.antecedentes_decision_por as string | null) ?? null,
    decisionAt: (data?.antecedentes_decision_at as string | null) ?? null,
    justificacion: (data?.antecedentes_decision_justificacion as string | null) ?? null,
    puedeDecidir: tienePermiso(perms, "candidatos.decidir_antecedentes"),
  };
}

/**
 * Decisión de una persona sobre un hallazgo de antecedentes que las reglas
 * mandaron a revisión o a descarte (entrega 3). Aprobar deja seguir el proceso
 * (queda listo para citar si lo demás está); rechazar lo cierra con la causa
 * «Antecedentes» y al aspirante se le avisa sin el motivo. Siempre con
 * justificación: es la que queda en la ficha y en el historial.
 */
export async function decidirAntecedentes(procesoId: string, aprobar: boolean, justificacion: string): Promise<{ ok: boolean; error?: string }> {
  try {
    const perms = await getCurrentPermissions();
    if (!canAccess(perms, "candidatos") || !tienePermiso(perms, "candidatos.decidir_antecedentes")) {
      return { ok: false, error: mensajeSinPermiso(perms, "No tienes permiso para decidir sobre los antecedentes.") };
    }
    const texto = String(justificacion ?? "").trim().slice(0, 1000);
    if (texto.length < 10) return { ok: false, error: "Escribe la justificación de la decisión (al menos una frase)." };
    const ev = await evaluarAntecedentesProceso(procesoId);
    if (!ev) return { ok: false, error: "No se pudieron leer los antecedentes del proceso." };
    // 25-nov-2026: también se decide cuando las reglas lo mandan a una persona sin hallazgo
    // (la fuente no respondió o devolvió otro nombre).
    if (ev.resultado !== "hallazgo" && ev.veredicto !== "revision" && ev.veredicto !== "descarta") return { ok: false, error: "Este proceso no tiene hallazgos sobre los que decidir." };
    const admin = createAdminClient();
    const actor = actorUsuario(perms);
    const decision = aprobar ? "aprobado" : "rechazado";
    const { error } = await admin
      .from("procesos_contratacion")
      .update({
        antecedentes_decision: decision,
        antecedentes_decision_por: perms.userEmail,
        antecedentes_decision_at: new Date().toISOString(),
        antecedentes_decision_justificacion: texto,
      })
      .eq("id", procesoId);
    if (error) return { ok: false, error: `No se pudo guardar la decisión (¿falta aplicar la migración de la entrega 3?): ${error.message}` };
    const fuentes = ev.fuentes.filter((f) => f.estado === "hallazgo" || f.accion === "revision" || f.accion === "descarta").map((f) => f.fuente);
    // Las que tenían anotación al decidir: si después llega una en otra, el aval se anula (27-nov-2026).
    const hallazgos = ev.fuentes.filter((f) => f.estado === "hallazgo").map((f) => f.fuente);
    await registrarEvento(procesoId, { tipo: "dato", detalle: { decision_antecedentes: decision, justificacion: texto, fuentes, hallazgos, veredicto: ev.veredicto } }, actor);
    if (aprobar) {
      // Después de responder (27-nov-2026, «aprobar estaba lento»): quedar listo para citar puede
      // crear la cita y enviar la citación por WhatsApp; la ficha se actualiza en cuanto termina.
      after(async () => {
        await marcarListoParaCitar(procesoId).catch(() => false);
        // 25-nov-2026: aprobados los hallazgos, puede quedar «Listo para contratar».
        await revisarListoContratar(procesoId, actor);
      });
    } else {
      await cambiarEstadoProceso(procesoId, "cierre", { actor, causa: CAUSA_ANTECEDENTES });
      // El aviso al aspirante (WhatsApp) también después de responder.
      after(() => avisarCierrePorAntecedentes(procesoId).catch((e) => console.error("[seleccion] aviso de cierre por antecedentes:", e)));
    }
    revalidatePath("/candidatos");
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "No se pudo guardar la decisión." };
  }
}

/**
 * Vuelve a pasar los antecedentes guardados por las reglas vigentes. Cambiar
 * una regla en «Tiempos y reglas» no reevalúa sola los procesos ya evaluados.
 */
export async function reevaluarAntecedentes(procesoId: string): Promise<{ ok: boolean; error?: string }> {
  try {
    await assertEditor();
    await evaluarAntecedentesProceso(procesoId);
    await marcarListoParaCitar(procesoId).catch(() => false);
    await marcarRevisionAntecedentes(procesoId).catch(() => null);
    revalidatePath("/candidatos");
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "No se pudo volver a evaluar." };
  }
}

/**
 * Botón «Consultar antecedentes» de la ficha: lanza en Croma las fuentes que
 * falten. Hacía falta para los procesos creados a mano, que nadie consultaba
 * (solo se lanzaban solos los que venían del asistente de WhatsApp).
 */
export async function consultarAntecedentes(procesoId: string): Promise<{ ok: boolean; error?: string }> {
  try {
    const perms = await assertEditor();
    const { data: p } = await createAdminClient().from("procesos_contratacion").select("estado, autorizacion_datos").eq("id", procesoId).maybeSingle();
    if (!p) return { ok: false, error: "El proceso no existe." };
    if (p.estado === "cierre" || p.estado === "contratado") return { ok: false, error: "El proceso ya está cerrado o contratado." };
    if (p.autorizacion_datos !== "si") return { ok: false, error: "Sin la autorización de tratamiento de datos no se consultan antecedentes." };
    await consultarAntecedentesProceso(procesoId, actorUsuario(perms));
    await marcarListoParaCitar(procesoId).catch(() => false);
    await marcarRevisionAntecedentes(procesoId).catch(() => null);
    revalidatePath("/candidatos");
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "No se pudieron consultar los antecedentes." };
  }
}

export interface DocumentoProceso {
  id: string;
  origen: "whatsapp" | "chat_prueba";
  /** image, document, audio, video… */
  tipo: string;
  nombre: string | null;
  fecha: string;
  /** URL firmada de una hora. */
  url: string | null;
  /** Lectura automática (cédula), si se hizo. */
  lectura: string | null;
}

/**
 * Documentos del candidato: lo que mandó por WhatsApp (fotos, PDF, audios) en
 * las conversaciones ligadas al proceso, con la lectura automática de la
 * cédula, y las fotos subidas en el chat de prueba. Los archivos viven en el
 * bucket privado «whatsapp»; aquí van con URL firmada de una hora.
 */
export async function listarDocumentosProceso(id: string): Promise<DocumentoProceso[]> {
  const perms = await getCurrentPermissions();
  if (!canAccess(perms, "candidatos")) throw new Error(mensajeSinPermiso(perms, "Sin permisos para ver candidatos."));
  const db = createAdminClient();
  const docs: (Omit<DocumentoProceso, "url"> & { ruta: string })[] = [];
  const { data: convs } = await db.from("wa_conversaciones").select("id").eq("proceso_id", id);
  const ids = (convs ?? []).map((c) => c.id as string);
  if (ids.length) {
    const { data: msjs } = await db
      .from("wa_mensajes")
      .select("id, media_tipo, nombre_archivo, media_path, timestamp")
      .in("conversacion_id", ids)
      .eq("direccion", "entrante")
      .not("media_path", "is", null)
      .neq("media_tipo", "sticker")
      .order("timestamp", { ascending: false })
      .limit(60);
    const lecturas = new Map<string, string>();
    const { data: lect, error: eLect } = await db.from("wa_mensajes").select("id, lectura").in("conversacion_id", ids).not("lectura", "is", null);
    if (!eLect) for (const l of lect ?? []) {
      const r = (l.lectura as { resumen?: string | null } | null)?.resumen;
      if (r) lecturas.set(l.id as string, r);
    }
    for (const m of msjs ?? []) {
      docs.push({
        id: m.id as string,
        origen: "whatsapp",
        tipo: (m.media_tipo as string) ?? "document",
        nombre: (m.nombre_archivo as string | null) ?? null,
        fecha: m.timestamp as string,
        ruta: m.media_path as string,
        lectura: lecturas.get(m.id as string) ?? null,
      });
    }
  }
  // Fotos del chat de prueba (procesos/<id>/…) con su lectura al lado (.lectura.txt).
  const { data: archivos } = await db.storage.from("whatsapp").list(`procesos/${id}`, { limit: 100, sortBy: { column: "name", order: "desc" } });
  for (const a of archivos ?? []) {
    if (a.name.endsWith(".lectura.txt")) continue;
    // Los certificados de una revisión manual se muestran con su consulta («Consultas a Croma»), no aquí.
    if (a.name.endsWith("-manual.pdf")) continue;
    const ruta = `procesos/${id}/${a.name}`;
    let lectura: string | null = null;
    if ((archivos ?? []).some((x) => x.name === `${a.name}.lectura.txt`)) {
      const { data: txt } = await db.storage.from("whatsapp").download(`${ruta}.lectura.txt`);
      lectura = txt ? (await txt.text()).trim() || null : null;
    }
    docs.push({ id: ruta, origen: "chat_prueba", tipo: "image", nombre: null, fecha: a.created_at ?? new Date().toISOString(), ruta, lectura });
  }
  const urls = await firmarMedios(docs.map((d) => d.ruta));
  return docs
    .sort((a, b) => b.fecha.localeCompare(a.fecha))
    .map(({ ruta, ...d }) => ({ ...d, url: urls.get(ruta) ?? null }));
}

export interface PostulacionAnterior {
  id: string;
  fecha_creacion: string;
  estado: string;
  causa_no_contrato: string | null;
}

/**
 * B3: otras postulaciones de la misma persona, por cédula o por teléfono
 * (últimos 10 dígitos), para mostrar que ya había escrito antes.
 */
export async function postulacionesAnteriores(params: { procesoId?: string; cedula?: string | null; telefono?: string | null }): Promise<PostulacionAnterior[]> {
  const perms = await getCurrentPermissions();
  if (!canAccess(perms, "candidatos") && !canAccess(perms, "comunicaciones")) throw new Error(mensajeSinPermiso(perms, "Sin permisos."));
  const cedula = params.cedula?.trim();
  const digitos = (params.telefono ?? "").replace(/\D/g, "").slice(-10);
  const filtros: string[] = [];
  if (cedula) filtros.push(`cedula.eq.${cedula.replace(/[^0-9A-Za-z]/g, "")}`);
  if (digitos.length >= 7) filtros.push(`celular.ilike.%${digitos.slice(-7)}`);
  if (!filtros.length) return [];
  let q = createAdminClient()
    .from("procesos_contratacion")
    .select("id, fecha_creacion, estado, causa_no_contrato")
    .or(filtros.join(","))
    .order("fecha_creacion", { ascending: false })
    .limit(20);
  if (params.procesoId) q = q.neq("id", params.procesoId);
  const { data } = await q;
  return (data ?? []) as PostulacionAnterior[];
}

/**
 * Borra el proceso con todo lo suyo (historial, citas, consultas, documentos).
 * Desde el 27-nov-2026 solo desde la ficha y escribiendo la cédula (o el nombre,
 * si no tiene): había muchos candidatos de prueba y un clic en la lista bastaba
 * para borrar uno real por error. El servidor también lo exige.
 */
export async function deleteProceso(id: string, confirmacion: string): Promise<{ ok: boolean; error?: string }> {
  try {
    await assertEditor();
    const admin = createAdminClient();
    const { data: p } = await admin.from("procesos_contratacion").select("nombre, cedula").eq("id", id).maybeSingle();
    if (!p) return { ok: false, error: "El proceso ya no existe." };
    if (!confirmacionBorrado(p as { nombre: string | null; cedula: string | null }, confirmacion)) {
      return { ok: false, error: p.cedula ? "La cédula escrita no es la del candidato." : "El nombre escrito no es el del candidato." };
    }
    const recorridos = await archivosDePracticas(id);
    const { error } = await admin.from("procesos_contratacion").delete().eq("id", id);
    if (error) return { ok: false, error: error.message };
    await borrarRecorridos(recorridos);
    revalidatePath("/candidatos");
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "No se pudo eliminar." };
  }
}

export interface ExportFilters {
  q?: string;
  estado?: string;
  medio?: string;
  /** Campo de fecha que segmenta el rango: creacion (por defecto) | citacion. */
  campo?: string;
  desde?: string;
  hasta?: string;
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const EXPORT_MAX = 5000;

/**
 * Filas para la exportación a Excel de la relación de procesos: mismos
 * filtros de la pantalla pero SIN paginar (la tabla pagina de a 50).
 * Solo lectura; requiere acceso al módulo candidatos.
 */
export async function exportarProcesos(
  f: ExportFilters
): Promise<{ rows: Record<string, unknown>[]; error?: string }> {
  const perms = await getCurrentPermissions();
  if (!canAccess(perms, "candidatos")) {
    return { rows: [], error: mensajeSinPermiso(perms, "Sin permisos para exportar candidatos.") };
  }
  const admin = createAdminClient();
  const campo = campoFecha(f.campo);
  const apadrinados = f.estado === FILTRO_APADRINADOS ? await idsApadrinadosSinPadrino(admin) : [];
  let q = admin
    .from("procesos_contratacion")
    .select("*, vacancies(title)")
    .order(campo.columna, { ascending: false, nullsFirst: false })
    .order("created_at", { ascending: false })
    .limit(EXPORT_MAX);
  if (f.q) {
    const term = f.q.replace(/[%,()]/g, " ").trim();
    if (term) q = q.or(`nombre.ilike.%${term}%,cedula.ilike.%${term}%,celular.ilike.%${term}%`);
  }
  // «Reingresos por revisar»: trabajaron antes en la empresa y siguen en la preselección.
  if (f.estado === FILTRO_REINGRESOS) q = q.eq("reingreso", "true").in("estado", ESTADOS_REVISION_REINGRESO);
  else if (f.estado === FILTRO_ANTECEDENTES) q = q.in("antecedentes_resultado", ["revision", "descarta"]).or("antecedentes_decision.is.null").not("estado", "in", "(contratado,cierre)");
  else if (f.estado === FILTRO_APADRINADOS) q = q.in("id", apadrinados.length ? apadrinados : [ID_NINGUNO]);
  else if (f.estado && f.estado !== "todos") q = q.eq("estado", f.estado);
  if (f.medio && f.medio !== "todos") q = q.eq("medio_postulacion", f.medio);
  if (f.desde && DATE_RE.test(f.desde)) q = q.gte(campo.columna, f.desde);
  if (f.hasta && DATE_RE.test(f.hasta)) q = q.lte(campo.columna, f.hasta);
  const { data, error } = await q;
  if (error) return { rows: [], error: error.message };
  return { rows: (data ?? []) as Record<string, unknown>[] };
}

/**
 * Lo que la ficha del proceso lee al abrirse y al recargarse, en UNA llamada
 * (27-nov-2026): eran cinco acciones y Next corre las de una página de a una,
 * así que iban en fila («Cargando las consultas…» varios segundos). Aquí corren
 * en paralelo en el servidor. Cada parte falla sola sin tumbar las demás.
 */
export async function datosFichaProceso(p: { id: string; cedula: string | null; celular: string | null }): Promise<{
  eventos: EventoProcesoVista[] | null;
  anteriores: PostulacionAnterior[] | null;
  consultas: ConsultaExternaVista[] | null;
  documentos: DocumentoProceso[] | null;
  vinculo: VinculoEmpresa | null;
  /** La cédula es de esa persona: con eso vale un RNMC limpio sin el nombre (7-dic-2026). */
  identidadConfirmada: boolean;
  /**
   * Las reglas de antecedentes y si Gestión Humana ya dio el visto bueno (10-dic-2026): la ficha
   * no ofrece «Revisar a mano» un hallazgo que las reglas dejan pasar o que ya se aprobó.
   */
  reglas: ReglasAntecedentes | null;
  avalAntecedentes: boolean;
}> {
  const perms = await getCurrentPermissions();
  if (!canAccess(perms, "candidatos")) throw new Error(mensajeSinPermiso(perms, "Sin permisos para ver candidatos."));
  const [eventos, anteriores, consultas, documentos, vinculo, identidadConfirmada, reglas, decision] = await Promise.all([
    listarEventosProceso(p.id).catch(() => null),
    postulacionesAnteriores({ procesoId: p.id, cedula: p.cedula, telefono: p.celular }).catch(() => null),
    listarConsultasExternas(p.id).catch(() => null),
    listarDocumentosProceso(p.id).catch(() => null),
    vinculoEmpresaProceso(p.id).catch(() => null),
    motivoIdentidad(p.id).then((m) => m !== null, () => false),
    reglasAntecedentes().catch(() => null),
    Promise.resolve(createAdminClient().from("procesos_contratacion").select("antecedentes_decision").eq("id", p.id).maybeSingle()).then(
      (r) => r.data?.antecedentes_decision === "aprobado",
      () => false
    ),
  ]);
  return { eventos, anteriores, consultas, documentos, vinculo, identidadConfirmada, reglas, avalAntecedentes: decision };
}

/** «Reintentar en Croma» una fuente revisada a mano (27-nov-2026). Gasta una consulta. */
export async function reintentarFuenteEnCroma(procesoId: string, fuente: "policia" | "procuraduria" | "contraloria" | "rnmc" | "simit"): Promise<{ ok: boolean; mensaje: string }> {
  try {
    const perms = await assertEditor();
    if (!["policia", "procuraduria", "contraloria", "rnmc", "simit"].includes(fuente)) return { ok: false, mensaje: "Fuente no válida." };
    const { reintentarEnCroma } = await import("@/lib/verificacion/servidor");
    const r = await reintentarEnCroma(procesoId, fuente, actorUsuario(perms));
    revalidatePath("/candidatos");
    return r;
  } catch (e) {
    return { ok: false, mensaje: e instanceof Error ? e.message : "No se pudo consultar Croma." };
  }
}

/** El chat de WhatsApp del candidato, para verlo en su ficha (30-nov-2026). */
export interface ChatDeProceso {
  conversacionId: string;
  cerrada: boolean;
  mensajes: { id: string; entrante: boolean; texto: string; fecha: string; autor: string | null; tipo: string | null; archivo: string | null; url: string | null; transcripcion: string | null }[];
}

/**
 * El historial del chat ligado al proceso (los últimos 500 mensajes), de solo
 * lectura: aunque el chat esté cerrado y ya no salga en Comunicaciones, se ve aquí.
 */
export async function chatDeProceso(id: string): Promise<ChatDeProceso | null> {
  const perms = await getCurrentPermissions();
  if (!canAccess(perms, "candidatos")) throw new Error(mensajeSinPermiso(perms, "Sin permisos para ver candidatos."));
  const db = createAdminClient();
  const { data: conv } = await db.from("wa_conversaciones").select("id, estado").eq("proceso_id", id).order("ultimo_mensaje_at", { ascending: false }).limit(1).maybeSingle();
  if (!conv) return null;
  const { getMensajes } = await import("@/lib/comunicaciones/data");
  const mensajes = await getMensajes(conv.id as string);
  return {
    conversacionId: conv.id as string,
    cerrada: conv.estado === "cerrada",
    mensajes: mensajes.map((m) => {
      const x = m as typeof m & { timestamp?: string; transcripcion?: string | null; generadoPorIa?: boolean; enviadoPor?: string | null };
      return {
        id: m.id,
        entrante: m.direccion === "entrante",
        texto: m.contenido,
        fecha: String(x.timestamp ?? ""),
        autor: m.direccion === "entrante" ? null : x.generadoPorIa ? "Asistente" : (x.enviadoPor ?? "Gestivo"),
        tipo: m.mediaTipo,
        archivo: m.nombreArchivo,
        url: m.mediaUrl,
        transcripcion: x.transcripcion ?? null,
      };
    }),
  };
}
