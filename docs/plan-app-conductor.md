# Gestivo Ruta: app de tableta para el conductor

Plan vivo del proyecto. «Gestivo Ruta» es un nombre de trabajo.

- **Documento para gerencia:** [app-conductor-propuesta-gerencia.pdf](app-conductor-propuesta-gerencia.pdf), generado desde [app-conductor-propuesta-gerencia.html](app-conductor-propuesta-gerencia.html).
- **Estado (14-dic-2026):** propuesta sin presentar, 14 páginas (12 + anexo de Android con costos); revisada el 14-dic (ver «Revisión del 14-dic»). No hay código de la app.

Para regenerar el PDF después de editar el HTML (desde la raíz del repositorio, Git Bash):

```bash
"/c/Program Files/Google/Chrome/Application/chrome.exe" --headless=new --disable-gpu \
  --virtual-time-budget=8000 --no-pdf-header-footer \
  --print-to-pdf="$(pwd -W)/docs/app-conductor-propuesta-gerencia.pdf" \
  "file:///$(pwd -W | sed 's/ /%20/g')/docs/app-conductor-propuesta-gerencia.html"
```

Si se cambia algo aquí que gerencia deba ver (etapas, avisos, compras, decisiones), hay que cambiarlo también en el HTML.

## Qué es

Una tableta fija en el bus, al estilo Waze, que:

- muestra la ruta y la posición del bus, y da indicaciones del próximo giro con voz;
- trae de Gestivo la ruta del día, las novedades de la operación y la configuración;
- avisa al conductor: velocidad, novedades, desvío y sentido, paraderos y regularidad.

## Decisiones tomadas (14-dic-2026)

| Tema | Decisión |
|---|---|
| Tecnología | App web dentro de Gestivo. App Android nativa solo después, si el piloto lo pide. |
| Alcance inicial | Piloto en una ruta con 3 buses. Se compran 4 tabletas económicas: 3 para los buses y 1 para desarrollo (decisión del 14-dic: lo más barato posible para probar, sin tabletas resistentes). |
| Documento para gerencia | Etapas en orden, sin fechas; lista lo que hay que aprobar y comprar. Los precios van solo en el anexo de costos. |
| Avisos de la versión inicial | Velocidad, novedades de la operación, desvío y sentido, paraderos y regularidad. |

## Cómo se configuran el bus y la ruta

1. **La ruta, una vez, en Gestivo.** Operativo sube el trazado (KML de Google My Maps) con sus paraderos en Operativo › Rutas y marca las zonas de cuidado con su límite. Una versión nueva del trazado llega sola a las tabletas.
2. **La tableta se une a su bus, una vez.** Muestra un código de 6 dígitos que vence a los 10 minutos; Operativo lo escribe en Gestivo (Operativo › Tabletas, pantalla nueva) y elige el bus. Mismo mecanismo de las pantallas informativas. Cambiar de bus exige volver a unirla.
3. **El viaje del día llega solo (por construir).** Antes de salir muestra el viaje programado (`programacion`) y lo confirma con el despacho (`viajeActual`). Hoy `historico_despacho` se trae una vez al día (cron 03:00) y solo se refresca cuando alguien abre Marcaciones (`despacho-al-dia.ts`, cada 15 min): la API de la tableta debe disparar ese refresco, uno compartido para todas, no uno por tableta.
4. **Excepción: sin despacho o cambio de ruta.** La tableta deja elegir la ruta de la lista de GEMA solo con el bus detenido, u Operativo la asigna desde Gestivo. Se guarda quién la eligió.

## Estados de la pantalla del conductor

| Caso | Franja | Velocidad | Voz |
|---|---|---|---|
| En ruta, normal | Ninguna | Negra | Solo giros y paraderos |
| Exceso de velocidad | Roja: «Baje la velocidad · Límite N» | Roja | Sí; se quita sola al bajar |
| Zona de cuidado | Amarilla: «Zona escolar a 100 m · Límite N» | Según el límite de la zona | Sí, antes de entrar |
| Fuera de la ruta o sentido contrario | Roja: «Se salió de la ruta · Regrese» | Normal | Sí; la tarjeta del giro muestra hacia dónde queda la ruta y a qué distancia |
| Novedad en el camino | Amarilla con la novedad y la distancia | Normal | Sí, al acercarse |
| Sin señal | Ninguna; etiqueta «Sin señal · ruta guardada» | Normal | Sigue guiando |

