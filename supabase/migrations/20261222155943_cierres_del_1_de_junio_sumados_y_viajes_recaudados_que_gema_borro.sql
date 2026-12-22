-- Dos correcciones de datos de GEMA, verificadas contra la base de GEMA el
-- 22-dic-2026 (consulta de solo lectura desde el servidor de Coolify).
--
-- 1. cierres_diarios del 2026-06-01: dos cierres que no se sumaron.
--    Hasta el 17-jul-2026 (commit b08dd8c) la sincronización sobrescribía en
--    vez de sumar las filas del mismo conductor, día y ruta con distinto bus.
--    El 1-jun fue el único día que solo se releyó antes de esa corrección (al
--    día siguiente ya estaba fuera de la ventana de 45 días): es el único de
--    los 719 días en que cierres_diarios no cuadra con ingreso_tercero.
--      ZARATE MARENCO ELADIO JAVIER (10968), D - 6: GEMA tiene bus 514 (195
--        timbradas) y bus 502 (55); Gestivo solo el 514.
--      BONETT MUÑOZ JAVIER ENRIQUE (11146), D - 7: GEMA tiene bus 541 (99) y
--        bus 506 (102); Gestivo solo el 541.
--    Se dejan como los deja hoy la sincronización: sumados (viajes,
--    timbradas, bruto, salarios, ahorros) y los buses juntos. Faltaban 157
--    timbradas; con esto el día cuadra con GEMA (32.022).
--
-- 2. viajes_recaudados: seis viajes que GEMA borró y Gestivo conservaba
--    (la sincronización solo hace upsert por número de viaje). En GEMA esos
--    buses tienen hoy un viaje menos ese día:
--      1780482  2026-07-03  bus 537   94 timbradas
--      1784172  2026-07-08  bus 529   78
--      1868770  2026-11-05  bus 717   83
--      1879675  2026-11-19  bus 902   68
--      1880951  2026-11-20  bus 601  130
--      1895870  2026-12-09  bus 529    1
--    El 29-nov-2025 (bus 899) también descuadra, pero GEMA tiene los dos
--    viajes: no se toca.
--
-- Seguridad: respaldo de lo que cambia, cada fila se toca solo si tiene
-- exactamente los valores verificados, y si algo no coincide aborta todo.
-- Repetible: una segunda corrida no encuentra nada que cambiar.

BEGIN;

-- ── Respaldos ────────────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS cierres_diarios_respaldo_20261222 (LIKE cierres_diarios INCLUDING DEFAULTS);
ALTER TABLE cierres_diarios_respaldo_20261222 ADD COLUMN IF NOT EXISTS respaldado_at TIMESTAMPTZ DEFAULT now();
ALTER TABLE cierres_diarios_respaldo_20261222 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON cierres_diarios_respaldo_20261222 FROM anon, authenticated, public;
GRANT SELECT, INSERT, UPDATE, DELETE ON cierres_diarios_respaldo_20261222 TO service_role;
COMMENT ON TABLE cierres_diarios_respaldo_20261222 IS
  'Valores anteriores de los dos cierres del 2026-06-01 (Zárate Marenco y Bonett Muñoz) que se sumaron con su segundo bus el 22-dic-2026. Migración 20261222155943.';

CREATE TABLE IF NOT EXISTS viajes_recaudados_respaldo_20261222 (LIKE viajes_recaudados INCLUDING DEFAULTS);
ALTER TABLE viajes_recaudados_respaldo_20261222 ADD COLUMN IF NOT EXISTS respaldado_at TIMESTAMPTZ DEFAULT now();
ALTER TABLE viajes_recaudados_respaldo_20261222 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON viajes_recaudados_respaldo_20261222 FROM anon, authenticated, public;
GRANT SELECT, INSERT, UPDATE, DELETE ON viajes_recaudados_respaldo_20261222 TO service_role;
COMMENT ON TABLE viajes_recaudados_respaldo_20261222 IS
  'Seis viajes recaudados que GEMA ya no tiene y que se borraron de Gestivo el 22-dic-2026. Migración 20261222155943.';

-- ── Correcciones ─────────────────────────────────────────────────────────────

DO $fin_gema$
DECLARE
  v_c        record;
  v_hechos   integer := 0;
  v_viajes   integer;
  v_esperado integer;
