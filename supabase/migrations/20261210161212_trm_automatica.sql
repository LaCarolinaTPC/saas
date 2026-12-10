-- TRM automática: cada gasto en pesos con la TRM oficial de su día
--
-- Contexto: el ajuste `trm` (pesos por dólar) se escribía a mano y se quedaba
-- viejo (se sembró en 3.270; el 10-dic-2026 la TRM oficial era 3.486,37), y la
-- TRM cambia cada día. Para que el costo sea lo más real posible, cada gasto de
-- la IA (que se guarda en dólares) se pasa a pesos con la TRM del día en que
-- ocurrió. trm_diaria guarda cada TRM con la fecha desde la que rige (la del
-- viernes rige el fin de semana). La llena el cron del reporte diario (7:00)
-- desde la Superintendencia Financiera (datos.gov.co, dataset 32sa-8pi3); la
-- primera vez trae el histórico desde 2025, así que lo de días anteriores también
-- queda con la TRM real de su día. El ajuste `trm` queda con la de hoy.
--
-- trm_automatica permite apagarlo para escribir la TRM a mano (entonces vale esa
-- para todo). Sin esta migración, Gestivo actualiza solo el ajuste `trm`.
--
-- Tabla nueva: lleva su GRANT a service_role. Idempotente.

CREATE TABLE IF NOT EXISTS trm_diaria (
  -- Fecha desde la que rige (vigenciadesde de la Superfinanciera).
  desde       DATE PRIMARY KEY,
  -- Pesos por dólar.
  valor       NUMERIC(10, 2) NOT NULL CHECK (valor > 0),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE trm_diaria ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON trm_diaria FROM anon, public;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE trm_diaria TO service_role;
COMMENT ON TABLE trm_diaria IS
  'TRM oficial (Superfinanciera, datos.gov.co) por fecha desde la que rige. Para pasar a pesos cada gasto en dólares con la TRM de su día.';

INSERT INTO seleccion_ajustes (clave, grupo, nombre, orden, valor, valor_sugerido, unidad, origen, entrega)
VALUES
  ('trm_automatica', 'dato', 'Actualizar la TRM cada día con la oficial', 330,
   'true'::jsonb, 'true'::jsonb, 'si_no', '10-dic-2026', 4)
ON CONFLICT (clave) DO NOTHING;

SELECT clave, valor FROM seleccion_ajustes WHERE clave IN ('trm', 'trm_automatica');
