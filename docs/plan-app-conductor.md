# Gestivo Ruta: tableta para aprender las rutas

Plan vivo del proyecto. «Gestivo Ruta» es un nombre de trabajo.

- **Documento para gerencia:** [app-conductor-propuesta-gerencia.pdf](app-conductor-propuesta-gerencia.pdf), generado desde [app-conductor-propuesta-gerencia.html](app-conductor-propuesta-gerencia.html).
- **Diseño detallado (22-dic-2026):** [gestivo-ruta-diseno.md](gestivo-ruta-diseno.md): tablas, API, pantallas, estructura del código y tareas por fase. Revisado contra el código el 23-dic.
- **Estado (28-dic-2026):** propuesta de 14 páginas **aprobada por gerencia**; ya hay tableta. Se empieza con la A -- 16 MIRAMAR y el trabajo se ordenó en nueve fases, primero lo de Gestivo (ver «Fases»). La fase 1 tiene el código escrito (28-dic, sin commit); migración aplicada en desarrollo y pantalla probada en Chrome; faltan la migración en producción, la confirmación de Operativo y las fotos.
- **Cambio de idea del 15-dic:** antes era una tableta fija en 3 buses, con datos móviles, novedades en línea y despacho. Ese plan se quitó; está en git (commit 6031513).

Para regenerar el PDF después de editar el HTML (desde la raíz del repositorio, Git Bash):

```bash
"/c/Program Files/Google/Chrome/Application/chrome.exe" --headless=new --disable-gpu \
  --virtual-time-budget=8000 --no-pdf-header-footer \
  --print-to-pdf="$(pwd -W)/docs/app-conductor-propuesta-gerencia.pdf" \
  "file:///$(pwd -W | sed 's/ /%20/g')/docs/app-conductor-propuesta-gerencia.html"
```

Si se cambia algo aquí que gerencia deba ver (alcance, precios, decisiones), hay que cambiarlo también en el HTML. El HTML y el PDF conservan las seis etapas con que se aprobó: el reordenamiento en fases del 28-dic es interno y no los cambia.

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
| Registro | Se sube un resumen de cada práctica y, desde el 23-dic, también el recorrido completo, que se puede repetir en Gestivo. Si la aprendió lo decide el coordinador, como hoy |
| Compra | Gerencia ve tres opciones: una (recomendada para probar), dos o tres tabletas |
| Tecnología | App Android |
| Fotos y flechas (22-dic) | Foto de cada reloj y de los sitios confusos, y flechas de sentido sobre el trazado. Todo guardado en la tableta |
| Tiempo entre relojes (22-dic) | Avisa si va tarde o adelantado contra el minuto programado de cada reloj, sin pedir nunca que corra; el resumen dice en qué tramo pierde o gana tiempo |
| Vista y actualización (23-dic) | Vista inclinada como Waze, con el acercamiento automático; se puede cambiar a plana. Botón «Actualizar ahora» además de la actualización sola con wifi |
| Voces (23-dic) | Avisos con la voz de la tableta o grabados por quien los escribe; en un tramo pueden repetirse |
| Ideas de komoot (23-dic) | Peligros que salen solos, mapa de por dónde pasan los buses, hoja de ruta, ficha de dificultad y arroyos con lluvia |
| Sol de frente y hojas ampliadas (23-dic) | Aviso de sol de frente calculado en la tableta; hoja de ruta en PDF con una hoja a escala por cada sitio difícil |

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
- **Supuesto por confirmar con Operativo:** que los puntos de control de GEMA son los mismos sitios donde se marca la cartulina, incluida la terminal. También, para el aviso de tiempo: que `hora_cumplimiento` es la hora que trae la cartulina, el margen en minutos y si llegar adelantado se sanciona o solo se avisa.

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
| Reductores de velocidad (23-dic) | OSM (`traffic_calming`) | 46 en toda la zona: OSM marca pocos; los que falten se agregan a mano |
| Glorietas (23-dic) | OSM (`junction=roundabout`) | 138 tramos de vía en la zona |
| Puentes (23-dic) | OSM (`bridge`) | 562 tramos en la zona, incluidos los pasos sobre arroyos y canales |
| Calles de un carril (23-dic) | OSM (`lanes=1`, `width`) | 989 tramos con un carril y 185 con el ancho anotado. Un carril no siempre es una calle angosta: se proponen y una persona decide |
| Giros cerrados (23-dic) | La forma del trazado | Cambio de rumbo fuerte en pocos metros. No medido todavía |
| Peligro combinado (23-dic) | Los giros cerrados, cruzados con las glorietas, los puentes y las calles angostas | Un giro cerrado a menos de 150 m de una glorieta, un puente o una calle angosta. Se marca como crítico, como en la herramienta de peligros de komoot |
| Sol de frente (23-dic) | Cálculo en la tableta: fecha, hora, posición y sentido de la ruta | Ver «Sol de frente y hojas ampliadas» |

Las cifras del 23-dic son de toda la zona metropolitana (consulta a OSM); por ruta se cuentan al preparar cada una. No hay pasos a nivel en la zona.

**A mano:** carril que conviene, curva donde hay que abrirse, hueco, calle por donde el bus no debe pasar, **arroyos** (ver «Ideas de komoot»). La guía funciona sin ninguno.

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

1. **En la oficina, con wifi.** La tableta baja rutas, mensajes y la lista de aspirantes. Muestra de qué fecha es lo que lleva. Lo hace sola al encontrar el wifi, y también con el botón **Actualizar ahora** (ver «Actualizar»).
2. **Se entrega con la persona y la ruta escogidas.** Lo hace el coordinador en Gestivo (ver «Manejo de varias tabletas»); si no hay wifi en ese momento, se escogen en la tableta. El aspirante se elige de la lista del reconocimiento. El conductor contratado escribe su cédula, que se valida al sincronizar. No se descarga la lista de toda la planta.
3. **En la calle o en modo estudio.** Los mismos giros, puntos de marcación y mensajes. En la calle manda el GPS; en estudio el recorrido avanza solo (1×, 2×, 4×, pausa, devolver).
4. **De vuelta, con wifi.** Sube el resumen y el recorrido completo, y borra de la tableta los datos de la persona.

