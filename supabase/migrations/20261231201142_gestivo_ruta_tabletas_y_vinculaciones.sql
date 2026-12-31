-- Gestivo Ruta, fase 8: tabletas y celulares que bajan las rutas (31-dic-2026)
--
-- Contexto: cada equipo se vincula con un código de 6 dígitos que muestra la
-- app y alguien escribe en Gestivo › Tabletas, igual que los televisores
-- (20261026140836). Con su clave baja las rutas publicadas. Desautorizarlo le
-- quita la clave: la app borra las rutas que bajó.
--
-- Idempotente: se puede correr más de una vez. Corre entera de una sola vez.
-- Va después de 20261229232009 (ruta_publicaciones).

CREATE TABLE IF NOT EXISTS ruta_tabletas (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  -- El que va pegado en el equipo.
  numero           INTEGER NOT NULL CHECK (numero BETWEEN 1 AND 999),
  nombre           TEXT NOT NULL CHECK (length(btrim(nombre)) BETWEEN 1 AND 80),
  situacion        TEXT NOT NULL DEFAULT 'activa' CHECK (situacion IN ('activa', 'con_sistemas', 'desautorizada')),
  -- Nulas hasta que el equipo recoge su clave. Solo se guarda el SHA-256.
  key_prefix       TEXT,
  key_hash         TEXT UNIQUE,
  vinculado_at     TIMESTAMPTZ,
  last_seen_at     TIMESTAMPTZ,
  -- Lo que el equipo contó al terminar su última actualización.
  actualizado_at   TIMESTAMPTZ,
  app_version      TEXT,
  bateria          INTEGER CHECK (bateria BETWEEN 0 AND 100),
  -- [{"ruta": "A - 16 MIRAMAR", "version": 7}]
  rutas            JSONB NOT NULL DEFAULT '[]'::jsonb,
  -- Archivos que no le bajaron.
  faltan           INTEGER NOT NULL DEFAULT 0,
  created_by_email TEXT,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  desautorizada_at TIMESTAMPTZ,
  CONSTRAINT ruta_tabletas_clave_completa CHECK ((key_hash IS NULL) = (key_prefix IS NULL))
);
-- Al desautorizar un equipo, su número queda libre.
CREATE UNIQUE INDEX IF NOT EXISTS uq_ruta_tabletas_numero ON ruta_tabletas (numero) WHERE situacion <> 'desautorizada';

COMMENT ON TABLE ruta_tabletas IS 'Gestivo Ruta: tabletas y celulares autorizados para bajar las rutas publicadas.';

CREATE TABLE IF NOT EXISTS ruta_vinculaciones (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  codigo      TEXT NOT NULL CHECK (codigo ~ '^[0-9]{6}$'),
  -- SHA-256 del secreto que solo conoce la app mientras espera.
  token_hash  TEXT NOT NULL UNIQUE,
  tableta_id  UUID REFERENCES ruta_tabletas (id) ON DELETE CASCADE,
  estado      TEXT NOT NULL DEFAULT 'pendiente' CHECK (estado IN ('pendiente', 'completada')),
  expira_at   TIMESTAMPTZ NOT NULL,
  ip          TEXT,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT ruta_vinculaciones_completa CHECK (estado = 'pendiente' OR tableta_id IS NOT NULL)
);
-- Dos equipos no pueden mostrar el mismo código a la vez.
CREATE UNIQUE INDEX IF NOT EXISTS uq_ruta_vinculaciones_codigo ON ruta_vinculaciones (codigo) WHERE estado = 'pendiente';
CREATE INDEX IF NOT EXISTS idx_ruta_vinculaciones_expira ON ruta_vinculaciones (expira_at);

COMMENT ON TABLE ruta_vinculaciones IS 'Gestivo Ruta: códigos de 6 dígitos para vincular un equipo. Valen 10 minutos y se borran al entregar la clave o al vencer.';

ALTER TABLE ruta_tabletas ENABLE ROW LEVEL SECURITY;
ALTER TABLE ruta_vinculaciones ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON ruta_tabletas, ruta_vinculaciones FROM anon, authenticated, public;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE ruta_tabletas, ruta_vinculaciones TO service_role;

NOTIFY pgrst, 'reload schema';

-- ── Comprobación ────────────────────────────────────────────────────────────
SELECT count(*) AS tablas_de_2 FROM information_schema.tables
WHERE table_schema = 'public' AND table_name IN ('ruta_tabletas', 'ruta_vinculaciones');
