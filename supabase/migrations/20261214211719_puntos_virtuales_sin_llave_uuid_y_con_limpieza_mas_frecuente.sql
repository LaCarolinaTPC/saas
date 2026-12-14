-- Puntos virtuales: sin la llave uuid y con limpieza más frecuente
--
-- Guardar un día de GEMA pasó de ~30 s (octubre) a ~150 s (diciembre) y la
-- sincronización se quedaba sin tiempo. Medido en producción el 14-dic-2026:
--
--   * puntos_virtuales_pkey (id uuid al azar): 900 MB, CERO usos y el 80 % de
--     las lecturas de disco de los índices de la tabla (26,2 M de 32,8 M de
--     bloques). Cada evento nuevo cae en un punto al azar de ese índice, que
--     no cabe en los 128 MB de memoria de la base (21 GB).
--   * 2,2 M de filas muertas y la última limpieza automática es del 10-nov: con
--     el umbral por defecto (20 %) solo corre cada ~5 M de filas muertas.
--
-- Nada usa `id`: la sincronización, el API externo, el MCP y las funciones
-- identifican el evento por `numero`, que es NOT NULL y tiene su propia llave
-- única (puntos_virtuales_numero_key). La columna `id` se deja como está.
--
-- Quitar la llave es inmediato y no borra datos. Se puede correr más de una vez.
-- Córrala fuera de las 3 a. m.: la limpieza automática arranca poco después.
--
-- Para deshacerlo (tarda varios minutos y bloquea la tabla):
--   ALTER TABLE puntos_virtuales ADD CONSTRAINT puntos_virtuales_pkey PRIMARY KEY (id);

-- Si la tabla está ocupada, falla a los 10 s en vez de frenar a los demás.
SET LOCAL lock_timeout = '10s';

-- La tabla sigue teniendo identidad propia para UPDATE y DELETE replicados.
ALTER TABLE puntos_virtuales REPLICA IDENTITY USING INDEX puntos_virtuales_numero_key;

ALTER TABLE puntos_virtuales DROP CONSTRAINT IF EXISTS puntos_virtuales_pkey;

-- Limpieza cada ~2 % de filas muertas (~500.000) en vez del 20 % (~5 M).
ALTER TABLE puntos_virtuales SET (
  autovacuum_vacuum_scale_factor = 0.02,
  autovacuum_analyze_scale_factor = 0.02
);

-- Comprobación: no debe aparecer puntos_virtuales_pkey.
SELECT indexrelname AS indice, pg_size_pretty(pg_relation_size(indexrelid)) AS tamano
FROM pg_stat_user_indexes
WHERE schemaname = 'public' AND relname = 'puntos_virtuales'
ORDER BY pg_relation_size(indexrelid) DESC;