### Estados de la pantalla

| Caso | Franja | Voz |
|---|---|---|
| Normal | Ninguna | Giros y puntos de marcación |
| Punto de marcación | Negra: «Aquí se marca la cartulina», con el nombre, cuál es (2 de 6) y el minuto. La foto del sitio, en el panel de la derecha | Sí, antes de llegar |
| Peligro | Roja | Sí; va primero si coincide con otro |
| Advertencia | Amarilla (también «Sol de frente») | Sí, antes de llegar |
| Recomendación | Índigo | Sí |
| Pasa el límite de velocidad | No usa franja: el número de la velocidad se pone rojo | Una vez por zona |
| Fuera de la ruta | Roja: «Vuelva por aquí», con el regreso dibujado y el próximo giro | Sí, giro a giro; pide seguir con calma, sin reversa. El sitio queda en el resumen |
| Sin ubicación todavía | Aviso «Buscando su ubicación» | No |
| GPS débil | Aviso pequeño «GPS débil»; el bus sigue avanzando y no se declara fuera de la ruta con esas lecturas | No |
| Tiempo entre relojes | No usa franja: va en el panel de la próxima marcación, en verde (a tiempo), ámbar (tarde) o azul (adelantado) | Solo al salirse del margen; ver «Tiempo entre relojes» |

**Orden de la voz cuando coinciden dos cosas:** fuera de la ruta · peligro (también los críticos y los arroyos con lluvia) · punto de marcación · giro · exceso de velocidad · advertencia (también el sol de frente) · tiempo entre relojes · recomendación. La voz no se encima, y lo que ya quedó atrás no se dice.

### Vista como Waze

Pedido el 23-dic-2026: que vaya mostrando la ruta como Waze, y que quien quiera pueda cambiar la vista.

- **Navegación, inclinada (por defecto).** El mapa en perspectiva, girado hacia donde va el bus, con el bus abajo del centro para ver más calle por delante. Es la vista de Waze. No usa relieve: Barranquilla es casi plana y el relieve pesa más y no ayuda.
- **El acercamiento cambia solo.** Más lejos cuanto más rápido va; antes de un giro se acerca para que se vea bien el cruce, y después vuelve.
- **Otras vistas:** plana girada con el rumbo, y plana con el norte arriba (para ubicarse en el mapa de la ciudad). Se cambian con el botón **Vista**, que responde solo con el bus detenido, como todo lo que se toca. La tableta recuerda la última que se escogió.
- En el modo estudio se usa la misma vista y también se puede cambiar.
- La página de ciclismo tiene 2D y 3D, pero al pasar a 3D deja de seguir a la persona. Aquí ninguna vista deja de seguir el bus.

### Actualizar

- **Solo, al encontrar el wifi** de la oficina: pregunta qué cambió y baja solo eso (rutas, avisos, fotos, voces, mapa).
- **Botón «Actualizar ahora»** en Inicio y en Sincronizar, para no esperar. Muestra qué va a bajar y cuánto pesa, el avance, y al final qué quedó al día o qué falló. Sin wifi dice «Conéctese al wifi de la oficina».
- **El mapa de la ciudad** se actualiza aparte y pocas veces: Sistemas lo regenera cada cierto tiempo (por ejemplo, cada tres meses, o cuando haya calles nuevas en una ruta) y la tableta lo baja cuando cambia su versión.
- Nunca se actualiza durante una práctica. Lo nuevo no reemplaza lo anterior hasta comprobar que llegó completo.

## Tiempo entre relojes

Pedido el 22-dic-2026: avisarle al conductor si **va perdiendo tiempo entre relojes o si se está adelantando**. Cuando un conductor nuevo hace eso, su producción no alcanza lo que esperaba y renuncia al poco tiempo. Esto **cambia la regla del 15-dic** («la app no dice "va atrasado"»): ahora sí lo dice, con las condiciones de abajo para que no lo empuje a correr.

**El minuto de cada reloj ya está en GEMA.** En `cumplimientos` cada viaje trae, por reloj, `hora_cumplimiento` (la hora programada, en minutos enteros), `hora_llegada` (cuándo llegó de verdad el bus) y `min_diferencia` (la diferencia en minutos; positivo es tarde). Lo vimos en viajes de la A - 16 del 15-dic: despacho 04:00, Alameda programada 05:03, llegó 05:17:22, `min_diferencia` 14. La referencia es la de la cartulina, no un promedio. Los minutos de la tabla de «Estado de los datos» salen de esa hora programada. Al publicar, el paquete lleva para cada reloj el minuto programado según la hora de despacho (el más común de los últimos 30 días para esa hora).

**Hora de salida.** En la pantalla de Inicio, con el bus quieto, la tableta propone como hora de despacho la hora actual y deja corregirla con la de la cartulina. Con esa hora escoge la tabla de minutos. Si nadie la toca, cuenta desde que el bus sale del primer punto.

**Cómo se calcula en el camino.** Entre dos relojes, el minuto esperado en cada sitio del tramo se interpola por distancia entre el minuto del reloj anterior y el del siguiente. Diferencia = minutos desde el despacho − minuto esperado en ese avance. Repartir por distancia es una aproximación: el trancón no se reparte parejo. En la fase 4 se compara con viajes reales de `puntos_virtuales` y, si hace falta, se usa el tiempo típico de cada tramo.

**Qué ve y qué oye.**

- **En pantalla, siempre:** en el panel de la próxima marcación, debajo del minuto programado: «A tiempo», «Va 3 min tarde» o «Va 2 min adelantado», con el color de la tabla de estados.
- **Con voz, solo al salirse del margen** (±2 min, por confirmar con Operativo): una vez por tramo entre relojes y otra vez si la diferencia crece 3 minutos más. Por ejemplo: «Va 3 minutos tarde para Calancala» o «Va 2 minutos adelantado para Calancala, puede ir con más calma».
- **Al pasar el reloj:** «Calancala, minuto 49: 3 tarde». Queda en el resumen.
- **Prioridad de la voz:** después de las advertencias y antes de las recomendaciones. Fuera de la ruta no se habla de tiempo: primero hay que volver. El tiempo sigue contando.