BEGIN
  -- 1. Cierres del 1-jun. Cada uno: (cod, ruta, valores actuales verificados → valores sumados de GEMA).
  FOR v_c IN
    SELECT * FROM (VALUES
      ('10968', 'D - 6 ECOLOGICA - CALLE 30', '514', 195::numeric, 783343::numeric, 108938::numeric,
       '514,502', 2.5::numeric, 250::numeric, 1049595::numeric, 132727::numeric, 127727::numeric, 5000::numeric),
      ('11146', 'D - 7 ECOLOGICA - CALLE 17', '541', 99::numeric, 376435::numeric, 51718::numeric,
       '541,506', 2::numeric, 201::numeric, 941125::numeric, 95502::numeric, 91502::numeric, 4000::numeric)
    ) AS t(cod, ruta, veh_antes, tim_antes, bruto_antes, neto_antes,
           veh, viajes, tim, bruto, sal_bruto, sal_neto, ahorro_obli)
  LOOP
    IF EXISTS (SELECT 1 FROM cierres_diarios
                WHERE fecha = DATE '2026-06-01' AND cod_conductor = v_c.cod AND ruta = v_c.ruta
                  AND timbradas = v_c.tim AND vehiculo = v_c.veh) THEN
      RAISE NOTICE 'Cierre % del 1-jun: ya estaba sumado.', v_c.cod;
      CONTINUE;
    END IF;

    IF NOT EXISTS (SELECT 1 FROM cierres_diarios
                    WHERE fecha = DATE '2026-06-01' AND cod_conductor = v_c.cod AND ruta = v_c.ruta) THEN
      -- La base de desarrollo no tiene junio: nada que hacer.
      RAISE NOTICE 'Cierre % del 1-jun: no está en esta base.', v_c.cod;
      CONTINUE;
    END IF;

    IF NOT EXISTS (SELECT 1 FROM cierres_diarios
                    WHERE fecha = DATE '2026-06-01' AND cod_conductor = v_c.cod AND ruta = v_c.ruta
                      AND vehiculo = v_c.veh_antes AND timbradas = v_c.tim_antes
                      AND bruto = v_c.bruto_antes AND salario_neto_dia = v_c.neto_antes) THEN
      RAISE EXCEPTION 'Cierre % del 1-jun cambió desde la verificación. Revisar antes de corregir.', v_c.cod;
    END IF;

    INSERT INTO cierres_diarios_respaldo_20261222
    SELECT c.*, now() FROM cierres_diarios c
     WHERE c.fecha = DATE '2026-06-01' AND c.cod_conductor = v_c.cod AND c.ruta = v_c.ruta;

    UPDATE cierres_diarios
       SET viajes = v_c.viajes, timbradas = v_c.tim, bruto = v_c.bruto,
           salario_bruto_dia = v_c.sal_bruto, salario_neto_dia = v_c.sal_neto,
           ahorro_obli = v_c.ahorro_obli, vehiculo = v_c.veh
     WHERE fecha = DATE '2026-06-01' AND cod_conductor = v_c.cod AND ruta = v_c.ruta;
    v_hechos := v_hechos + 1;
  END LOOP;
  RAISE NOTICE 'Cierres del 1-jun sumados: %.', v_hechos;

  -- 2. Viajes que GEMA borró.
  CREATE TEMP TABLE _viajes_sobrantes (numero bigint, fecha date, bus text, timbradas numeric) ON COMMIT DROP;
  INSERT INTO _viajes_sobrantes VALUES
    (1780482, '2026-07-03', '537',  94),
    (1784172, '2026-07-08', '529',  78),
    (1868770, '2026-11-05', '717',  83),
    (1879675, '2026-11-19', '902',  68),
    (1880951, '2026-11-20', '601', 130),
    (1895870, '2026-12-09', '529',   1);

  IF EXISTS (SELECT 1 FROM viajes_recaudados v JOIN _viajes_sobrantes s ON s.numero = v.numero
              WHERE v.fecha_viaje <> s.fecha OR v.codigo_vehiculo IS DISTINCT FROM s.bus
                 OR v.timbradas IS DISTINCT FROM s.timbradas) THEN
    RAISE EXCEPTION 'Algún viaje por borrar no tiene la fecha, el bus o las timbradas verificados. Revisar antes de borrar.';
  END IF;

  SELECT COUNT(*) INTO v_viajes FROM viajes_recaudados v JOIN _viajes_sobrantes s ON s.numero = v.numero;
  SELECT COUNT(*) INTO v_esperado FROM _viajes_sobrantes;

  INSERT INTO viajes_recaudados_respaldo_20261222
  SELECT v.*, now() FROM viajes_recaudados v
   WHERE v.numero IN (SELECT numero FROM _viajes_sobrantes)
     AND NOT EXISTS (SELECT 1 FROM viajes_recaudados_respaldo_20261222 r WHERE r.numero = v.numero);

  DELETE FROM viajes_recaudados WHERE numero IN (SELECT numero FROM _viajes_sobrantes);
  RAISE NOTICE 'Viajes recaudados borrados: % de %.', v_viajes, v_esperado;
END;
$fin_gema$;

COMMIT;

-- ── Verificación ─────────────────────────────────────────────────────────────

SELECT cod_conductor, conductor_nombre, ruta, vehiculo, viajes, timbradas, bruto, salario_neto_dia
  FROM cierres_diarios
 WHERE fecha = DATE '2026-06-01' AND cod_conductor IN ('10968', '11146');

SELECT SUM(timbradas) AS timbradas_1_jun_cierres FROM cierres_diarios WHERE fecha = DATE '2026-06-01';  -- 32022

SELECT numero, fecha_viaje, codigo_vehiculo, timbradas FROM viajes_recaudados_respaldo_20261222 ORDER BY numero;
