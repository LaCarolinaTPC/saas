# Gestivo Ruta: tableta para aprender las rutas

Plan vivo del proyecto. «Gestivo Ruta» es un nombre de trabajo.

- **Documento para gerencia:** [app-conductor-propuesta-gerencia.pdf](app-conductor-propuesta-gerencia.pdf), generado desde [app-conductor-propuesta-gerencia.html](app-conductor-propuesta-gerencia.html).
- **Diseño detallado (22-dic-2026):** [gestivo-ruta-diseno.md](gestivo-ruta-diseno.md): tablas, API, pantallas, estructura del código y tareas por etapa.
- **Estado (15-dic-2026):** propuesta sin presentar, 12 páginas. No hay código de la app.
- **Cambio de idea del 15-dic:** antes era una tableta fija en 3 buses, con datos móviles, novedades en línea y despacho. Ese plan se quitó; está en git (commit 6031513).

Para regenerar el PDF después de editar el HTML (desde la raíz del repositorio, Git Bash):

```bash
"/c/Program Files/Google/Chrome/Application/chrome.exe" --headless=new --disable-gpu \
  --virtual-time-budget=8000 --no-pdf-header-footer \
  --print-to-pdf="$(pwd -W)/docs/app-conductor-propuesta-gerencia.pdf" \
  "file:///$(pwd -W | sed 's/ /%20/g')/docs/app-conductor-propuesta-gerencia.html"
```

Si se cambia algo aquí que gerencia deba ver (etapas, precios, decisiones), hay que cambiarlo también en el HTML.

## Qué es

Una tableta económica, solo wifi, con la que un conductor aprende una ruta. **Funciona como Waze, pero sigue la ruta de la empresa y no necesita internet:** anuncia los giros, el límite de velocidad y los puntos donde se marca la cartulina, y si el bus se sale le muestra cómo volver. Casi todo sale solo; a mano se escriben solo algunos avisos.

## Decisiones tomadas (15-dic-2026)

| Tema | Decisión |
|---|---|
| Para quién | Aspirantes en reconocimiento de ruta y conductores ya contratados que cambian de ruta |
| Modos | En la calle, guiado por GPS; y estudio, sin salir |
| Avisos | Casi todos automáticos. A mano, solo ciertas advertencias para partes de la ruta |
| Fuera de la ruta | Muestra el camino de regreso, giro a giro, calculado en la tableta |
| Conexión | Sin datos móviles. Wifi en la oficina para bajar rutas y subir resúmenes |
| Registro | Se sube un resumen de cada práctica. Si la aprendió lo decide el coordinador, como hoy |
| Compra | Gerencia ve tres opciones: una (recomendada para probar), dos o tres tabletas |
| Tecnología | App Android |

## Estado de los datos

Consultado el 15-dic-2026 en desarrollo, con la copia de producción de ese día:

| Ruta (nombre exacto en GEMA) | Trazado | Viajes del 9 al 15 dic | Puntos de marcación, con los minutos desde la salida |
|---|---|---|---|
| A - 16 MIRAMAR | 54,5 km | 490 | K8-C38B 26 · Calancala 46 · Alameda 96 · Autónoma 121 · Troja 136 · Terminal 191 |
| A - 16 MIRAMAR - GAVIOTAS | 53,5 km | 364 | Los mismos seis, con los mismos minutos |
| A -- 16 MIRAMAR | 33,9 km | 427 | K8-C38B 26 · Calancala 46 · Hotel del Prado 61 · Troja 71 · Terminal 126 |
| D - 6 ECOLOGICA - CALLE 30 | 70,2 km | 623 | Las Mallas 26 · Portal Prado 63 · Villa Carolina 87 · Alameda 103 · Villa Carolina (vuelta) 138 · Antiguo Rex 161 · Terminal 199 |
| D - 7 ECOLOGICA - CALLE 17 | 71,3 km | 602 | Las Mallas 26 · Calle 30 con 38 63 · Villa Carolina 93 · Alameda 108 · Villa Carolina (vuelta) 140 · Antiguo Rex 166 · Terminal 204 |
| B-17 MALLORQUIN | **Falta** | 1 | Los mismos siete de la D - 7 |

