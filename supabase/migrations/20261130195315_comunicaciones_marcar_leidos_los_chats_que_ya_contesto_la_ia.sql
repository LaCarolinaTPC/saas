-- comunicaciones marcar leidos los chats que ya contesto la ia
--
-- Contexto: desde el 30-nov-2026 (publicado a las 2:36 p. m.), cuando la IA
-- contesta un chat, queda leído: «Sin leer» muestra solo lo que espera a una
-- persona. La regla vale para las respuestas nuevas; los chats que la IA ya
-- había contestado antes siguen con su contador de no leídos, y por eso la
-- bandeja se ve igual. Este script los pone al día una vez.
--
-- Marca como leídos los chats con mensajes sin leer cuyo ÚLTIMO mensaje es una
-- respuesta de la IA. No toca los que requieren humano, los marcados como
-- pendientes, los que tienen como último mensaje uno de la persona (nadie ha
-- contestado) ni los que contestó alguien del equipo o un recordatorio.
--
-- Se puede correr más de una vez.

UPDATE wa_conversaciones c
SET no_leidos = 0
WHERE c.no_leidos > 0
  AND c.requiere_humano = false
  AND c.pendiente_at IS NULL
  AND (
    SELECT m.direccion = 'saliente' AND m.generado_por_ia
    FROM wa_mensajes m
    WHERE m.conversacion_id = c.id
    ORDER BY m."timestamp" DESC
    LIMIT 1
  );

SELECT count(*) FILTER (WHERE no_leidos > 0) AS siguen_sin_leer, count(*) AS chats FROM wa_conversaciones;
