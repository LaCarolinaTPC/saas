# 2026-12-14 · La IA de WhatsApp dejaba mensajes sin contestar

## Qué pasó

- Si la persona escribía mientras la IA pensaba o enviaba la respuesta anterior,
  su mensaje parecía ya contestado y nadie lo atendía. En producción, desde el
  30 de noviembre: 209 mensajes llegaron en ese momento y 43 quedaron sin atender.
- El mismo cruce causaba el error «Anthropic no acepta el modelo» (2, 10 y 12 de
  diciembre), que además dejaba el chat en pausa: la conversación que se le
  mandaba a la IA terminaba en un mensaje nuestro.

## Cambios

- `src/lib/comunicaciones/agente/turno.ts`: decide a quién le toca contestar por
  el orden de llegada a Gestivo, no por la hora que da WhatsApp.
- `responder.ts`: lo revisa dos veces, después de la espera y justo antes de
  enviar. Si entró otro mensaje, no envía y contesta el último, con todo leído.
  El mensaje por contestar va siempre al final de la conversación.

## Pruebas (desarrollo)

- `scripts/seleccion-probar-mensajes-cruzados.mts`: con el código anterior, 6 de
  16 comprobaciones fallaban; ahora pasan las 16.
- `test:comunicaciones` 115/115 y `seleccion-probar-reactivar-ia` 28/28.
- Chat de prueba de Selección: conversación normal, sin problemas. Ahí no se
  puede repetir el cruce, porque no deja escribir mientras la IA piensa.

## Pendiente

- Desplegar. Los chats que ya quedaron sin respuesta se atienden a mano.