**Para que no lo empuje a correr.**

- Nunca dice «acelere», «corra» ni «recupere». Solo dice cuánto va tarde o adelantado y dónde.
- Si va en el límite o por encima, o en una zona escolar o de peligro, el atraso **no se dice con voz**: se ve solo en pantalla, y suena primero el aviso de velocidad.
- En modo estudio no hay tiempo real: se muestran los minutos programados de cada reloj, sin comparar.

**En el resumen de la práctica.** Para cada reloj: el minuto programado, el minuto en que pasó y la diferencia. Para cada tramo entre relojes: cuánto ganó o perdió (la diferencia al llegar menos la diferencia al salir). Así se ve **dónde** pierde el tiempo, no solo cuánto. La pantalla de fin muestra el tramo donde más perdió y donde más ganó. En `/reconocimiento` y en la ficha, el coordinador ve la tabla por tramo y puede orientar a la persona antes de que se desanime: casi siempre pierde en el mismo sitio, o sale con afán y después tiene que esperar.

**Se configura por ruta en Gestivo** (menú «Guía de rutas»): encender o apagar el aviso, el margen en minutos (2 por defecto) y si se dice también el adelanto.

**Idea relacionada, sin decidir:** el problema aparece sobre todo en las primeras semanas después de contratado, cuando ya no tiene la tableta. Gestivo puede sacar lo mismo de `cumplimientos` sin tableta: por conductor nuevo, en qué tramos llega tarde o temprano a los relojes durante su primer mes, para que el coordinador lo llame a tiempo. Otra opción es prestarle la tableta esas primeras semanas, con el mismo préstamo de siempre.

## Fotos y flechas de sentido

Pedido el 22-dic-2026, después de revisar una guía de rutas para ciclistas (exploraciclismus.com) que pone foto e indicación donde uno se puede confundir y dibuja flechas sobre el trazado.

**Todo va dentro de la tableta.** Las fotos bajan con la ruta por wifi en la oficina y quedan guardadas en el equipo, igual que el mapa. En la calle se ven sin internet. Si una foto no alcanzó a bajar, la guía funciona igual, sin esa foto, y la pantalla de Inicio dice qué falta.

**Foto de cada reloj.** Una o dos fotos de cada punto de marcación: cómo se ve el sitio donde se marca la cartulina (la esquina, el negocio, el poste). Aparece sola en el panel de la próxima marcación desde unos 300 m antes, junto con el nombre y el minuto, sin tocar nada. La franja negra «Aquí se marca la cartulina» sigue igual.

**Fotos de las partes complicadas o confusas.** Los avisos propios pueden llevar hasta tres fotos: una entrada que no se ve, un cruce con varias salidas, un carril que hay que tomar con tiempo, una calle angosta, un retorno, la salida de la terminal. Se ven en el panel cuando suena el aviso. Para marcar estos sitios hay un ícono nuevo, «sitio confuso».

**Dónde hace falta una foto lo dicen las prácticas.** Cuando haya resúmenes de prácticas, Gestivo muestra en el editor los sitios donde más personas se salieron de la ruta. Esos son los primeros candidatos para poner foto o aviso.

**Quién las toma y cómo.** El coordinador o el profesor, con el celular, en el recorrido de la fase 1. Se suben en Gestivo sobre el punto o el aviso; si la foto trae ubicación, Gestivo propone dónde ponerla. Al subirla se reduce de tamaño (unos 150 KB) y se le quita la ubicación y los demás datos del archivo. Con 7 relojes y unos 20 sitios con foto, una ruta suma unos 4 MB. Se toman sin personas ni placas en primer plano, y Gestivo muestra la fecha de cada foto para cambiar las que queden viejas.

**En el modo estudio** la foto sale grande y el recorrido se pausa en cada reloj y en cada sitio con foto, hasta que la persona sigue. Así se repasa lo que más cuesta reconocer.

**Flechas de sentido.** El trazado lleva flechas en la dirección de la ruta. Lo que falta por recorrer va resaltado con flechas y lo ya recorrido se ve más claro. Cuando la ida y la vuelta van por la misma calle, solo se ven las flechas del sentido en que va. Así sale en la calle, en el modo estudio y en la vista previa de Gestivo.

## Lo que dejó la prueba de exploraciclismus (23-dic-2026)

Se recorrió completa la ruta Los Cedros (19 km, con la clave comprada) simulando el GPS desde el computador, y se revisaron sus dos descargas. Es una página web hecha con Mapbox, no una app.

**Lo que hace y lo que no.** Muestra el punto azul sobre el trazado y el mapa lo sigue. No habla, no avisa al acercarse a un punto (la foto solo sale si se toca la etiqueta), no avisa si uno se sale de la ruta y al terminar no pasa nada: no hay resumen. La foto se abre en una ventana que tapa todo el mapa. En 3D el mapa deja de seguir a la persona, y si se arrastra el mapa también, hasta volver a tocar el botón. El mapa no gira con el sentido de la marcha. Nada de esto cambia el plan: Gestivo Ruta ya tiene voz, aviso de desvío, foto automática en el panel sin tapar el mapa, pantalla de fin y mapa girado con el rumbo.

**Sus dos descargas.** El GPX es la grabación de Strava, tal cual (8.077 puntos): no trae los puntos, las fotos ni las indicaciones. «Preparar ruta sin señal» lleva el mapa a la salida y a cada punto, en dos acercamientos, y guarda las fotos. En esta ruta eso cubrió casi todo el trazado (100 % en pantalla de computador, 89 % en la de un celular), pero en una ruta larga con pocos puntos quedarían huecos. Además guarda todo lo que se ve, sin límite (64 MB tras una vuelta), y el navegador puede borrarlo cuando quiera. El aviso «Sin señal · usando lo guardado» sale aunque no se haya guardado nada.

**Lo que se toma para Gestivo Ruta:**

