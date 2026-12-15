-- rnmc tolerar decretos de la cuarentena 2020
--
-- Contexto (revisión de antecedentes del 15-dic-2026): Gestión Humana ya tolera
-- las medidas del RNMC de la pandemia, pero un comparendo de abril de 2020 («…
-- violando el decreto 531…») quedó en revisión porque el relato solo nombra el
-- decreto y la lista solo tenía palabras como «cuarentena» o «aislamiento
-- obligatorio». Se agregan los decretos nacionales del aislamiento obligatorio
-- de 2020 (457, 531, 593, 636, 749 y 990) al valor y al sugerido, sin tocar lo
-- demás que Gestión Humana haya puesto en la lista.
--
-- Idempotente: solo agrega lo que falta. No crea tablas (no hace falta GRANT).

UPDATE seleccion_ajustes a
SET valor = a.valor || (SELECT jsonb_agg(d) FROM unnest(ARRAY['decreto 457', 'decreto 531', 'decreto 593', 'decreto 636', 'decreto 749', 'decreto 990']) AS d WHERE NOT a.valor ? d)
WHERE a.clave = 'ant_rnmc_palabras_toleradas' AND jsonb_typeof(a.valor) = 'array'
  AND NOT a.valor ?& ARRAY['decreto 457', 'decreto 531', 'decreto 593', 'decreto 636', 'decreto 749', 'decreto 990'];

UPDATE seleccion_ajustes a
SET valor_sugerido = a.valor_sugerido || (SELECT jsonb_agg(d) FROM unnest(ARRAY['decreto 457', 'decreto 531', 'decreto 593', 'decreto 636', 'decreto 749', 'decreto 990']) AS d WHERE NOT a.valor_sugerido ? d)
WHERE a.clave = 'ant_rnmc_palabras_toleradas' AND jsonb_typeof(a.valor_sugerido) = 'array'
  AND NOT a.valor_sugerido ?& ARRAY['decreto 457', 'decreto 531', 'decreto 593', 'decreto 636', 'decreto 749', 'decreto 990'];

SELECT clave, valor FROM seleccion_ajustes WHERE clave = 'ant_rnmc_palabras_toleradas';
