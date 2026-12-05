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
-- Es idempotente: una segunda ejecución no encuentra filas que cambiar.

update public.wa_conversaciones
   set agente_pausado = false,
       agente_motivo_pausa = null,
       agente_pausado_at = null
 where agente_pausado = true
   and agente_motivo_pausa = 'humano';
