-- Gestivo Ruta, fase 8: préstamos de las tabletas (31-dic-2026)
--
-- Contexto: el coordinador de rutas registra a quién le entrega cada equipo,
-- para qué ruta y cuándo lo devuelve. Con wifi, la app abre con esa persona y
-- esa ruta. Si a las 6 p. m. sigue prestado, sale un correo al día (Selección ›
-- Notificaciones dice a quién).
--
-- Idempotente: se puede correr más de una vez. Corre entera de una sola vez.
-- Va después de 20261231201142 (ruta_tabletas).

CREATE TABLE IF NOT EXISTS ruta_prestamos (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tableta_id     UUID NOT NULL REFERENCES ruta_tabletas (id) ON DELETE CASCADE,
  persona_tipo   TEXT NOT NULL CHECK (persona_tipo IN ('aspirante', 'conductor')),
  -- Nulo si es conductor, o si borraron al candidato: el préstamo queda, porque dice quién tuvo el equipo.
  proceso_id     UUID REFERENCES procesos_contratacion (id) ON DELETE SET NULL,
  cedula         TEXT,
  nombre         TEXT NOT NULL,
  ruta           TEXT NOT NULL,
  entregado_por  TEXT,
  entregado_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  recibido_por   TEXT,
  recibido_at    TIMESTAMPTZ,
  estado_equipo  TEXT CHECK (estado_equipo IN ('bien', 'con_problema')),
  nota           TEXT,
  CONSTRAINT ruta_prestamos_recibido CHECK ((recibido_at IS NULL) = (estado_equipo IS NULL))
);
-- Un equipo no puede estar prestado dos veces.
CREATE UNIQUE INDEX IF NOT EXISTS uq_ruta_prestamos_abierto ON ruta_prestamos (tableta_id) WHERE recibido_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_ruta_prestamos_recibido ON ruta_prestamos (recibido_at DESC);
CREATE INDEX IF NOT EXISTS idx_ruta_prestamos_proceso ON ruta_prestamos (proceso_id);

COMMENT ON TABLE ruta_prestamos IS 'Gestivo Ruta: a quién se le entregó cada tableta y cuándo la devolvió. Sin recibido_at, la tiene esa persona.';

ALTER TABLE ruta_prestamos ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON ruta_prestamos FROM anon, authenticated, public;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE ruta_prestamos TO service_role;

-- ── Permiso del coordinador de rutas: ver los equipos, entregarlos y recibirlos ──
INSERT INTO rol_permisos (rol, permiso)
SELECT r.clave, p.permiso FROM roles r CROSS JOIN (VALUES ('tabletas.ver'), ('tabletas.prestar')) AS p (permiso)
WHERE r.clave = 'coordinador_rutas'
ON CONFLICT (rol, permiso) DO NOTHING;

-- ── Aviso por correo ──
INSERT INTO seleccion_ajustes (clave, grupo, nombre, orden, valor, valor_sugerido, unidad, origen, entrega)
VALUES
  ('notif_tabletas_activo', 'regla', 'Avisar las tabletas sin devolver', 295, 'true'::jsonb, 'true'::jsonb, 'si_no', 'Gestivo Ruta, 31-dic-2026', 4),
  ('notif_tabletas_correos', 'dato', 'Correos: tabletas sin devolver', 296, '[]'::jsonb, '[]'::jsonb, 'lista', 'Gestivo Ruta, 31-dic-2026', 4),
  ('notif_tabletas_copia', 'dato', 'Con copia a: tabletas sin devolver', 297, '[]'::jsonb, '[]'::jsonb, 'lista', 'Gestivo Ruta, 31-dic-2026', 4)
ON CONFLICT (clave) DO NOTHING;

NOTIFY pgrst, 'reload schema';

-- ── Comprobación ────────────────────────────────────────────────────────────
SELECT
  (SELECT count(*) FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'ruta_prestamos')                      AS tabla_de_1,
  (SELECT count(*) FROM seleccion_ajustes WHERE clave LIKE 'notif\_tabletas\_%')                                                        AS ajustes_de_3,
  (SELECT count(*) FROM rol_permisos WHERE rol = 'coordinador_rutas' AND permiso IN ('tabletas.ver', 'tabletas.prestar'))               AS permisos_de_2;
