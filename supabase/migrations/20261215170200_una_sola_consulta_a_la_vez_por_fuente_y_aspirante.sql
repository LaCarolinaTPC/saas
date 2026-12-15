-- Una sola consulta a la vez por fuente y aspirante (15-dic-2026)
--
-- Contexto: cada mensaje del aspirante mientras se revisaban sus datos (un «👍», un «Ok») volvía a
-- lanzar el SIMIT, la Policía, la Procuraduría, la Contraloría y el RNMC, porque lo que todavía no ha
-- respondido no está en verificaciones_externas. Entre el 30-nov y el 15-dic se pagaron así 103 de las
-- 531 consultas que respondió Croma. Esta tabla dice qué se está consultando en este momento: una fila
-- por fuente mientras dura la consulta; al terminar se borra. Si el proceso se corta a la mitad, a los
-- 5 minutos otra consulta la puede tomar. Sin esta migración todo sigue como antes (sin el candado).
--
-- Tabla nueva: lleva su GRANT a service_role. Idempotente.

CREATE TABLE IF NOT EXISTS seleccion_consultas_en_curso (
  proceso_id  UUID NOT NULL REFERENCES procesos_contratacion(id) ON DELETE CASCADE,
  fuente      TEXT NOT NULL,
  desde       TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (proceso_id, fuente)
);

ALTER TABLE seleccion_consultas_en_curso ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON seleccion_consultas_en_curso FROM anon, authenticated, public;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE seleccion_consultas_en_curso TO service_role;
COMMENT ON TABLE seleccion_consultas_en_curso IS
  'Consultas de antecedentes que se están haciendo ahora mismo: evita pagar dos veces la misma cuando el aspirante escribe varios mensajes seguidos. Se vacía sola.';
