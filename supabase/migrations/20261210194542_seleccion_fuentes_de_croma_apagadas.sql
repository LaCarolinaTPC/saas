-- Selección: apagar una fuente de Croma mientras falla
--
-- Contexto (10-dic-2026): la Procuraduría lleva desde el 9-dic sin responder en
-- Croma y los aspirantes se quedaban esperándola, mientras el cron la volvía a
-- consultar con cada uno. Desde la barra de estado (Comunicaciones, Candidatos)
-- se puede apagar la fuente que falla: el proceso sigue sin ella con la
-- observación de que falta, el cron prueba una sola consulta cada 30 minutos y,
-- cuando responde, la fuente se enciende sola y se completa lo pendiente.
--
-- El valor es un objeto { "procuraduria": { "desde": "...", "por": "..." } }.
-- No se ve en Tiempos y reglas: se maneja desde la barra de estado.
--
-- Esta instancia de Supabase es autoalojada y las migraciones se aplican a
-- mano en el SQL Editor del Studio: ejecute el script entero de una sola vez.
-- Idempotente: se puede volver a ejecutar. No crea tablas nuevas.

INSERT INTO seleccion_ajustes (clave, grupo, nombre, orden, valor, valor_sugerido, unidad, origen, entrega)
VALUES
  ('croma_fuentes_apagadas', 'dato',
   'Fuentes de Croma apagadas mientras fallan (se manejan desde la barra de estado)',
   246, '{}'::jsonb, '{}'::jsonb, 'texto', 'Gestión Humana, 10-dic-2026', 4)
ON CONFLICT (clave) DO NOTHING;

SELECT clave, valor FROM seleccion_ajustes WHERE clave = 'croma_fuentes_apagadas';
