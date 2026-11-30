-- seleccion quitar cache de croma
--
-- Contexto: la caché de Croma (reutilizar por unos días una consulta buena de
-- la misma cédula en otro proceso, migración 20261118230056) traía problemas
-- con las reconsultas: se tomaba una respuesta vieja en vez de consultar de
-- nuevo. Desde el 30-nov-2026 el código ya no la usa y cada consulta va a
-- Croma; el ajuste «Reutilizar una consulta de Croma» sobra y, si se queda,
-- aparece en «Otros ajustes» de Selección › Tiempos y reglas.
--
-- Se puede correr más de una vez. El historial de cambios (seleccion_cambios)
-- se deja como está.

DELETE FROM public.seleccion_ajustes WHERE clave = 'croma_cache_dias';