- **No creerle a una lectura mala del GPS.** Ellos ignoran las que traen más de 45 m de error y suavizan el resto. Funciona con una lectura suelta, pero bajo árboles, con todas malas, el punto se quedó quieto 238 m atrás. En Gestivo Ruta: una lectura mala suelta no mueve el bus ni cuenta para «fuera de la ruta»; si siguen llegando malas, el bus sigue avanzando y la pantalla dice «GPS débil» en vez de congelarse.
- **Terminar por avance, no por llegar al sitio final.** Las rutas salen y vuelven a la terminal, como esta (salida y llegada a 130 m). Si se diera por terminada al acercarse al final, terminaría apenas sale. Termina cuando recorrió casi toda la línea y está en el último tramo.
- **El mapa vuelve solo a seguir el bus** unos segundos después de que alguien lo mueva (en estudio o en la vista previa). En la calle no se puede tocar.
- **Foto de la salida.** En Inicio, la foto del sitio donde arranca la práctica y la del primer reloj, como su «Indicaciones de parqueo».
- **Comprobar al publicar que el mapa de la tableta cubre toda la ruta** y la franja por donde la puede mandar el regreso. Inicio dice «mapa completo» o qué falta; nunca «usando lo guardado» sin comprobarlo.
- **Trazado grabado con el celular.** El cargue de trazados de Operativo › Rutas acepta hoy KML o KMZ de Google My Maps; que acepte también GPX, para que el profesor grabe el recorrido con cualquier app (Strava, OsmAnd) y lo suba. Sirve para la ruta que no tiene trazado o para corregir un tramo. Es un respaldo: los trazados de las otras cinco rutas (dibujados en My Maps, no vienen de GEMA) ya caen sobre las calles y no hay que volver a grabarlos.
- **En el modo estudio, el nombre de cada punto siempre a la vista** sobre el mapa, para repasar sin tocar nada.

## Ideas de komoot (23-dic-2026)

Se revisó komoot (app de rutas para caminar y montar en bicicleta): las rutas cerca de Barranquilla, el detalle de una ruta, sus funciones y su herramienta de peligros, sin iniciar sesión. Usa la misma base que este plan (MapLibre y OpenStreetMap) y su app tiene giro a giro, voz, mapas sin internet y recálculo al salirse. Se toman cinco ideas:

1. **Peligros que salen solos** de la forma del trazado y de OSM: reductores, glorietas, puentes, calles angostas, giros cerrados y el «peligro combinado». Están en la tabla de «Qué sale solo y qué se escribe a mano». Salen como avisos automáticos para revisar, igual que los colegios, y se cruzan con las frenadas y giros bruscos de `gps_eventos`.
2. **Por dónde pasan de verdad los buses.** Komoot muestra qué caminos usa más la gente. Aquí se pintan los recorridos reales de los buses sobre el trazado, para ver dónde el trazado dibujado a mano no coincide con lo que hacen los conductores y corregirlo **antes** de enseñarlo. `puntos_virtuales` no alcanza (las posiciones se toman sobre todo al subir o bajar gente); sirve `pa_ext_get_RecorridoByFecha` de GEMA, que da el recorrido de un bus en una hora y no se guarda: se consultan unos viajes por ruta, fuera de las horas pico. Después se suman los recorridos de las prácticas de la tableta.
3. **Hoja de ruta.** Como el resumen de komoot (salida, punto 1 a 1,03 km, punto 2 a 1,92 km, llegada): la lista de la ruta en orden con relojes, giros difíciles, peligros y fotos, cada uno con su kilómetro y su minuto. Se ve en la tableta (Inicio y modo estudio) y sale en PDF desde Gestivo, para que el aspirante la estudie en la casa.
4. **Ficha de dificultad de cada ruta.** Como el nivel y el reparto por tipo de camino de komoot: kilómetros, minutos, giros (los de izquierda aparte), glorietas, kilómetros en zona escolar, peligros y arroyos, con un nivel **fácil, moderado o difícil**. Al coordinador le sirve para escoger en qué orden aprende las rutas el aspirante. Los cortes de cada nivel se ajustan con el coordinador de rutas.
5. **Arroyos.** Barranquilla tiene calles que se vuelven arroyo con la lluvia. OSM no tiene ninguna marcada como inundable (consultado el 23-dic), así que se escriben a mano en el editor, con el ícono «arroyo» y la opción «solo con lluvia». La tableta no sabe si llueve: antes de salir a la calle pregunta siempre **«¿Está lloviendo?»** (un toque; la respuesta también le sirve al aviso de sol de frente). Con «sí», los arroyos se encienden como peligro; con «no», no suenan. La respuesta queda en el resumen. Si empieza a llover en el camino, la tableta no se entera: vale lo que se respondió al salir.

**Revisar sin salir a la calle:** cada aviso automático, y cada tramo donde los buses no pasan por el trazado, trae un enlace **Ver en Street View** que abre Google Maps a nivel de calle en ese punto, mirando en el sentido de la ruta. Quien revisa confirma o apaga el aviso desde ahí. No necesita llave de Google ni cuesta. Las imágenes pueden ser viejas: manda lo que diga quien conoce la ruta. Komoot propone analizar un video de satélite de Google Earth, pero desde arriba no se ve un reductor ni el ancho de una calle; se descartó.

No se toman: el perfil de altura (la zona es casi plana), la red social y las insignias. El video de la ruta (su «vista de sendero») queda para después: el modo estudio cubre casi lo mismo.

## Sol de frente y hojas ampliadas (23-dic-2026)

Ideas tomadas de SolarPlot (una herramienta para arquitectos que dibuja el recorrido del sol e imprime mapas a escala). Como herramienta no sirve aquí; estas dos ideas sí.

### Sol de frente

Con el sol bajo y de frente, el conductor no ve bien el semáforo ni al peatón. En Barranquilla (calculado el 23-dic):

