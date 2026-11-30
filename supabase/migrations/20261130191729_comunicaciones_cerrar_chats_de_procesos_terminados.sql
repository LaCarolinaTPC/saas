-- comunicaciones cerrar chats de procesos terminados
--
-- Contexto: desde el 30-nov-2026, cuando un proceso de selección termina
-- (contratado o cierre) su chat de WhatsApp se cierra: sale de la bandeja de
-- Comunicaciones y queda en el filtro «Cerrados» y en la pestaña «Chat» de la
-- ficha del candidato. No se borra ningún mensaje. El chat se reabre solo si
-- la persona escribe, si alguien del equipo le escribe o si se reabre el
-- proceso. El código lo hace al cambiar el estado; este script pone al día los
-- chats de los procesos que ya habían terminado.
--
-- wa_conversaciones.estado ya existía ('abierta' | 'cerrada', migración de
-- Comunicaciones) pero nada lo usaba: no hay columnas nuevas.
--
-- No toca los chats donde la persona escribió en los últimos dos días (puede
-- haber una conversación en curso) ni los marcados como pendientes por alguien
-- del equipo. Se puede correr más de una vez.

UPDATE wa_conversaciones c
SET estado = 'cerrada', no_leidos = 0, requiere_humano = false
FROM procesos_contratacion p
WHERE c.proceso_id = p.id
  AND p.estado IN ('contratado', 'cierre')
  AND c.estado <> 'cerrada'
  AND c.pendiente_at IS NULL
  AND (c.ultimo_entrante_at IS NULL OR c.ultimo_entrante_at < now() - interval '2 days');

-- La bandeja filtra por estado en cada carga.
CREATE INDEX IF NOT EXISTS idx_wa_conv_estado_ultimo ON wa_conversaciones (estado, ultimo_mensaje_at DESC);

SELECT estado, count(*) AS chats FROM wa_conversaciones GROUP BY estado ORDER BY estado;
