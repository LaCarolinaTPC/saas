-- la IA retoma los chats que pasó a una persona si nadie contesta
--
-- Contexto: el 9-dic-2026 GH encontró chats detenidos (Arturo, Marcela, Luis,
-- Alex): la IA los había pasado a una persona en noviembre, la persona volvió
-- a escribir (varios desde el anuncio, «¡Hola! Quiero más información») y
-- nadie contestó durante días. Un chat pausado quedaba en silencio para
-- siempre: en producción había 30 así, con mensajes del 9-nov al 2-dic.
--
-- Desde ahora, si quien volvió a escribir lleva estas horas sin respuesta, la
-- IA retoma el chat sola y le contesta leyendo la conversación, como al pulsar
-- «Reactivar IA». Solo con la ventana de 24 h abierta (de ahí 20 h y un
-- máximo de 23): la plantilla de reactivación no sale sola, porque no sabe lo
-- que se habló y a quien no cumplía le llegaba «todavía tenemos vacantes».
-- Los chats pausados a propósito con «Pausar IA» no se tocan.
--
-- El ajuste se edita en Candidatos › Selección › Tiempos y reglas ›
-- Comunicaciones. 0 = no retomar. Lo hace el cron de seguimiento (cada 15
-- minutos), no este script: aquí solo se crea el ajuste. Sin esta migración
-- el cron usa 20 horas igual.
--
-- Se puede correr más de una vez.

INSERT INTO seleccion_ajustes (clave, grupo, nombre, orden, valor, valor_sugerido, unidad, origen, entrega)
VALUES ('chat_retomar_ia_horas', 'tiempo',
        'Horas sin respuesta para que la IA retome un chat que pasó a una persona (0: no retomar)',
        46, '20'::jsonb, '20'::jsonb, 'horas', 'Pedido del 9-dic-2026', 4)
ON CONFLICT (clave) DO NOTHING;

SELECT clave, valor FROM seleccion_ajustes WHERE clave = 'chat_retomar_ia_horas';
