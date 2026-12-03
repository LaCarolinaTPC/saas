-- recobros reabrir 502 y 780 para Caja
--
-- Contexto: el cierre manual del 2-dic (20261202185537) cerró todo lo
-- reportado antes del 1-dic sin gestionar. Dos de esos recobros los reportó la
-- auxiliar el 30-nov pero Cámaras los confirmó ya en diciembre, horas antes
-- del cierre, así que Caja nunca los vio:
--   * 502 (WGD223), viaje del 28-nov, solicitud 1887229: diferencia 7, $25.900.
--   * 780 (UYY768), viaje del 28-nov, solicitud 1887315: diferencia 6, $22.200.
-- Tesorería decidió el 3-dic reabrirlos para que Caja los cobre.
--
-- La página de Recobros y el control de Caja deciden por la fecha de reporte,
-- que para estos dos es el 30-nov. Para no falsear esa fecha se agrega
-- caja_desde: el día en que el recobro entró al control de Caja cuando no es
-- el de la solicitud. Solo la llevan los recobros que Tesorería reabre.
--
-- Solo cambia columnas, restricciones y filas de tablas que ya tienen sus GRANT.
-- Idempotente: una segunda corrida no encuentra nada en cierre manual que reabrir.

BEGIN;

-- ── 1. Entrada a Caja distinta de la fecha de reporte ────────────────────────

ALTER TABLE tesoreria_camaras_solicitudes ADD COLUMN IF NOT EXISTS caja_desde date;

COMMENT ON COLUMN tesoreria_camaras_solicitudes.caja_desde IS
  'Día (Bogotá) en que el recobro entró al control de Caja cuando no es el de la solicitud: recobros reportados antes del 1-dic-2026 que Tesorería reabrió para cobro. Nulo: cuenta la fecha de la solicitud.';

-- ── 2. La bitácora admite la reapertura ──────────────────────────────────────

ALTER TABLE tesoreria_camaras_solicitudes_eventos
  DROP CONSTRAINT IF EXISTS tesoreria_camaras_solicitudes_eventos_accion_check;
ALTER TABLE tesoreria_camaras_solicitudes_eventos
  ADD CONSTRAINT tesoreria_camaras_solicitudes_eventos_accion_check CHECK (accion IN (
    'visto', 'cobro_registrado', 'cobro_corregido', 'migrado_a_seguimiento',
    'incobrable_solicitado', 'incobrable_autorizado', 'incobrable_rechazado', 'incobrable_reabierto',
    'solicitud_creada', 'solicitud_anulada', 'revision_tomada', 'revision_resuelta',
    'subgerencia_decidio', 'correccion_solicitada', 'correccion_aprobada', 'correccion_rechazada',
    'liquidacion_marcada', 'liquidacion_cerrada', 'pago_registrado', 'rescate_migracion',
    'cierre_manual', 'reabierto_caja'
  ));

-- ── 3. Reapertura del 502 y el 780 ───────────────────────────────────────────

WITH reabiertos AS (
  UPDATE tesoreria_camaras_solicitudes s
     SET cobro_estado = NULL,
         cobro_nota   = NULL,
         cobro_at     = NULL,
         caja_desde   = DATE '2026-12-03'
   WHERE s.id IN ('b8d7c2f7-8f66-4f3e-81eb-8dec1d3f95e3',   -- 502, solicitud 1887229
                  '479cc0e6-9096-473c-9f4e-d0dceb9d5586')   -- 780, solicitud 1887315
     AND s.cobro_estado = 'cierre_manual'
  RETURNING s.id, s.vehiculo_codigo, s.valor_recobro
)
INSERT INTO tesoreria_camaras_solicitudes_eventos (solicitud_id, accion, antes, despues, usuario_email)
SELECT id, 'reabierto_caja',
       jsonb_build_object('cobro_estado', 'cierre_manual'),
       jsonb_build_object('motivo', 'Confirmado por Cámaras en diciembre; Tesorería lo reabre para cobro de Caja (3-dic-2026)',
                          'caja_desde', '2026-12-03', 'valor_recobro', valor_recobro),
       NULL
  FROM reabiertos;

COMMIT;

-- Verificación: deben salir 2 filas, sin cobro_estado, con caja_desde 2026-12-03.
SELECT vehiculo_codigo, numero, fecha_viaje, valor_recobro, cobro_estado, caja_desde
  FROM tesoreria_camaras_solicitudes
 WHERE id IN ('b8d7c2f7-8f66-4f3e-81eb-8dec1d3f95e3', '479cc0e6-9096-473c-9f4e-d0dceb9d5586');
