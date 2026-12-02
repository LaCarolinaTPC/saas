-- recobros cierre manual de lo reportado antes del 1 de diciembre sin gestionar
--
-- Contexto: desde el 1-dic-2026 Caja hace el seguimiento de los recobros y la
-- página de Recobros solo muestra lo reportado desde ese día (decisión de
-- Tesorería del 2-dic). Lo reportado antes por Revisión cartulina que nadie
-- gestionó (61 recobros sin abono en GEMA al 2-dic, 6 de ellos sin valor) quedaba abierto para
-- siempre. Tesorería decidió cerrarlo con un estado propio, «Cierre manual»,
-- distinto del cobro y del incobrable autorizado, para que no se confunda con
-- plata recibida ni con una autorización de subgerencia.
--
--   * cobro_estado admite 'cierre_manual' con la nota que explica el cierre.
--   * La bitácora de la solicitud admite el evento 'cierre_manual'.
--   * Se cierran los recobros sin abono, reportados antes del 1-dic (día de
--     Bogotá), habilitados, sin cerrar y sin pago completo.
--
-- Solo cambia restricciones y filas de una tabla que ya tiene sus GRANT.
-- Idempotente: una segunda corrida no encuentra nada abierto que cerrar.

BEGIN;

-- ── 1. El cobro admite el cierre manual ──────────────────────────────────────

ALTER TABLE tesoreria_camaras_solicitudes DROP CONSTRAINT IF EXISTS tesoreria_camaras_solicitudes_cobro_check;
ALTER TABLE tesoreria_camaras_solicitudes ADD CONSTRAINT tesoreria_camaras_solicitudes_cobro_check CHECK (
  cobro_estado IS NULL
  OR ((resultado = 'recobro' OR (resultado = 'sin_conteo' AND subgerencia_decision = 'cobrar'))
      AND (
        (cobro_estado = 'cobrado'
          AND cobro_valor > 0
          AND cobro_fecha IS NOT NULL
          AND length(trim(coalesce(cobro_soporte, ''))) BETWEEN 1 AND 100)
        OR (cobro_estado = 'incobrable'
          AND length(trim(coalesce(incobrable_motivo, ''))) BETWEEN 1 AND 500
          AND incobrable_autorizado_por_email IS NOT NULL
          AND incobrable_autorizado_at IS NOT NULL)
        OR (cobro_estado = 'liquidacion_definitiva'
          AND liquidacion_concepto IS NOT NULL
          AND liquidacion_valor_descontado IS NOT NULL
          AND length(trim(coalesce(liquidacion_soporte, ''))) BETWEEN 1 AND 100
          AND liquidacion_por_email IS NOT NULL
          AND liquidacion_at IS NOT NULL)
        OR (cobro_estado = 'cierre_manual'
          AND length(trim(coalesce(cobro_nota, ''))) BETWEEN 1 AND 500
          AND cobro_at IS NOT NULL)))
);

-- ── 2. La bitácora admite el evento ──────────────────────────────────────────

ALTER TABLE tesoreria_camaras_solicitudes_eventos
  DROP CONSTRAINT IF EXISTS tesoreria_camaras_solicitudes_eventos_accion_check;
ALTER TABLE tesoreria_camaras_solicitudes_eventos
  ADD CONSTRAINT tesoreria_camaras_solicitudes_eventos_accion_check CHECK (accion IN (
    'visto', 'cobro_registrado', 'cobro_corregido', 'migrado_a_seguimiento',
    'incobrable_solicitado', 'incobrable_autorizado', 'incobrable_rechazado', 'incobrable_reabierto',
    'solicitud_creada', 'solicitud_anulada', 'revision_tomada', 'revision_resuelta',
    'subgerencia_decidio', 'correccion_solicitada', 'correccion_aprobada', 'correccion_rechazada',
    'liquidacion_marcada', 'liquidacion_cerrada', 'pago_registrado', 'rescate_migracion',
    'cierre_manual'
  ));

-- ── 3. Cierre de lo reportado antes del 1-dic sin gestionar ──────────────────

WITH cerrados AS (
  UPDATE tesoreria_camaras_solicitudes s
     SET cobro_estado = 'cierre_manual',
         cobro_nota   = 'Cierre manual: reportado antes del control de Caja (1-dic-2026) y sin gestionar. Decisión de Tesorería del 2-dic-2026.',
         cobro_at     = now()
   WHERE s.cobro_estado IS NULL
     AND s.anulada_at IS NULL
     AND s.abono_id IS NULL
     AND s.solicitado_at < TIMESTAMPTZ '2026-12-01 00:00:00-05'
     AND (s.resultado = 'recobro' OR (s.resultado = 'sin_conteo' AND s.subgerencia_decision = 'cobrar'))
     -- Sin valor (recobro sin conteo) también sigue abierto.
     AND (s.valor_recobro IS NULL OR coalesce(s.valor_recibido, 0) < s.valor_recobro)
  RETURNING s.id, s.valor_recobro, s.valor_recibido
)
INSERT INTO tesoreria_camaras_solicitudes_eventos (solicitud_id, accion, antes, despues, usuario_email)
SELECT id, 'cierre_manual', NULL,
       jsonb_build_object('motivo', 'Reportado antes del 1-dic-2026 sin gestionar',
                          'valor_recobro', valor_recobro, 'valor_recibido', valor_recibido),
       NULL
  FROM cerrados;

COMMENT ON COLUMN tesoreria_camaras_solicitudes.cobro_estado IS
  'Cierre del recobro: cobrado, incobrable (autorizado por subgerencia), liquidacion_definitiva o cierre_manual (decisión de Tesorería, con la razón en cobro_nota). Nulo mientras sigue abierto.';

COMMIT;

-- Verificación: el 2-dic debían quedar 61 en cierre manual ($2.176.900).
SELECT cobro_estado, count(*) AS recobros, sum(coalesce(valor_recobro, 0) - coalesce(valor_recibido, 0)) AS saldo
  FROM tesoreria_camaras_solicitudes
 WHERE cobro_estado = 'cierre_manual'
 GROUP BY cobro_estado;
