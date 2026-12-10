-- Saldo y aviso de los tres proveedores (Claude, Croma y OpenRouter), y el valor de la consulta
-- de Croma calculado del plan
--
-- Contexto (10-dic-2026): la IA de Selección usa la API de Claude (prepago, se recarga en su
-- consola), las consultas usan Croma (plan de US$ 20 al mes) y las notas de voz OpenRouter
-- (prepago). Gestión Humana pidió un porcentaje configurable para avisar en los tres y no tener
-- que escribir a mano lo que vale cada consulta de Croma.
--
-- Todo queda en Selección › Tiempos y reglas › «Proveedores: saldo y avisos»:
--   croma_plan_usd            lo que se paga a Croma al mes; la consulta vale
--                             plan ÷ (créditos del plan ÷ 10). Ya existía (20261210154458).
--   croma_creditos_aviso_pct  % de créditos por debajo del cual se avisa. Ya existía.
--   claude_saldo_usd          el saldo que muestra la consola de Claude cuando se recarga.
--                             Claude no deja leer el saldo con la clave de la API: Gestivo le
--                             descuenta lo que la IA registra con Claude desde que se escribió.
--   claude_aviso_pct          % del saldo escrito por debajo del cual se avisa.
--   openrouter_aviso_pct      % de la última recarga de OpenRouter por debajo del cual se avisa
--                             (el saldo sí se lee de OpenRouter; la recarga se nota sola).
--
-- croma_costo_consulta (el valor escrito a mano) se quita: ya no se usa si se conoce el plan
-- y los créditos (si no, el código sigue con su respaldo).
--
-- Los avisos por correo llevan su propio episodio en alertas_servicios: saldo_claude y
-- saldo_openrouter (como croma_creditos).
--
-- Requiere 20261124191635 (alertas_servicios). Idempotente: ejecute el script entero en el
-- SQL Editor. No crea tablas.

ALTER TABLE alertas_servicios DROP CONSTRAINT IF EXISTS alertas_servicios_servicio_check;
ALTER TABLE alertas_servicios ADD CONSTRAINT alertas_servicios_servicio_check
  CHECK (servicio IN ('croma', 'ia', 'whatsapp', 'correo', 'croma_creditos', 'saldo_claude', 'saldo_openrouter'));

INSERT INTO seleccion_ajustes (clave, grupo, nombre, orden, valor, valor_sugerido, unidad, origen, entrega)
VALUES
  ('croma_plan_usd', 'dato', 'Valor del plan de Croma al mes', 333,
   '20'::jsonb, '20'::jsonb, 'dolares', 'Plan de US$ 20 al mes, 10-dic-2026', 4),
  ('croma_creditos_aviso_pct', 'dato', 'Avisar cuando a Croma le quede menos de este porcentaje de créditos', 334,
   '15'::jsonb, '15'::jsonb, 'porcentaje', '10-dic-2026', 4),
  ('claude_saldo_usd', 'dato', 'Saldo de Claude (el de su consola al recargar)', 335,
   '0'::jsonb, '0'::jsonb, 'dolares', 'Se escribe al recargar, 10-dic-2026', 4),
  ('claude_aviso_pct', 'dato', 'Avisar cuando a Claude le quede menos de este porcentaje del saldo', 336,
   '15'::jsonb, '15'::jsonb, 'porcentaje', '10-dic-2026', 4),
  ('openrouter_aviso_pct', 'dato', 'Avisar cuando a OpenRouter le quede menos de este porcentaje de la última recarga', 337,
   '15'::jsonb, '15'::jsonb, 'porcentaje', '10-dic-2026', 4)
ON CONFLICT (clave) DO NOTHING;

DELETE FROM seleccion_ajustes WHERE clave = 'croma_costo_consulta';

SELECT clave, valor FROM seleccion_ajustes
WHERE clave IN ('croma_plan_usd', 'croma_creditos_aviso_pct', 'claude_saldo_usd', 'claude_aviso_pct', 'openrouter_aviso_pct')
ORDER BY orden;
