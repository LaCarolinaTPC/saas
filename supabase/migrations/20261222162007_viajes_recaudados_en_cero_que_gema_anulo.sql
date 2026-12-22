-- viajes_recaudados: tres viajes que GEMA anuló y Gestivo conservaba.
--
-- Los encontró la conciliación completa del 22-dic-2026
-- (scripts/gema-conciliar.mjs, de 2025-01-01 a 2026-12-20, corrida desde el
-- servidor de Coolify). cierres_diarios e ingreso_tercero cuadraron fila por
-- fila y campo por campo con GEMA; viajes_recaudados tenía estos tres de más:
--   1777149  2026-06-28  bus 542  NO_FINALIZADO  VARADO EN RUTA
--   1820428  2026-08-29  bus 552  DESPACHADO     NORMAL
--   1825981  2026-09-07  bus 623  NO_FINALIZADO  VARADO EN RUTA
-- Los tres tienen 0 timbradas y $0: no cambian cierres, ingreso ni plata,
-- solo los conteos de viajes (y de varados) de esos días. Por eso no salieron
-- en el cruce de timbradas de la migración 20261222155943.
--
-- Igual que en esa migración: la sincronización solo hacía upsert por número
-- de viaje, así que lo que GEMA borraba se quedaba. Desde el espejo de
-- viajes_recaudados (src/lib/gema/sync.ts) ya no pasa en la ventana de 45 días.
--
-- Seguridad: se respaldan en viajes_recaudados_respaldo_20261222 (la creó la
-- migración 20261222155943; aquí se crea si no existe), se borra cada viaje
-- solo si tiene la fecha, el bus, el estado y las timbradas y el bruto en cero
-- verificados, y si alguno no coincide aborta todo. Repetible.

BEGIN;

CREATE TABLE IF NOT EXISTS viajes_recaudados_respaldo_20261222 (LIKE viajes_recaudados INCLUDING DEFAULTS);
ALTER TABLE viajes_recaudados_respaldo_20261222 ADD COLUMN IF NOT EXISTS respaldado_at TIMESTAMPTZ DEFAULT now();
ALTER TABLE viajes_recaudados_respaldo_20261222 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON viajes_recaudados_respaldo_20261222 FROM anon, authenticated, public;
GRANT SELECT, INSERT, UPDATE, DELETE ON viajes_recaudados_respaldo_20261222 TO service_role;
COMMENT ON TABLE viajes_recaudados_respaldo_20261222 IS
  'Viajes recaudados que GEMA ya no tiene y que se borraron de Gestivo el 22-dic-2026: seis en la migración 20261222155943 y tres en 20261222162007.';

DO $fin_gema$
DECLARE
  v_viajes   integer;
  v_esperado integer;
BEGIN
  CREATE TEMP TABLE _viajes_anulados (numero bigint, fecha date, bus text, estado text) ON COMMIT DROP;
  INSERT INTO _viajes_anulados VALUES
    (1777149, '2026-06-28', '542', 'NO_FINALIZADO'),
    (1820428, '2026-08-29', '552', 'DESPACHADO'),
    (1825981, '2026-09-07', '623', 'NO_FINALIZADO');

  IF EXISTS (SELECT 1 FROM viajes_recaudados v JOIN _viajes_anulados a ON a.numero = v.numero
              WHERE v.fecha_viaje <> a.fecha
                 OR v.codigo_vehiculo IS DISTINCT FROM a.bus
                 OR v.estado IS DISTINCT FROM a.estado
                 OR COALESCE(v.timbradas, 0) <> 0
                 OR COALESCE(v.bruto, 0) <> 0) THEN
    RAISE EXCEPTION 'Algún viaje por borrar no tiene la fecha, el bus, el estado o el cero verificados. Revisar antes de borrar.';
  END IF;

  SELECT COUNT(*) INTO v_viajes FROM viajes_recaudados v JOIN _viajes_anulados a ON a.numero = v.numero;
  SELECT COUNT(*) INTO v_esperado FROM _viajes_anulados;

  INSERT INTO viajes_recaudados_respaldo_20261222
  SELECT v.*, now() FROM viajes_recaudados v
   WHERE v.numero IN (SELECT numero FROM _viajes_anulados)
     AND NOT EXISTS (SELECT 1 FROM viajes_recaudados_respaldo_20261222 r WHERE r.numero = v.numero);

  DELETE FROM viajes_recaudados WHERE numero IN (SELECT numero FROM _viajes_anulados);
  RAISE NOTICE 'Viajes recaudados borrados: % de %.', v_viajes, v_esperado;
END;
$fin_gema$;

COMMIT;

-- ── Verificación ─────────────────────────────────────────────────────────────

SELECT COUNT(*) AS quedan FROM viajes_recaudados WHERE numero IN (1777149, 1820428, 1825981);  -- 0

SELECT numero, fecha_viaje, codigo_vehiculo, estado, timbradas FROM viajes_recaudados_respaldo_20261222 ORDER BY numero;  -- 9 filas
