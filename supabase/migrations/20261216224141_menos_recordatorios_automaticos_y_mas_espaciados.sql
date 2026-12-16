-- menos recordatorios automaticos y mas espaciados
--
-- Contexto: entre el 30-nov y el 16-dic-2026, cuatro de cada diez mensajes que
-- salieron por WhatsApp eran insistencias a quien no contesta (4.894), hasta 17
-- a una misma persona. El segundo y el tercer recordatorio del mismo día casi
-- nadie los contesta, y Meta ya tiene el número en calidad media.
--
-- No depende de publicar la aplicación: estos valores rigen desde que se guardan.
-- El tope por persona (aunque conteste) sí llega con la publicación.
--
-- Idempotente: solo cambia lo que sigue con el valor de antes; lo que Gestión
-- Humana haya ajustado a mano se respeta. No crea tablas (no hace falta GRANT).

-- Un solo recordatorio el mismo día, a las 4 horas (eran tres, cada 2 horas). Los textos del 2.º y el 3.º se conservan.
UPDATE wa_seguimiento
SET horas_espera = 4, max_recordatorios = 1, updated_at = now()
WHERE id = 1 AND horas_espera = 2 AND max_recordatorios = 3;

ALTER TABLE wa_seguimiento ALTER COLUMN horas_espera SET DEFAULT 4;
ALTER TABLE wa_seguimiento ALTER COLUMN max_recordatorios SET DEFAULT 1;

-- La reactivación y los recordatorios del correo, el certificado y los documentos.
UPDATE seleccion_ajustes a
SET valor = CASE WHEN a.valor = v.antes THEN v.ahora ELSE a.valor END,
    valor_sugerido = v.ahora
FROM (VALUES
  ('reactivacion_aviso1_horas',       '24'::jsonb, '48'::jsonb),
  ('reactivacion_aviso2_horas',       '72'::jsonb, '96'::jsonb),
  ('correo_psico_horas',              '24'::jsonb, '48'::jsonb),
  ('correo_psico_recordatorios',      '3'::jsonb,  '2'::jsonb),
  ('certificado_banco_horas',         '48'::jsonb, '72'::jsonb),
  ('certificado_banco_recordatorios', '3'::jsonb,  '2'::jsonb),
  ('documentos_pendientes_dias',      '2'::jsonb,  '3'::jsonb)
) AS v(clave, antes, ahora)
WHERE a.clave = v.clave AND a.valor_sugerido = v.antes;

-- Comprobación: cómo quedó todo.
SELECT 'mismo día' AS que, horas_espera || ' h, ' || max_recordatorios || ' vez' AS valor FROM wa_seguimiento WHERE id = 1
UNION ALL
SELECT clave, valor::text FROM seleccion_ajustes
WHERE clave LIKE 'reactivacion%' OR clave IN ('correo_psico_horas', 'correo_psico_recordatorios', 'certificado_banco_horas', 'certificado_banco_recordatorios', 'documentos_pendientes_dias');
