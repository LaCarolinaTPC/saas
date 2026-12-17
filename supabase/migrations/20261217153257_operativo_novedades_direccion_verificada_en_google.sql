-- operativo novedades direccion verificada en google
--
-- Contexto: Operativo pidió (17-dic-2026) verificar con la API de Google la
-- dirección («Lugar o vía») de cada novedad. Al guardar la novedad, al corregir
-- su dirección o al pulsar el botón, se consulta la Address Validation API
-- (src/lib/operativo/novedades-direccion-servidor.ts, llave en
-- GOOGLE_MAPS_API_KEY) y aquí queda lo que contestó.
--
-- `direccion_google` (NULL = no se ha verificado):
--   {estado, formateada, lat, lng, placeId, nota, consulta, at, por}
--   estado: «confirmada» (Google confirma la vía, el número o el sitio),
--           «aproximada» (conoce la vía pero no confirma el número, la corrigió
--           o la ubica en otro municipio),
--           «no_encontrada» (Google no reconoce la vía ni el sitio).
-- Solo se deja guardar una dirección «confirmada»; los otros dos estados solo
-- quedan si se verificó con el botón una novedad anterior. Si al corregir cambia el lugar o la ciudad, se vuelve
-- a consultar.
--
-- Requiere 20261130205244 (crea operativo_novedades). Idempotente; la columna
-- nueva queda cubierta por el GRANT que ya tiene la tabla.

ALTER TABLE operativo_novedades ADD COLUMN IF NOT EXISTS direccion_google JSONB;

COMMENT ON COLUMN operativo_novedades.direccion_google IS 'Verificación de la dirección con la Address Validation API de Google: {estado (confirmada|aproximada|no_encontrada), formateada, lat, lng, placeId, nota, consulta, at, por}. NULL sin verificar.';
