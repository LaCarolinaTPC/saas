-- Gestivo Ruta, fase 4: publicaciones de cada ruta (29-dic-2026)
--
-- Contexto: publicar congela la guía de una ruta en un archivo, que es lo que
-- baja la tableta. Lo que se siga corrigiendo en Gestivo no la cambia hasta
-- publicar de nuevo. El archivo, sus fotos y sus voces quedan en el bucket
-- privado ruta-paquetes (creado en 20261228162150).
--
-- Idempotente: se puede correr más de una vez. Corre entera de una sola vez.

CREATE TABLE IF NOT EXISTS ruta_publicaciones (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  -- Nombre exacto de GEMA, como en operativo_rutas_kml.
  ruta           TEXT NOT NULL,
  -- Sube de a uno en cada ruta.
  version        INTEGER NOT NULL CHECK (version > 0),
  kml_id         BIGINT NOT NULL,
  -- Mapa base con el que se comprobó que la ruta cabe.
  base_version   INTEGER NOT NULL REFERENCES ruta_base (version),
  archivo        TEXT NOT NULL,
  sha256         TEXT NOT NULL,
  tamano         INTEGER NOT NULL,
  -- Resumen del contenido: dice si la guía cambió después de publicar.
  huella         TEXT NOT NULL,
  vigente        BOOLEAN NOT NULL DEFAULT false,
  publicado_por  TEXT,
  publicado_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (ruta, version)
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_ruta_publicaciones_vigente ON ruta_publicaciones (ruta) WHERE vigente;

ALTER TABLE ruta_publicaciones ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON ruta_publicaciones FROM anon, authenticated, public;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE ruta_publicaciones TO service_role;

COMMENT ON TABLE ruta_publicaciones IS 'Gestivo Ruta: lo que baja la tableta de cada ruta. Una sola versión vigente por ruta.';

-- Guarda la versión nueva y apaga la anterior, en un solo paso. Si otra
-- persona publicó esa versión al mismo tiempo, falla por la llave única.
CREATE OR REPLACE FUNCTION ruta_publicar(
  p_ruta TEXT, p_version INTEGER, p_kml_id BIGINT, p_base_version INTEGER,
  p_archivo TEXT, p_sha256 TEXT, p_tamano INTEGER, p_huella TEXT, p_email TEXT
) RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  UPDATE ruta_publicaciones SET vigente = false WHERE ruta = p_ruta AND vigente;
  INSERT INTO ruta_publicaciones (ruta, version, kml_id, base_version, archivo, sha256, tamano, huella, vigente, publicado_por)
  VALUES (p_ruta, p_version, p_kml_id, p_base_version, p_archivo, p_sha256, p_tamano, p_huella, true, p_email);
END $$;

REVOKE ALL ON FUNCTION ruta_publicar(TEXT, INTEGER, BIGINT, INTEGER, TEXT, TEXT, INTEGER, TEXT, TEXT) FROM anon, authenticated, public;
GRANT EXECUTE ON FUNCTION ruta_publicar(TEXT, INTEGER, BIGINT, INTEGER, TEXT, TEXT, INTEGER, TEXT, TEXT) TO service_role;

NOTIFY pgrst, 'reload schema';

-- ── Comprobación ────────────────────────────────────────────────────────────
SELECT
  (SELECT count(*) FROM information_schema.tables WHERE table_name = 'ruta_publicaciones') AS tabla_de_1,
  (SELECT count(*) FROM pg_proc WHERE proname = 'ruta_publicar')                            AS funcion_de_1;
