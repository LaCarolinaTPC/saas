-- Selección: preguntar antes de citar a la prueba de manejo
--
-- Contexto (pedido de GH del 4-dic-2026): se citaba al aspirante de una vez
-- (la persona desde «Citar» guardaba la cita y enviaba la citación completa) y
-- había quien no respondía ni llegaba. Ahora son tres pasos:
--   1. «Pregunta antes de citar» (este mensaje): ¿puedes venir tal día a tal hora?
--      No guarda ninguna cita.
--   2. Si dice que sí, se guarda la cita y sale la «Citación» de siempre, con el
--      lugar, por quién preguntar y qué traer, que le pide confirmar que viene.
--   3. El recordatorio del día le vuelve a pedir que confirme la asistencia.
-- Si este mensaje no puede salir (más de 24 horas sin escribir y la plantilla
-- todavía no está aprobada en Meta), la pregunta sale con la «Citación», como
-- hasta ahora. Lo atiende src/lib/seleccion/agenda-servidor.ts › proponerCita.
--
-- Esta instancia de Supabase es autoalojada y las migraciones se aplican a
-- mano en el SQL Editor del Studio: ejecute el script entero de una sola vez.
-- Idempotente: se puede volver a ejecutar. No crea tablas nuevas.

INSERT INTO seleccion_mensajes (clave, nombre, cuando, orden, texto, texto_sugerido, modo, variables,
  plantilla_nombre, plantilla_variables, plantilla_botones, plantilla_categoria, plantilla_estado)
VALUES ('consulta_cita', 'Pregunta antes de citar', 'Pasó preselección y antecedentes: se le pregunta si puede venir (la cita se guarda cuando dice que sí)', 58,
   $t$Hola, {nombre}. Pasaste la primera revisión de tu proceso como conductor 🙌
El siguiente paso es la prueba de manejo en La Carolina.
📍 *Lugar:* {direccion}
¿Puedes venir el *{fecha} a las {hora}*? Respóndenos por aquí, por favor.$t$,
   $t$Hola, {nombre}. Pasaste la primera revisión de tu proceso como conductor 🙌
El siguiente paso es la prueba de manejo en La Carolina.
📍 *Lugar:* {direccion}
¿Puedes venir el *{fecha} a las {hora}*? Respóndenos por aquí, por favor.$t$,
   'automatico', ARRAY['nombre', 'fecha', 'hora', 'direccion'],
   'sel_consulta_cita', ARRAY['nombre', 'fecha', 'hora', 'direccion'], ARRAY['Sí, puedo', 'Necesito otra fecha'], 'UTILITY', NULL)
ON CONFLICT (clave) DO NOTHING;

-- La citación ya no es lo primero que recibe: sale cuando dijo que sí (o cuando una persona ya lo acordó).
UPDATE seleccion_mensajes
SET cuando = 'Dijo que sí puede venir (o una persona ya lo acordó con él): se guarda la cita',
    updated_at = now()
WHERE clave = 'citacion';
