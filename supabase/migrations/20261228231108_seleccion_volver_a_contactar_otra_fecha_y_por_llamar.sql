-- seleccion volver a contactar otra fecha y por llamar
--
-- Contexto (revisión del proceso, 28-dic-2026, puntos 7, 8 y 9):
--  1. «Volver a contactar el…»: una fecha en el proceso (abierto o cerrado). Ese día
--     Gestivo le escribe. 11 personas dijeron que podían en enero o más adelante y
--     nadie quedaba encargado de escribirles.
--  2. A quien no asistió a la prueba, o pidió otra fecha y no la acordó, se le ofrece
--     otra al día siguiente. De 22 que faltaron no volvió ninguno.
--  3. Lista «Por llamar»: lo que necesita una llamada queda anotado hasta que alguien
--     diga que ya llamó. 54 promesas del asistente («una persona te va a llamar») sin rastro.
--
-- Todas las horas y los topes se cambian en Selección › Tiempos y reglas, y los textos
-- en Selección › Mensajes. Las dos plantillas de Meta (sel_volver_a_contactar y
-- sel_cita_otra_fecha) hay que enviarlas a aprobación desde Mensajes: mientras no
-- estén aprobadas, a quien no escribió en las últimas 24 horas no le sale el mensaje
-- y la persona queda en «Por llamar».
--
-- Se puede aplicar antes de publicar: el código anterior no usa nada de esto.
-- Idempotente.

-- 1. La fecha para volver a contactarlo.
ALTER TABLE procesos_contratacion
  ADD COLUMN IF NOT EXISTS volver_a_contactar date,
  ADD COLUMN IF NOT EXISTS volver_a_contactar_nota text,
  ADD COLUMN IF NOT EXISTS volver_a_contactar_por text,
  ADD COLUMN IF NOT EXISTS volver_a_contactar_at timestamptz;
COMMENT ON COLUMN procesos_contratacion.volver_a_contactar IS 'Día en que Gestivo le vuelve a escribir.';
COMMENT ON COLUMN procesos_contratacion.volver_a_contactar_at IS 'Cuándo se atendió esa fecha (salió el mensaje o quedó en «Por llamar»); NULL = pendiente.';
CREATE INDEX IF NOT EXISTS idx_procesos_volver_a_contactar
  ON procesos_contratacion (volver_a_contactar) WHERE volver_a_contactar IS NOT NULL AND volver_a_contactar_at IS NULL;

-- 2. Las veces que se le ofreció otra fecha para esa cita.
ALTER TABLE seleccion_citas
  ADD COLUMN IF NOT EXISTS oferta_paso smallint NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS oferta_at timestamptz,
  ADD COLUMN IF NOT EXISTS oferta_fecha date;
COMMENT ON COLUMN seleccion_citas.oferta_paso IS 'Veces que se le ofreció otra fecha; 99 = quedó en «Por llamar».';

-- 3. Por llamar.
CREATE TABLE IF NOT EXISTS seleccion_llamadas (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  proceso_id uuid REFERENCES procesos_contratacion(id) ON DELETE CASCADE,
  conversacion_id uuid REFERENCES wa_conversaciones(id) ON DELETE CASCADE,
  motivo text NOT NULL CHECK (motivo IN ('no_confirmo', 'propuesta', 'otra_fecha', 'promesa', 'espera', 'volver')),
  detalle text,
  estado text NOT NULL DEFAULT 'pendiente' CHECK (estado IN ('pendiente', 'hecha', 'resuelta')),
  intentos smallint NOT NULL DEFAULT 0,
  ultimo_intento_at timestamptz,
  resultado text CHECK (resultado IN ('contesto', 'no_contesto', 'numero_malo')),
  nota text,
  cerrada_at timestamptz,
  cerrada_por text,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (proceso_id IS NOT NULL OR conversacion_id IS NOT NULL)
);
COMMENT ON TABLE seleccion_llamadas IS 'Aspirantes que esperan una llamada de Gestión Humana. «hecha»: la registró una persona; «resuelta»: dejó de hacer falta.';
-- Una pendiente por persona: por proceso y, si todavía no tiene, por chat.
CREATE UNIQUE INDEX IF NOT EXISTS uq_seleccion_llamadas_proceso ON seleccion_llamadas (proceso_id) WHERE estado = 'pendiente' AND proceso_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS uq_seleccion_llamadas_chat ON seleccion_llamadas (conversacion_id) WHERE estado = 'pendiente' AND conversacion_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_seleccion_llamadas_cerradas ON seleccion_llamadas (cerrada_at DESC) WHERE estado <> 'pendiente';

