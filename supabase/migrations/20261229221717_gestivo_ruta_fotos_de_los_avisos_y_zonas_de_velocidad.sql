-- Gestivo Ruta, fase 3: fotos de los avisos y zonas de velocidad (29-dic-2026)
--
-- Contexto: un aviso («Aquí se confunden: siga por la derecha») se entiende
-- mejor con la foto del sitio, así que ruta_fotos admite también avisos. Y
-- «Calcular con el mapa» propone avisos donde los buses corren de más: la base
-- entrega los excesos ya sumados, porque son miles de filas al mes.
--
-- Va ANTES de publicar la aplicación: la guía lee la columna nueva.
-- Idempotente: se puede correr más de una vez. Corre entera de una sola vez.

-- ── 1. Fotos de los avisos ──────────────────────────────────────────────────

ALTER TABLE ruta_fotos ADD COLUMN IF NOT EXISTS aviso_id UUID REFERENCES ruta_avisos (id) ON DELETE CASCADE;
ALTER TABLE ruta_fotos DROP CONSTRAINT IF EXISTS ruta_fotos_un_destino;
ALTER TABLE ruta_fotos ADD CONSTRAINT ruta_fotos_un_destino CHECK (num_nonnulls(punto_id, salida_ruta, aviso_id) = 1);
CREATE INDEX IF NOT EXISTS idx_ruta_fotos_aviso ON ruta_fotos (aviso_id) WHERE aviso_id IS NOT NULL;

COMMENT ON TABLE ruta_fotos IS 'Gestivo Ruta: fotos de los puntos de marcación, del sitio de salida y de los avisos. Se reducen en el navegador (sin ubicación ni datos del archivo) y bajan a la tableta con la ruta.';

-- ── 2. Excesos de velocidad de una zona, sumados por sitio y día ────────────
-- Últimos p_dias con datos, en un rectángulo. Sitios de unos 11 m. Devuelve
-- JSON [[lon, lat, "AAAA-MM-DD", registros], …] para no toparse con el tope de
-- filas de la API. Sin bus ni conductor.

CREATE OR REPLACE FUNCTION ruta_excesos_velocidad(
  p_lon_min DOUBLE PRECISION, p_lat_min DOUBLE PRECISION,
  p_lon_max DOUBLE PRECISION, p_lat_max DOUBLE PRECISION,
  p_kph NUMERIC DEFAULT 60, p_dias INTEGER DEFAULT 30
) RETURNS JSON LANGUAGE sql STABLE AS $$
  SELECT coalesce(json_agg(json_build_array(s.lon, s.lat, s.fecha, s.n)), '[]'::json)
  FROM (
    SELECT round(v.longitud::numeric, 4) AS lon, round(v.latitud::numeric, 4) AS lat, v.fecha, count(*) AS n
    FROM velocidades v
    WHERE v.fecha > (SELECT max(fecha) FROM velocidades) - p_dias
      AND v.velocidad >= p_kph
      AND v.longitud BETWEEN p_lon_min AND p_lon_max
      AND v.latitud BETWEEN p_lat_min AND p_lat_max
    GROUP BY 1, 2, 3
  ) s
$$;

REVOKE ALL ON FUNCTION ruta_excesos_velocidad(DOUBLE PRECISION, DOUBLE PRECISION, DOUBLE PRECISION, DOUBLE PRECISION, NUMERIC, INTEGER) FROM anon, authenticated, public;
GRANT EXECUTE ON FUNCTION ruta_excesos_velocidad(DOUBLE PRECISION, DOUBLE PRECISION, DOUBLE PRECISION, DOUBLE PRECISION, NUMERIC, INTEGER) TO service_role;

NOTIFY pgrst, 'reload schema';

-- ── Comprobación ────────────────────────────────────────────────────────────
SELECT
  (SELECT count(*) FROM information_schema.columns WHERE table_name = 'ruta_fotos' AND column_name = 'aviso_id') AS columna_de_1,
  json_array_length(ruta_excesos_velocidad(-75.0, 10.8, -74.7, 11.1)) AS sitios_con_exceso;
