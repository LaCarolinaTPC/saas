/**
 * Aplica las fechas de la prueba y de los exámenes puestas a mano en la ficha (4-dic-2026).
 * Reglas en ./fechas-manuales. Solo servidor; quien llama revisa los permisos. Nunca lanza.
 */
import { createAdminClient } from "@/lib/supabase/admin";
import { cambiarEstadoProceso, registrarEvento, type ActorProceso } from "@/lib/contratacion/servidor";
import { fechaBogota } from "@/lib/tesoreria/recobros";
import { horaBogota } from "@/lib/comunicaciones/seguimiento";
import { citaVigente, fechaEnTexto, horaDelDia, horaNormal } from "./agenda";
import { citasDeProceso, crearCitaSimple, leerAjustesAgenda, leerDisponibilidad } from "./agenda-servidor";
import { examenesDeProceso } from "./examenes-servidor";
import { faltaParaCitar } from "./servidor";
import { asegurarLaboratorio, enviarOrdenAlCitar } from "./laboratorios-servidor";
import { pasosFechasManuales, type PasoFechaManual } from "./fechas-manuales";

export async function aplicarFechasManuales(procesoId: string, actor: ActorProceso, ahora: Date = new Date()): Promise<PasoFechaManual[]> {
  try {
    const db = createAdminClient();
    const { data: p } = await db.from("procesos_contratacion").select("estado, fecha_prueba_manejo, fecha_examenes").eq("id", procesoId).maybeSingle();
    if (!p) return [];
    const fechaPrueba = ((p.fecha_prueba_manejo as string | null) ?? null)?.slice(0, 10) ?? null;
    const fechaExamenes = ((p.fecha_examenes as string | null) ?? null)?.slice(0, 10) ?? null;
    if (!fechaPrueba && !fechaExamenes) return [];
    const [citas, examenes, a, excepciones, faltan] = await Promise.all([
      citasDeProceso(procesoId),
      examenesDeProceso(procesoId),
      leerAjustesAgenda(),
      fechaPrueba ? leerDisponibilidad(fechaPrueba, fechaPrueba) : Promise.resolve([]),
      // Las fases en orden: sin lo anterior listo no se cita (también si lo pusieron en «Citado» a mano).
      fechaPrueba ? faltaParaCitar(procesoId, null, { citadoSinCita: true }) : Promise.resolve([] as string[]),
    ]);
    const pasos = pasosFechasManuales({
      estado: p.estado as string,
      fechaPrueba,
      fechaExamenes,
      hoy: fechaBogota(ahora.toISOString()),
      ahora: horaBogota(ahora),
      // Si el profesor no atiende ese día, a la hora de siempre: la fecha la eligió una persona.
      horaPrueba: fechaPrueba ? (horaDelDia(fechaPrueba, a, excepciones) ?? horaNormal(fechaPrueba, a)) : a.citaHoraSemana,
      toleranciaMinutos: a.toleranciaInasistenciaMinutos,
      horaLaboratorio: a.laboratorioHora,
      citaPruebaVigente: citas.some((c) => c.tipo === "prueba_manejo" && citaVigente(c)),
      citaExamenVigente: citas.some((c) => c.tipo === "examen_f1" && citaVigente(c)),
      examenFase1Registrado: (examenes ?? []).some((e) => e.fase === 1),
      faltanParaCitar: faltan,
    });
    for (const paso of pasos) {
      if (paso.tipo === "citar_prueba") {
        const citaId = await crearCitaSimple(procesoId, "prueba_manejo", { fecha: paso.fecha, hora: paso.hora }, actor);
        // Para hoy: sin el recordatorio de la mañana ni la alerta de «no confirmó» (ya habló con él).
        if (citaId && paso.hoy) await db.from("seleccion_citas").update({ recordatorio_at: ahora.toISOString(), alerta_at: ahora.toISOString() }).eq("id", citaId);
        if (p.estado !== "citado") {
          await cambiarEstadoProceso(procesoId, "citado", { actor, detalle: { motivo: `Citado a la prueba de manejo con la fecha puesta en la ficha (${fechaEnTexto(paso.fecha)}).` } });
        }
        await db.from("procesos_contratacion").update({ fecha_citacion: paso.fecha }).eq("id", procesoId);
        await registrarEvento(
          procesoId,
          { tipo: "cita", detalle: { accion: "citado", tipo: "prueba_manejo", fecha: paso.fecha, hora: paso.hora, origen: "fecha_en_la_ficha" } },
          actor
        );
      } else if (paso.tipo === "prueba_pasada") {
        await cambiarEstadoProceso(procesoId, "prueba_manejo", {
          actor,
          detalle: { motivo: `La fecha de la prueba de manejo puesta en la ficha (${fechaEnTexto(paso.fecha)}) ya pasó: queda para que el profesor la califique.` },
        });
      } else if (paso.tipo === "citar_examenes") {
        await asegurarLaboratorio(procesoId, actor, paso.fecha).catch((e) => console.error("[seleccion] laboratorio del aspirante:", e));
        const citaId = await crearCitaSimple(procesoId, "examen_f1", { fecha: paso.fecha, hora: paso.hora }, actor);
        await registrarEvento(
          procesoId,
          { tipo: "cita", detalle: { accion: "citado", tipo: "examen_f1", fecha: paso.fecha, hora: paso.hora, origen: "fecha_en_la_ficha" } },
          actor
        );
        if (paso.enviarOrden) await enviarOrdenAlCitar(citaId, actor);
      }
      // «espera»: no se cita; quien guardó ve qué falta (avisoFechasManuales).
    }
    return pasos;
  } catch (e) {
    console.error("[seleccion] fechas puestas a mano:", e);
    return [];
  }
}
