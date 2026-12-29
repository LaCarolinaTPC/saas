-- seleccion gasto del mes sumado en la base
--
-- Contexto (revisión del proceso, 28-dic-2026, punto 16): el gasto del mes se sumaba con
-- 1.000 de los 21.900 consumos de diciembre, porque la base entrega máximo 1.000 filas por
-- consulta. El tope mensual no se habría cumplido. Ahora lo suma la base, por día y concepto.
--
-- Se puede aplicar antes de publicar: el código anterior no la usa. Sin ella, el código nuevo
-- suma fila por fila (bien, pero más lento). Idempotente.

-- Lo gastado por día (de Bogotá) y concepto.
CREATE OR REPLACE FUNCTION seleccion_consumos_por_dia(p_desde timestamptz)
RETURNS TABLE (dia date, concepto text, costo_usd numeric)
LANGUAGE sql STABLE SET search_path = public AS $f$
  SELECT (c.created_at AT TIME ZONE 'America/Bogota')::date, c.concepto::text, sum(c.costo_usd)
  FROM seleccion_consumos c
  WHERE c.created_at >= p_desde
  GROUP BY 1, 2
$f$;
REVOKE ALL ON FUNCTION seleccion_consumos_por_dia(timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION seleccion_consumos_por_dia(timestamptz) TO service_role;

NOTIFY pgrst, 'reload schema';

-- Comprobación: una fila por día y concepto de este mes.
SELECT * FROM seleccion_consumos_por_dia(date_trunc('month', now())) ORDER BY dia DESC, concepto LIMIT 20;
