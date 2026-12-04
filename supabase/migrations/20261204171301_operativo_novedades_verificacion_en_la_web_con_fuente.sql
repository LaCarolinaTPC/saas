-- operativo novedades verificacion en la web con fuente
--
-- Contexto: Operativo pidió (4-dic-2026) un botón que busque en la web si las
-- novedades anotadas (cierres de vía, congestión, clima, eventos…) salieron en
-- noticias o en cuentas oficiales, y que las marque como verificadas con la
-- fuente. Así una novedad que se reporta al cliente queda respaldada por algo
-- público y no solo por lo que anotó Operativo. La búsqueda la hace la IA
-- (src/lib/operativo/novedades-verificacion-servidor.ts) y solo cuenta como
-- fuente un enlace que salió en los resultados de la búsqueda o que, al
-- abrirlo, tiene el titular que dijo la IA (no se aceptan enlaces inventados).
--
-- `verificacion_estado`: NULL = no se ha buscado; «verificada» = hay al menos
-- una fuente; «no_encontrada» = se buscó y no salió nada (se puede volver a
-- buscar: las noticias a veces salen después). Si al corregir la novedad
-- cambia la fecha, el tipo, el lugar o la ciudad, la verificación se borra.
--
-- Requiere 20261130205244 (crea operativo_novedades). Idempotente; las
-- columnas nuevas quedan cubiertas por el GRANT que ya tiene la tabla.

ALTER TABLE operativo_novedades ADD COLUMN IF NOT EXISTS verificacion_estado TEXT;
ALTER TABLE operativo_novedades ADD COLUMN IF NOT EXISTS verificacion_fuentes JSONB NOT NULL DEFAULT '[]'::jsonb;
ALTER TABLE operativo_novedades ADD COLUMN IF NOT EXISTS verificacion_resumen TEXT;
ALTER TABLE operativo_novedades ADD COLUMN IF NOT EXISTS verificada_at TIMESTAMPTZ;
ALTER TABLE operativo_novedades ADD COLUMN IF NOT EXISTS verificada_por_email TEXT;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'operativo_novedades_verificacion_estado_check') THEN
    ALTER TABLE operativo_novedades
      ADD CONSTRAINT operativo_novedades_verificacion_estado_check
      CHECK (verificacion_estado IS NULL OR verificacion_estado IN ('verificada', 'no_encontrada'));
  END IF;
END $$;

COMMENT ON COLUMN operativo_novedades.verificacion_estado IS 'NULL sin buscar; verificada (con fuente); no_encontrada (se buscó en la web y no salió).';
COMMENT ON COLUMN operativo_novedades.verificacion_fuentes IS 'Fuentes encontradas: [{url, titulo, medio, fecha}]. Solo enlaces que salieron en la búsqueda.';
COMMENT ON COLUMN operativo_novedades.verificacion_resumen IS 'Qué dice la fuente (o por qué no se encontró), en una o dos frases.';
COMMENT ON COLUMN operativo_novedades.verificada_at IS 'Cuándo se buscó en la web por última vez.';
COMMENT ON COLUMN operativo_novedades.verificada_por_email IS 'Quién pulsó el botón de verificar.';
