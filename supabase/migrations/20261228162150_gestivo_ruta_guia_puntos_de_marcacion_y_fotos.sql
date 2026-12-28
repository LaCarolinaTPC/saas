-- Gestivo Ruta, fase 1: guía de la ruta, puntos de marcación y fotos (28-dic-2026)
--
-- Contexto: Gestivo Ruta es la tableta con la que un aspirante o un conductor
-- aprende una ruta (docs/plan-app-conductor.md y docs/gestivo-ruta-diseno.md).
-- Esta es la primera migración: lo que se edita en el menú «Guía de rutas».
--
--   ruta_guias             una fila por ruta: lo que se edita de la guía
--   ruta_puntos_marcacion  dónde se marca la cartulina (los relojes)
--   ruta_fotos             fotos de los relojes y de la salida
--   ruta_marcacion_gema()  minutos programados de cada reloj por hora de salida
--   buckets ruta-fotos y ruta-paquetes (privados)
--
-- La ruta se identifica por su NOMBRE exacto de GEMA, igual que
-- operativo_rutas_kml («A - 16 MIRAMAR» y «A -- 16 MIRAMAR» son distintas).
--
-- Idempotente: se puede correr más de una vez. Corre entera de una sola vez.

-- ── 1. Guía de la ruta ──────────────────────────────────────────────────────
-- Trae ya las columnas de las fases siguientes (giros, límites, dificultad…)
-- para no alterar la tabla en cada fase; en la fase 1 solo se usan kml_id,
-- salida_texto, tiempo_aviso y tiempo_margen_min.