Son las seis rutas que GEMA usó en los últimos 45 días. Los minutos son el valor más común del 14-dic y **cambian según la hora**: en la A - 16, Alameda va de 63 a 97. La app debe llevar la tabla por hora de salida, no un solo número. Mallorquín solo tiene un viaje registrado, el 14-dic: dibujar su trazado no es urgente.

### No hay paraderos: hay puntos de marcación

En la ciudad estas rutas no tienen paraderos definidos; lo que el conductor debe aprender es **dónde marca la cartulina** (aclarado por el usuario el 15-dic). Gestivo ya recibe esos puntos de GEMA:

- **Cuáles, en qué orden y a qué hora:** tabla `cumplimientos` (`ruta`, `punto_control`, `abreviatura`, `hora_despacho`, `hora_cumplimiento`). En los 2.507 viajes del 9 al 15 de diciembre, cada ruta tuvo siempre la misma secuencia. La llave del punto es la `abreviatura`: Villa Carolina sale dos veces (VLL-S y VLL-B).
- **Dónde quedan:** `cumplimientos` no trae coordenada. `puntos_virtuales` tiene una geocerca con el mismo nombre para los 12 puntos (`cod_pv`). Con la posición de los buses a la hora real de paso del 14-dic, los de las cinco rutas con trazado cayeron a 15 m o menos de su ruta.
- **Cuidado al ubicarlos en el avance:** si la ida y la vuelta van por la misma calle, la posición sola no basta. En la A -- 16, K8-C38B se proyectó en el km 27,7 (la vuelta) cuando es el primer punto. Hay que obligar a que los puntos queden en el orden de la planilla.
- **Supuesto por confirmar con Operativo:** que los puntos de control de GEMA son los mismos sitios donde se marca la cartulina, incluida la terminal.

## Qué sale solo y qué se escribe a mano

Pedido el 15-dic: que no haya que cargar todo manualmente. Medido ese día sobre las cinco rutas con trazado, con el historial de Gestivo y OpenStreetMap (zona metropolitana):

| Aviso | Fuente | Qué se encontró |
|---|---|---|
| Giros con nombre de calle | Trazado + OSM | 100 % del recorrido cae sobre vías de OSM y en el sentido correcto; 97 % con nombre |
| Límite de velocidad | OSM (`maxspeed`) y, donde falta, la ley | Entre 44 % y 56 % del recorrido lo trae |
| Zonas donde los buses corren | `velocidades` | Ver la tabla de abajo |
| Colegios (a 70 m o menos) | OSM | De 6 a 22 por ruta |
| Cámaras (a 15 m o menos) | OSM | De 3 a 10 por ruta |
| Puntos de marcación | GEMA | De 5 a 7 por ruta |

**A mano:** carril que conviene, curva donde hay que abrirse, hueco, calle por donde el bus no debe pasar. La guía funciona sin ninguno.

### La velocidad de Gestivo dice dónde se corre, no cuál es el límite

- `velocidades` (desde 50 km/h, unas 1.700 filas al día) sirve para señalar zonas de riesgo. **No sirve para deducir el límite:** el bus que se excede también queda registrado.
- `puntos_virtuales` trae la velocidad en unas 126.000 posiciones al día, pero se toman sobre todo cuando alguien sube o baja. En movimiento, solo entre el 30 % y el 61 % de los tramos de 200 m juntó 20 lecturas en cuatro días. No alcanza para decir la velocidad normal de cada tramo.
- `gps_eventos` (frenadas, aceleradas y giros bruscos) está más repartido; se usa como apoyo, no para crear avisos por sí solo.

Zonas con 8 o más registros de 60 km/h o más en cuatro días (9, 10, 11 y 14 de diciembre), juntando tramos vecinos de 200 m:

| Ruta | Zonas | Registros que reúnen |
|---|---|---|
| D - 6 ECOLOGICA - CALLE 30 | 14 | 85 % de 809 (la mayor, km 29,8 a 31,8) |
| D - 7 ECOLOGICA - CALLE 17 | 13 | 76 % de 889 (la mayor, km 33,2 a 34,8) |
| A - 16 MIRAMAR | 7 | 63 % de 276 |
| A - 16 MIRAMAR - GAVIOTAS | 4 | 51 % de 148 |
| A -- 16 MIRAMAR | 1 | 39 % de 41 |

