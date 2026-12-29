/**
 * Ejecuta la reactivación de aspirantes fríos (reglas en ./reactivacion.ts).
 * La llama el cron de seguimiento cada 15 minutos (/api/cron/seguimiento-whatsapp),
 * nunca el latido: así no envía desde equipos de desarrollo.
 * Sin la migración 20261113205625 no hace nada.
 */
import { createAdminClient } from "@/lib/supabase/admin";
import { leerConfigSeguimiento } from "@/lib/comunicaciones/seguimiento-ejecutar";
import { ACTOR_SISTEMA, cambiarEstadoProceso } from "@/lib/contratacion/servidor";
import { CAUSAS_NO_CONTRATO } from "@/lib/contratacion/constants";
import { nombreParaSaludar } from "./nombres-pila";
import { leerAjustes, leerMensajes, leerReglas, valoresFijos } from "./servidor";
import { diceQueNoSigue, requisitoIncumplido, soloFaltaHojaDeVida, yaLeDijimosQueNo, type PreseleccionDelProceso } from "./a-quien-escribir";
import { ultimosTextos } from "@/lib/comunicaciones/ultimos-textos";
import { llegoAlTope } from "@/lib/comunicaciones/insistencias";
import { insistenciasRecientes } from "@/lib/comunicaciones/insistencias-servidor";
import { enviarMensajeSeleccion } from "./envio";
import { permiteSeguir, type VeredictoAntecedentes } from "./antecedentes";
import { accionReactivacion, desdeReactivable, tiemposDesdeAjustes, type ConversacionReactivacion } from "./reactivacion";
import { topeAlcanzado } from "./consumos-servidor";
import { conversacionesDeLaboratorio } from "./laboratorio-servidor";
import { procesosEnEspera } from "./volver-a-contactar-servidor";
import type { DatosPrefiltro } from "./extraccion";

/** Tope de envíos por corrida (la siguiente, en 15 min, sigue con el resto). */
const MAX_ENVIOS = 40;
const CAUSA_INCOMUNICADO = CAUSAS_NO_CONTRATO.find((c) => c === "Incomunicado") ?? "Incomunicado";

export interface ResultadoReactivacion {
  omitida?: string;
  avisos: number;
  borradores: number;
  sinPlantilla: number;
  llamar: number;
  incomunicados: number;
  reiniciadas: number;
  fallidos: number;
  /** No se les escribió: dijeron que no siguen o ya se les había dicho que no. */
  noToca: number;
}

interface Fila {
  id: string;
  estado: string | null;
  agente_pausado: boolean | null;
  ultimo_mensaje_at: string;
  ultimo_entrante_at: string | null;
  reactivacion_paso: number;
  reactivacion_ultimo_at: string | null;
  prefiltro: Partial<DatosPrefiltro> | null;
  proceso_id: string | null;
  wa_contactos: unknown;
  procesos_contratacion: unknown;
}

const uno = <T,>(v: unknown): T | null => ((Array.isArray(v) ? v[0] : v) as T | null) ?? null;

