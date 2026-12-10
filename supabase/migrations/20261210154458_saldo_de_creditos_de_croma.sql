-- Saldo de créditos de Croma: verlo en Gestivo y avisar antes de que se acabe
--
-- Contexto: el 1 y 2-dic-2026 el plan de Croma se quedó sin créditos y nadie se
-- enteró hasta que las consultas empezaron a fallar (un mismo proceso se
-- consultó 61 veces). Croma no tiene una consulta de saldo, pero cada respuesta
-- trae los encabezados X-RateLimit-Limit (créditos del mes), X-RateLimit-Remaining
-- (los que quedan) y X-RateLimit-Reset (cuándo se recargan). Gestivo los guarda
-- con cada llamada en servicios_llamadas; el último conocido se muestra en la
-- barra y el panel de estado de los servicios, y la revisión de cada 15 minutos
-- avisa por correo cuando queda poco (episodio «croma_creditos» en
-- alertas_servicios).
--
-- Ajustes nuevos (Selección › Tiempos y reglas › Verificaciones con Croma):
--   croma_plan_usd            lo que cuesta el plan al mes (hoy el de US$ 20),
--                             para calcular cuánto vale cada consulta.
--   croma_creditos_aviso_pct  % del saldo del mes por debajo del cual se avisa.
--
-- Sin esta migración Gestivo sigue igual (registra las llamadas sin el saldo).
-- Requiere 20261126191610 (servicios_llamadas) y 20261124191635
-- (alertas_servicios). Idempotente: ejecute el script entero en el SQL Editor.

ALTER TABLE servicios_llamadas ADD COLUMN IF NOT EXISTS creditos_restantes INTEGER;
ALTER TABLE servicios_llamadas ADD COLUMN IF NOT EXISTS creditos_limite INTEGER;
ALTER TABLE servicios_llamadas ADD COLUMN IF NOT EXISTS creditos_reinicio TIMESTAMPTZ;
COMMENT ON COLUMN servicios_llamadas.creditos_restantes IS 'Croma: créditos que quedaban después de esta llamada (encabezado X-RateLimit-Remaining).';
COMMENT ON COLUMN servicios_llamadas.creditos_limite IS 'Croma: créditos del plan al mes (X-RateLimit-Limit).';
COMMENT ON COLUMN servicios_llamadas.creditos_reinicio IS 'Croma: cuándo se recarga el saldo (X-RateLimit-Reset).';

-- El último saldo conocido, sin recorrer toda la tabla.
CREATE INDEX IF NOT EXISTS idx_servicios_llamadas_creditos
  ON servicios_llamadas (created_at DESC)
  WHERE creditos_restantes IS NOT NULL;

-- El aviso de créditos bajos lleva su propio episodio, aparte de «Croma está fallando».
ALTER TABLE alertas_servicios DROP CONSTRAINT IF EXISTS alertas_servicios_servicio_check;
ALTER TABLE alertas_servicios ADD CONSTRAINT alertas_servicios_servicio_check
  CHECK (servicio IN ('croma', 'ia', 'whatsapp', 'correo', 'croma_creditos'));

INSERT INTO seleccion_ajustes (clave, grupo, nombre, orden, valor, valor_sugerido, unidad, origen, entrega)
VALUES
  ('croma_plan_usd', 'dato', 'Valor del plan de Croma al mes', 333,
   '20'::jsonb, '20'::jsonb, 'dolares', 'Plan de US$ 20 al mes, 10-dic-2026', 4),
  ('croma_creditos_aviso_pct', 'dato', 'Avisar cuando a Croma le quede menos de este porcentaje de créditos', 334,
   '15'::jsonb, '15'::jsonb, 'porcentaje', '10-dic-2026', 4)
ON CONFLICT (clave) DO NOTHING;

SELECT clave, valor FROM seleccion_ajustes WHERE clave IN ('croma_plan_usd', 'croma_creditos_aviso_pct');
