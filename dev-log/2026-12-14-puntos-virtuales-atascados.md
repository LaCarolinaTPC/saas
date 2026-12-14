# 2026-12-14 · Puntos virtuales: la sincronización se quedó en el 11 de diciembre

## Qué pasó

- En producción, los días 12, 13 y 14 de diciembre estaban en cero. Del 1 de
  noviembre al 11 de diciembre todo coincide con GEMA.
- Cada corrida volvía a traer el día del marcador antes de seguir. Guardar un
  día pasó de ~72 s a ~150 s (10 a 12 de diciembre): solo alcanzaba para repetir
  el 11, y la corrida quedaba «ok».
- La Revisión cartulina trataba el día del marcador como «a medias» y usaba los
  eventos provisionales: 212, 285 y 212 viajes por revisar el 11, 12 y 13.

## Cambios

- `src/lib/gema/sync.ts`: un día cerrado en GEMA (3 a. m. del siguiente) que
  queda entero mueve el marcador al día siguiente. Si quedan días cerrados sin
  traer, la corrida termina «parcial» y dice cuáles.
- Pruebas en `test:gema`. Probado en desarrollo: cada corrida avanza un día.
- Producción: cargados el 12 (105.051) y el 13 (50.522), marcador en el 14 y
  cartulina recalculada: 42, 36 y 26 viajes por revisar.

## Pendiente

- Desplegar antes de las 3 a. m. del 16 de diciembre; con el código anterior
  puede volver a atascarse en el 14.
- Comparar el 15 de diciembre cuánto tarda la carga de las 3 a. m.

## Base de datos lenta

- `gema_puntos_virtuales` tiene 25 millones de filas y una llave uuid de 900 MB
  que nadie usaba; `shared_buffers` estaba en 128 MB y la limpieza iba atrasada.
- Migración `20261214211719` (aplicada en desarrollo y producción) y
  `shared_buffers` en 2 GB en producción.

## Avisos por correo

- Tesorería › Parámetros › «Avisos si falla una sincronización»: uno o varios
  correos (`app_settings`, sin migración), botón «Enviar prueba» y el estado de
  cada sincronización en ese momento.
- Cubre GEMA, lo que corre después (Financiera, hitos del Plan Padrino, exámenes
  periódicos), riesgo, timbradas, MGX, GPS, biométrico y TRM. Reglas en
  `src/lib/sincronizacion/problemas.ts`.
- Tarea `/api/cron/vigilar-sincronizaciones`, cada hora al minuto 40. Va aparte
  porque una tarea que no arranca no puede avisar.
- Avisa al detectar el problema, cada día mientras siga y al resolverse. Si el
  correo no sale, reintenta a la hora siguiente.
- El biométrico solo se juzga de lunes a sábado sin festivos, de 10 a. m. a 8
  p. m.: apagan ese PC algunas noches, domingos y festivos. Con los datos de
  producción del 13-nov al 14-dic no habría dado ninguna falsa alarma.
- No avisa si la base de datos o las tareas de Vercel están caídas.
