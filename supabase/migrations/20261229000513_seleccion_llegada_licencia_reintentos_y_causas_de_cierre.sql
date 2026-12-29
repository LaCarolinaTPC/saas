-- seleccion llegada licencia reintentos y causas de cierre
--
-- Contexto (revisión del proceso, 28-dic-2026, puntos 10, 11, 13 y 15):
--  10. A quien el RUNT no le muestra la licencia y dice que sí la tiene, el proceso no se
--      le cierra solo: lo revisa una persona.
--  11. A quien vive lejos se le pregunta qué día llega antes de proponerle la cita
--      (mensaje «Vive lejos: qué día llega» y motivo nuevo en «Por llamar»).
--  13. Gestión Humana puede agregar sus propias causas de cierre.
--  15. La Procuraduría y la Contraloría se reintentan cada vez más espaciado.
--
-- Todo se cambia en Selección › Tiempos y reglas y el texto en Selección › Mensajes. La
-- plantilla de Meta (sel_pregunta_llegada) hay que enviarla a aprobación desde Mensajes.
--
-- Se aplica después de 20261228231108 (que crea seleccion_llamadas) y se puede aplicar antes
-- de publicar: el código anterior no usa nada de esto. Idempotente.

-- 1. «Por llamar»: vive lejos y no ha dicho cuándo llega.
ALTER TABLE seleccion_llamadas DROP CONSTRAINT IF EXISTS seleccion_llamadas_motivo_check;
ALTER TABLE seleccion_llamadas ADD CONSTRAINT seleccion_llamadas_motivo_check
  CHECK (motivo IN ('no_confirmo', 'propuesta', 'otra_fecha', 'promesa', 'espera', 'volver', 'llegada'));

-- 2. Las opciones.
INSERT INTO seleccion_ajustes (clave, grupo, nombre, orden, valor, valor_sugerido, unidad, origen, entrega)
VALUES
  ('lejos_espera_llegada', 'regla', 'Preguntar qué día llega a quien vive lejos, antes de citarlo', 107,
   'true'::jsonb, 'true'::jsonb, 'si_no', 'Revisión del proceso, 28-dic-2026', 2),
  ('lejos_preguntar_dias', 'tiempo', 'Días para volver a preguntarle qué día llega', 108,
   '7'::jsonb, '7'::jsonb, 'dias', 'Revisión del proceso, 28-dic-2026', 2),
  ('lejos_preguntar_veces', 'regla', 'Veces que se le pregunta qué día llega', 109,
   '2'::jsonb, '2'::jsonb, 'numero', 'Revisión del proceso, 28-dic-2026', 2),
  ('licencia_insiste_revision', 'regla', 'Revisar a mano a quien insiste en que tiene la licencia', 110,
   'true'::jsonb, 'true'::jsonb, 'si_no', 'Revisión del proceso, 28-dic-2026', 2),
  ('fuente_reintento1_minutos', 'tiempo', 'Procuraduría y Contraloría: minutos para el primer reintento', 111,
   '15'::jsonb, '15'::jsonb, 'minutos', 'Revisión del proceso, 28-dic-2026', 2),
  ('fuente_reintento2_minutos', 'tiempo', 'Procuraduría y Contraloría: minutos para el segundo reintento', 112,
   '60'::jsonb, '60'::jsonb, 'minutos', 'Revisión del proceso, 28-dic-2026', 2),
  ('fuente_reintento3_minutos', 'tiempo', 'Procuraduría y Contraloría: minutos para el tercer reintento', 113,
   '240'::jsonb, '240'::jsonb, 'minutos', 'Revisión del proceso, 28-dic-2026', 2),
  ('fuente_reintento_despues_horas', 'tiempo', 'Procuraduría y Contraloría: horas entre los reintentos siguientes', 114,
   '12'::jsonb, '12'::jsonb, 'horas', 'Revisión del proceso, 28-dic-2026', 2),
  ('causas_cierre_propias', 'regla', 'Otras causas de cierre', 115,
   '[]'::jsonb, '[]'::jsonb, 'lista', 'Revisión del proceso, 28-dic-2026', 2)
ON CONFLICT (clave) DO NOTHING;

-- 3. El mensaje.
INSERT INTO seleccion_mensajes (clave, nombre, cuando, orden, texto, texto_sugerido, modo, variables,
  plantilla_nombre, plantilla_variables, plantilla_categoria, plantilla_estado)
VALUES
  ('pregunta_llegada', 'Vive lejos: qué día llega', 'Cumple todo para la cita, se va a trasladar y no ha dicho cuándo llega', 83,
   $t$Hola, {nombre}. Ya puedes presentar la prueba de manejo en La Carolina 🚌
Para darte una fecha necesitamos saber qué día estarías en Barranquilla o Soledad. ¿Cuál sería, más o menos? (por ejemplo: «el 15 de enero» o «ya estoy aquí»)$t$,
   $t$Hola, {nombre}. Ya puedes presentar la prueba de manejo en La Carolina 🚌
Para darte una fecha necesitamos saber qué día estarías en Barranquilla o Soledad. ¿Cuál sería, más o menos? (por ejemplo: «el 15 de enero» o «ya estoy aquí»)$t$,
   'automatico', ARRAY['nombre'],
   'sel_pregunta_llegada', ARRAY['nombre'], 'UTILITY', NULL)
ON CONFLICT (clave) DO NOTHING;

NOTIFY pgrst, 'reload schema';

-- Comprobación: nueve opciones y un mensaje.
SELECT 'opciones' AS que, count(*) FROM seleccion_ajustes
WHERE clave IN ('lejos_espera_llegada', 'lejos_preguntar_dias', 'lejos_preguntar_veces', 'licencia_insiste_revision', 'fuente_reintento1_minutos', 'fuente_reintento2_minutos', 'fuente_reintento3_minutos', 'fuente_reintento_despues_horas', 'causas_cierre_propias')
UNION ALL SELECT 'mensajes', count(*) FROM seleccion_mensajes WHERE clave = 'pregunta_llegada';
