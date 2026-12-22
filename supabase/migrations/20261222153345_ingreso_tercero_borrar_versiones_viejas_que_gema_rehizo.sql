-- ingreso_tercero: borrar dos versiones viejas de cierres que GEMA rehízo
--
-- Lo encontró el equipo de BI (22-dic-2026) al comparar la Data API con su
-- descarga directa de GEMA. La sincronización de ingreso_tercero solo hacía
-- upsert y su llave incluye conductor y grupo, así que cuando GEMA rehace un
-- cierre cambiando uno de los dos la fila vieja queda al lado de la nueva.
-- Revisadas por la Data API las 104.191 filas desde 2025: solo hay dos casos.
--
--   1. 2026-07-26: 150 cierres INDIVIDUAL (guardados el 28-jul 16:00) que GEMA
--      rehízo como CU 25 minutos después. Son 181 viajes, 9.690 timbradas y
--      $32.752.687 de bruto de más. Financiera ya los excluía (migración
--      20260924203018), así que julio NO cambia; quien lee la tabla cruda sí
--      veía el día doble.
--   2. 2026-10-19, bus 542, A -- 16 MIRAMAR: el cierre quedó con ORTEGA MONTERO
--      CARLOS ALFONSO (1085107344, guardado el 21-oct) y con LOPEZ POLO JHAIR
--      JOSE (1129525055, el 22-oct), mismos valores. El correcto es López Polo
--      (es el que está en cierres_diarios). Financiera contaba el día dos veces
--      para el 542 en octubre: se vuelve a consolidar 2026-10.
--
-- Desde el código de este cambio la sincronización borra sola lo que GEMA ya
-- no reporta (espejoIngresoTercero en src/lib/gema/sync.ts), pero solo dentro
-- de los 45 días que relee; estas dos fechas ya quedaron fuera.
--
-- Seguridad:
--   - Respaldo de las filas borradas en ingreso_tercero_respaldo_20261222.
--   - Cada caso se borra solo si existe su contraparte con los mismos valores
--     y solo si los totales son exactamente los verificados; si la fuente
--     cambió, aborta todo sin tocar nada.
--   - Repetible: si ya se aplicó, no encuentra nada y no hace nada (en la base
--     de desarrollo, que no tiene esas fechas, tampoco hace nada).

BEGIN;

-- ── 1. Respaldo ──────────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS ingreso_tercero_respaldo_20261222 (LIKE ingreso_tercero INCLUDING DEFAULTS);
ALTER TABLE ingreso_tercero_respaldo_20261222 ADD COLUMN IF NOT EXISTS motivo TEXT;
ALTER TABLE ingreso_tercero_respaldo_20261222 ADD COLUMN IF NOT EXISTS respaldado_at TIMESTAMPTZ DEFAULT now();

ALTER TABLE ingreso_tercero_respaldo_20261222 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON ingreso_tercero_respaldo_20261222 FROM anon, authenticated, public;
GRANT SELECT, INSERT, UPDATE, DELETE ON ingreso_tercero_respaldo_20261222 TO service_role;

COMMENT ON TABLE ingreso_tercero_respaldo_20261222 IS
  'Filas de ingreso_tercero borradas el 22-dic-2026 por ser versiones viejas de cierres que GEMA rehízo: 150 INDIVIDUAL del 2026-07-26 y el bus 542 con Ortega Montero el 2026-10-19. Migración 20261222153345.';

-- ── 2. Borrado y Financiera ──────────────────────────────────────────────────

DO $fin_ingreso$
DECLARE
  v_ids_jul      uuid[];
  v_filas_jul    integer;
  v_bruto_jul    numeric;
  v_viajes_jul   numeric;
  v_tim_jul      numeric;
  v_ids_oct      uuid[];
  v_estado       text;
  v_resultado    jsonb;
  v_542_antes    numeric;
  v_542_despues  numeric;
  v_oct_antes    numeric;
  v_oct_despues  numeric;
