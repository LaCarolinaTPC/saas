-- seleccion contratar psicotecnica entrevista e induccion exigir opcional o no pedir
--
-- Contexto: Gestión Humana pidió (5-dic-2026) poder decidir si la prueba
-- psicotécnica, la entrevista y la inducción se piden para contratar. La
-- psicotécnica tenía un sí/no («Exigir la prueba psicotécnica apta»); la
-- entrevista y la inducción salían siempre en «Día de contratación», sin
-- ajuste. Ahora cada una tiene tres opciones en Tiempos y reglas:
--
--   exigir   → es condición para contratar (y para «Listo para contratar»)
--   opcional → se puede registrar, pero no frena la contratación
--   no_pedir → no aparece en la ficha ni en «Inscribir a mano»
--
-- La psicotécnica se siembra con lo que hoy diga el sí/no, y la entrevista y
-- la inducción como «opcional» (lo que pasaba hasta hoy), para que nada cambie
-- al aplicar esto. El sí/no viejo queda en la base (el código lo usa si faltan
-- los ajustes nuevos) pero ya no se muestra.
--
-- Instancia autoalojada: se aplica a mano en el SQL Editor, entera.
-- Idempotente: se puede volver a ejecutar (no pisa lo que ya se haya cambiado).
-- No crea tablas: no hacen falta GRANT.

INSERT INTO seleccion_ajustes (clave, grupo, nombre, orden, valor, valor_sugerido, unidad, origen, entrega)
VALUES
  ('contratar_psicotecnica', 'regla', 'Prueba psicotécnica para contratar: exigirla, dejarla opcional o no pedirla', 322,
   CASE WHEN (SELECT valor FROM seleccion_ajustes WHERE clave = 'contratar_exige_psicotecnica') = 'true'::jsonb
        THEN '"exigir"'::jsonb ELSE '"opcional"'::jsonb END,
   '"opcional"'::jsonb, 'opcion', 'Gestión Humana, 5-dic-2026 (antes: «exigir la psicotécnica apta»)', 4),
  ('contratar_entrevista', 'regla', 'Entrevista para contratar: exigirla, dejarla opcional o no pedirla', 323,
   '"opcional"'::jsonb, '"opcional"'::jsonb, 'opcion', 'Gestión Humana, 5-dic-2026', 4),
  ('contratar_induccion', 'regla', 'Inducción para contratar: exigirla, dejarla opcional o no pedirla', 324,
   '"opcional"'::jsonb, '"opcional"'::jsonb, 'opcion', 'Gestión Humana, 5-dic-2026', 4)
ON CONFLICT (clave) DO NOTHING;

-- Comprobación: deben salir las tres filas.
SELECT clave, valor FROM seleccion_ajustes
WHERE clave IN ('contratar_psicotecnica', 'contratar_entrevista', 'contratar_induccion', 'contratar_exige_psicotecnica')
ORDER BY orden;