Son registros del GPS, no incidencias agrupadas ni sanciones. En producción conviene usar 30 días.

**Regla del límite:** el menor entre OSM y la ley, hasta que Operativo lo corrija. OSM trae tramos de 60, 80 y 90 km/h; la Ley 2251 de 2022 fija un tope de 50 en vías urbanas y 30 en zonas escolares y residenciales, con excepciones por estudio técnico. En la calle manda la señal.

## Cómo volver a la ruta

Simulado en el computador: 400 salidas al azar por ruta (2.000), tomando mal un cruce y avanzando unos 120 m.

| Medida | Resultado |
|---|---|
| Encontró regreso | 97 % (de 96,8 % a 97,5 % según la ruta) |
| Distancia de regreso | Mediana de 215 a 242 m; 9 de cada 10, menos de 570 m; la peor, 3,3 km |
| Tiempo de cálculo | 4 ms como máximo, en este computador |
| Red de calles de la zona | 61.684 nodos; 0,5 MB comprimida |

- **Cómo:** búsqueda del camino más corto sobre las calles de OSM, en TypeScript y dentro de la tableta. Respeta el sentido de las vías, no propone vueltas en U y penaliza las calles residenciales.
- **A dónde vuelve:** desde 300 m antes hasta 1,5 km después de donde se salió. Si quedó atrás un punto de marcación, lo dice.
- **Si sigue por otro lado,** recalcula. Si no hay camino, muestra dirección y distancia en línea recta.
- **Cuándo se activa:** con varias lecturas seguidas fuera de la ruta, no con una (`actualizarRachas` ya lo hace así).
- **Falta incluir** las prohibiciones de giro (OSM tiene 610 en la zona) y las calles donde no cabe un bus. El 97 % puede bajar un poco. No se ha probado en la calle.

## Cómo funciona

1. **En la oficina, con wifi.** La tableta baja rutas, mensajes y la lista de aspirantes. Muestra de qué fecha es lo que lleva.
2. **Se entrega con la persona y la ruta escogidas.** Lo hace el coordinador en Gestivo (ver «Manejo de varias tabletas»); si no hay wifi en ese momento, se escogen en la tableta. El aspirante se elige de la lista del reconocimiento. El conductor contratado escribe su cédula, que se valida al sincronizar. No se descarga la lista de toda la planta.
3. **En la calle o en modo estudio.** Los mismos giros, puntos de marcación y mensajes. En la calle manda el GPS; en estudio el recorrido avanza solo (1×, 2×, 4×, pausa, devolver).
4. **De vuelta, con wifi.** Sube el resumen y borra de la tableta los datos de la persona.

### Estados de la pantalla

| Caso | Franja | Voz |
|---|---|---|
| Normal | Ninguna | Giros y puntos de marcación |
| Punto de marcación | Negra: «Aquí se marca la cartulina», con el nombre, cuál es (2 de 6) y el minuto | Sí, antes de llegar |
| Peligro | Roja | Sí; va primero si coincide con otro |
| Advertencia | Amarilla | Sí, antes de llegar |
| Recomendación | Índigo | Sí |
| Fuera de la ruta | Roja: «Vuelva por aquí», con el regreso dibujado y el próximo giro | Sí, giro a giro; pide seguir con calma, sin reversa. El sitio queda en el resumen |
| Sin ubicación todavía | Aviso «Buscando su ubicación» | No |

## Manejo de varias tabletas

Pedido el 15-dic. Es una propuesta: falta que la revise el coordinador de rutas. Con una sola funciona igual.

- **Todas son iguales.** No hay tableta de una persona ni de una ruta: cada una baja el mismo paquete. Se distinguen por un número pegado atrás y con el mismo nombre en Gestivo.
- **Se prestan por práctica.** El coordinador hace **Entregar** (tableta, persona, ruta; queda la hora) y **Recibir** (hora y estado del equipo). Una tableta solo puede tener un préstamo abierto.
- **Al entregarla, la tableta abre con esa persona y esa ruta,** si tiene wifi. Varias pueden salir al tiempo, con la misma ruta o con distintas.
- **Las prácticas son de la persona, no de la tableta.** Se puede practicar hoy en la 1 y mañana en la 2.