| Época | Mañana | Tarde |
|---|---|---|
| Diciembre | 6:20 a 7:20, sol al este-sureste | 4:35 a 5:35, sol al oeste-suroeste |
| Marzo y septiembre | 6:00 a 7:00, sol al este | 5:00 a 6:00, sol al oeste |
| Junio | 5:45 a 6:45, sol al este-noreste | 5:15 a 6:20, sol al oeste-noroeste |

Coincide con las salidas de la mañana, el regreso de la tarde y las calles largas de oriente a occidente.

- **Cómo se calcula:** la posición del sol sale de una fórmula con la fecha, la hora y la ubicación; no necesita internet ni datos nuevos.
- **Hacia dónde mira el conductor:** hacia adelante, en el sentido en que avanza la ruta (ida o vuelta). Ese sentido se toma del trazado en los próximos 300 m, no del rumbo del GPS, que se mueve mucho y no existe con el bus detenido. **Antes de un giro** se mira también el tramo que sigue: si después de girar le queda el sol de frente, avisa antes del cruce («Al girar, sol de frente»), que es cuando le sirve. El sol de lado o por detrás no se avisa, porque no lo encandila de frente (por detrás puede molestar en los espejos).
- **De dónde sale la hora:** de la lectura del GPS, que trae la hora de los satélites, así que sirve aunque el reloj de la tableta esté corrido; si todavía no hay GPS, del reloj de la tableta, que se corrige solo cada vez que se conecta al wifi. Basta con acertar por unos minutos. Es la misma hora que usa el tiempo entre relojes.
- **Cuándo avisa:** si el sol está a menos de 15° sobre el horizonte y a menos de 25° del frente del bus, y el tramo sigue así al menos 200 m. Es una advertencia amarilla: «Sol de frente: más distancia, menos velocidad». Suena una vez por tramo. Calla si al salir se respondió que llueve.
- **No sabe si está nublado:** puede avisar un día gris. Por eso es advertencia y no peligro, y se puede apagar por ruta en Gestivo.
- **En el modo estudio y en la vista previa no suena,** porque ahí no hay hora real (igual que el tiempo entre relojes). Los tramos se ven en la hoja de ruta.
- **En Gestivo y en la hoja de ruta:** la ficha de dificultad y la hoja de ruta dicen en qué tramos le daría el sol de frente según la hora de salida (con los minutos programados de cada reloj), para que el coordinador lo explique antes. Se calcula en el momento de mostrarla, con la fecha de ese día: no se guarda al publicar, porque el sol cambia de sitio con la época del año.

### Hojas ampliadas en la hoja de ruta

Como SolarPlot imprime un sector a escala, la hoja de ruta en PDF trae, además de la lista, **una hoja por cada sitio difícil**: la salida, cada reloj, los peligros críticos, las glorietas, los giros que el editor marque como difíciles y los arroyos. Cada hoja lleva el mapa a escala fija (1:2.500), con nombres de calles, el trazado con sus flechas, el punto marcado, la flecha del norte y la escala, más la foto y el texto del aviso si los tiene. Primero va una hoja con la ruta completa numerada.

- El mapa es el mismo de la tableta (OpenStreetMap); no se usa foto de satélite, que tiene dueño.
- Quien arma el PDF escoge qué sitios lleva; por defecto, hasta 12.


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

**Cuántas hacen falta.** Una vuelta dura de 126 a 204 minutos según la ruta, así que con la carga calculamos dos o tres prácticas al día por tableta. Falta medir la batería (fase 6) y saber cuántas personas practican a la vez. Si no alcanzan: primero quien sale a la calle ese día; el estudio, en los ratos libres.

## Avisos propios

Solo para lo que no sale solo. Se crean en Operativo › Rutas tocando el mapa sobre el trazado. La tableta los baja la próxima vez que tenga wifi.

| Qué se configura | Opciones |
|---|---|
| Dónde | Punto o tramo |
| Sentido | Ida, vuelta o ambos |
| Tipo | Peligro, advertencia o recomendación, con ícono (colegio, curva, accidente, giro difícil, carril, sitio confuso, glorieta, reductor, puente, calle angosta, arroyo, otro) |
| Solo con lluvia | Opcional, pensado para los arroyos: suena solo si al salir se respondió que está lloviendo |
| Fotos | Opcional: hasta tres. Bajan con la ruta y quedan en la tableta |
| Texto en pantalla | Corto; unas 35 letras caben en la franja |
| Voz | El mismo texto, otro, **grabada** por quien escribe el aviso (con el micrófono, hasta 15 s), o ninguna |
| Repetir en el tramo | Opcional, solo en tramos: cada cuántos metros vuelve a sonar mientras siga dentro (por ejemplo, una calle angosta de 1 km) |
| Aviso | Metros antes; por defecto 150 |
| Límite de velocidad | Opcional |
| Horario | Opcional: días y horas, con la misma hora que usa todo lo demás (la del GPS y, si falta, el reloj de la tableta) |
| Rutas | Una o varias |
| Estado | Borrador, publicado o apagado |

Reglas:

- **Sentido.** El trazado es una sola línea que va y vuelve, a veces por la misma calle. Un mensaje se ancla a un avance en metros sobre la línea, no solo a una coordenada. «Ambos» son dos anclas. Falta definir dónde termina la ida: se marca por ruta en el editor.
- **Prioridad.** Peligro, advertencia, recomendación (el orden completo, con giros, relojes y velocidad, está en «Estados de la pantalla»). La voz no se encima y cada mensaje suena una vez por pasada (o cada tantos metros, si el tramo lo pide).
- **Tramos.** El aviso suena al entrar al tramo (los metros antes de siempre), sigue en la franja mientras dure y se quita al salir.
- **Voz grabada.** Sirve cuando el texto leído por la tableta no suena natural o cuando quien conoce la ruta quiere explicarlo a su manera. Se oye antes de publicar y baja con la ruta, como las fotos.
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
- **API en Gestivo:** descargar paquete (rutas, mensajes, aspirantes) y subir resúmenes y recorridos. Se sube con un identificador creado en la tableta, para que un reintento no duplique.
- **Sin Google:** el mapa sale de OpenStreetMap, gratis y permitido para usar sin internet con su crédito. Los términos de Google no permiten bajar sus mapas para una app propia sin internet; tampoco hace falta su API.

