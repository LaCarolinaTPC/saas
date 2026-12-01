-- operativo novedades de la operacion con detalles por hora
--
-- Contexto: Operativo necesita anotar lo que afecta el servicio cada día con
-- una novedad principal de una lista fija (cierre de vías, congestión
-- vehicular, condiciones climáticas adversas, emergencias naturales, eventos
-- especiales, restricciones de movilidad, disponibilidad de flota,
-- disponibilidad de personal, fallas tecnológicas y operativas) y detalles
-- adicionales, cada uno con su hora (por ejemplo: 6:40 a. m. se cierra la vía;
-- 8:15 a. m. se reabre). Hasta ahora no había dónde registrarlo en Gestivo.
-- Pantalla: Operativo › Novedades (permiso del módulo Operativo).
--
-- Una novedad no se borra: se anula, con el motivo y quién lo hizo.
-- Instancia autoalojada: se corre entera en el SQL Editor; idempotente. Las
-- tablas nuevas no heredan privilegios: el GRANT a service_role va aquí.

CREATE TABLE IF NOT EXISTS operativo_novedades (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  fecha             DATE NOT NULL,
  categoria         TEXT NOT NULL,
  lugar             TEXT,
  rutas             TEXT,
  creado_por        UUID,
  creado_por_email  TEXT,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  actualizado_por_email TEXT,
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  anulada_at        TIMESTAMPTZ,
  anulada_por_email TEXT,
  anulada_motivo    TEXT
);

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'operativo_novedades_categoria_chk') THEN
    ALTER TABLE operativo_novedades ADD CONSTRAINT operativo_novedades_categoria_chk CHECK (categoria IN (
      'cierre_vias', 'congestion', 'clima', 'emergencia_natural', 'evento_especial',
      'restriccion_movilidad', 'flota', 'personal', 'fallas'));
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_operativo_novedades_fecha ON operativo_novedades (fecha DESC, categoria);

CREATE TABLE IF NOT EXISTS operativo_novedades_detalles (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  novedad_id        UUID NOT NULL REFERENCES operativo_novedades(id) ON DELETE CASCADE,
  hora              TIME NOT NULL,
  detalle           TEXT NOT NULL CHECK (length(btrim(detalle)) > 0 AND length(detalle) <= 1000),
  creado_por        UUID,
  creado_por_email  TEXT,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_operativo_novedades_detalles ON operativo_novedades_detalles (novedad_id, hora);

ALTER TABLE operativo_novedades ENABLE ROW LEVEL SECURITY;
ALTER TABLE operativo_novedades_detalles ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON operativo_novedades, operativo_novedades_detalles FROM anon, public;
GRANT SELECT, INSERT, UPDATE ON TABLE operativo_novedades TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE operativo_novedades_detalles TO service_role;

COMMENT ON TABLE operativo_novedades IS
  'Novedades de la operación (Operativo › Novedades): novedad principal del día, lugar y rutas afectadas. Se anulan, no se borran.';
COMMENT ON TABLE operativo_novedades_detalles IS
  'Detalles adicionales de cada novedad, cada uno con la hora en que pasó.';
