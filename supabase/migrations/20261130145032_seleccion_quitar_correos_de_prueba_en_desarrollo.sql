-- seleccion quitar correos de prueba en desarrollo
--
-- Contexto: la lista blanca de correos del entorno de pruebas («Correos de
-- prueba que sí reciben», migración 20261124180656) sobra desde el
-- 30-nov-2026: en desarrollo el correo sale a todos sus destinatarios
-- (CORREO_ENVIAR_TODO_DESARROLLO=si). Si hace falta limitarlo de nuevo, la
-- lista va en la variable CORREO_PERMITIDOS_DESARROLLO de .env.local. La lista
-- de WhatsApp (whatsapp_prueba_desarrollo) se queda.
--
-- En producción el ajuste no hacía nada; se borra para que no aparezca en
-- «Otros ajustes». Se puede correr más de una vez.

DELETE FROM public.seleccion_ajustes WHERE clave = 'correos_prueba_desarrollo';
