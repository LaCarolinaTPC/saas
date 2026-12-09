-- Reactivar la IA en los chats pausados porque alguien escribió
--
-- Contexto: hasta el 5-dic-2026, cuando una persona de Gestivo escribía en un
-- chat de WhatsApp, el agente de IA quedaba pausado en ese chat
-- (agente_motivo_pausa = 'humano') hasta que alguien lo reactivara a mano.
-- Gestión Humana pidió que la IA siga respondiendo aunque una persona escriba y
-- que solo se pause cuando alguien la desactive a propósito. El código nuevo ya
-- no pausa al escribir; este script reactiva los chats que quedaron pausados
-- por esa regla vieja.
--
-- Solo los chats con algún mensaje (de cualquiera de los dos lados) en los
-- últimos 10 días, contados desde el momento en que se ejecute. Los más viejos
-- siguen pausados y se reactivan a mano, uno por uno, desde Comunicaciones.
--
-- NO toca los chats pausados a propósito ('manual'), ni los que la persona
-- pidió hablar con alguien ('solicitud') o que la IA pasó a una persona
-- ('agente'): esos los reactiva quien los atiende, desde Comunicaciones.
-- Tampoco cambia «requiere humano».
--
-- Aplíquelo DESPUÉS de desplegar el código nuevo: con el código anterior, el
-- siguiente mensaje que escriba una persona volvería a pausar el chat.
--
-- La IA no contesta de una vez los mensajes que estén esperando: responde
-- cuando la persona vuelva a escribir.
--
-- Se puede ejecutar más de una vez: la segunda no encuentra filas que cambiar
-- (salvo chats viejos que hayan tenido un mensaje nuevo entre una y otra).

update public.wa_conversaciones
   set agente_pausado = false,
       agente_motivo_pausa = null,
       agente_pausado_at = null
 where agente_pausado = true
   and agente_motivo_pausa = 'humano'
   and ultimo_mensaje_at >= now() - interval '10 days';
