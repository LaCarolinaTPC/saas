-- ============================================================
-- Copia de producción a desarrollo: funciones de apoyo.
--
-- SOLO PARA LA BASE DE DESARROLLO. No es una migración y no debe correrse en
-- producción: por eso no está en supabase/migrations. Si se pega por error en
-- producción, el primer bloque lo detiene sin crear nada.
--
-- Pegar entero en: Studio de desarrollo → SQL Editor. Se corre una sola vez
-- (repetirlo no daña nada). Lo usa Configuración › Copiar de producción.
-- ============================================================

DO $$
BEGIN
  IF to_regclass('public.tlm_usuarios') IS NOT NULL
     OR to_regclass('public.biometrico_marcaciones_respaldo_20261020') IS NULL THEN
    RAISE EXCEPTION 'Esta no parece la base de DESARROLLO. No se instaló nada.';
  END IF;
  IF NOT (SELECT rolsuper FROM pg_roles WHERE rolname = current_user) THEN
    RAISE EXCEPTION 'El usuario % no puede pausar las llaves foráneas. Corra el script en el SQL Editor del Studio de desarrollo.', current_user;
  END IF;
END $$;

-- Última copia de cada tabla, para verla en pantalla.
CREATE TABLE IF NOT EXISTS public.dev_copia_estado (
  tabla        text PRIMARY KEY,
  estado       text NOT NULL DEFAULT 'pendiente',
  desde        date,
  hasta        date,
  filas        bigint NOT NULL DEFAULT 0,
  rechazadas   bigint NOT NULL DEFAULT 0,
  detalle      text,
  actualizada_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.dev_copia_estado ENABLE ROW LEVEL SECURITY;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.dev_copia_estado TO service_role;

-- Tablas (no vistas) con su llave: la primaria o, si no tiene, un índice único completo.
CREATE OR REPLACE FUNCTION public.dev_copia_tablas()
RETURNS TABLE (tabla text, llave text[], filas bigint, bytes bigint)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
  SELECT c.relname::text,
         COALESCE((
           SELECT array_agg(a.attname::text ORDER BY k.pos)
             FROM (SELECT i.indrelid, i.indkey, i.indnkeyatts
                     FROM pg_index i
                    WHERE i.indrelid = c.oid AND i.indisunique AND i.indisvalid AND i.indimmediate
                      AND i.indpred IS NULL AND i.indexprs IS NULL
                    ORDER BY i.indisprimary DESC, i.indnkeyatts, i.indexrelid
                    LIMIT 1) ix,
                  LATERAL unnest(ix.indkey::int2[]) WITH ORDINALITY k(attnum, pos)
             JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum = k.attnum
            WHERE k.pos <= ix.indnkeyatts
         ), '{}'::text[]),
         GREATEST(c.reltuples, 0)::bigint,
         pg_total_relation_size(c.oid)
    FROM pg_class c
   WHERE c.relnamespace = 'public'::regnamespace
     AND c.relkind IN ('r', 'p') AND NOT c.relispartition
   ORDER BY c.relname
$$;

-- Vacía una tabla. TRUNCATE devuelve el espacio al disco de una vez; si otra
-- tabla la referencia, Postgres no lo permite y se borra fila por fila.
CREATE OR REPLACE FUNCTION public.dev_copia_vaciar(p_tabla text)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public
SET session_replication_role = replica
SET statement_timeout = '15min'
SET lock_timeout = '30s'
AS $$
DECLARE t oid;
BEGIN
  SELECT c.oid INTO t FROM pg_class c
   WHERE c.relnamespace = 'public'::regnamespace AND c.relname = p_tabla AND c.relkind IN ('r', 'p');
  IF t IS NULL THEN RAISE EXCEPTION 'No existe la tabla %', p_tabla; END IF;
  IF EXISTS (SELECT 1 FROM pg_constraint WHERE contype = 'f' AND confrelid = t AND conrelid <> t) THEN
    EXECUTE format('DELETE FROM public.%I WHERE true', p_tabla);
  ELSE
    EXECUTE format('TRUNCATE public.%I', p_tabla);
  END IF;
END $$;

-- Guarda un lote: inserta lo nuevo y actualiza lo que ya está. Llaves foráneas
-- y triggers en pausa, para no depender del orden ni disparar avisos.
CREATE OR REPLACE FUNCTION public.dev_copia_cargar(p_tabla text, p_filas jsonb)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_catalog
SET session_replication_role = replica
SET statement_timeout = '5min'
SET lock_timeout = '30s'
AS $$
DECLARE
  v_llave text[];
  v_cols  text[];
  v_sql   text;
  v_lista text;
  v_valores text;
  v_set   text;
  v_filas jsonb := p_filas;
  f       jsonb;
  bien    bigint := 0;
  mal     bigint := 0;
  motivo  text;
BEGIN
  IF jsonb_typeof(v_filas) <> 'array' OR jsonb_array_length(v_filas) = 0 THEN
    RETURN jsonb_build_object('filas', 0, 'rechazadas', 0);
  END IF;
  SELECT x.llave INTO v_llave FROM public.dev_copia_tablas() x WHERE x.tabla = p_tabla;
  IF NOT FOUND THEN RAISE EXCEPTION 'No existe la tabla %', p_tabla; END IF;

  -- Los chats copiados quedan con la IA en pausa: son personas reales.
  IF p_tabla = 'wa_conversaciones' THEN
    SELECT jsonb_agg(e || '{"agente_pausado": true, "agente_motivo_pausa": "manual"}'::jsonb)
      INTO v_filas FROM jsonb_array_elements(v_filas) e;
  END IF;

  -- Solo columnas que están en las dos bases y que no se calculan solas.
  SELECT array_agg(a.attname::text ORDER BY a.attnum) INTO v_cols
    FROM pg_attribute a
   WHERE a.attrelid = format('public.%I', p_tabla)::regclass
     AND a.attnum > 0 AND NOT a.attisdropped AND a.attgenerated = ''
     AND (v_filas -> 0) ? a.attname::text;
  IF v_cols IS NULL THEN RAISE EXCEPTION 'La tabla % no tiene columnas en común con producción', p_tabla; END IF;

  SELECT string_agg(format('%I', c), ', ') INTO v_lista FROM unnest(v_cols) c;
  -- Un «null» de JSON en un campo obligatorio llega como vacío: se devuelve a «null» de JSON.
  SELECT string_agg(CASE WHEN a.attnotnull AND a.atttypid IN ('jsonb'::regtype, 'json'::regtype)
                         THEN format('COALESCE(%1$I, ''null''::%2$s)', c, a.atttypid::regtype)
                         ELSE format('%I', c) END, ', ' ORDER BY n)
    INTO v_valores
    FROM unnest(v_cols) WITH ORDINALITY u(c, n)
    JOIN pg_attribute a ON a.attrelid = format('public.%I', p_tabla)::regclass AND a.attname = u.c;
  SELECT string_agg(format('%1$I = EXCLUDED.%1$I', c), ', ') INTO v_set
    FROM unnest(v_cols) c
   WHERE c <> ALL (v_llave)
     -- Las numeradas por Postgres (GENERATED ALWAYS, p. ej. accidentes.consecutivo)
     -- se insertan con el número de producción, pero no se dejan actualizar.
     AND NOT EXISTS (SELECT 1 FROM pg_attribute a
                      WHERE a.attrelid = format('public.%I', p_tabla)::regclass
                        AND a.attname = c AND a.attidentity = 'a');

  v_sql := format(
    'INSERT INTO public.%1$I (%2$s) OVERRIDING SYSTEM VALUE SELECT %3$s FROM jsonb_populate_recordset(NULL::public.%1$I, $1)',
    p_tabla, v_lista, v_valores);
  IF cardinality(v_llave) > 0 THEN
    v_sql := v_sql || ' ON CONFLICT (' || (SELECT string_agg(format('%I', c), ', ') FROM unnest(v_llave) c) || ') '
      || CASE WHEN v_set IS NULL THEN 'DO NOTHING' ELSE 'DO UPDATE SET ' || v_set END;
  END IF;

  BEGIN
    EXECUTE v_sql USING v_filas;
    RETURN jsonb_build_object('filas', jsonb_array_length(v_filas), 'rechazadas', 0);
  EXCEPTION WHEN integrity_constraint_violation OR data_exception THEN
    motivo := SQLERRM;
  END;

  -- Alguna fila choca con algo propio de desarrollo: una por una, y se cuentan.
  FOR f IN SELECT e FROM jsonb_array_elements(v_filas) e LOOP
    BEGIN
      EXECUTE v_sql USING jsonb_build_array(f);
      bien := bien + 1;
    EXCEPTION WHEN integrity_constraint_violation OR data_exception THEN
      mal := mal + 1;
      motivo := SQLERRM;
    END;
  END LOOP;
  RETURN jsonb_build_object('filas', bien, 'rechazadas', mal, 'motivo', motivo);
END $$;

-- Al terminar una tabla: los consecutivos siguen después del último copiado.
CREATE OR REPLACE FUNCTION public.dev_copia_cerrar(p_tabla text)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public
SET statement_timeout = '5min'
AS $$
DECLARE r record; v_max bigint; v_ultimo bigint; t regclass := format('public.%I', p_tabla)::regclass;
BEGIN
  FOR r IN
    SELECT DISTINCT a.attname, s.oid::regclass AS secuencia
      FROM pg_attribute a
      JOIN pg_class s ON s.relkind = 'S'
     WHERE a.attrelid = t AND a.attnum > 0 AND NOT a.attisdropped
       AND (EXISTS (SELECT 1 FROM pg_depend d
                     WHERE d.classid = 'pg_class'::regclass AND d.objid = s.oid
                       AND d.refclassid = 'pg_class'::regclass AND d.refobjid = t
                       AND d.refobjsubid = a.attnum AND d.deptype IN ('a', 'i'))
         OR EXISTS (SELECT 1 FROM pg_attrdef ad
                      JOIN pg_depend d ON d.classid = 'pg_attrdef'::regclass AND d.objid = ad.oid
                     WHERE ad.adrelid = t AND ad.adnum = a.attnum
                       AND d.refclassid = 'pg_class'::regclass AND d.refobjid = s.oid))
  LOOP
    EXECUTE format('SELECT max(%I)::bigint FROM %s', r.attname, t) INTO v_max;
    EXECUTE format('SELECT last_value FROM %s', r.secuencia) INTO v_ultimo;
    IF v_max IS NOT NULL AND v_max > v_ultimo THEN PERFORM setval(r.secuencia, v_max, true); END IF;
  END LOOP;
  EXECUTE format('ANALYZE %s', t);
END $$;

REVOKE ALL ON FUNCTION public.dev_copia_tablas(), public.dev_copia_vaciar(text),
  public.dev_copia_cargar(text, jsonb), public.dev_copia_cerrar(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.dev_copia_tablas(), public.dev_copia_vaciar(text),
  public.dev_copia_cargar(text, jsonb), public.dev_copia_cerrar(text) TO service_role;

NOTIFY pgrst, 'reload schema';