### Cuánto pesa lo que lleva la tableta

Medido el 23-dic-2026. El mapa, leyendo el índice del mapa mundial de OpenStreetMap (Protomaps, versión del 23-dic) y sumando solo lo que cae en la zona, hasta el máximo detalle que trae (zoom 15; más cerca la app agranda ese mismo dibujo):

| Qué | Peso | Cómo se midió |
|---|---|---|
| Mapa de Barranquilla, Soledad, Puerto Colombia, Malambo y Galapa | **11 MB** | Medido; 864 piezas de máximo detalle |
| Mapa de todo el Atlántico | 15 MB | Medido |
| Red de calles para el regreso | 0,5 MB | Medido el 15-dic |
| Fotos de una ruta (7 relojes y unos 20 sitios) | 4 MB | Calculado: 150 KB por foto |
| Voces de una ruta, si se generan como audio | unos 6 MB | Calculado: frases de 2 a 6 s (medidas con una voz en español), unos 11 KB cada una; cerca de 600 frases en una ruta de 70 km |
| Un aviso con voz grabada | unos 45 KB | Calculado: 15 s |
| Recorrido completo de una práctica | 70 a 150 KB | Medido con un recorrido simulado de 3,4 h (la D - 7), una lectura por segundo |
| Voz del sistema en español | La baja Android una vez | Funciona en modo avión en la Lenovo Tab One (31-dic-2026); falta oírla en un bus |

Con seis rutas: unos 75 MB en total. En una tableta de 64 o 128 GB no es problema. No se usa foto de satélite: sin internet pesaría entre 0,3 y 1 GB para la zona, y es de pago.

### Lo que se reutiliza

| Qué | Dónde |
|---|---|
| Puntos de marcación, orden y tiempos | Tabla `cumplimientos`; ubicación con las geocercas de `puntos_virtuales` |
| Trazado, con versiones | `operativo_rutas_kml`; `getGeometriasVigentes` en `src/lib/operativo/rutas-kml.ts` |
| Lectura del KML | `src/lib/operativo/rutas-kml-reglas.ts` |
| Avance, distancia a la ruta y sentido | `indexarLinea`, `proyectar`, `difAngular` en `src/lib/operativo/rutas-gps-reglas.ts`. Lógica pura; ya separa ida y vuelta por el rumbo |
| Recorrido real de un bus (para «por dónde pasan») | `pa_ext_get_RecorridoByFecha` de GEMA: consulta en vivo, no se guarda (ver `docs/gps-gema.md`) |
| PDF (hoja de ruta) | jsPDF, como `src/lib/exportar/pdf-tabla.ts` |
| Vincular un equipo con código | Patrón de `src/lib/pantalla/dispositivos.ts` y `vinculacion-reglas.ts` |
| Aspirantes, rutas obligatorias y avance | `src/lib/seleccion/reconocimiento-servidor.ts`, `rutas-servidor.ts` |
| Pantalla del coordinador | `src/app/(dashboard)/reconocimiento/client.tsx`, donde se muestra el resumen junto a «Registrar rutas» |

### Lo que falta construir

- **Giros:** salen de cruzar el trazado con las calles de OSM (cambio de calle o de rumbo en un cruce), con una lista por ruta que se puede corregir. El trazado se dibuja a mano y una curva suave puede parecer un giro.
- **Preparación del mapa:** un proceso que baja OSM de la zona, calcula límites, colegios y cámaras de cada ruta y arma la red de calles para el regreso. Se repite cuando cambie un trazado y cada cierto tiempo.
- **Fotos** de relojes y de avisos, guardadas en Gestivo y copiadas a la tableta con la ruta.
- **Tabla de mensajes** y otra que los une a las rutas por nombre, que es la llave de `operativo_rutas_kml`. Con autor y fecha de cada cambio.
- **Tabla de prácticas:** persona (proceso o cédula), ruta y versión, calle o estudio, inicio, duración, porcentaje recorrido, puntos de marcación por los que pasó (con minuto programado, minuto real y diferencia) y sitios donde se salió. Además, **el recorrido completo** (ver «Recorrido completo de cada práctica»).
- **Voces grabadas** de los avisos, guardadas en Gestivo y copiadas a la tableta con la ruta.
- **Puntos de marcación por ruta:** proponerlos desde GEMA, ubicarlos sobre el trazado y dejar que Operativo los confirme o los mueva.
- **Tabla de tabletas** vinculadas: número, uso (aprender o pruebas), última conexión, versión de la app, versión del paquete y revocación.
- **Tabla de préstamos:** tableta, persona, ruta, quién entregó y a qué hora, quién recibió y a qué hora, y estado del equipo.
- **Pantalla de tabletas** para entregar y recibir, junto al reconocimiento de ruta.
- **Editor de mensajes** en Operativo › Rutas.
- **Permisos propios** en el catálogo para editar mensajes, prestar tabletas y autorizarlas o desautorizarlas.
- **Lo agregado el 23-dic** (detalle en el diseño): vista inclinada y botón Vista; filtro de lecturas del GPS; peligros de OSM, giros cerrados y combinados; arroyos y la pregunta de lluvia; sol de frente; enlace a Street View; mapa de por dónde pasan los buses; cargue de trazados en GPX; hoja de ruta (en la tableta y en PDF, con hojas ampliadas); ficha de dificultad; botón «Actualizar ahora»; visor del recorrido completo.

Reglas del repositorio: migraciones con `npm run migracion:nueva -- "..."`, idempotentes y con `GRANT` a `service_role`; leer `node_modules/next/dist/docs/` antes de escribir código de Next.

## Riesgos técnicos: se prueban en la fase 6

Tres se adelantan en la comprobación corta (fase P), porque son los que más cambiarían el plan: la primera ubicación sin internet, la voz en español y el mapa desde un archivo local.

