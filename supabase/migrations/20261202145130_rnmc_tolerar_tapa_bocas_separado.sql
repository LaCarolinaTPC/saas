-- rnmc tolerar tapa bocas separado
--
-- Contexto (caso de GH del 2-dic-2026, Ivanov Cardona): una medida del RNMC de
-- la pandemia («transitando sin tapa bocas», Art. 35 num. 2) no se toleró
-- porque el relato escribe «tapa bocas» separado y la lista de conductas que
-- se toleran solo tenía «tapabocas» y «tapaboca». Como el Art. 35 dice
-- «…e impedir la función o la orden de policía», la palabra «impedir» la
-- mandaba a revisión. Se agregan las dos formas separadas al valor y al
-- sugerido, sin tocar lo demás que Gestión Humana haya puesto en la lista.
--
-- Idempotente: solo agrega lo que falta. No crea tablas (no hace falta GRANT).

UPDATE seleccion_ajustes
SET valor = valor || '["tapa bocas"]'::jsonb
WHERE clave = 'ant_rnmc_palabras_toleradas' AND jsonb_typeof(valor) = 'array' AND NOT valor ? 'tapa bocas';

UPDATE seleccion_ajustes
SET valor = valor || '["tapa boca"]'::jsonb
WHERE clave = 'ant_rnmc_palabras_toleradas' AND jsonb_typeof(valor) = 'array' AND NOT valor ? 'tapa boca';

UPDATE seleccion_ajustes
SET valor_sugerido = valor_sugerido || '["tapa bocas", "tapa boca"]'::jsonb
WHERE clave = 'ant_rnmc_palabras_toleradas' AND jsonb_typeof(valor_sugerido) = 'array' AND NOT valor_sugerido ? 'tapa bocas';

SELECT clave, valor FROM seleccion_ajustes WHERE clave = 'ant_rnmc_palabras_toleradas';
