-- recobros los anulados liberan la ranura del viaje
--
-- Contexto: con la migración 20261216200809 cada viaje tiene un hilo de
-- revisión (cámara o cartulina) y uno de caja. Una solicitud anulada seguía
-- ocupando su hilo: si la auxiliar volvía a marcar el viaje con «Recobro por
-- cartulina» o «Timbradas no cobradas en caja», el recobro no se creaba
-- («duplicate key … tesoreria_camaras_solicitudes_viaje_ranura_key»). Pasaba
-- desde antes con el recobro por cartulina en viajes cuya solicitud de cámara
-- del abono quedó anulada porque GEMA lo gestionó.
--
-- Ahora la ranura de una solicitud anulada es propia ('anulada:<id>'), así que
-- deja libre el hilo del viaje. La carga de abonos de GEMA no cambia: sigue
-- sin abrir otra solicitud para un viaje que ya tuvo una, aunque esté anulada
-- (lo decide la aplicación, no la unicidad).
--
-- Va después de 20261216200809. Solo cambia una columna generada de una tabla
-- que ya tiene sus GRANT. Idempotente.

BEGIN;

ALTER TABLE tesoreria_camaras_solicitudes DROP CONSTRAINT IF EXISTS tesoreria_camaras_solicitudes_viaje_ranura_key;
ALTER TABLE tesoreria_camaras_solicitudes DROP COLUMN IF EXISTS ranura;

ALTER TABLE tesoreria_camaras_solicitudes
  ADD COLUMN ranura TEXT GENERATED ALWAYS AS (
    CASE
      WHEN anulada_at IS NOT NULL THEN 'anulada:' || id::text
      WHEN tipo = 'caja' THEN 'caja'
      ELSE 'revision'
    END
  ) STORED;

COMMENT ON COLUMN tesoreria_camaras_solicitudes.ranura IS
  'Hilo del viaje: revision (cámara o cartulina, uno por viaje) o caja (timbradas no cobradas en caja). Único con fecha_viaje y numero. Una solicitud anulada toma una ranura propia (anulada:<id>) y deja libre el hilo.';

ALTER TABLE tesoreria_camaras_solicitudes
  ADD CONSTRAINT tesoreria_camaras_solicitudes_viaje_ranura_key UNIQUE (fecha_viaje, numero, ranura);

COMMIT;

-- Verificación: la unicidad y cómo quedan repartidas las ranuras.
SELECT conname, pg_get_constraintdef(oid) AS definicion
  FROM pg_constraint
 WHERE conrelid = 'tesoreria_camaras_solicitudes'::regclass AND contype = 'u';
SELECT CASE WHEN ranura LIKE 'anulada:%' THEN 'anulada:<id>' ELSE ranura END AS ranura, tipo, count(*)
  FROM tesoreria_camaras_solicitudes GROUP BY 1, 2 ORDER BY 1, 2;