| Riesgo | Cómo se prueba |
|---|---|
| Sin internet, la primera ubicación tarda más | Encenderla en la calle sin wifi y medir |
| La voz en español puede necesitar descarga | Modo avión. Si falla, Gestivo genera los audios y van en el paquete |
| Mapa desde un archivo local dentro de Capacitor | Abrirlo en modo avión |
| Pantalla ilegible al sol, o voz tapada por el motor | En un bus, al mediodía |
| Tolerancia de desvío | Los 10 m actuales son para el GPS de GEMA; calibrar con el de la tableta |
| GPS débil bajo árboles o entre edificios | Pasar por esos tramos y ver cuántas lecturas llegan con más de 45 m de error y cuánto dura. Con eso se fija desde cuánto error se ignora una lectura |
| Batería | Recorrer 70 km con la pantalla encendida |
| Hora de la tableta | Correr a propósito el reloj de la tableta 10 minutos, salir en modo avión y ver que el sol de frente y el tiempo entre relojes usan la hora del GPS. Si la lectura no trae la hora de los satélites, se usa el reloj, que se corrige con el wifi de la oficina |
| Regreso a la ruta | Salirse a propósito en varios cruces, con un vehículo, y ver por dónde manda |

**Por confirmar:** Google exige desde el 30-sep-2026, en Brasil, Indonesia, Singapur y Tailandia, que el desarrollador esté verificado para instalar por fuera de la tienda; el resto del mundo entra en 2027, con fechas distintas según la fuente. Una fuente dice que la instalación por cable sigue permitida.

## Tabletas y costos

**Corrección del 31-dic-2026:** la Tab A11 de 8,7" ya no es la recomendada. Notebookcheck la probó en la calle y dice que puede ser muy imprecisa para navegar. La Lenovo Tab One, que ya estaba en la empresa y no se compró para esto, no recibió ningún satélite. Primera propuesta del día, reemplazada abajo: Samsung Galaxy Tab A9+ wifi de 11" (SM-X210), a $720.000 en RF Tecnología (Medellín) el 31-dic; Notebookcheck probó esa versión y su GPS fue casi tan exacto como un reloj Garmin. Segunda opción: Tab A9 LTE (SM-X115), $580.000. Comparación completa en `docs/tabletas-gestivo-ruta-gerencia.pdf`. Falta que gerencia apruebe y confirmar existencias. Probar el GPS afuera antes de comprar más de una.

**Dónde comprar (31-dic-2026, precios vistos en vivo):** la propuesta pasa a ser la **Samsung Galaxy Tab A9 wifi de 8,7" (SM-X110)**, $579.900 en Olímpica (vendida por Grupo Electro M); Notebookcheck probó la versión wifi. Segunda: Lenovo Tab wifi 10,1" (ZAEH0127CO), $699.900 en Panamericana, venta directa; la LTE (TB311XU, ZAEJ0134CO), $749.900 en Homecenter hasta el 8-ene y $749.000 en Tecnology Store 2006 (local en Barranquilla, C.C. Parque Central; 2% más a persona jurídica). Tercera: Tab A11+ wifi (SM-X230), $949.900 en Olímpica, por confirmar que trae GPS. La Tab A9+ wifi, la S6 Lite y la Active5 salieron del documento: las dos primeras están agotadas en las tiendas conocidas y la tercera es demasiado cara. RF Tecnología (Medellín) se descartó por poco confiable.

**Celular como alternativa (31-dic-2026):** sirve si ya hay uno en la empresa o si la tableta no cabe; la pantalla de guía tendría que diseñarse también para 6,7"–6,9". Opciones: Xiaomi Redmi 15 4G, $759.900 en Olímpica (Notebookcheck: GPS muy bueno en esa versión); Samsung Galaxy A17 4G, $679.900 en Olímpica; Xiaomi Redmi 17, $566.000 en Panamericana (sin prueba de GPS). **Recomendación vigente: primero el Redmi 15 4G y la Tab A9 wifi como alternativa** (aprobado por el usuario el 31-dic; gerencia no ha decidido). Motivo: Notebookcheck dice que la Tab A9 (486 cd/m²) se lee mal afuera por los reflejos, incluso nublado; el Redmi da 656 cd/m², casi 27 h de batería y mejor GPS.

**Tope de $1.200.000 y equipos de segunda (31-dic-2026, pedido del usuario; reemplaza la recomendación anterior):** primero, celular Samsung Galaxy A54 5G de segunda, $509.900 (Clevercel; GPS a 10 m del Garmin en casi 10 km, 940 cd/m²). Primera tableta: Galaxy Tab A9+ 5G de segunda (SM-X216B), $599.000 en Mercado Libre, vendida por Compu Armenia, 3 meses de garantía, 4 unidades el 31-dic; Notebookcheck probó la versión wifi, no la 5G. En Refurbi está agotada. Nuevas: wifi en Tecno Procesos, $834.000, y en WinTechnology, $899.000 (tiendas poco conocidas; confirmar existencias). Quedan tres celulares y tres tabletas (salieron el S22 y la Tab S7 FE), con precio de segunda y nuevo. Nuevos: A54 $1.480.000, S23 FE $1.848.308 y Tab S7 $3.999.000 (Mercado Libre; pasan el tope); Tab A9+ 5G $1.110.627 con IVA (Virtualsky). La comparación está en `docs/tabletas-gestivo-ruta-gerencia.pdf`.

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

El tiempo de desarrollo no está estimado. El de la parte de Android se da al terminar la fase 6; los «2 a 3 meses» del documento anterior eran a ojo y para otro alcance.

**Mientras llega un equipo con GPS (31-dic-2026):** se sigue con la Lenovo de la empresa y recorridos simulados. La guía, el modo estudio y la hoja de ruta ya corren en la tableta con la A - 16 MIRAMAR; la fase 7 quedó adelantada y la 6 espera el equipo. El mismo día se probaron las cinco rutas completas, fotos de prueba, 16 situaciones adversas y la descarga de rutas por wifi con fallas, y se rehízo la interfaz para que también sirva en celular. También quedó Operativo › Tabletas: el equipo se vincula con un código y baja por wifi las rutas publicadas. Para llevar a producción las rutas armadas en desarrollo: `scripts/ruta/exportar-produccion.mts`. Las prácticas de los aspirantes ya se graban en la tableta y suben solas al volver al wifi y se ven en Reconocimiento y en la ficha; probado con GPS simulado. Detalle en la sección 9 del diseño.

