-- Gestivo Ruta: avisos propios con voz (28-dic-2026)
--
-- Contexto: en el menú «Guía de rutas» una persona pone avisos en la ruta
-- («Cuidado, arroyo», «Aquí se pega a la derecha») y escoge cómo suenan en la
-- tableta: la voz lee el texto, lee otro texto, suena una GRABACIÓN de una
-- persona (hecha con el micrófono o subida como archivo) o no suena.
-- Se adelantó de la fase 3 por pedido del 28-dic. Diseño en
-- docs/gestivo-ruta-diseno.md (sección 6).
--
--   ruta_avisos         el aviso: texto, tipo, voz y dónde queda
--   ruta_avisos_anclas  en qué ruta suena y en qué parte del trazado
--   bucket ruta-audios  las grabaciones (privado)
--
-- ruta_avisos trae ya las columnas de los avisos automáticos de la fase 3
-- (origen, fuente, critico…) para no alterar la tabla después; hoy solo se
-- crean avisos con origen 'manual'. Las fotos de los avisos (aviso_id en
-- ruta_fotos) siguen para la fase 3.
--
-- Idempotente: se puede correr más de una vez. Corre entera de una sola vez.

-- ── 1. Avisos ───────────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS ruta_avisos (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  origen            TEXT NOT NULL DEFAULT 'manual' CHECK (origen IN ('manual', 'auto')),
  -- Solo en los automáticos (fase 3): de dónde salió y su identificador allá.
  fuente            TEXT,
  fuente_ref        TEXT,
  critico           BOOLEAN NOT NULL DEFAULT false,
  -- Arroyos: suena solo si al salir se respondió que llueve.
  solo_con_lluvia   BOOLEAN NOT NULL DEFAULT false,
  tipo              TEXT NOT NULL CHECK (tipo IN ('peligro', 'advertencia', 'recomendacion')),
  icono             TEXT NOT NULL DEFAULT 'otro',
  -- Lo que se lee en la pantalla de la tableta.
  texto             TEXT NOT NULL CHECK (char_length(texto) BETWEEN 1 AND 35),
  -- igual: la voz lee `texto`; otro: lee `voz_texto`; grabada: suena
  -- `voz_audio`; ninguna: no suena.
  voz_modo          TEXT NOT NULL DEFAULT 'igual' CHECK (voz_modo IN ('igual', 'otro', 'grabada', 'ninguna')),
  voz_texto         TEXT CHECK (voz_texto IS NULL OR char_length(voz_texto) <= 160),
  -- Archivo en el bucket privado ruta-audios (hasta 15 segundos).
  voz_audio         TEXT,
  voz_audio_sha256  TEXT,
  voz_audio_seg     NUMERIC(4, 1),
  -- Solo en tramos: vuelve a sonar cada tantos metros mientras siga dentro.
  repetir_cada_m    INTEGER CHECK (repetir_cada_m IS NULL OR repetir_cada_m BETWEEN 100 AND 5000),
  -- Punto, o tramo si trae fin.
  lat               DOUBLE PRECISION NOT NULL,
  lon               DOUBLE PRECISION NOT NULL,
  lat_fin           DOUBLE PRECISION,
  lon_fin           DOUBLE PRECISION,
  metros_antes      INTEGER NOT NULL DEFAULT 150 CHECK (metros_antes BETWEEN 30 AND 1000),
  limite_kph        INTEGER,
  horario           JSONB,
  estado            TEXT NOT NULL DEFAULT 'publicado' CHECK (estado IN ('borrador', 'publicado', 'apagado')),
  created_by        TEXT,
  updated_by        TEXT,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT ruta_avisos_voz_otro CHECK (voz_modo <> 'otro' OR char_length(trim(coalesce(voz_texto, ''))) > 0),
  CONSTRAINT ruta_avisos_voz_grabada CHECK (voz_modo <> 'grabada' OR voz_audio IS NOT NULL)
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_ruta_avisos_fuente ON ruta_avisos (fuente, fuente_ref) WHERE fuente_ref IS NOT NULL;

ALTER TABLE ruta_avisos ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON ruta_avisos FROM anon, public;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE ruta_avisos TO service_role;

COMMENT ON TABLE ruta_avisos IS 'Gestivo Ruta: avisos de la ruta (propios y, desde la fase 3, automáticos). Se editan en el menú «Guía de rutas», pestaña Avisos.';
COMMENT ON COLUMN ruta_avisos.voz_modo IS 'Cómo suena en la tableta: igual (lee texto), otro (lee voz_texto), grabada (suena voz_audio) o ninguna.';
COMMENT ON COLUMN ruta_avisos.voz_audio IS 'Archivo en el bucket privado ruta-audios: grabación de hasta 15 segundos hecha con el micrófono o subida.';

-- ── 2. Anclas: en qué ruta suena y en qué parte ─────────────────────────────
-- «Ambos sentidos» (la ruta pasa dos veces por el sitio) son dos filas.

CREATE TABLE IF NOT EXISTS ruta_avisos_anclas (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  aviso_id      UUID NOT NULL REFERENCES ruta_avisos (id) ON DELETE CASCADE,
  ruta          TEXT NOT NULL,
  -- Metros sobre el trazado; con avance_fin_m es un tramo.
  avance_m      NUMERIC NOT NULL CHECK (avance_m >= 0),
  avance_fin_m  NUMERIC,
  -- Con qué trazado (operativo_rutas_kml.id) se ancló.
  kml_id        BIGINT,
  -- Quedó lejos de un trazado nuevo: no se publica solo.
  por_revisar   BOOLEAN NOT NULL DEFAULT false,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT ruta_avisos_anclas_tramo CHECK (avance_fin_m IS NULL OR avance_fin_m > avance_m)
);
CREATE INDEX IF NOT EXISTS idx_ruta_avisos_anclas_ruta ON ruta_avisos_anclas (ruta, avance_m);
CREATE INDEX IF NOT EXISTS idx_ruta_avisos_anclas_aviso ON ruta_avisos_anclas (aviso_id);

ALTER TABLE ruta_avisos_anclas ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON ruta_avisos_anclas FROM anon, public;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE ruta_avisos_anclas TO service_role;

COMMENT ON TABLE ruta_avisos_anclas IS 'Gestivo Ruta: en qué ruta suena cada aviso y a cuántos metros del inicio del trazado.';

-- ── 3. Bucket de las grabaciones ────────────────────────────────────────────
-- Privado. Grabaciones de hasta 15 segundos (unos 45 KB); tope de 512 KB.

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('ruta-audios', 'ruta-audios', false, 524288, ARRAY['audio/webm', 'audio/ogg', 'audio/mp4', 'audio/mpeg'])
ON CONFLICT (id) DO UPDATE
  SET file_size_limit    = EXCLUDED.file_size_limit,
      allowed_mime_types = EXCLUDED.allowed_mime_types;

-- ── Comprobación ────────────────────────────────────────────────────────────
SELECT
  (SELECT count(*) FROM information_schema.tables
    WHERE table_name IN ('ruta_avisos', 'ruta_avisos_anclas'))      AS tablas_de_2,
  (SELECT count(*) FROM storage.buckets WHERE id = 'ruta-audios')   AS buckets_de_1;
