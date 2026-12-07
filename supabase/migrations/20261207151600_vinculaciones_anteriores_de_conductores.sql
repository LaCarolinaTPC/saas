-- vinculaciones anteriores de conductores
--
-- Contexto (7-dic-2026, soporte): un conductor que se había retirado en 2024
-- volvió a entrar el 5-dic-2026 y el Plan Padrino lo registró como ingreso
-- «nuevo» en vez de «reintegro». GEMA reescribe la fila de `conductores` en
-- cada sincronización: al reactivarlo dejó `estado = ACTIVO`, la fecha de
-- ingreso nueva y `fecha_retiro` vacía, así que de la vinculación anterior no
-- quedó nada (y `fecha_reingreso` solo la escribe Gestivo al contratar, que
-- aquí ocurrió después).
--
-- Esta tabla guarda cada retiro que GEMA ha reportado (una fila por cédula y
-- fecha de retiro). La sincronización la alimenta en cada corrida y nunca
-- borra; el Plan Padrino la consulta para saber si un referido es reintegro.
--
-- Se aplica a mano en el SQL Editor, entera y de una sola vez. Es idempotente.

CREATE TABLE IF NOT EXISTS conductores_vinculaciones_anteriores (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  cedula         text NOT NULL,
  fecha_ingreso  date,
  fecha_retiro   date NOT NULL,
  tipo_conductor text,
  -- 'gema' (sincronización), 'inicial' (carga de esta migración) o 'manual'.
  origen         text NOT NULL DEFAULT 'gema',
  registrado_at  timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_conductores_vinc_ant_unico
  ON conductores_vinculaciones_anteriores (cedula, fecha_retiro);

COMMENT ON TABLE conductores_vinculaciones_anteriores IS
  'Retiros de conductores que GEMA ha reportado, uno por cédula y fecha de retiro. La sincronización los agrega y nunca los borra: GEMA pisa la fila de conductores cuando la persona reingresa.';

ALTER TABLE conductores_vinculaciones_anteriores ENABLE ROW LEVEL SECURITY;
GRANT ALL ON conductores_vinculaciones_anteriores TO service_role;

-- Carga inicial: los retiros que `conductores` todavía conserva.
INSERT INTO conductores_vinculaciones_anteriores (cedula, fecha_ingreso, fecha_retiro, tipo_conductor, origen)
SELECT cedula, fecha_ingreso, fecha_retiro, tipo_conductor, 'inicial'
FROM conductores
WHERE fecha_retiro IS NOT NULL AND cedula IS NOT NULL
ON CONFLICT (cedula, fecha_retiro) DO NOTHING;

NOTIFY pgrst, 'reload schema';
