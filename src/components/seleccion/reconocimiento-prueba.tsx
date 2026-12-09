"use client";

/**
 * El reconocimiento de ruta al lado del chat de prueba (Candidatos › Selección ›
 * Probar el asistente, 5-dic-2026). Es la misma pantalla del encargado
 * (/reconocimiento), pero solo con candidatos guardados desde el chat de prueba
 * y sin enviar WhatsApp: el aviso de la cita sale en el chat del candidato.
 */
import { ReconocimientoClient, type AccionesReconocimiento } from "@/app/(dashboard)/reconocimiento/client";
import {
  citarReconocimientoPrueba,
  citarTodosReconocimientoPrueba,
  datosReconocimientoPrueba,
  finalizarReconocimientoPrueba,
  llegadaReconocimientoPrueba,
  noContinuaReconocimientoPrueba,
  reabrirReconocimientoPrueba,
  rutasReconocimientoPrueba,
} from "@/lib/seleccion/prueba-profesor-actions";

const RECONOCIMIENTO_PRUEBA: AccionesReconocimiento = {
  datos: () => datosReconocimientoPrueba(),
  rutas: rutasReconocimientoPrueba,
  citar: citarReconocimientoPrueba,
  citarTodos: citarTodosReconocimientoPrueba,
  llegada: llegadaReconocimientoPrueba,
  finalizar: finalizarReconocimientoPrueba,
  reabrir: reabrirReconocimientoPrueba,
  noContinua: noContinuaReconocimientoPrueba,
};

export function ReconocimientoPrueba({ puedeEditar }: { puedeEditar: boolean }) {
  return (
    <div className="space-y-2">
      <p className="text-[11px] text-text-muted">
        Lo que ve el encargado del reconocimiento de ruta, solo con los candidatos del chat de prueba. El candidato aparece desde que pasa a exámenes (fase 1); el aviso de la cita le llega en su chat.
        {puedeEditar ? "" : " Para registrar necesitas poder editar la configuración de Selección."}
      </p>
      <ReconocimientoClient puedeEditar={puedeEditar} acciones={RECONOCIMIENTO_PRUEBA} modoPrueba />
    </div>
  );
}