ALTER TABLE seleccion_llamadas ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON seleccion_llamadas FROM anon, public, authenticated;
GRANT ALL ON seleccion_llamadas TO service_role;

-- 4. Las opciones.
INSERT INTO seleccion_ajustes (clave, grupo, nombre, orden, valor, valor_sugerido, unidad, origen, entrega)
VALUES
  ('otra_fecha_activa', 'regla', 'Ofrecer otra fecha a quien no asistió o pidió cambio', 101,
   'true'::jsonb, 'true'::jsonb, 'si_no', 'Revisión del proceso, 28-dic-2026', 2),
  ('otra_fecha_hora', 'tiempo', 'Hora para ofrecer otra fecha, desde el día siguiente', 102,
   '"09:00"'::jsonb, '"09:00"'::jsonb, 'hora', 'Revisión del proceso, 28-dic-2026', 2),
  ('otra_fecha_intentos', 'regla', 'Veces que se le ofrece otra fecha', 103,
   '2'::jsonb, '2'::jsonb, 'numero', 'Revisión del proceso, 28-dic-2026', 2),
  ('otra_fecha_horas', 'tiempo', 'Horas entre una oferta de fecha y la siguiente', 104,
   '48'::jsonb, '48'::jsonb, 'horas', 'Revisión del proceso, 28-dic-2026', 2),
  ('volver_a_contactar_hora', 'tiempo', 'Hora para volver a contactar', 105,
   '"09:00"'::jsonb, '"09:00"'::jsonb, 'hora', 'Revisión del proceso, 28-dic-2026', 2),
  ('por_llamar_horas', 'tiempo', 'Horas esperando a una persona para pasar a «Por llamar»', 106,
   '24'::jsonb, '24'::jsonb, 'horas', 'Revisión del proceso, 28-dic-2026', 2)
ON CONFLICT (clave) DO NOTHING;

-- 5. Los mensajes.
INSERT INTO seleccion_mensajes (clave, nombre, cuando, orden, texto, texto_sugerido, modo, variables,
  plantilla_nombre, plantilla_variables, plantilla_botones, plantilla_categoria, plantilla_estado)
VALUES
  ('cita_otra_fecha', 'Otra fecha para la prueba', 'No asistió, o pidió otra fecha y no la acordó: desde el día siguiente, a la hora del ajuste', 81,
   $t$Hola, {nombre}. Todavía puedes presentar tu prueba de manejo en La Carolina 🚌
📍 *Lugar:* {direccion}
¿Puedes venir el *{fecha} a las {hora}*? Respóndenos por aquí, por favor.$t$,
   $t$Hola, {nombre}. Todavía puedes presentar tu prueba de manejo en La Carolina 🚌
📍 *Lugar:* {direccion}
¿Puedes venir el *{fecha} a las {hora}*? Respóndenos por aquí, por favor.$t$,
   'automatico', ARRAY['nombre', 'direccion', 'fecha', 'hora'],
   'sel_cita_otra_fecha', ARRAY['nombre', 'direccion', 'fecha', 'hora'],
   ARRAY['Sí, puedo', 'Necesito otra fecha'], 'UTILITY', NULL),
  ('volver_a_contactar', 'Volver a contactar', 'El día elegido en «Volver a contactar el…», a la hora del ajuste', 82,
   $t$Hola, {nombre}. Quedamos en volver a escribirte sobre tu proceso como conductor en La Carolina 🚌
¿Quieres continuar? Respóndenos por aquí y seguimos.$t$,
   $t$Hola, {nombre}. Quedamos en volver a escribirte sobre tu proceso como conductor en La Carolina 🚌
¿Quieres continuar? Respóndenos por aquí y seguimos.$t$,
   'automatico', ARRAY['nombre'],
   'sel_volver_a_contactar', ARRAY['nombre'],
   ARRAY['Sí, quiero continuar', 'Ya no me interesa'], 'MARKETING', NULL)
ON CONFLICT (clave) DO NOTHING;

NOTIFY pgrst, 'reload schema';

-- Comprobación: seis opciones, dos mensajes y la tabla vacía.
SELECT 'opciones' AS que, count(*) FROM seleccion_ajustes
WHERE clave IN ('otra_fecha_activa', 'otra_fecha_hora', 'otra_fecha_intentos', 'otra_fecha_horas', 'volver_a_contactar_hora', 'por_llamar_horas')
UNION ALL SELECT 'mensajes', count(*) FROM seleccion_mensajes WHERE clave IN ('cita_otra_fecha', 'volver_a_contactar')
UNION ALL SELECT 'llamadas', count(*) FROM seleccion_llamadas;
