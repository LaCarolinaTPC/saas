-- Gestivo Ruta, fase 3: mapa base y red de calles de la zona (29-dic-2026)
--
-- Contexto: la tableta trabaja sin internet. El mapa de Barranquilla y la red
-- de calles (para volver a la ruta) son los mismos para todas las rutas, pesan
-- más que una guía y cambian poco: van aparte, por versiones. Los sube
-- scripts/ruta/preparar-base.mts al bucket privado ruta-paquetes.
--
-- Idempotente: se puede correr más de una vez. Corre entera de una sola vez.

CREATE TABLE IF NOT EXISTS ruta_base (
  version        INTEGER PRIMARY KEY,
  -- Archivos en el bucket privado ruta-paquetes.
  mapa_archivo   TEXT NOT NULL,
  mapa_sha256    TEXT NOT NULL,
  mapa_tamano    INTEGER NOT NULL,
  red_archivo    TEXT NOT NULL,
  red_sha256     TEXT NOT NULL,
  red_tamano     INTEGER NOT NULL,
  -- Rectángulo que cubre: [oeste, sur, este, norte].
  zona           JSONB NOT NULL,
  -- De cuándo son los datos de OpenStreetMap.
  osm_at         TIMESTAMPTZ NOT NULL,
  vigente        BOOLEAN NOT NULL DEFAULT false,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_ruta_base_vigente ON ruta_base (vigente) WHERE vigente;

ALTER TABLE ruta_base ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON ruta_base FROM anon, authenticated, public;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE ruta_base TO service_role;

COMMENT ON TABLE ruta_base IS 'Gestivo Ruta: versiones del mapa sin internet y de la red de calles que baja la tableta. Una sola vigente.';

-- Deja vigente una versión y apaga la anterior, en un solo paso.
CREATE OR REPLACE FUNCTION ruta_base_activar(p_version INTEGER) RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM ruta_base WHERE version = p_version) THEN
    RAISE EXCEPTION 'No existe la versión % del mapa base', p_version;
  END IF;
  UPDATE ruta_base SET vigente = false WHERE vigente AND version <> p_version;
  UPDATE ruta_base SET vigente = true WHERE version = p_version;
END $$;

REVOKE ALL ON FUNCTION ruta_base_activar(INTEGER) FROM anon, authenticated, public;
GRANT EXECUTE ON FUNCTION ruta_base_activar(INTEGER) TO service_role;

NOTIFY pgrst, 'reload schema';

-- ── Comprobación ────────────────────────────────────────────────────────────
SELECT count(*) AS tabla_de_1 FROM information_schema.tables WHERE table_name = 'ruta_base';