## De dónde salen la ruta, los límites y las zonas (página 8 del documento)

Regla: **Gestivo propone, Operativo confirma**; nada llega a la tableta sin revisión de una persona. Manda siempre la señal de la vía.

| Dato | Fuente | Estado |
|---|---|---|
| Trazado | KML que Operativo sube (`operativo_rutas_kml`). Alternativa: grabarlo con la tableta haciendo la ruta una vez | Carga: ya está. Grabación: por construir. Gestivo **no** guarda el recorrido histórico del GPS (solo `gps_ultimas_posiciones`) |
| Paraderos | Mismo KML; comparables con las celdas del mapa de calor de pasajeros (`get_mapa_calor`, migraciones 056/060) | Dato: ya está. Comparación: por construir |
| Límite general | Ley 2251 de 2022 (art. 106 del Código de Tránsito): 50 km/h en vías urbanas; la autoridad puede fijar menores con señal | **Por decidir**: `getParametrosVelocidad` cuenta el exceso desde 60 km/h |
| Límite por calle | Etiqueta `maxspeed` de OpenStreetMap (gratis, mismo origen del mapa PMTiles) | Cobertura en Barranquilla **sin medir** (la consulta a Overpass no respondió el 14-dic). Lo que falte lo pone Operativo |
| Colegios, hospitales, clínicas | OpenStreetMap (`amenity=school|hospital|clinic`) cruzado con el trazado | Por construir |
| Sitios de exceso | Tabla `velocidades` (latitud/longitud por evento) | Dato: ya está. Falta agruparlo y proponerlo como zona |
| Frenadas y giros bruscos | `gps_eventos` (latitud/longitud) | Igual |
| Sitios de accidentes | Accidentabilidad: solo `direccion` en texto | Por construir: geocodificar o marcar a mano |
| Novedades | `operativo_novedades` + verificación en la web | Falta la coordenada |
| Congestión en vivo y límites de pago | Google Roads «Speed Limits» (solo clientes de Asset Tracking, ~US$ 20 por 1.000, por confirmar), HERE, TomTom | Después del piloto; por cotizar |

No confirmado: el 30 km/h de zonas escolares y residenciales (los resultados de búsqueda no mostraron la cifra); en las maquetas el 30 es un ejemplo de zona que marca Operativo.

## Novedades y demás avisos en la pantalla (página 4 del documento)

Solo llegan las novedades de la ruta del bus y del día; siempre en amarillo; se quitan cuando Operativo las cierra. Las categorías de flota, personal y fallas no van al conductor (propuesta mía, sin confirmar con Operativo).

| Pantalla | Qué muestra |
|---|---|
| Antes de salir | Con el bus detenido, lista de novedades del día (categoría · lugar, detalle de Operativo); la voz las lee una vez; se quita al arrancar |
| Cierre de vía | Tramo cerrado en rojo sobre el trazado, franja «Cierre de vías a 300 m», tarjeta con la indicación de Operativo |
| Congestión | Tramo en naranja, franja, atraso a la vista sin pedir recuperarlo |
| Novedad de toda la ruta | Sin punto en el mapa (lluvia, restricción): franja y voz |
| Adelantado o atrasado | Franja índigo una sola vez y pastilla en el panel |
| Sentido contrario | Tarjeta y franja rojas; solo tras un trecho al revés (`actualizarRachas`) |

Pintar un tramo (cierre, congestión) exige que la novedad guarde un tramo y no solo un punto: por construir.

## Versión Android (anexo del documento)