## Fases (sin fechas)

Reordenadas el 28-dic-2026, con la propuesta ya aprobada y la tableta en mano. El alcance es el mismo que aprobó gerencia (las seis etapas del PDF); cambia el orden de trabajo: **primero lo de Gestivo**, que no necesita tableta y sirve aunque la prueba en la calle salga mal, y después la app. Se empieza con la **A -- 16 MIRAMAR**. Las tareas de cada fase están en la sección 9 del [diseño](gestivo-ruta-diseno.md).

| # | Fase | Qué se hace | Termina cuando |
|---|---|---|---|
| P | Comprobación corta en la tableta | En paralelo a las fases 1 y 2, medio día: mapa guardado, voz sin internet y GPS, en modo avión | Hay un sí o un no para cada una |
| 1 | Cimientos y puntos de marcación | Tablas de la guía, relojes propuestos desde GEMA y ubicados en orden, salida y fotos; Operativo los confirma y alguien recorre la ruta | Los 5 relojes están confirmados, con foto |
| 2 | Trazado contra los buses reales | Mapa de por dónde pasan los buses (GEMA) y corrección del trazado, con Street View | Cada diferencia está corregida o revisada |
| 3 | Mapa de la zona y avisos | Mapa y red de calles de OpenStreetMap; giros, límites, avisos automáticos (colegios, cámaras, peligros) y editor de los propios (fotos, voz grabada, arroyos) | Giros, límites y avisos revisados |
| 4 | Motor de guía, vista previa y publicar | La lógica de la guía (avance, voz, tiempo entre relojes, sol de frente, regreso), la vista previa en Gestivo y la publicación de la ruta | La ruta se recorre completa en la vista previa y queda publicada |
| 5 | Hoja de ruta y ficha de dificultad | Hoja de ruta en PDF con hojas ampliadas, nivel de la ruta y «Estudiar la ruta» en un computador | Un aspirante recibe el PDF y repasa la ruta sin tableta |
| 6 | App en la tableta y prueba en la calle | Ubicación, mapa, voz y regreso con la guía ya publicada, en la calle y sin internet. **Decide si sigue lo de Android** y da la estimación de lo que falta | Muestra la posición correcta durante toda la ruta |
| 7 | Guía y estudio en la tableta | Pantalla de guía con vista inclinada, fotos y flechas; modo estudio y hoja de ruta en la tableta | Cada aviso suena en su sitio, devuelve a la ruta y se repasa sin ayuda |
| 8 | Tabletas, sincronización y prácticas | Vincular, «Actualizar ahora», préstamos, resumen y recorrido de cada práctica en el reconocimiento | La práctica aparece sola al volver al wifi |
| 9 | Uso real y demás rutas | Aspirantes la usan; se comparan las salidas que necesitan con las de antes; las otras rutas repiten las fases 1 a 5 solo con datos | Gerencia decide si compra más y completa las demás rutas |

Cómo se corresponden con las etapas de la propuesta: la 1 son las fases 1 y 2; la 2, las fases P y 6; la 3, las fases 3, 4 y 7; la 4, las fases 5 y 7; la 5, las fases 5 y 8; la 6, la fase 9.

La comparación de la fase 9 sale de `seleccion_reconocimientos_ruta`, que el 15-dic tenía 24 registros: es poca historia, así que la opinión de aspirantes y coordinador pesa más que la cifra.

## Recorrido completo de cada práctica

Pedido el 23-dic-2026: además del resumen, guardar todo el recorrido, para que el profesor o quien revise pueda verlo. Antes el plan decía que solo se guardaba el resumen.

- **Qué se guarda:** una lectura por segundo con la hora, la posición, la velocidad, el rumbo y la precisión del GPS. Pesa entre 70 y 150 KB por práctica; se sube con el resumen al volver al wifi y después se borra de la tableta.
- **Qué se ve en Gestivo:** en el reconocimiento y en la ficha del proceso, **Ver recorrido** abre un mapa con la ruta y lo que hizo la persona encima: en otro color donde se salió, los relojes con su diferencia, dónde se detuvo mucho tiempo y dónde pasó la velocidad. Una barra de tiempo permite repetirlo (1×, 4×, 16×) o saltar a un momento.
- **También sirve para la ruta:** la capa «dónde se salen» del editor sale de estos recorridos, con el camino que tomó cada uno, no solo el punto.
- **Quién lo ve:** quien ya puede ver el reconocimiento de ruta y la ficha del proceso. No es una pantalla nueva ni lleva permiso aparte.
- **Cuánto tiempo se guarda:** por confirmar. Propuesta: seis meses, y después se borra solo; el resumen queda. Va en el aviso de tratamiento de datos.

## Seguridad y datos

- Si quien aprende conduce, la tableta va en soporte fijo. Nada que tocar en movimiento.
- No reemplaza a quien acompaña al aspirante.
- Desde el 22-dic la app sí dice si va tarde o adelantado entre relojes, pero nunca pide correr y calla el atraso cuando va en el límite o en una zona escolar o de peligro (ver «Tiempo entre relojes»).
- Por confirmar antes del uso real: norma sobre pantallas en la cabina y aviso de tratamiento de datos (Ley 1581). El aviso debe decir que se guarda el recorrido completo de la práctica y por cuánto tiempo.
- Límite general: ver «Regla del límite». Gestivo cuenta el exceso desde 60. Por confirmar con Operativo; manda la señal de la vía.

## Decisiones de gerencia

Resuelto al 28-dic-2026: la propuesta está aprobada, ya hay tableta y se empieza con la **A -- 16 MIRAMAR**.

Pendiente:

1. Cuántas tabletas en total (hoy hay al menos una).
2. Quién cuida las tabletas: las entrega, las recibe y las carga. Hace falta para la fase 8.
3. Quién revisa los avisos y escribe los propios. Hace falta para la fase 3.