BEGIN
  -- Caso 1: 26-jul, INDIVIDUAL con su CU idéntico.
  SELECT array_agg(i.id), COUNT(*), COALESCE(SUM(i.bruto), 0), COALESCE(SUM(i.viajes), 0), COALESCE(SUM(i.timbradas), 0)
    INTO v_ids_jul, v_filas_jul, v_bruto_jul, v_viajes_jul, v_tim_jul
    FROM ingreso_tercero i
   WHERE i.fecha = DATE '2026-07-26'
     AND i.grupo_liquidacion = 'INDIVIDUAL'
     AND i.tipo_cierre = 'INDIVIDUAL'
     AND EXISTS (
       SELECT 1 FROM ingreso_tercero cu
        WHERE cu.fecha = i.fecha
          AND cu.codigo_vehiculo = i.codigo_vehiculo
          AND cu.cedula_conductor = i.cedula_conductor
          AND cu.ruta = i.ruta
          AND cu.viajes IS NOT DISTINCT FROM i.viajes
          AND cu.timbradas IS NOT DISTINCT FROM i.timbradas
          AND cu.tipo_cierre LIKE 'CU (%'
     );

  IF v_filas_jul > 0 AND (v_filas_jul, v_bruto_jul, v_viajes_jul, v_tim_jul) IS DISTINCT FROM
     (150, 32752687::numeric, 181::numeric, 9690::numeric) THEN
    RAISE EXCEPTION '26-jul cambió: % filas, % bruto, % viajes, % timbradas (esperado 150, 32752687, 181, 9690). Revisar antes de borrar.',
      v_filas_jul, v_bruto_jul, v_viajes_jul, v_tim_jul;
  END IF;

  -- Caso 2: bus 542 del 19-oct con Ortega, cuando existe el mismo cierre con López Polo.
  SELECT array_agg(i.id)
    INTO v_ids_oct
    FROM ingreso_tercero i
   WHERE i.fecha = DATE '2026-10-19'
     AND i.codigo_vehiculo = '542'
     AND i.cedula_conductor = '1085107344'
     AND i.ruta = 'A -- 16 MIRAMAR'
     AND i.grupo_liquidacion = 'GN'
     AND i.bruto = 334366 AND i.viajes = 2 AND i.timbradas = 98
     AND EXISTS (
       SELECT 1 FROM ingreso_tercero b
        WHERE b.fecha = i.fecha
          AND b.codigo_vehiculo = i.codigo_vehiculo
          AND b.cedula_conductor = '1129525055'
          AND b.ruta = i.ruta
          AND b.grupo_liquidacion = i.grupo_liquidacion
          AND b.bruto = i.bruto AND b.viajes = i.viajes AND b.timbradas = i.timbradas
     );
  IF COALESCE(array_length(v_ids_oct, 1), 0) > 1 THEN
    RAISE EXCEPTION 'Bus 542 del 19-oct: % filas con Ortega, esperada 1. Revisar antes de borrar.', array_length(v_ids_oct, 1);
  END IF;

  IF v_filas_jul = 0 AND v_ids_oct IS NULL THEN
    RAISE NOTICE 'Nada que borrar: ya estaba aplicada o la base no tiene esas fechas.';
    RETURN;
  END IF;

  INSERT INTO ingreso_tercero_respaldo_20261222
  SELECT i.*, CASE WHEN i.fecha = DATE '2026-07-26'
                   THEN 'INDIVIDUAL rehecho como CU por GEMA (26-jul-2026)'
                   ELSE 'Bus 542: GEMA cambió el conductor a López Polo (19-oct-2026)' END,
         now()
    FROM ingreso_tercero i
   WHERE i.id = ANY (COALESCE(v_ids_jul, '{}') || COALESCE(v_ids_oct, '{}'))
     AND NOT EXISTS (SELECT 1 FROM ingreso_tercero_respaldo_20261222 r WHERE r.id = i.id);

  DELETE FROM ingreso_tercero
   WHERE id = ANY (COALESCE(v_ids_jul, '{}') || COALESCE(v_ids_oct, '{}'));

  RAISE NOTICE 'Borradas: % del 26-jul y % del bus 542 el 19-oct.', v_filas_jul, COALESCE(array_length(v_ids_oct, 1), 0);

  -- Financiera: julio no cambia (ya excluía los INDIVIDUAL). Octubre sí, por el 542.
  IF v_ids_oct IS NULL THEN RETURN; END IF;

  SELECT estado INTO v_estado FROM financiera_periodos WHERE periodo = '2026-10';
  IF v_estado IS NULL THEN
    RAISE NOTICE 'Financiera no tiene el período 2026-10: nada que volver a consolidar.';
    RETURN;
  END IF;

  SELECT COALESCE(SUM(ingresos), 0) INTO v_542_antes
    FROM financiera_operativo_mes WHERE periodo = '2026-10' AND codigo_vehiculo = '542';
  SELECT COALESCE(SUM(ingresos), 0) INTO v_oct_antes
    FROM financiera_operativo_mes WHERE periodo = '2026-10';

  IF v_estado = 'cerrado' THEN
    PERFORM financiera_reabrir_periodo('2026-10', 'migracion',
      'Bus 542 del 19-oct-2026 contado dos veces: GEMA cambió el conductor y Gestivo conservaba la fila vieja (reporte de BI)');
  END IF;

  v_resultado := financiera_consolidar_periodo('2026-10', false, 'migracion');
  IF COALESCE((v_resultado->>'omitido')::boolean, false) THEN
    RAISE EXCEPTION 'La consolidación de 2026-10 fue omitida: %', v_resultado;
  END IF;

  SELECT COALESCE(SUM(ingresos), 0) INTO v_542_despues
    FROM financiera_operativo_mes WHERE periodo = '2026-10' AND codigo_vehiculo = '542';
  SELECT COALESCE(SUM(ingresos), 0) INTO v_oct_despues
    FROM financiera_operativo_mes WHERE periodo = '2026-10';

  -- El 542 tiene que bajar exactamente el bruto repetido. El total del mes
  -- puede moverse además por lo que GEMA haya corregido en octubre después de
  -- cerrarlo (se releía 45 días): queda en el NOTICE y en la versión tomada.
  IF v_542_antes - v_542_despues <> 334366 THEN
    RAISE EXCEPTION 'Bus 542 en 2026-10: ingresos % antes y % después; se esperaba bajar 334366. Revisar.',
      v_542_antes, v_542_despues;
  END IF;

  IF v_estado = 'cerrado' THEN
    UPDATE financiera_periodos
       SET estado = 'cerrado', cerrado_at = now(), cerrado_por = 'migracion:ingreso_tercero_542_2026-10-19'
     WHERE periodo = '2026-10';
    INSERT INTO financiera_cargas (tipo, periodo, usuario_email, detalle)
    VALUES ('cerrar_periodo', '2026-10', 'migracion',
      jsonb_build_object('motivo', 'Bus 542 del 19-oct-2026 contado dos veces en ingreso_tercero',
                         'ingresos_542_antes', v_542_antes, 'ingresos_542_despues', v_542_despues,
                         'ingresos_mes_antes', v_oct_antes, 'ingresos_mes_despues', v_oct_despues));
  END IF;

  RAISE NOTICE 'Financiera 2026-10: bus 542 % → %; mes % → % (diferencia %).',
    v_542_antes, v_542_despues, v_oct_antes, v_oct_despues, v_oct_antes - v_oct_despues;
END;
$fin_ingreso$;

COMMIT;

-- ── 3. Verificación ──────────────────────────────────────────────────────────

SELECT motivo, COUNT(*) AS filas, SUM(bruto) AS bruto, SUM(viajes) AS viajes, SUM(timbradas) AS timbradas
  FROM ingreso_tercero_respaldo_20261222 GROUP BY motivo;

SELECT fecha, grupo_liquidacion, COUNT(*) AS filas, SUM(bruto) AS bruto
  FROM ingreso_tercero WHERE fecha = DATE '2026-07-26' GROUP BY fecha, grupo_liquidacion ORDER BY 2;

SELECT fecha, codigo_vehiculo, conductor_nombre, bruto
  FROM ingreso_tercero WHERE fecha = DATE '2026-10-19' AND codigo_vehiculo = '542';

SELECT periodo, estado, cerrado_at, cerrado_por FROM financiera_periodos WHERE periodo IN ('2026-07', '2026-10');