- **Qué es:** la misma app web dentro de una aplicación Android (envoltura nativa), no una app rehecha. Agrega: arranque al encender, bloqueo de la tableta en la app (equipo dedicado, sin consola de pago), ubicación con la pantalla apagada, voz del sistema sin internet y actualización que la app descarga de Gestivo.
- **Distribución:** interna, sin tienda. Instalador firmado con llave de la empresa, instalado por cable o QR al alistar la tableta. Alternativa: app privada en Google Play administrado, cuyo registro no se cobra cuando se publica desde la consola de administración (documentación de Google, consultada el 14-dic-2026).
- **Por confirmar:** las reglas nuevas de Google para instalar apps por fuera de la tienda (verificación del desarrollador) y cómo aplican en Colombia.
- **Costos de referencia (Colombia, 14-dic-2026):**

| Concepto | Referencia |
|---|---|
| Tableta económica con datos móviles | $550.000 a $800.000: Lenovo Tab One LTE 8,7" $549.070 (Alkosto); Lenovo Tab M9 LTE $580.000 a $795.900 y Xiaomi Redmi Pad SE 4G $599.900 (Mercado Libre); Samsung Galaxy Tab A9 LTE $562.503 a $933.092 (Mercado Libre, C&H Technology) |
| Descartadas | Galaxy Tab A9+ 5G ($850.000 a $1.100.000) y resistente Galaxy Tab Active5 ($2.700.000 a $3.400.000), por precio; genéricas importadas (~$311.000), por falta de garantía local; Honor Pad X8a, porque no parece tener versión con SIM |
| Plan de datos por tableta | $27.000 a $54.000 al mes (planes pospago corrientes; no se halló uno solo de datos) |
| Soporte con seguro y cargador | Por cotizar |
| Consola de administración remota | Opcional, por cotizar |
| Piloto: 4 tabletas (3 buses + 1 desarrollo) | $2,2 a $3,2 millones, más $81.000 a $162.000 al mes de datos de las 3 de los buses |
| Piloto: solo 3 tabletas | $1,65 a $2,4 millones |

Fuentes: alkosto.com, listado.mercadolibre.com.co, lenovo.com/co, tienda.cyh-technology.com.co, megacomputer.com.co, lasus.com.co, tixore.com, compuservices.com.co, saturnotek.com, falabella.com.co, tecnoprocesoscolombia.com, selectra.com.co, support.google.com/googleplay/work/answer/9146439.

## Lo que Gestivo ya tiene y se reutiliza

| Qué | Dónde |
|---|---|
| Trazado y paraderos por ruta, con versiones (KML) | Tabla `operativo_rutas_kml` (`linea`, `paradas`, `tolerancia_m`); `src/lib/operativo/rutas-kml.ts` (`getGeometriasVigentes`) |
| Cálculo de en ruta, desviado, sentido contrario y avance | `src/lib/operativo/rutas-gps-reglas.ts` (`indexarLinea`, `proyectar`, `estadoBus`, `actualizarRachas`). Lógica pura: corre igual en la tableta |
| Viaje actual del bus según el despacho de GEMA | `viajeActual` (mismo archivo) y `historico_despacho` (`src/lib/gema/despacho-al-dia.ts`) |
| Novedades de la operación, con ruta, lugar y ciudad | `src/lib/operativo/novedades.ts`, `novedades-reglas.ts` |
| Umbral de velocidad (60 km/h) y excesos por conductor | `getParametrosVelocidad` en `src/lib/operativo/velocidad.ts` |
| Vincular un dispositivo sin usuario (código, clave con hash, límite de intentos) | `src/lib/pantalla/dispositivos.ts`, `vinculacion-reglas.ts` |
| Funcionar sin internet | `public/display-sw.js` y `src/lib/pantalla/copia-local.ts` (IndexedDB) |

**Ojo:** el 14-dic-2026 la base de desarrollo no tenía ningún trazado vigente en `operativo_rutas_kml`. Hay que confirmar en producción cuáles rutas lo tienen antes de elegir la del piloto.

## Lo que falta construir

