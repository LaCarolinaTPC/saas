-- seleccion regularizar procesos ya contratados o rechazados
--
-- Contexto: con el proceso nuevo de Selección, Candidatos muestra como «en
-- curso» a personas que ya fueron contratadas o rechazadas antes. Viene del
-- proceso anterior: el resultado se marcaba en el tablero antiguo
-- (candidate_vacancy.current_stage) o la persona simplemente entró a trabajar,
-- pero el proceso se quedó en «Citado», «Preselección», etc. En producción, el
-- 30-nov-2026: 429 procesos abiertos; 12 con la postulación en «contratado»,
-- 17 de conductores activos que ingresaron después de creado el proceso y 28
-- con la postulación en «rechazado».
--
-- Qué hace, solo con procesos que siguen abiertos:
--   * Contratado: la postulación del proceso está en «contratado», o la cédula
--     es de un conductor ACTIVO que ingresó en la fecha del proceso o después.
--     La fecha de contrato, si falta, es la de ingreso del conductor.
--   * Cierre («No se ajusta al perfil»: el tablero anterior no guardó el
--     motivo): la postulación está en «rechazado» y no es de los de arriba.
--   * Deja lo mismo que el sistema al cambiar de estado: el evento en la línea
--     de tiempo, la etapa del tablero antiguo y las citas vivas canceladas.
--
-- Va por SQL y no por la pantalla a propósito: no exige las condiciones nuevas
-- para contratar, no da de alta conductores (ya existen) y no le envía ningún
-- mensaje al aspirante. No toca a los conductores retirados ni a los abiertos
-- sin señal.
--
-- Se corre entero de una vez. Se puede repetir: la segunda vez no encuentra
-- procesos abiertos con esas señales y no cambia nada. Para deshacer, los
-- eventos con detalle.regularizacion = '30-nov-2026' guardan el estado anterior.
--
-- VISTA PREVIA (opcional, no cambia nada): corra solo el bloque «CREATE TEMP
-- TABLE … ;» de abajo y luego
--   SELECT nombre, cedula, estado_anterior, estado_nuevo, senal, fecha_ingreso FROM _regularizar ORDER BY estado_nuevo, nombre;

BEGIN;

CREATE TEMP TABLE _regularizar ON COMMIT DROP AS
WITH abiertos AS (
  SELECT p.id, p.nombre, p.cedula, p.estado, p.candidate_id, p.vacancy_id, p.fecha_creacion, p.created_at,
         regexp_replace(coalesce(p.cedula, ''), '\D', '', 'g') AS cedula_limpia
  FROM procesos_contratacion p
  WHERE p.estado NOT IN ('contratado', 'cierre')
),
etapa AS (
  SELECT a.id, cv.current_stage
  FROM abiertos a
  JOIN candidate_vacancy cv ON cv.candidate_id = a.candidate_id AND cv.vacancy_id = a.vacancy_id
),
conductor AS (
  -- El ingreso más reciente del conductor activo con esa cédula.
  SELECT a.id, max(coalesce(c.fecha_reingreso, c.fecha_ingreso)) AS fecha_ingreso
  FROM abiertos a
  JOIN conductores c ON regexp_replace(coalesce(c.cedula::text, ''), '\D', '', 'g') = a.cedula_limpia
  WHERE a.cedula_limpia <> ''
    AND upper(coalesce(c.estado, '')) = 'ACTIVO'
    AND coalesce(c.fecha_reingreso, c.fecha_ingreso) >= coalesce(a.fecha_creacion, a.created_at::date)
  GROUP BY a.id
)
SELECT a.id, a.nombre, a.cedula, a.candidate_id, a.vacancy_id,
       a.estado AS estado_anterior,
       CASE WHEN e.current_stage = 'contratado' OR c.id IS NOT NULL THEN 'contratado' ELSE 'cierre' END AS estado_nuevo,
       CASE
         WHEN e.current_stage = 'contratado' AND c.id IS NOT NULL THEN 'contratado en el tablero anterior y conductor activo'
         WHEN e.current_stage = 'contratado' THEN 'contratado en el tablero anterior'
         WHEN c.id IS NOT NULL THEN 'conductor activo que ingresó después de creado el proceso'
         ELSE 'rechazado en el tablero anterior'
       END AS senal,
       c.fecha_ingreso
FROM abiertos a
LEFT JOIN etapa e ON e.id = a.id
LEFT JOIN conductor c ON c.id = a.id
WHERE e.current_stage IN ('contratado', 'rechazado') OR c.id IS NOT NULL;

-- 1. El estado del proceso.
UPDATE procesos_contratacion p
SET estado = r.estado_nuevo,
    causa_no_contrato = CASE WHEN r.estado_nuevo = 'cierre' THEN 'No se ajusta al perfil' ELSE NULL END,
    fecha_contrato = CASE WHEN r.estado_nuevo = 'contratado' THEN coalesce(p.fecha_contrato, r.fecha_ingreso) ELSE p.fecha_contrato END,
    observacion = CASE
      WHEN r.estado_nuevo = 'cierre' THEN left(
        concat_ws(E'\n', nullif(btrim(coalesce(p.observacion, '')), ''),
                  'Cierre 30/11/2026: No se ajusta al perfil (rechazado en el tablero anterior)'), 2000)
      ELSE p.observacion
    END,
    updated_at = now()
FROM _regularizar r
WHERE p.id = r.id AND p.estado NOT IN ('contratado', 'cierre');

-- 2. El rastro en la línea de tiempo (y lo que permite deshacerlo).
INSERT INTO procesos_contratacion_eventos (proceso_id, tipo, estado_anterior, estado_nuevo, causa, detalle, actor, usuario_email)
SELECT r.id, 'estado', r.estado_anterior, r.estado_nuevo,
       CASE WHEN r.estado_nuevo = 'cierre' THEN 'No se ajusta al perfil' END,
       jsonb_build_object('regularizacion', '30-nov-2026', 'senal', r.senal,
                          'motivo', 'El proceso seguía abierto aunque ya tenía resultado antes del proceso nuevo de Selección.'),
       'sistema', NULL
FROM _regularizar r;

-- 3. La etapa del tablero antiguo, como la deja el sistema (cierre = rechazado).
UPDATE candidate_vacancy cv
SET current_stage = CASE WHEN r.estado_nuevo = 'contratado' THEN 'contratado' ELSE 'rechazado' END,
    updated_at = now()
FROM _regularizar r
WHERE cv.candidate_id = r.candidate_id AND cv.vacancy_id = r.vacancy_id
  AND cv.current_stage IS DISTINCT FROM CASE WHEN r.estado_nuevo = 'contratado' THEN 'contratado' ELSE 'rechazado' END;

-- 4. Citas que seguían en pie: canceladas, para que el cron no las recuerde ni las marque «No asistió».
UPDATE seleccion_citas c
SET estado = 'cancelada'
FROM _regularizar r
WHERE c.proceso_id = r.id AND c.estado IN ('programada', 'confirmada', 'pide_otra_fecha');

-- Resumen de lo que cambió y de lo que queda abierto.
SELECT
  (SELECT count(*) FROM _regularizar WHERE estado_nuevo = 'contratado') AS pasaron_a_contratado,
  (SELECT count(*) FROM _regularizar WHERE estado_nuevo = 'cierre') AS pasaron_a_cierre,
  (SELECT count(*) FROM procesos_contratacion WHERE estado NOT IN ('contratado', 'cierre')) AS siguen_abiertos;

COMMIT;
