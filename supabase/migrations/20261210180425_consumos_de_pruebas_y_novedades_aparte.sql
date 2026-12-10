-- Gasto de IA de las pruebas y de las novedades de Operativo, aparte del de la selección
--
-- Contexto (10-dic-2026): tres usos de la IA no registraban lo que gastaban:
--   prueba      el chat de prueba y la batería de casos de Selección («Probar el asistente»)
--               y el «Probar» del agente en Comunicaciones.
--   novedades   «Verificar en la web» de Operativo › Novedades (Claude Haiku con búsqueda web).
-- Gestión Humana pidió registrarlos aparte: cuentan para el saldo de Claude y salen en
-- Candidatos › Indicadores › Costo en su propio grupo, pero NO suman al costo de la selección
-- ni al tope mensual (que detiene los envíos automáticos al llegar al 100 %).
--
-- Cada fila se calcula con los precios de Claude de ese día (o el costo que informa
-- OpenRouter) y se pasa a pesos con la TRM de su día, como las demás.
--
-- Sin esta migración esos gastos no se registran (el insert falla en silencio) y todo lo demás
-- sigue igual. Requiere 20261120195812 (seleccion_consumos). Idempotente.

ALTER TABLE seleccion_consumos DROP CONSTRAINT IF EXISTS seleccion_consumos_concepto_check;
ALTER TABLE seleccion_consumos ADD CONSTRAINT seleccion_consumos_concepto_check
  CHECK (concepto IN ('asistente', 'extraccion', 'lectura', 'transcripcion', 'antecedentes', 'laboratorio', 'whatsapp', 'prueba', 'novedades'));

SELECT conname, pg_get_constraintdef(oid) FROM pg_constraint WHERE conname = 'seleccion_consumos_concepto_check';