- **Pantalla de la tableta** en `/ruta`, fuera del dashboard, como `/display`. El mapa debe girar con el rumbo y Leaflet no rota: usar MapLibre GL con un mapa vectorial propio en un archivo PMTiles del área metropolitana (datos de OpenStreetMap, sin costo por uso y disponible sin internet).
- **GPS de la tableta.** El de GEMA llega cada minuto y no sirve para indicaciones. Pantalla siempre encendida con Wake Lock.
- **Indicaciones.** Giros calculados del propio trazado (cambio de rumbo entre tramos) con la distancia al giro. Voz con la síntesis del navegador, en español. No es navegación libre: el bus sigue una ruta fija.
- **Zonas de aviso** por ruta, configurables en Operativo: límite menor, colegio, curva, punto de accidentes. Tabla nueva y editor sobre el mapa de Operativo › Rutas.
- **Novedades con punto en el mapa.** Hoy solo tienen la dirección en texto: agregar una coordenada opcional al registrarlas.
- **Regularidad.** Horas de paso por paradero o, de entrada, adelantado y atrasado contra la duración histórica de la vuelta (`src/lib/operativo/movilidad.ts`).
- **API de la tableta** en `/api/ruta/*`, autenticada con la clave del dispositivo: configuración, viaje actual y novedades; y envío de la posición y de los avisos dados, con cola local si no hay señal.
- **Administración en Operativo:** tabletas vinculadas (bus asignado, última conexión), zonas y textos de los avisos. Con permiso propio en el catálogo.

Reglas del repositorio que aplican: migraciones con `npm run migracion:nueva -- "..."`, idempotentes y con `GRANT` a `service_role`; leer la guía de `node_modules/next/dist/docs/` antes de escribir código de Next.

## Etapas (sin fechas)

| # | Etapa | Qué se hace | Termina cuando |
|---|---|---|---|
| 1 | Preparación | Elegir la ruta del piloto, revisar su trazado y paraderos, aprobar y comprar tabletas y soportes | La ruta está completa en Gestivo y hay una tableta de prueba |
| 2 | La tableta conoce su bus y su ruta | Vinculación, mapa, posición propia, viaje actual, funcionamiento sin internet | Una tableta muestra su ruta y su posición durante todo un recorrido |
| 3 | Indicaciones y velocidad | Próximo giro con voz, velocidad, aviso de exceso y de zonas | Los avisos suenan en el sitio correcto en un recorrido de prueba |
| 4 | Novedades y desvíos | Las novedades de Operativo llegan a la tableta; aviso al salirse del trazado o ir en sentido contrario | Una novedad creada en Gestivo aparece en la tableta en ruta |
| 5 | Paraderos y regularidad | Próximo paradero; adelantado o atrasado | Coincide con el despacho en un recorrido |
| 6 | Piloto | 3 buses en operación real. Se comparan excesos de velocidad y desvíos de esos buses contra su historial, y se recoge la opinión de los conductores | Gerencia decide extender, ajustar o detener |

Después del piloto: toda la flota (unos 150 buses con GPS), app Android nativa si hizo falta (GPS con la pantalla apagada, modo quiosco), reportar novedades desde el bus y mensajes de Operativo al conductor.

## Revisión del 14-dic: lo que se corrigió y lo que queda por diseñar

Corregido en el documento (eran promesas que el código no cumple hoy):

- **Despacho durante el día:** ver el paso 3 de la configuración. Quedó como «por construir».
- **Desvío autorizado:** un cierre de vía obliga a salir del trazado y dispararía «se salió de la ruta». La novedad debe poder llevar un desvío permitido (tramo dibujado por Operativo) que silencie esa alarma.
- **Vigencia de la novedad:** `operativo_novedades` solo tiene fecha, detalles con hora y anulación. Faltan hora de fin o estado «cerrada», el punto y el tramo. Supuesto sin validar: que Operativo registra las novedades en el momento y no después, como reporte.
- **Tolerancia de desvío:** el valor por defecto es 10 m con 2 lecturas (`TOLERANCIA_DEFECTO_M`, `LECTURAS_CONFIRMAR_DESVIO`), pensado para el GPS de GEMA. Con el GPS de la tableta hay que calibrar una tolerancia propia en los recorridos de prueba.
- **Límite:** la página de avisos decía que el 50 salía de Gestivo, que usa 60. Ahora es la decisión 5.