| Estado en Gestivo | Qué significa |
|---|---|
| Disponible | En la oficina, sin préstamo abierto |
| Prestada | Tiene un préstamo abierto: persona, ruta y hora de salida |
| Sin devolver | Sigue prestada al final del día; se avisa al coordinador |
| Con Sistemas | De pruebas, o en arreglo |
| Desautorizada | Perdida o retirada: ya no puede bajar ni subir nada |

Aparte del estado se muestra la última conexión, la versión de la app y si lleva las rutas y los mensajes al día.

| Quién | Qué hace |
|---|---|
| Coordinador de rutas | Entrega, recibe, carga y decide el turno |
| Quien practica | La cuida y la devuelve el mismo día |
| Sistemas | Instala, actualiza, autoriza y desautoriza |

Casos por resolver bien en el código:

- **En la calle no se ve dónde está.** Sin internet, Gestivo solo sabe quién la tiene y desde cuándo. No prometer rastreo.
- **Desautorizar no borra a distancia** una tableta sin conexión. Por eso lleva datos mínimos, los borra al subir el resumen y va con bloqueo de pantalla.
- **Se daña antes de subir:** se pierde solo esa práctica. El coordinador puede registrarla a mano, como hoy.
- **Se devuelve sin subir el resumen:** «Recibir» avisa que falta. El resumen conserva su préstamo aunque llegue después de entregarla a otra persona.
- **Llega una versión vieja del paquete:** el resumen guarda con qué versión de la ruta se practicó.
- **Versiones de la app:** primero en la de pruebas y luego por cable, una por una. Si llegan a ser más de diez, evaluar una herramienta para administrarlas a distancia.

**Cuántas hacen falta.** Una vuelta dura de 126 a 204 minutos según la ruta, así que con la carga calculamos dos o tres prácticas al día por tableta. Falta medir la batería (etapa 2) y saber cuántas personas practican a la vez. Si no alcanzan: primero quien sale a la calle ese día; el estudio, en los ratos libres.

## Avisos propios

Solo para lo que no sale solo. Se crean en Operativo › Rutas tocando el mapa sobre el trazado. La tableta los baja la próxima vez que tenga wifi.

| Qué se configura | Opciones |
|---|---|
| Dónde | Punto o tramo |
| Sentido | Ida, vuelta o ambos |
| Tipo | Peligro, advertencia o recomendación, con ícono (colegio, curva, accidente, giro difícil, carril, otro) |
| Texto en pantalla | Corto; unas 35 letras caben en la franja |
| Voz | El mismo texto, otro o ninguna |
| Aviso | Metros antes; por defecto 150 |
| Límite de velocidad | Opcional |
| Horario | Opcional: días y horas, con el reloj de la tableta |
| Rutas | Una o varias |
| Estado | Borrador, publicado o apagado |

Reglas:

- **Sentido.** El trazado es una sola línea que va y vuelve, a veces por la misma calle. Un mensaje se ancla a un avance en metros sobre la línea, no solo a una coordenada. «Ambos» son dos anclas. Falta definir dónde termina la ida: se marca por ruta en el editor.
- **Prioridad.** Peligro, advertencia, recomendación. La voz no se encima y cada mensaje suena una vez por pasada.
- **Trazado nuevo.** Se vuelve a calcular el ancla desde la coordenada guardada. Los que queden lejos de la línea nueva se marcan para revisar y no se publican solos.
- **Los automáticos** salen en el mismo mapa y se pueden apagar o corregir uno por uno. La ruta completa se publica después de que una persona la recorre en la vista previa. Así se revisa una vez, sin aceptar aviso por aviso.
- **Vista previa.** El mismo modo estudio, dentro de Gestivo.

## Diseño técnico

**App Android con Capacitor** sobre una app pequeña en TypeScript. No Kotlin desde cero: así se reutiliza el cálculo de Gestivo y se desarrolla en el navegador y en cualquier celular Android.

Por qué no web: depende de que el navegador conserve lo guardado y de su voz, no se puede bloquear y pierde la ubicación con la pantalla apagada.

