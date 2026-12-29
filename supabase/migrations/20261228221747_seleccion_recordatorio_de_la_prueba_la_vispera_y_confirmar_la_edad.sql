-- seleccion recordatorio de la prueba la vispera y confirmar la edad
--
-- Contexto (revisión del proceso, 28-dic-2026):
--  1. El recordatorio de la prueba sale a las 8:00 del mismo día y nunca alcanzó
--     a los citados del sábado a las 8:00 (0 de 8). Ahora sale también la tarde
--     anterior. Se elige a quién (a todos, solo si es en la mañana, a nadie) y la hora.
--  2. A cuatro personas se les dijo que no cumplían por una edad mal leída. El
--     asistente la confirma antes de decirlo. Se puede apagar.
--  3. El aviso «te esperábamos hoy» salía 3 horas después de la cita y el
--     profesor registra la prueba de la 1:00 entre las 3:48 y las 4:45 p. m.: le
--     llegó a personas que sí vinieron. Pasa a 5 horas (6:00 p. m.; 1:00 p. m. los sábados).
--
-- Los tres se cambian en Selección › Tiempos y reglas, y el texto en Selección › Mensajes.
-- La plantilla de Meta (sel_recordatorio_cita_vispera) hay que enviarla a
-- aprobación desde Mensajes: mientras no esté aprobada, este recordatorio solo
-- sale si la persona escribió en las últimas 24 horas.
--
-- Idempotente. No crea tablas (no hace falta GRANT).

ALTER TABLE seleccion_citas ADD COLUMN IF NOT EXISTS recordatorio_vispera_at timestamptz;
COMMENT ON COLUMN seleccion_citas.recordatorio_vispera_at IS 'Cuándo salió el recordatorio de la tarde anterior a la prueba de manejo.';

INSERT INTO seleccion_ajustes (clave, grupo, nombre, orden, valor, valor_sugerido, unidad, origen, entrega)
VALUES
  ('recordatorio_vispera', 'regla', 'Recordar la prueba de manejo la tarde anterior', 123,
   '"siempre"'::jsonb, '"siempre"'::jsonb, 'opcion', 'Revisión del proceso, 28-dic-2026', 2),
  ('recordatorio_vispera_hora', 'tiempo', 'Hora del recordatorio de la tarde anterior', 124,
   '"18:00"'::jsonb, '"18:00"'::jsonb, 'hora', 'Revisión del proceso, 28-dic-2026', 2),
  ('confirmar_edad', 'regla', 'Confirmar la edad antes de decir que no cumple', 125,
   'true'::jsonb, 'true'::jsonb, 'si_no', 'Revisión del proceso, 28-dic-2026', 1)
ON CONFLICT (clave) DO NOTHING;

-- Solo si sigue en el valor de antes: lo que Gestión Humana haya ajustado se respeta.
UPDATE seleccion_ajustes
SET valor = CASE WHEN valor = '180'::jsonb THEN '300'::jsonb ELSE valor END,
    valor_sugerido = '300'::jsonb
WHERE clave = 'aviso_inasistencia_minutos' AND valor_sugerido = '180'::jsonb;

INSERT INTO seleccion_mensajes (clave, nombre, cuando, orden, texto, texto_sugerido, modo, variables,
  plantilla_nombre, plantilla_variables, plantilla_botones, plantilla_categoria, plantilla_estado)
VALUES
  ('recordatorio_cita_vispera', 'Recordatorio de la víspera', 'La tarde anterior a la prueba de manejo, desde la hora del ajuste', 65,
   $t$Hola, {nombre}. Te recordamos que mañana, *{fecha}*, a las *{hora}* tienes tu prueba de manejo en La Carolina 🚌
📍 *Lugar:* {direccion}
👤 *Pregunta por:* {contacto}
📄 *Importante:* trae tu hoja de vida impresa y zapatos cerrados; si tu licencia exige lentes, tráelos.
¿Nos confirmas que vienes?$t$,
   $t$Hola, {nombre}. Te recordamos que mañana, *{fecha}*, a las *{hora}* tienes tu prueba de manejo en La Carolina 🚌
📍 *Lugar:* {direccion}
👤 *Pregunta por:* {contacto}
📄 *Importante:* trae tu hoja de vida impresa y zapatos cerrados; si tu licencia exige lentes, tráelos.
¿Nos confirmas que vienes?$t$,
   'automatico', ARRAY['nombre', 'fecha', 'hora', 'direccion', 'contacto'],
   'sel_recordatorio_cita_vispera', ARRAY['nombre', 'fecha', 'hora', 'direccion', 'contacto'],
   ARRAY['Sí, voy', 'Necesito otra fecha'], 'UTILITY', NULL)
ON CONFLICT (clave) DO NOTHING;

NOTIFY pgrst, 'reload schema';

-- Comprobación: cuatro ajustes y un mensaje.
SELECT clave, valor::text FROM seleccion_ajustes
WHERE clave IN ('recordatorio_vispera', 'recordatorio_vispera_hora', 'confirmar_edad', 'aviso_inasistencia_minutos')
UNION ALL
SELECT clave, plantilla_nombre FROM seleccion_mensajes WHERE clave = 'recordatorio_cita_vispera';