Agregado al documento: página «Las reglas del piloto» con los riesgos ampliados (p. 11), seis decisiones en vez de cuatro (p. 12), costo a escala de flota y estimación de desarrollo (p. 14).

- Flota: 150 × $550.000–$800.000 = $82–$120 millones; datos 150 × $27.000–$54.000 = $4–$8 millones al mes. Sin soportes.
- Desarrollo: 2 a 3 meses de Sistemas antes del piloto. **Es una estimación mía, a ojo, de una persona**; se afina al terminar la etapa 2.
- Piloto: ocho semanas, estimado; el umbral de éxito lo fija gerencia.
- Custodia: que Operativo reciba la tableta con acta y la revise cada día es una **recomendación**, no una regla acordada.
- Decisión del 14-dic: en el documento, todo tiempo se presenta como estimado.

Pendientes de diseño (no están en el documento):

- **Estados fuera del viaje:** salida del patio al inicio de la ruta, espera en terminal, fin del viaje, relevo de conductor. Hoy sonarían como «fuera de la ruta» (`estadoBus` solo conoce `fuera_de_viaje`).
- **Regularidad:** el despacho solo trae hora de salida y de llegada; no hay horas por paradero. Hay que calcular la referencia del historial. Decir «atrasado» puede empujar a correr: en el piloto, mostrar solo «adelantado» o no pedir recuperar.
- **Reglas de los avisos:** margen sobre el límite, segundos sostenidos, repetición, prioridad cuando coinciden dos.
- **Modo nocturno y volumen:** mapa oscuro de noche; probar si la voz se oye con el motor; parlante si no.
- **Giros:** el trazado se dibuja a mano; una curva suave puede sonar como giro. Operativo debe poder revisar la lista de giros por ruta.
- **Velocidad:** la de la tableta solo avisa; el reporte oficial sigue siendo el de GEMA.
- **Carga de la base:** atiende pocas consultas a la vez (ver rendimiento de Indicadores). Para 150 tabletas: una respuesta en caché por ruta, consulta cada 30–60 s, posiciones en lotes.
- **Bloqueo en el piloto:** «fijar pantalla» de Android, sin esperar la app Android.
- **Electricidad y calor:** buses de 24 V (convertidor); tableta cargando todo el día en un bus al sol.
- **Atribución al conductor:** si los avisos van al historial, hay que saber quién conducía tras un relevo.

Lo que gerencia puede preguntar y no está resuelto:

- Beneficio en dinero (accidentes, comparendos, combustible).
- Alternativas: si el equipo GPS de GEMA puede pitar en cabina por exceso de velocidad.
- Normas: pantallas en la cabina; aviso a los conductores sobre sus datos (Ley 1581); si encaja en el Plan Estratégico de Seguridad Vial. Nada de esto está verificado.

## Decisiones pendientes de gerencia

1. Ruta del piloto.
2. Cuántas tabletas se compran (más soportes, cargadores y plan de datos).
3. Si los avisos dados quedan en el historial del conductor o solo informan durante el piloto.
4. Quién administra en Operativo las zonas y las novedades.
5. Límite general de la tableta: 50 (norma) o 60 (umbral actual de Gestivo).
6. Duración del piloto y umbral de éxito.

## Riesgos

| Riesgo | Respuesta |
|---|---|
| Distracción del conductor | Nada que tocar con el bus en movimiento; todo por voz y a un vistazo |
| Sin señal de datos | La ruta, las zonas y el mapa quedan guardados en la tableta |
| Trazado desactualizado | Operativo carga la versión nueva y la tableta la toma sola |
| Calor, robo o descarga de la tableta | Soporte con seguro y cargador fijo; Gestivo muestra qué tableta dejó de reportar |
| Norma de tránsito sobre pantallas en la cabina | Por confirmar antes del piloto |
| Cobertura de datos en la ruta | Por comprobar en el recorrido de prueba |

## Pendientes de este plan

- Presentar el documento a gerencia.
- Posible versión con duración por etapa (no se pidió). Los costos de equipos ya están en el anexo; falta cotizar soportes y estimar el desarrollo.
