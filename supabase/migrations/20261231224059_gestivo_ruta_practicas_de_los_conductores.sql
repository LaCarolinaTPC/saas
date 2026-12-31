-- Gestivo Ruta, fase 8: prácticas de los conductores contratados (31-dic-2026)
--
-- Contexto: a un conductor que cambia de ruta se le entrega la tableta por su
-- cédula. La tableta no conoce la cédula: manda el préstamo, y Gestivo pone de
-- quién es. Una práctica es de un aspirante (proceso_id) o de un conductor
-- (cedula), nunca de los dos.
--
-- Idempotente: se puede correr más de una vez. Corre entera de una sola vez.
-- Va después de 20261231212103 (ruta_practicas) y 20261231220313 (ruta_prestamos).

ALTER TABLE ruta_practicas ALTER COLUMN proceso_id DROP NOT NULL;
ALTER TABLE ruta_practicas ADD COLUMN IF NOT EXISTS cedula TEXT;
ALTER TABLE ruta_practicas ADD COLUMN IF NOT EXISTS prestamo_id UUID REFERENCES ruta_prestamos (id) ON DELETE SET NULL;

ALTER TABLE ruta_practicas DROP CONSTRAINT IF EXISTS ruta_practicas_persona;
ALTER TABLE ruta_practicas ADD CONSTRAINT ruta_practicas_persona CHECK ((proceso_id IS NULL) <> (cedula IS NULL));

CREATE INDEX IF NOT EXISTS idx_ruta_practicas_cedula ON ruta_practicas (cedula, inicio DESC) WHERE cedula IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_ruta_practicas_prestamo ON ruta_practicas (prestamo_id) WHERE prestamo_id IS NOT NULL;

COMMENT ON TABLE ruta_practicas IS 'Gestivo Ruta: cada práctica con la tableta, de un aspirante (proceso_id) o de un conductor (cedula). El recorrido completo está en el bucket ruta-recorridos.';

GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE ruta_practicas TO service_role;

NOTIFY pgrst, 'reload schema';

-- ── Comprobación ────────────────────────────────────────────────────────────
SELECT
  (SELECT count(*) FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'ruta_practicas' AND column_name IN ('cedula', 'prestamo_id')) AS columnas_de_2,
  (SELECT count(*) FROM pg_constraint WHERE conname = 'ruta_practicas_persona')                                                                               AS regla_de_1;