CREATE TABLE IF NOT EXISTS ruta_guias (
  ruta               TEXT PRIMARY KEY,
  -- Versión del trazado (operativo_rutas_kml.id) con la que se calculó.
  kml_id             BIGINT,
  fin_ida_m          NUMERIC,
  giros              JSONB NOT NULL DEFAULT '[]'::jsonb,
  limites            JSONB NOT NULL DEFAULT '[]'::jsonb,
  tiempo_aviso       TEXT NOT NULL DEFAULT 'tarde_y_adelanto'
                     CHECK (tiempo_aviso IN ('tarde_y_adelanto', 'solo_tarde', 'apagado')),
  tiempo_margen_min  INTEGER NOT NULL DEFAULT 2 CHECK (tiempo_margen_min BETWEEN 1 AND 15),
  sol_aviso          BOOLEAN NOT NULL DEFAULT true,
  dificultad         JSONB,
  pasos_diferencias  JSONB,
  salida_texto       TEXT,
  estado             TEXT NOT NULL DEFAULT 'borrador'
                     CHECK (estado IN ('borrador', 'revisada', 'publicada', 'por_revisar')),
  revisada_por       TEXT,
  revisada_at        TIMESTAMPTZ,
  updated_by         TEXT,
  created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at         TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE ruta_guias ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON ruta_guias FROM anon, public;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE ruta_guias TO service_role;

COMMENT ON TABLE ruta_guias IS 'Gestivo Ruta: guía de aprendizaje de cada ruta (una fila por nombre de ruta de GEMA). Se edita en el menú «Guía de rutas».';
COMMENT ON COLUMN ruta_guias.salida_texto IS 'Dónde arranca la práctica y cómo reconocer el sitio. Sus fotos van en ruta_fotos.salida_ruta.';
COMMENT ON COLUMN ruta_guias.tiempo_aviso IS 'Aviso de tiempo entre relojes: tarde_y_adelanto, solo_tarde o apagado.';

-- ── 2. Puntos de marcación ──────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS ruta_puntos_marcacion (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  ruta            TEXT NOT NULL,
  -- Llave del punto en la planilla de GEMA (cumplimientos.abreviatura):
  -- distingue dos pasadas por el mismo sitio (VLL-S y VLL-B).
  abreviatura     TEXT NOT NULL,
  nombre          TEXT NOT NULL,
  orden           INTEGER NOT NULL,
  lat             DOUBLE PRECISION NOT NULL,
  lon             DOUBLE PRECISION NOT NULL,
  radio_m         INTEGER NOT NULL DEFAULT 40 CHECK (radio_m BETWEEN 15 AND 150),
  -- Metros sobre el trazado, respetando el orden de la planilla.
  avance_m        NUMERIC NOT NULL,
  -- De dónde salió la ubicación: geocerca (puntos_virtuales), final (sin
  -- geocerca: fin del trazado), interpolado (sin geocerca: por minutos) o
  -- manual (una persona lo movió).
  origen          TEXT NOT NULL DEFAULT 'geocerca'
                  CHECK (origen IN ('geocerca', 'final', 'interpolado', 'manual')),
  confirmado      BOOLEAN NOT NULL DEFAULT false,
  confirmado_por  TEXT,
  confirmado_at   TIMESTAMPTZ,
  updated_by      TEXT,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (ruta, abreviatura)
);
CREATE INDEX IF NOT EXISTS idx_ruta_puntos_marcacion_ruta ON ruta_puntos_marcacion (ruta, orden);

ALTER TABLE ruta_puntos_marcacion ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON ruta_puntos_marcacion FROM anon, public;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE ruta_puntos_marcacion TO service_role;

COMMENT ON TABLE ruta_puntos_marcacion IS 'Gestivo Ruta: puntos donde se marca la cartulina en cada ruta. Se proponen desde GEMA (cumplimientos + geocercas de puntos_virtuales) y Operativo los confirma o los mueve.';

-- ── 3. Fotos de los relojes y de la salida ──────────────────────────────────
-- En la fase 3 se agrega aviso_id (cuando exista ruta_avisos) y el CHECK pasa
-- a «exactamente una de las tres».

CREATE TABLE IF NOT EXISTS ruta_fotos (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  punto_id     UUID REFERENCES ruta_puntos_marcacion (id) ON DELETE CASCADE,
  -- Foto del sitio de salida de esa ruta (nombre de GEMA).
  salida_ruta  TEXT,
  orden        INTEGER NOT NULL DEFAULT 1,
  -- Ruta del archivo en el bucket privado ruta-fotos.
  archivo      TEXT NOT NULL,
  sha256       TEXT NOT NULL,
  tamano       INTEGER NOT NULL,
  ancho        INTEGER,
  alto         INTEGER,
  tomada_at    TIMESTAMPTZ,
  estado       TEXT NOT NULL DEFAULT 'activa' CHECK (estado IN ('activa', 'apagada')),
  created_by   TEXT,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT ruta_fotos_un_destino CHECK (num_nonnulls(punto_id, salida_ruta) = 1)
);
CREATE INDEX IF NOT EXISTS idx_ruta_fotos_punto ON ruta_fotos (punto_id) WHERE punto_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_ruta_fotos_salida ON ruta_fotos (salida_ruta) WHERE salida_ruta IS NOT NULL;

ALTER TABLE ruta_fotos ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON ruta_fotos FROM anon, public;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE ruta_fotos TO service_role;

COMMENT ON TABLE ruta_fotos IS 'Gestivo Ruta: fotos de los puntos de marcación y del sitio de salida. Se reducen en el navegador (sin ubicación ni datos del archivo) y bajan a la tableta con la ruta.';

-- ── 4. Minutos programados de cada reloj, por hora de salida ────────────────
-- hora_cumplimiento es la hora PROGRAMADA del reloj (la de la cartulina);
-- hora_llegada es la real. Aquí se cuenta cuántos viajes tuvieron cada minuto
-- programado, por hora de despacho; la aplicación escoge el más común.
-- Una sola consulta agrupada: son miles de filas por ruta al mes.

CREATE OR REPLACE FUNCTION ruta_marcacion_gema(p_ruta TEXT, p_desde DATE)
RETURNS TABLE (
  abreviatura   TEXT,
  punto_control TEXT,
  hora          INTEGER,
  minutos       INTEGER,
  viajes        BIGINT
) LANGUAGE sql STABLE AS $$
  SELECT c.abreviatura, min(c.punto_control) AS punto_control, c.hora, c.minutos, count(*) AS viajes
  FROM (
    SELECT trim(cu.abreviatura) AS abreviatura,
           trim(cu.punto_control) AS punto_control,
           split_part(cu.hora_despacho, ':', 1)::int AS hora,
           ((split_part(cu.hora_cumplimiento, ':', 1)::int * 60 + split_part(cu.hora_cumplimiento, ':', 2)::int)
            - (split_part(cu.hora_despacho, ':', 1)::int * 60 + split_part(cu.hora_despacho, ':', 2)::int)
            + 1440) % 1440 AS minutos
    FROM cumplimientos cu
    WHERE cu.ruta = p_ruta
      AND cu.fecha_viaje >= p_desde
      AND cu.hora_despacho ~ '^\d{1,2}:\d{2}'
      AND cu.hora_cumplimiento ~ '^\d{1,2}:\d{2}'
      AND trim(coalesce(cu.abreviatura, '')) <> ''
  ) c
  GROUP BY c.abreviatura, c.hora, c.minutos
$$;

REVOKE ALL ON FUNCTION ruta_marcacion_gema(TEXT, DATE) FROM anon, public;
GRANT EXECUTE ON FUNCTION ruta_marcacion_gema(TEXT, DATE) TO service_role;

CREATE INDEX IF NOT EXISTS idx_cumplimientos_ruta_fecha ON cumplimientos (ruta, fecha_viaje);

-- ── 5. Buckets ──────────────────────────────────────────────────────────────
-- Privados. ruta-fotos: fotos ya reducidas (unos 150 KB), tope de 1 MB.
-- ruta-paquetes: lo que baja la tableta (se usa desde la fase 2).

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('ruta-fotos', 'ruta-fotos', false, 1048576, ARRAY['image/webp', 'image/jpeg'])
ON CONFLICT (id) DO UPDATE
  SET file_size_limit    = EXCLUDED.file_size_limit,
      allowed_mime_types = EXCLUDED.allowed_mime_types;

INSERT INTO storage.buckets (id, name, public, file_size_limit)
VALUES ('ruta-paquetes', 'ruta-paquetes', false, 52428800)
ON CONFLICT (id) DO UPDATE SET file_size_limit = EXCLUDED.file_size_limit;

-- ── Comprobación ────────────────────────────────────────────────────────────
SELECT
  (SELECT count(*) FROM information_schema.tables
    WHERE table_name IN ('ruta_guias', 'ruta_puntos_marcacion', 'ruta_fotos'))          AS tablas_de_3,
  (SELECT count(*) FROM storage.buckets WHERE id IN ('ruta-fotos', 'ruta-paquetes'))     AS buckets_de_2,
  (SELECT count(*) FROM ruta_marcacion_gema('A -- 16 MIRAMAR', (now() - interval '30 days')::date)) AS filas_a16;
