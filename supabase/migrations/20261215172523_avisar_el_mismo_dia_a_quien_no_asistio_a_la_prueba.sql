-- Selección: avisarle el mismo día a quien no asistió a la cita
--
-- Contexto (15-dic-2026): el mensaje «¿Quieres que la reprogramemos?» quedaba
-- como borrador y casi nunca se enviaba: de 11 inasistencias desde el 30-nov,
-- solo 2 recibieron el aviso, y al día siguiente. Pasa a salir solo el mismo
-- día, unas horas después de la cita y no apenas se marca «No asistió», porque
-- a veces la persona sí llegó y se corrige más tarde.
--
-- APLICAR DESPUÉS DE DESPLEGAR el código que la acompaña: con el código
-- anterior, el mensaje saldría apenas se marca «No asistió».
--
-- Esta instancia de Supabase es autoalojada y las migraciones se aplican a
-- mano en el SQL Editor del Studio: ejecute el script entero de una sola vez.
-- Idempotente: se puede volver a ejecutar. No crea tablas nuevas.

-- Cuándo se atendió el aviso de esa cita: sale una sola vez.
ALTER TABLE seleccion_citas ADD COLUMN IF NOT EXISTS aviso_inasistencia_at TIMESTAMPTZ;
COMMENT ON COLUMN seleccion_citas.aviso_inasistencia_at IS 'Cuándo el cron atendió el aviso para reprogramar a quien no asistió (una vez por cita).';

-- Los dos mensajes pasan a automático la primera vez (mientras no exista el
-- ajuste de abajo): si después Gestión Humana los vuelve a poner en «revisar»,
-- repetir el script no los cambia.
UPDATE seleccion_mensajes SET modo = 'automatico', updated_at = now()
WHERE clave IN ('inasistencia', 'inasistencia_reconocimiento') AND modo = 'revisar'
  AND NOT EXISTS (SELECT 1 FROM seleccion_ajustes WHERE clave = 'aviso_inasistencia_minutos');

INSERT INTO seleccion_ajustes (clave, grupo, nombre, orden, valor, valor_sugerido, unidad, origen, entrega)
VALUES ('aviso_inasistencia_minutos', 'tiempo', 'Minutos después de la cita en que se le escribe a quien no asistió', 91,
        '180'::jsonb, '180'::jsonb, 'minutos', 'Gestión Humana, 15-dic-2026', 2)
ON CONFLICT (clave) DO NOTHING;

NOTIFY pgrst, 'reload schema';

SELECT clave, modo FROM seleccion_mensajes WHERE clave IN ('inasistencia', 'inasistencia_reconocimiento');
