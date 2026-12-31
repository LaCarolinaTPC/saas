-- Gestivo Ruta, fase 8: prácticas de los aspirantes (31-dic-2026)
--
-- Contexto: la tableta guarda cada práctica (en la calle o estudiando) y la
-- sube al volver al wifi. El coordinador la ve en Reconocimiento y en la ficha
-- del candidato; registrar la ruta como aprendida sigue siendo decisión suya.
-- El recorrido, una lectura por segundo, va comprimido en el bucket privado
-- ruta-recorridos.
--
-- Idempotente: se puede correr más de una vez. Corre entera de una sola vez.
-- Va después de 20261231201142 (ruta_tabletas).

CREATE TABLE IF NOT EXISTS ruta_practicas (
  -- Lo pone la tableta: subirla dos veces no la duplica.
  id                 UUID PRIMARY KEY,
  tableta_id         UUID REFERENCES ruta_tabletas (id) ON DELETE SET NULL,
  proceso_id         UUID NOT NULL REFERENCES procesos_contratacion (id) ON DELETE CASCADE,
  ruta               TEXT NOT NULL,
  version            INTEGER NOT NULL,
  modo               TEXT NOT NULL CHECK (modo IN ('calle', 'estudio')),
  inicio             TIMESTAMPTZ NOT NULL,
  fin                TIMESTAMPTZ NOT NULL,
  -- Cuánto de la ruta alcanzó; en estudio, cuánto repasó.
  porcentaje         INTEGER NOT NULL CHECK (porcentaje BETWEEN 0 AND 100),
  termino            BOOLEAN NOT NULL DEFAULT false,
  distancia_m        INTEGER,
  hora_despacho      TEXT CHECK (hora_despacho ~ '^[0-2][0-9]:[0-5][0-9]$'),
  llovia             BOOLEAN,
  -- [{orden, nombre, hora, programado, diferencia, saltado}]
  puntos             JSONB NOT NULL DEFAULT '[]'::jsonb,
  -- [{desde, hasta, ganadoMin}]: positivo, perdió tiempo.
  tramos             JSONB NOT NULL DEFAULT '[]'::jsonb,
  -- [{avanceM, lat, lon, hora, vuelveM}]
  salidas            JSONB NOT NULL DEFAULT '[]'::jsonb,
  -- Nulo en estudio.
  recorrido_archivo  TEXT,
  recorrido_tamano   INTEGER,
  app_version        TEXT,
  recibido_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_ruta_practicas_proceso ON ruta_practicas (proceso_id, inicio DESC);

COMMENT ON TABLE ruta_practicas IS 'Gestivo Ruta: cada práctica de un aspirante con la tableta. El recorrido completo está en el bucket ruta-recorridos.';

ALTER TABLE ruta_practicas ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON ruta_practicas FROM anon, authenticated, public;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE ruta_practicas TO service_role;

INSERT INTO storage.buckets (id, name, public, file_size_limit)
VALUES ('ruta-recorridos', 'ruta-recorridos', false, 2097152)
ON CONFLICT (id) DO UPDATE SET public = false, file_size_limit = EXCLUDED.file_size_limit;

NOTIFY pgrst, 'reload schema';

-- ── Comprobación ────────────────────────────────────────────────────────────
SELECT
  (SELECT count(*) FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'ruta_practicas') AS tabla_de_1,
  (SELECT count(*) FROM storage.buckets WHERE id = 'ruta-recorridos')                                             AS bucket_de_1;
