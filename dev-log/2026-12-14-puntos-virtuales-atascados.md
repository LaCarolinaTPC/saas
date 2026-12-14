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
- Averiguar por qué la base de producción guarda más lento.