- **Código:** carpeta propia en el repositorio. Hay que excluirla en `tsconfig.json`, que hoy incluye todos los `.ts`, y del lint y el despliegue de Vercel.
- **Herramientas:** Capacitor 8 pide Android Studio 2025.2.1 o superior y Node 22. En este equipo no está instalado Android Studio (15-dic).
- **Mapa:** MapLibre GL, que sí gira con el rumbo, con un archivo PMTiles del área metropolitana dentro de la tableta. Lleva la atribución de OpenStreetMap.
- **Instalación:** por cable, firmada con llave de la empresa. Vinculación con código, como los televisores.
- **API en Gestivo:** descargar paquete (rutas, mensajes, aspirantes) y subir resúmenes. Se sube con un identificador creado en la tableta, para que un reintento no duplique.

### Lo que se reutiliza

| Qué | Dónde |
|---|---|
| Puntos de marcación, orden y tiempos | Tabla `cumplimientos`; ubicación con las geocercas de `puntos_virtuales` |
| Trazado, con versiones | `operativo_rutas_kml`; `getGeometriasVigentes` en `src/lib/operativo/rutas-kml.ts` |
| Lectura del KML | `src/lib/operativo/rutas-kml-reglas.ts` |
| Avance, distancia a la ruta y sentido | `indexarLinea`, `proyectar`, `difAngular` en `src/lib/operativo/rutas-gps-reglas.ts`. Lógica pura; ya separa ida y vuelta por el rumbo |
| Vincular un equipo con código | Patrón de `src/lib/pantalla/dispositivos.ts` y `vinculacion-reglas.ts` |
| Aspirantes, rutas obligatorias y avance | `src/lib/seleccion/reconocimiento-servidor.ts`, `rutas-servidor.ts` |
| Pantalla del coordinador | `src/app/(dashboard)/reconocimiento/client.tsx`, donde se muestra el resumen junto a «Registrar rutas» |

### Lo que falta construir

- **Giros:** salen de cruzar el trazado con las calles de OSM (cambio de calle o de rumbo en un cruce), con una lista por ruta que se puede corregir. El trazado se dibuja a mano y una curva suave puede parecer un giro.
- **Preparación del mapa:** un proceso que baja OSM de la zona, calcula límites, colegios y cámaras de cada ruta y arma la red de calles para el regreso. Se repite cuando cambie un trazado y cada cierto tiempo.
- **Tabla de mensajes** y otra que los une a las rutas por nombre, que es la llave de `operativo_rutas_kml`. Con autor y fecha de cada cambio.
- **Tabla de prácticas:** persona (proceso o cédula), ruta y versión, calle o estudio, inicio, duración, porcentaje recorrido, puntos de marcación por los que pasó y sitios donde se salió.
- **Puntos de marcación por ruta:** proponerlos desde GEMA, ubicarlos sobre el trazado y dejar que Operativo los confirme o los mueva.
- **Tabla de tabletas** vinculadas: número, uso (aprender o pruebas), última conexión, versión de la app, versión del paquete y revocación.
- **Tabla de préstamos:** tableta, persona, ruta, quién entregó y a qué hora, quién recibió y a qué hora, y estado del equipo.
- **Pantalla de tabletas** para entregar y recibir, junto al reconocimiento de ruta.
- **Editor de mensajes** en Operativo › Rutas.
- **Permisos propios** en el catálogo para editar mensajes, prestar tabletas y autorizarlas o desautorizarlas.

Reglas del repositorio: migraciones con `npm run migracion:nueva -- "..."`, idempotentes y con `GRANT` a `service_role`; leer `node_modules/next/dist/docs/` antes de escribir código de Next.

## Riesgos técnicos: se prueban en la etapa 2

| Riesgo | Cómo se prueba |
|---|---|
| Sin internet, la primera ubicación tarda más | Encenderla en la calle sin wifi y medir |
| La voz en español puede necesitar descarga | Modo avión. Si falla, Gestivo genera los audios y van en el paquete |
| Mapa desde un archivo local dentro de Capacitor | Abrirlo en modo avión |
| Pantalla ilegible al sol, o voz tapada por el motor | En un bus, al mediodía |
| Tolerancia de desvío | Los 10 m actuales son para el GPS de GEMA; calibrar con el de la tableta |
| Batería | Recorrer 70 km con la pantalla encendida |
| Regreso a la ruta | Salirse a propósito en varios cruces, con un vehículo, y ver por dónde manda |

