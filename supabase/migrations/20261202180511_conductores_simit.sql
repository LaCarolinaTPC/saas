-- conductores simit
--
-- Contexto (pedido de GH del 2-dic-2026): saber qué comparendos y deudas de
-- tránsito tienen los conductores activos, no solo los aspirantes. El SIMIT ya
-- se consultaba en Croma para Selección, pero atado al proceso de contratación.
-- Esta tabla guarda cada consulta hecha desde Conductores (el historial): la
-- ficha del conductor muestra la última y el reporte de Conductores › SIMIT
-- las exporta. Va aparte de verificaciones_externas para que no entre en el
-- gasto ni en el tope mensual de Croma de Selección (decisión de GH).
--
-- Idempotente. Concede los permisos a service_role (en esta instalación no se heredan).

CREATE TABLE IF NOT EXISTS conductores_simit (
  id                 UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  conductor_id       UUID REFERENCES conductores(id) ON DELETE SET NULL,
  cedula             TEXT NOT NULL,
  -- ok (sin deudas) · hallazgo (con comparendos o acuerdos) · pendiente (Croma sigue) · error
  estado             TEXT NOT NULL CHECK (estado IN ('ok', 'hallazgo', 'pendiente', 'error')),
  total              NUMERIC,
  total_comparendos  NUMERIC,
  total_acuerdos     NUMERIC,
  n_comparendos      INTEGER,
  n_acuerdos         INTEGER,
  n_cursos           INTEGER,
  -- Trabajo asíncrono de Croma mientras está pendiente (lo termina el cron cada 15 min).
  trabajo_id         TEXT,
  -- Respuesta completa de Croma.
  resultado          JSONB,
  error              TEXT,
  consultado_por     TEXT,
  created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  resuelto_at        TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS conductores_simit_cedula_idx ON conductores_simit (cedula, created_at DESC);
CREATE INDEX IF NOT EXISTS conductores_simit_pendientes_idx ON conductores_simit (created_at) WHERE estado = 'pendiente';

ALTER TABLE conductores_simit ENABLE ROW LEVEL SECURITY;

GRANT SELECT, INSERT, UPDATE ON conductores_simit TO service_role;

SELECT count(*) AS consultas_simit_conductores FROM conductores_simit;
