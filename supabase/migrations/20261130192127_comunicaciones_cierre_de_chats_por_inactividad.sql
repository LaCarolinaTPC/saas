-- comunicaciones cierre de chats por inactividad
--
-- Contexto: la bandeja de Comunicaciones acumula miles de chats de personas
-- que escribieron una vez y no siguieron (en producción, 2.783 chats; solo 72
-- con un proceso terminado). Desde el 30-nov-2026 un chat sin mensajes durante
-- los días de este ajuste se cierra solo: sale de la bandeja y queda en
-- «Cerrados» (y en la pestaña «Chat» de la ficha, si es de un candidato). No
-- se borra nada y se reabre si la persona escribe o si alguien le escribe.
--
-- El ajuste se edita en Candidatos › Selección › Tiempos y reglas ›
-- Comunicaciones. 0 = no cerrar por inactividad. El cierre lo hace el cron de
-- seguimiento (cada 15 minutos), no este script: aquí solo se crea el ajuste.
--
-- Se puede correr más de una vez.

INSERT INTO seleccion_ajustes (clave, grupo, nombre, orden, valor, valor_sugerido, unidad, origen, entrega)
VALUES ('chat_cierre_inactividad_dias', 'tiempo',
        'Cerrar los chats sin mensajes después de estos días (0: no cerrar)',
        45, '30'::jsonb, '30'::jsonb, 'dias', 'Pedido del 30-nov-2026', 4)
ON CONFLICT (clave) DO NOTHING;

SELECT clave, valor FROM seleccion_ajustes WHERE clave = 'chat_cierre_inactividad_dias';