**Por confirmar:** Google exige desde el 30-sep-2026, en Brasil, Indonesia, Singapur y Tailandia, que el desarrollador esté verificado para instalar por fuera de la tienda; el resto del mundo entra en 2027, con fechas distintas según la fuente. Una fuente dice que la instalación por cable sigue permitida.

## Tabletas y costos

Precios de Alkosto vistos el 15-dic-2026, en promoción. Versiones solo wifi.

| Tableta | Precio | GPS | Otros |
|---|---|---|---|
| **Samsung Tab A11 8,7"** (recomendada) | $599.930 (antes $899.900) | Sí, ficha de Samsung del modelo wifi | Brújula, 8 GB de RAM, Android 16, 5.100 mAh |
| Lenovo Tab One 8,7" | $599.070 (antes $1.099.000) | Sí, ficha de Lenovo para modelos WLAN | 4 GB de RAM, 480 nits; no lista brújula |
| TCL Tab 10L Gen4 10,1" | $399.900 (antes $899.900) | **Sin confirmar** | 4 GB de RAM, Android 15, 6.000 mAh |

La TCL: GSMchoice y Comparetab dicen que tiene GPS, TurboVS dice que no, y la página de TCL no lo menciona. Antes de comprarla, probar en la tienda una app de GPS en el modelo wifi.

| Opción | Compra | Valor |
|---|---|---|
| Prueba mínima (recomendada) | 1 Samsung; se desarrolla en un celular Android que ya haya | $599.930 |
| Dos | 1 para aprender y 1 de pruebas | $1.199.860 |
| Tres | 2 para aprender y 1 de pruebas | $1.799.790 |

Por cotizar: soporte fijo, cargador para el bus (puede pedir convertidor de 24 V) y funda. No hay plan de datos ni licencias.

El tiempo de desarrollo no está estimado. Se da al terminar la etapa 2; los «2 a 3 meses» del documento anterior eran a ojo y para otro alcance.

## Etapas (sin fechas)

| # | Etapa | Qué se hace | Termina cuando |
|---|---|---|---|
| 1 | Completar una ruta | Elegirla, confirmar sus puntos de marcación y revisar el trazado haciendo el recorrido | La ruta está completa en Gestivo |
| 2 | Prueba técnica | Ubicación, mapa, voz y regreso a la ruta, en la calle y sin internet | Muestra la posición correcta durante toda la ruta |
| 3 | Guía con voz y avisos | Giros, puntos de marcación, límites, avisos automáticos y editor de los propios | Cada aviso suena en su sitio y, si el bus se sale, lo devuelve a la ruta |
| 4 | Modo estudio | Recorrido en pantalla | Una persona repasa la ruta completa sin ayuda |
| 5 | Resumen en Gestivo | Práctica visible en el reconocimiento, y préstamo de las tabletas | Aparece sola al volver al wifi |
| 6 | Uso real | Aspirantes la usan; se comparan las salidas que necesitan con las de antes | Gerencia decide si compra más y completa las demás rutas |

La comparación de la etapa 6 sale de `seleccion_reconocimientos_ruta`, que el 15-dic tenía 24 registros: es poca historia, así que la opinión de aspirantes y coordinador pesa más que la cifra.

## Seguridad y datos

- Si quien aprende conduce, la tableta va en soporte fijo. Nada que tocar en movimiento.
- No reemplaza a quien acompaña al aspirante.
- El minuto de cada punto es una referencia para aprender. La app no dice «va atrasado», para no empujar a correr.
- Por confirmar antes del uso real: norma sobre pantallas en la cabina y aviso de tratamiento de datos (Ley 1581).
- Límite general: ver «Regla del límite». Gestivo cuenta el exceso desde 60. Por confirmar con Operativo; manda la señal de la vía.

## Decisiones pendientes de gerencia

1. Con cuántas tabletas se empieza.
2. Con qué ruta se empieza.
3. Quién cuida las tabletas: las entrega, las recibe y las carga.
4. Quién revisa los avisos y escribe los propios.
