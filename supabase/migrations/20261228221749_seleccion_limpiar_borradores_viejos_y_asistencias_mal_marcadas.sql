-- seleccion limpiar borradores viejos y asistencias mal marcadas
--
-- Contexto (revisión del proceso, 28-dic-2026). Corrige datos; no cambia la estructura.
--  1. El segundo aviso de reactivación está en «revisar antes de enviar» y cada
--     uno marcaba el chat en «Requieren humano»: unos 550 borradores que nadie
--     iba a enviar tapaban a los 35–50 chats que sí esperan a una persona.
--  2. El cron marcaba «No asistió» a la media hora y el profesor registraba la
--     prueba horas después: la cita quedaba como inasistencia aunque la presentó.
--
-- Aplicarla DESPUÉS de publicar la versión del 28-dic-2026: con la anterior los
-- borradores nuevos volverían a marcar el chat.
-- No le escribe a nadie. Idempotente. No crea tablas (no hace falta GRANT).

-- 1. Solo borradores de reactivación, en chats que atiende la IA, donde la persona no ha vuelto a escribir,
--    con el proceso sin empezar, en preselección o cerrado, y sin un requisito pendiente de revisión manual.
WITH limpios AS (
  UPDATE wa_conversaciones c
  SET borrador_sugerido = NULL, requiere_humano = false
  WHERE c.requiere_humano
    AND c.agente_pausado = false
    AND c.borrador_sugerido->>'clave' LIKE 'reactivacion\_%'
    AND (c.ultimo_entrante_at IS NULL OR c.ultimo_entrante_at < (c.borrador_sugerido->>'creado_at')::timestamptz)
    AND (c.proceso_id IS NULL OR EXISTS (
      SELECT 1 FROM procesos_contratacion p WHERE p.id = c.proceso_id AND p.estado IN ('pendiente', 'cierre')))
    AND NOT EXISTS (
      SELECT 1 FROM procesos_contratacion_eventos e WHERE e.proceso_id = c.proceso_id AND e.detalle ? 'revision_requisito')
  RETURNING c.id
)
SELECT count(*) AS chats_que_salen_de_requieren_humano FROM limpios;

-- 2. Presentó la prueba ese día: la cita queda «Llegó» y la prueba, unida a su cita.
UPDATE seleccion_citas c
SET estado = 'asistio', llego_at = COALESCE(c.llego_at, p.created_at)
FROM seleccion_pruebas_manejo p
WHERE c.tipo = 'prueba_manejo' AND c.proceso_id = p.proceso_id AND c.fecha = p.fecha
  AND c.fecha >= DATE '2026-11-30'
  AND c.estado IN ('no_asistio', 'programada', 'confirmada', 'pide_otra_fecha');

UPDATE seleccion_pruebas_manejo p
SET cita_id = c.id
FROM seleccion_citas c
WHERE p.cita_id IS NULL AND c.tipo = 'prueba_manejo' AND c.proceso_id = p.proceso_id
  AND c.fecha = p.fecha AND c.estado = 'asistio' AND c.fecha >= DATE '2026-11-30';

-- Comprobación: debe dar 0.
SELECT count(*) AS presentaron_la_prueba_y_figuran_sin_llegar
FROM seleccion_pruebas_manejo p
JOIN seleccion_citas c ON c.proceso_id = p.proceso_id AND c.fecha = p.fecha AND c.tipo = 'prueba_manejo'
WHERE c.fecha >= DATE '2026-11-30' AND c.estado IN ('no_asistio', 'programada', 'confirmada', 'pide_otra_fecha');