export async function ejecutarReactivacion(ahora: Date = new Date()): Promise<ResultadoReactivacion> {
  const r: ResultadoReactivacion = { avisos: 0, borradores: 0, sinPlantilla: 0, llamar: 0, incomunicados: 0, reiniciadas: 0, fallidos: 0, noToca: 0 };
  const [mensajes, ajustes, seguimiento, reglas] = await Promise.all([leerMensajes(), leerAjustes(), leerConfigSeguimiento(), leerReglas().catch(() => null)]);
  const aviso1 = mensajes.find((m) => m.clave === "reactivacion_1");
  const aviso2 = mensajes.find((m) => m.clave === "reactivacion_2");
  if (!aviso1 || !aviso2) return { ...r, omitida: "falta la migración 20261113205625 (catálogo de selección)" };
  const tiempos = tiemposDesdeAjustes(ajustes, seguimiento.config);
  const fijos = valoresFijos(ajustes);
  const db = createAdminClient();

  const limite = new Date(ahora.getTime() - tiempos.aviso1Horas * 3_600_000).toISOString();
  // Sin empezar, solo los quietos entre 24 h y el plazo de «Incomunicado» (30-nov-2026): los
  // chats viejos (miles en producción) llenaban el tope de 500 y los nuevos nunca entraban.
  const desde = desdeReactivable(ahora, tiempos).toISOString();
  const { data, error } = await db
    .from("wa_conversaciones")
    .select(
      "id, estado, agente_pausado, ultimo_mensaje_at, ultimo_entrante_at, reactivacion_paso, reactivacion_ultimo_at, prefiltro, proceso_id, wa_contactos(telefono, nombre), procesos_contratacion(estado, nombre, hoja_vida_recibida_at, preseleccion, antecedentes_resultado, antecedentes_decision)"
    )
    // Los que tiene una persona no entran: ella decide (vuelven al devolverle el chat a la IA).
    .eq("agente_pausado", false)
    // El 4 («Incomunicado») es el final, salvo que haya vuelto a escribir: entonces la cuenta empieza de nuevo (15-dic-2026).
    .or(
      `reactivacion_paso.in.(1,2,3),and(reactivacion_paso.eq.4,ultimo_entrante_at.gte.${desde}),and(reactivacion_paso.eq.0,ultimo_mensaje_at.lte.${limite},ultimo_mensaje_at.gte.${desde})`
    )
    .order("ultimo_mensaje_at", { ascending: true })
    .limit(500);
  if (error) return { ...r, omitida: `consulta: ${error.message}` };
  // Tope mensual del gasto alcanzado: no sale nada automático (entrega 3, NF1).
  if (await topeAlcanzado()) return { ...r, omitida: "tope mensual del gasto alcanzado" };
  // Los laboratorios no son aspirantes (entrega 3).
  const laboratorios = await conversacionesDeLaboratorio(((data ?? []) as Fila[]).map((f) => f.id));

  // Los que podrían recibir un aviso: cuántas veces se les ha insistido esta semana, contesten o no (16-dic-2026).
  const insistencias = await insistenciasRecientes(((data ?? []) as Fila[]).filter((f) => (f.reactivacion_paso ?? 0) < 2).map((f) => f.id), ahora);

  // Gestión Humana puso una fecha para volver a contactarlos (28-dic-2026): hasta entonces no se les escribe ni se cierran.
  const enEspera = await procesosEnEspera(ahora);

  let envios = 0;
  for (const f of (data ?? []) as Fila[]) {
    if (laboratorios.has(f.id) || (f.proceso_id && enEspera.has(f.proceso_id))) continue;
    const proceso = uno<{ estado: string; nombre: string | null; hoja_vida_recibida_at: string | null; preseleccion: PreseleccionDelProceso | null; antecedentes_resultado: VeredictoAntecedentes | null; antecedentes_decision: string | null }>(f.procesos_contratacion);
    const contacto = uno<{ telefono: string; nombre: string | null }>(f.wa_contactos);
    const c: ConversacionReactivacion = {
      ultimoMensajeAt: f.ultimo_mensaje_at,
      ultimoEntranteAt: f.ultimo_entrante_at,
      ultimoEsNuestro: !!f.ultimo_entrante_at && Date.parse(f.ultimo_mensaje_at) > Date.parse(f.ultimo_entrante_at),
      cerrada: f.estado === "cerrada",
      paso: f.reactivacion_paso ?? 0,
      ultimoPasoAt: f.reactivacion_ultimo_at,
      hojaVidaRecibida: Boolean(f.prefiltro?.hoja_vida) || Boolean(proceso?.hoja_vida_recibida_at),
      procesoEstado: proceso?.estado ?? null,
      buscaTrabajo: f.prefiltro?.busca_trabajo !== false,
      esAspirante: Boolean(f.prefiltro) || Boolean(f.proceso_id),
      conPersona: Boolean(f.agente_pausado),
      desistio: f.prefiltro?.desiste === true,
      antecedentesPermiten: permiteSeguir(proceso?.antecedentes_resultado, proceso?.antecedentes_decision),
      noCumple: requisitoIncumplido(proceso?.preseleccion, f.prefiltro, reglas, ahora) !== null,
    };
    const accion = accionReactivacion(c, ahora, tiempos);
    if (!accion) continue;

    // Cada paso se reserva con un UPDATE condicional: dos corridas a la vez no lo repiten.
    const reservar = async (paso: number, extra: Record<string, unknown> = {}) => {
      const { data: tomada } = await db
        .from("wa_conversaciones")
        .update({ reactivacion_paso: paso, reactivacion_ultimo_at: ahora.toISOString(), ...extra })
        .eq("id", f.id)
        .eq("reactivacion_paso", c.paso)
        .select("id");
      return !!tomada?.length;
    };

    if (accion === "reiniciar") {
      if (await reservar(0, { reactivacion_ultimo_at: null, reactivacion_llamar_at: null })) r.reiniciadas++;
      continue;
    }
    if (accion === "llamar") {
      // Solo la etiqueta «Llamar» en la bandeja: no entra en «Requieren humano» ni en el correo
      // de chats para una persona (2-dic-2026: es silencio, no algo que revisar).
      if (await reservar(3, { reactivacion_llamar_at: ahora.toISOString() })) r.llamar++;
      continue;
    }
    if (accion === "incomunicado") {
      if (!(await reservar(4))) continue;
      if (f.proceso_id && proceso?.estado === "pendiente") {
        await cambiarEstadoProceso(f.proceso_id, "cierre", {
          actor: ACTOR_SISTEMA,
          causa: CAUSA_INCOMUNICADO,
          detalle: { motivo: `Sin respuesta en ${tiempos.incomunicadoDias} días tras la reactivación.` },
        }).catch((e) => console.error("[reactivacion] cierre por incomunicado:", e));
      }
      r.incomunicados++;
      continue;
    }

    // Avisos 1 y 2.
    if (envios >= MAX_ENVIOS || !contacto) continue;
    // Ya recibió una serie completa esta semana: espera, sin perder el paso.
    if (llegoAlTope(insistencias.get(f.id) ?? [], ahora, seguimiento.config.maxRecordatorios)) continue;
    // Lo último que se habló (15-dic-2026): la lectura de la IA no siempre marca el «ya no me interesa».
    const ultimos = await ultimosTextos(f.id);
    if (diceQueNoSigue(ultimos.entrante) || yaLeDijimosQueNo(ultimos.nuestros)) {
      r.noToca++;
      continue;
    }
    // «Solo nos falta tu hoja de vida» únicamente cuando es cierto: si falta algo más, el primer aviso
    // lleva el texto general (el del segundo), con el modo de envío del primero.
    const soloHojaVida = soloFaltaHojaDeVida(f.prefiltro);
    const mensaje = accion === "aviso2" ? aviso2 : soloHojaVida ? aviso1 : { ...aviso2, modo: aviso1.modo };
    const siguiente = accion === "aviso1" ? 1 : 2;
    // Ya recibió el texto general en el primer aviso: no se le repite; sigue a «Llamar».
    if (accion === "aviso2" && !soloHojaVida) {
      await reservar(2);
      continue;
    }
    if (!(await reservar(siguiente))) continue;
    envios++;
    const nombre = nombreParaSaludar({ dicho: f.prefiltro?.nombre, proceso: proceso?.nombre, perfil: contacto.nombre });
    const resultado = await enviarMensajeSeleccion({
      conversacionId: f.id,
      telefono: contacto.telefono,
      ultimoEntranteAt: f.ultimo_entrante_at,
      mensaje,
      valores: { ...fijos, nombre },
      ahora,
      // Es silencio, no algo que atender (28-dic-2026: unos 550 borradores de estos tapaban en
      // «Requieren humano» a los 35–50 chats que sí esperaban a una persona).
      marcarHumano: false,
    });
    if (resultado === "enviado") r.avisos++;
    else if (resultado === "borrador") r.borradores++;
    // Un rechazo de WhatsApp queda registrado en el chat y no se reintenta (evita repetir el error cada 15 min).
    else if (resultado === "fallido") r.fallidos++;
    else {
      // Sin plantilla aprobada o sin nombre: se deshace el paso para reintentar cuando Meta apruebe.
      await db
        .from("wa_conversaciones")
        .update({ reactivacion_paso: c.paso, reactivacion_ultimo_at: c.ultimoPasoAt })
        .eq("id", f.id)
        .eq("reactivacion_paso", siguiente);
      r.sinPlantilla++;
    }
  }
  return r;
}
