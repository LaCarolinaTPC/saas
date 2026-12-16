-- recobros timbradas no cobradas en caja
--
-- Contexto: en la revisión de cartulina la auxiliar de Tesorería encuentra
-- viajes en que la caja descontó timbradas (p. ej. «revisión de cámaras» o
-- «sensor») que la cartulina física sí registra: son timbradas que no se
-- cobraron en caja. Tesorería decidió el 16-dic-2026 que se cobran al
-- conductor, entran directo a Caja como los demás recobros, con tope en el
-- descuento real del viaje y solo desde ese día.
--
-- Hasta hoy la tabla de recobros admitía un solo hilo por viaje
-- (fecha_viaje, numero), y esos viajes casi siempre ya tienen la solicitud de
-- cámara del abono «REVISIÓN CÁMARA» (aunque esté anulada porque GEMA lo
-- gestionó): el recobro nuevo no cabía.
--
--   * tipo admite 'caja' (timbradas no cobradas en caja; origen 'cartulina').
--   * Columna generada `ranura`: 'caja' para ese tipo y 'revision' para cámara
--     y cartulina. La unicidad pasa a (fecha_viaje, numero, ranura): cámara y
--     cartulina siguen compartiendo un hilo por viaje, como hasta hoy, y el de
--     caja convive con ellos. Los upsert de la aplicación usan
--     onConflict "fecha_viaje,numero,ranura": aplique esta migración junto con
--     el despliegue.
--   * Novedad de sistema «Timbradas no cobradas en caja» (clave
--     no_cobrado_caja) en el catálogo de la revisión de cartulina.
--
-- Solo cambia una tabla que ya tiene sus GRANT y agrega una fila al catálogo.
-- Idempotente.

BEGIN;

-- ── 1. El tipo admite 'caja' ─────────────────────────────────────────────────

ALTER TABLE tesoreria_camaras_solicitudes DROP CONSTRAINT IF EXISTS tesoreria_camaras_solicitudes_recobros_check;
ALTER TABLE tesoreria_camaras_solicitudes ADD CONSTRAINT tesoreria_camaras_solicitudes_recobros_check CHECK (
  tipo IN ('camara', 'cartulina', 'caja')
  AND (tipo <> 'caja' OR origen = 'cartulina')
  AND origen IN ('abono_gema', 'cartulina', 'mantenimiento', 'migracion')
  AND (origen <> 'abono_gema' OR (abono_id IS NOT NULL AND abono_fecha IS NOT NULL))
  AND (motivo_solicitud IS NULL OR length(motivo_solicitud) <= 200)
  AND (anulada_motivo IS NULL OR length(anulada_motivo) <= 300)
  AND (conteo_camara IS NULL OR conteo_camara >= 0)
  AND (pasaje IS NULL OR pasaje > 0)
  AND (pasaje_fuente IS NULL OR pasaje_fuente IN ('gema', 'tarifa'))
  AND (valor_recobro IS NULL OR valor_recobro >= 0)
  AND valor_recibido >= 0
  AND (subgerencia_decision IS NULL OR (subgerencia_decision IN ('cobrar', 'no_cobrar') AND resultado = 'sin_conteo'
       AND length(trim(coalesce(subgerencia_nota, ''))) BETWEEN 1 AND 500
       AND subgerencia_por_email IS NOT NULL AND subgerencia_at IS NOT NULL))
  AND (incobrable_autoriza_nombre IS NULL OR length(incobrable_autoriza_nombre) <= 120)
  AND (incobrable_soporte IS NULL OR length(incobrable_soporte) <= 200)
  AND (liquidacion_concepto IS NULL OR liquidacion_concepto IN ('descontado_total', 'descontado_parcial', 'no_descontable', 'otro'))
  AND (liquidacion_valor_descontado IS NULL OR liquidacion_valor_descontado >= 0)
  AND (liquidacion_nota IS NULL OR length(liquidacion_nota) <= 500)
);

-- ── 2. Un hilo de revisión y uno de caja por viaje ───────────────────────────

ALTER TABLE tesoreria_camaras_solicitudes
  ADD COLUMN IF NOT EXISTS ranura TEXT GENERATED ALWAYS AS (CASE WHEN tipo = 'caja' THEN 'caja' ELSE 'revision' END) STORED;

COMMENT ON COLUMN tesoreria_camaras_solicitudes.ranura IS
  'Hilo del viaje: revision (cámara o cartulina, uno por viaje) o caja (timbradas no cobradas en caja). Único con fecha_viaje y numero.';

-- La unicidad vieja se llama por defecto tesoreria_camaras_solicitudes_fecha_viaje_numero_key;
-- se busca por sus columnas por si tuviera otro nombre.
DO $quitar_unico$
DECLARE r RECORD;
BEGIN
  FOR r IN
    SELECT c.conname
      FROM pg_constraint c
     WHERE c.conrelid = 'tesoreria_camaras_solicitudes'::regclass
       AND c.contype = 'u'
       AND (SELECT array_agg(a.attname::text ORDER BY a.attname)
              FROM unnest(c.conkey) k JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = k)
           = ARRAY['fecha_viaje', 'numero']
  LOOP
    EXECUTE format('ALTER TABLE tesoreria_camaras_solicitudes DROP CONSTRAINT %I', r.conname);
  END LOOP;
END
$quitar_unico$;

ALTER TABLE tesoreria_camaras_solicitudes DROP CONSTRAINT IF EXISTS tesoreria_camaras_solicitudes_viaje_ranura_key;
ALTER TABLE tesoreria_camaras_solicitudes
  ADD CONSTRAINT tesoreria_camaras_solicitudes_viaje_ranura_key UNIQUE (fecha_viaje, numero, ranura);

COMMENT ON COLUMN tesoreria_camaras_solicitudes.tipo IS
  'camara (revisión del video), cartulina (diferencia sin justificar que define la auxiliar) o caja (timbradas que la cartulina física registra y la caja no cobró).';

-- ── 3. Novedad de la revisión de cartulina ───────────────────────────────────

INSERT INTO tesoreria_revision_novedades (clave, nombre, orden, envia_a_camaras, es_sistema, genera_recobro)
VALUES ('no_cobrado_caja', 'Timbradas no cobradas en caja', 66, false, true, false)
ON CONFLICT (clave) DO UPDATE SET es_sistema = true, genera_recobro = false, envia_a_camaras = false;

COMMIT;

-- Verificación: la unicidad nueva y la novedad.
SELECT conname, pg_get_constraintdef(oid) AS definicion
  FROM pg_constraint
 WHERE conrelid = 'tesoreria_camaras_solicitudes'::regclass AND contype = 'u';
SELECT clave, nombre, activo FROM tesoreria_revision_novedades WHERE clave = 'no_cobrado_caja';
SELECT ranura, tipo, count(*) FROM tesoreria_camaras_solicitudes GROUP BY 1, 2 ORDER BY 1, 2;
