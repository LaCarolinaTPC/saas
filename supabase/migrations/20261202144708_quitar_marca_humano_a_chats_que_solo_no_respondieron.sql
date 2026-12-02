-- quitar marca humano a chats que solo no respondieron
--
-- Contexto (pedido de GH del 2-dic-2026): los chats de quien no contesta, ni a
-- los recordatorios, aparecían en «Requieren humano» como si hubiera algo que
-- revisar. Venían de dos lados: el seguimiento los marcaba 24 h después del
-- último recordatorio y la reactivación, al pasarlos a «Llamar». Desde este
-- cambio el código ya no los marca (la reactivación sigue hasta «Incomunicado»
-- y «Llamar» queda solo como etiqueta). Esto limpia los que ya estaban marcados.
--
-- Solo se tocan los que no han escrito desde que se marcaron y siguen en la
-- preselección (o sin proceso): si la persona escribió después, la marca puede
-- venir de otra cosa (pidió una persona, «Listo para citar»…) y se deja.
--
-- Idempotente: se puede correr varias veces. No crea tablas (no hace falta GRANT).

UPDATE wa_conversaciones c
SET requiere_humano = false
WHERE c.requiere_humano = true
  AND c.estado <> 'cerrada'
  AND (
    -- Marcado por el seguimiento (no respondió a los recordatorios).
    (c.seguimiento_escalado_at IS NOT NULL
      AND (c.ultimo_entrante_at IS NULL OR c.ultimo_entrante_at < c.seguimiento_escalado_at))
    OR
    -- Marcado por la reactivación al pasar a «Llamar».
    (c.reactivacion_paso = 3 AND c.reactivacion_llamar_at IS NOT NULL
      AND (c.ultimo_entrante_at IS NULL OR c.ultimo_entrante_at < c.reactivacion_llamar_at))
  )
  AND (
    c.proceso_id IS NULL
    OR EXISTS (
      SELECT 1 FROM procesos_contratacion p
      WHERE p.id = c.proceso_id AND p.estado = 'pendiente'
    )
  );
