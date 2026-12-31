# Gestivo Ruta: plan detallado y diseño

Diseño aprobado el 22-dic-2026, con agregados y una revisión de coherencia del 23-dic (vista, recorrido completo, peligros, arroyos, Street View, sol de frente, hoja de ruta). El mismo 23-dic se comprobó contra el código cada archivo, función y tabla que se cita aquí, y se corrigió el orden de algunas tareas entre etapas. Complementa a [plan-app-conductor.md](plan-app-conductor.md). El 28-dic se retomó: gerencia ya aprobó la propuesta, ya hay tableta, la ruta piloto es la A -- 16 MIRAMAR y las etapas se reordenaron en nueve fases (sección 9). La fase 1 tiene el código escrito desde el 28-dic (ver su «Avance» en la sección 9); las demás no han empezado.

## Contexto

`docs/plan-app-conductor.md` (15-dic-2026) ya dice **qué** es Gestivo Ruta y por qué: una tableta solo wifi con la que un aspirante o un conductor aprende una ruta, guiada por GPS y voz, sin internet en la calle. Tiene las decisiones, las mediciones de datos, los riesgos y las fases. Lo que no tiene es el **cómo**: tablas, API, formato de lo que baja la tableta, pantallas, estructura del código y las tareas de cada fase. Este documento es eso.

No repite lo que ya está en el plan vivo; donde hace falta, lo cita. Si los dos documentos se contradicen, manda `plan-app-conductor.md` para decisiones y este para diseño.

Gerencia la aprobó y ya hay tableta (28-dic); sigue sin código. Los tiempos de la parte de Android se estiman al terminar la fase 6 (la prueba en la calle), como quedó acordado.

## 1. Arquitectura

```
 OFICINA (wifi)                                         CALLE (sin internet)
┌──────────────────────────── Gestivo (Next.js, Vercel) ┐
│ Guía de rutas (menú)         Tabletas (prestar)      │
│   puntos, giros, avisos,      Reconocimiento          │
│   vista previa, publicar      (prácticas recibidas)   │
│            │                          ▲               │
│            ▼                          │               │
│   Supabase: tablas ruta_*      POST /api/ruta/practicas
│   Storage: ruta-paquetes,      GET  /api/ruta/paquete │
│   -fotos, -audios, -recorridos                        │
└────────────┬──────────────────────────┬───────────────┘
             │ baja paquete             │ sube resúmenes
             ▼                          │ y recorridos
      ┌───────────────── Tableta Android (Capacitor) ─────────────────┐
      │ archivos locales: mapa.pmtiles · red de calles · ruta-*.json  │
      │ GPS → motor de guía (TypeScript puro) → pantalla + voz        │
      │ cola de prácticas pendientes de subir                         │
      └───────────────────────────────────────────────────────────────┘

 PREPARACIÓN (computador de Sistemas, no Vercel)
   scripts/ruta/preparar-*.mts: OpenStreetMap → mapa, red de calles,
   giros, límites, colegios y cámaras propuestos para cada ruta
```

Tres piezas, una sola lógica:

| Pieza | Dónde vive | Para qué |
|---|---|---|
| Lógica de guía, pura | `src/lib/ruta/` | La usan la tableta y la vista previa de Gestivo. Sin red, sin base, sin DOM |
| Gestivo | `src/app/…`, `src/lib/ruta/*-servidor.ts` | Editar, publicar, prestar tabletas, recibir prácticas |
| App | `ruta-app/` (carpeta nueva en la raíz) | Pantallas de la tableta y acceso a GPS, voz y archivos |

### De dónde sale cada dato

| Dato | Fuente | Estado |
|---|---|---|
| Trazado de la ruta | `operativo_rutas_kml`: el KML o KMZ dibujado a mano en Google My Maps y cargado en Operativo › Rutas. **No viene de GEMA** | Cinco de las seis rutas lo tienen; cae 100 % sobre calles de OSM y en el sentido correcto. Falta la B-17 |
| Relojes: cuáles, orden y minuto programado | GEMA, tabla `cumplimientos` | Completo |
| Relojes: ubicación | GEMA, geocercas de `puntos_virtuales` | A 15 m o menos del trazado en las cinco rutas |
| Por dónde pasan de verdad los buses | GEMA, `pa_ext_get_RecorridoByFecha`, en vivo (no se guarda; ver `docs/gps-gema.md`) | Lo consulta la pestaña «Por dónde pasan» de la guía |
| Calles, límites, colegios, cámaras, peligros | OpenStreetMap | Medido el 15 y el 23-dic |
| Zonas donde se corre | `velocidades` | Medido el 15-dic |
| Arroyos, fotos, avisos propios, voces | Personas, en el editor | Nada cargado |

Los trazados actuales alcanzan para empezar: no hay que volver a grabar ninguno. El cargue en GPX (sección 7) es un respaldo para la B-17 o para corregir un tramo que la capa «Por dónde pasan» muestre mal dibujado.

## 2. Estructura del código

```
ruta-app/                       ← proyecto aparte: Vite + TypeScript + Capacitor
  package.json                    (dependencias propias; no entran al build de Next)
  vite.config.ts                  alias @ruta → ../src/lib/ruta, @operativo → ../src/lib/operativo
  capacitor.config.ts
  android/                        proyecto de Android Studio (generado)
  src/
    pantallas/                    vincular, inicio, elegir, guia, estudio, fin, sincronizar
    dispositivo/                  gps.ts, voz.ts, audio.ts, archivos.ts, red.ts (envoltorios de Capacitor)
    sincronizacion/               paquete.ts, cola-practicas.ts (resumen y recorrido), actualizar-ahora
    grabacion/                    recorrido en curso: una lectura por segundo a un archivo, que sobrevive si la app se cierra
    mapa/                         MapLibre + protocolo pmtiles sobre archivo local; flechas de sentido

src/lib/ruta/                   ← compartido, lógica pura con pruebas
  paquete.ts                      tipos del paquete (contrato tableta ↔ Gestivo)
  avance-reglas.ts                proyección con ventana de avance
  vista-reglas.ts                 inclinación, acercamiento y rumbo de la cámara según velocidad y próximo giro
  recorrido.ts                    formato compacto del recorrido completo (codificar y decodificar)
  lectura-reglas.ts               filtro de lecturas del GPS: malas, GPS débil, saltos
  cobertura-reglas.ts             el mapa y la red de la base cubren la ruta y su franja de regreso
  guia-reglas.ts                  motor: de una lectura GPS a «qué mostrar y qué decir»
  giros-reglas.ts                 trazado + calles → lista de giros
  marcacion-reglas.ts             ubicar puntos de marcación en orden
  peligros-reglas.ts              giros cerrados por la forma del trazado y peligro combinado (≤ 150 m)
  dificultad-reglas.ts            ficha de dificultad y nivel de una ruta
  hoja-ruta-reglas.ts             lista ordenada de la ruta (relojes, giros difíciles, peligros) con km y minuto
  pasos-reglas.ts                 recorridos reales contra el trazado → tramos que no coinciden
  street-view.ts                  enlace de Google Maps a nivel de calle para un punto y un rumbo
  sol-reglas.ts                   posición del sol (fecha, hora, lugar) y tramos con sol de frente
  hoja-mapas-navegador.ts         mapas de la hoja de ruta, dibujados con la red de calles de la base
  hoja-pdf-navegador.ts           arma y descarga el PDF de la hoja de ruta
  tiempo-reglas.ts                tarde o adelantado contra el minuto programado de cada reloj
  regreso-reglas.ts               camino de vuelta a la ruta (A*)
  practica-reglas.ts              resumen de una práctica
  estudio-reglas.ts               lecturas inventadas que avanzan sobre la línea (modo estudio y vista previa)
  prestamos-reglas.ts             estados de tableta y préstamo
  *-servidor.ts                   lectura y escritura en Supabase (solo servidor)

src/app/api/ruta/               ← API de la tableta
src/app/(dashboard)/guia-rutas/              ← editor
src/app/(dashboard)/tabletas/                ← préstamos y administración
scripts/ruta/                   ← preparación con OpenStreetMap
```

Ajustes obligatorios al crear `ruta-app/`:

- `tsconfig.json` incluye `**/*.ts` y hoy solo excluye `node_modules`: agregar `ruta-app` a `exclude`.
- ESLint: agregar `ruta-app/**` a `globalIgnores` en `eslint.config.mjs`.
- Vercel: crear `.vercelignore` con `ruta-app/` (hoy no existe el archivo).
- `.gitignore`: lo que genera Android (`ruta-app/android/app/build`, `ruta-app/android/.gradle`, `ruta-app/dist`) y la llave de firma.
- Pruebas: un guion `test:ruta` en `package.json`, como los demás (`npx tsx --tsconfig tsconfig.json --test src/lib/ruta/…`).
- La app importa, con rutas relativas, de `src/lib/ruta/` y de `src/lib/operativo/rutas-gps-reglas.ts`; por eso esos archivos **no pueden importar** nada de Next, Supabase ni Node. Una prueba lo comprueba (lista de imports permitidos).

**Sin React en la app** (cambio del 31-dic): son pocas pantallas y pinta directo cada lectura. El mapa es MapLibre (gira con el rumbo; Leaflet, que usa Gestivo, no). El editor y la vista previa de Gestivo siguen en Leaflet, con `mapa-rutas.tsx` como base.

## 3. Modelo de datos

Una migración por cada fase que la necesite, creada con `npm run migracion:nueva -- "..."`, idempotente, con RLS activado, `REVOKE` a `anon` y `GRANT` a `service_role` en cada tabla (patrón de `20261121230433_seleccion_rutas_del_reconocimiento.sql`). La ruta se identifica por su **nombre exacto de GEMA**, igual que `operativo_rutas_kml`.

### Guía de la ruta

**`ruta_guias`**, una fila por ruta: lo que se edita.

| Columna | Tipo | Nota |
|---|---|---|
| `ruta` | text, llave | Nombre de GEMA |
| `kml_id` | bigint | Versión del trazado con la que se calculó |
| `fin_ida_m` | numeric | Avance donde termina la ida; se marca en el editor |
| `giros` | jsonb | `[{id, avance_m, lat, lon, maniobra, calle, origen, apagado, dificil}]`. `dificil` lo marca una persona en la pestaña Giros: esos giros salen en la hoja de ruta y tienen hoja ampliada |
| `limites` | jsonb | `[{desde_m, hasta_m, kph, fuente}]`; fuente: `osm`, `ley`, `operativo` |
| `tiempo_aviso` | text | `tarde_y_adelanto` (por defecto), `solo_tarde`, `apagado`. Ver «Tiempo entre relojes» en el plan vivo |
| `tiempo_margen_min` | int | 2 por defecto |
| `sol_aviso` | bool | Aviso de sol de frente; encendido por defecto |
| `dificultad` | jsonb | Ficha calculada al publicar (`dificultad-reglas.ts`): `{nivel, km, minutos, giros, girosIzquierda, glorietas, kmZonaEscolar, peligros, criticos, arroyos}`. Los tramos con sol de frente **no se guardan**: cambian con la época del año, así que la ficha, la hoja de ruta y el PDF los calculan al mostrarse, con la fecha de ese día y la hora de salida escogida (`sol-reglas.ts` es pura y corre igual en Gestivo y en la tableta). `nivel`: `facil`, `moderado`, `dificil` |
| `pasos_diferencias` | jsonb | De `preparar-pasos`: `[{desde_m, hasta_m, distancia_m, viajes}]`, tramos donde los buses no pasan por el trazado. Con la fecha de la consulta |
| `salida_texto` | text | Dónde arranca la práctica y cómo reconocer el sitio (como el «Indicaciones de parqueo» de la página de ciclismo); sus fotos van en `ruta_fotos` |
| `estado` | text | `borrador`, `revisada`, `publicada`, `por_revisar` |
| `revisada_por`, `revisada_at` | | Quién la recorrió en la vista previa |
| `updated_by`, `updated_at` | | |

**`ruta_puntos_marcacion`**: dónde se marca la cartulina.

| Columna | Tipo | Nota |
|---|---|---|
| `id` | uuid | |
| `ruta`, `abreviatura` | text | Únicos juntos. La abreviatura distingue VLL-S de VLL-B |
| `nombre`, `orden` | | De `cumplimientos` |
| `lat`, `lon`, `radio_m` | | Propuestos desde la geocerca de `puntos_virtuales` |
| `avance_m` | numeric | Posición sobre el trazado, respetando el orden |
| `confirmado`, `confirmado_por`, `confirmado_at` | | Operativo lo confirma o lo mueve |

Los minutos por hora de salida **no tienen tabla**: se calculan desde `cumplimientos` en el momento de publicar y van dentro del paquete. Son los **programados** (`hora_cumplimiento` − `hora_despacho`, el valor más común de los últimos 30 días por hora de despacho), no los reales: `hora_llegada` es la real y `min_diferencia` la diferencia.

**`ruta_avisos`**: los propios y los automáticos, en la misma tabla.

| Columna | Tipo | Nota |
|---|---|---|
| `id` | uuid | |
| `origen` | text | `manual` o `auto` |
| `fuente` | text | `osm_colegio`, `osm_camara`, `osm_reductor`, `osm_glorieta`, `osm_puente`, `osm_angosta`, `geo_giro_cerrado`, `velocidades`; nulo en los manuales |
| `critico` | bool | Peligro combinado (giro cerrado a menos de 150 m de una glorieta, un puente o una calle angosta): va como peligro y suena también a 50 m |
| `solo_con_lluvia` | bool | Para los arroyos: suena solo si al salir se respondió que llueve |
| `fuente_ref` | text | Identificador en la fuente, para no duplicar al volver a preparar |
| `tipo` | text | `peligro`, `advertencia`, `recomendacion` |
| `icono` | text | colegio, curva, accidente, giro, carril, camara, confuso, glorieta, reductor, puente, angosta, arroyo, otro |
| `texto` | text | Máximo 35 letras |
| `voz_modo`, `voz_texto` | text | `igual`, `otro`, `grabada`, `ninguna` |
| `voz_audio`, `voz_audio_sha256`, `voz_audio_seg` | text, text, numeric | Solo con `grabada`: archivo en el bucket privado `ruta-audios` (Opus o AAC mono, hasta 15 s, unos 45 KB) |
| `repetir_cada_m` | int | Opcional, solo en tramos: vuelve a sonar cada tantos metros mientras siga dentro |
| `lat`, `lon`, `lat_fin`, `lon_fin` | | Punto, o tramo si trae fin |
| `metros_antes` | int | 150 por defecto |
| `limite_kph` | int | Opcional |
| `horario` | jsonb | Opcional: `{dias:[1..7], desde, hasta}`. Se evalúa con la hora de la lectura (la del GPS; si falta, el reloj), la misma del sol y del tiempo entre relojes |
| `estado` | text | `borrador`, `publicado`, `apagado` |
| autor y fechas | | `created_by`, `updated_by`, `created_at`, `updated_at` |

**`ruta_avisos_anclas`**: en qué rutas suena y en qué parte.

| Columna | Tipo | Nota |
|---|---|---|
| `id`, `aviso_id` | uuid | |
| `ruta` | text | |
| `avance_m`, `avance_fin_m` | numeric | Sobre el trazado. «Ambos sentidos» son dos filas |
| `kml_id` | bigint | Con qué trazado se ancló |
| `por_revisar` | bool | Quedó lejos de un trazado nuevo: no se publica solo |

**`ruta_fotos`**: fotos de los relojes y de los sitios confusos (pedido del 22-dic). Los archivos van en el bucket privado `ruta-fotos`.

| Columna | Tipo | Nota |
|---|---|---|
| `id` | uuid | |
| `punto_id`, `aviso_id`, `salida_ruta` | uuid, uuid, text | Exactamente una de las tres (`CHECK`); `salida_ruta` es la foto de la salida de esa ruta |
| `orden` | int | Hasta 2 por reloj y por salida, y 3 por aviso |
| `archivo`, `sha256`, `tamano`, `ancho`, `alto` | | WebP de 1280 px de lado mayor, unos 150 KB |
| `tomada_at` | timestamptz | De los datos del archivo, si los trae; si no, la fecha de subida |
| `estado` | text | `activa`, `apagada` |
| `created_by`, `created_at` | | |

La columna `aviso_id` y su llave foránea se agregan en la migración de la fase 3, cuando ya existe `ruta_avisos`; en la fase 1 la tabla solo admite fotos de relojes y de la salida.

La foto se reduce **en el navegador** antes de subirla (`src/lib/ruta/fotos-navegador.ts`, con un canvas). Antes se lee la ubicación del archivo para proponer dónde va, y al volver a codificarla se pierden la ubicación y los demás datos del archivo: no se guardan.

**`ruta_publicaciones`**: lo que realmente baja la tableta. Publicar congela la guía.

| Columna | Tipo | Nota |
|---|---|---|
| `id` | uuid | |
| `ruta`, `version` | | Únicos juntos; `version` sube de a uno |
| `kml_id` | bigint | |
| `archivo`, `sha256`, `tamano` | | En el bucket privado `ruta-paquetes` |
| `vigente` | bool | Una por ruta |
| `publicado_por`, `publicado_at` | | |

**`ruta_base`**: mapa y red de calles (versión, archivo, sha256, tamaño, fecha de OSM, vigente). Cambia poco y pesa más; por eso va aparte de las rutas.

### Tabletas, préstamos y prácticas

**`ruta_tabletas`** y **`ruta_vinculaciones`**: copia del patrón de `pantalla_dispositivos` y `pantalla_vinculaciones`. Además: `numero` (el que va pegado atrás, único), `uso` (`aprender`, `pruebas`), `situacion` (`activa`, `con_sistemas`, `desautorizada`), `app_version`, `base_version`, `bateria`, `last_seen_at`.

**`ruta_prestamos`**

| Columna | Nota |
|---|---|
| `id`, `tableta_id` | Índice único parcial en `tableta_id` donde `recibido_at` es nulo: un solo préstamo abierto |
| `persona_tipo` | `aspirante` o `conductor` |
| `proceso_id`, `cedula`, `nombre` | Aspirante: proceso. Conductor: cédula |
| `ruta` | |
| `entregado_por`, `entregado_at` | |
| `recibido_por`, `recibido_at`, `estado_equipo`, `nota` | |

**`ruta_practicas`** (diseño; lo hecho el 31-dic es solo para aspirantes: sin préstamo, tipo de persona ni cédula, y el recorrido llega junto con el resumen. Las columnas reales están en la migración `20261231212103`)

| Columna | Nota |
|---|---|
| `id` | uuid **creado en la tableta**: subir dos veces no duplica |
| `tableta_id`, `prestamo_id` | El préstamo puede ser nulo (se escogió en la tableta sin wifi) |
| `persona_tipo`, `proceso_id`, `cedula`, `cedula_valida` | La cédula del conductor se valida al recibir |
| `ruta`, `publicacion_version` | Con qué versión practicó |
| `modo` | `calle` o `estudio` |
| `inicio`, `fin`, `duracion_s`, `distancia_m`, `porcentaje` | |
| `hora_despacho` | La que se confirmó en Inicio, o la de salida del primer punto |
| `llovia` | bool: lo que se respondió al salir. Se pregunta siempre en modo calle (lo usan los arroyos y el sol de frente); nulo solo en modo estudio |
| `puntos` | jsonb: `[{abreviatura, hora, minuto, programado, diferencia}]` por los que pasó |
| `tramos` | jsonb: `[{desde, hasta, ganado_min}]`: lo que ganó (negativo) o perdió (positivo) entre dos relojes |
| `salidas` | jsonb: `[{lat, lon, avance_m, hora, regreso_m, volvio}]` |
| `recorrido_archivo`, `recorrido_sha256`, `recorrido_tamano`, `recorrido_lecturas` | Recorrido completo en el bucket privado `ruta-recorridos`; nulo mientras no ha subido |
| `app_version`, `recibido_at` | |

El estado que muestra Gestivo (Disponible, Prestada, Sin devolver, Con Sistemas, Desautorizada) **se calcula**, no se guarda: sale de `situacion` y del préstamo abierto (`prestamos-reglas.ts`).

**Recorrido completo** (pedido del 23-dic; reemplaza la regla anterior de guardar solo el resumen): la tableta graba una lectura por segundo `[t, lat, lon, precisión, km/h, rumbo, estado]`, donde `estado` dice si iba en ruta, por fuera, buscando la ruta o por encima del límite (así quedó hecho; el rumbo no se guarda). Se guarda como diferencias entre lecturas (tiempo en s, posición en millonésimas de grado) y comprimido con gzip: una práctica de 3,4 h (la D - 7) pesa unos 70 KB, medido el 23-dic con un recorrido simulado; sin las diferencias, unos 150 KB. El formato está en `src/lib/ruta/recorrido.ts` (codificar en la tableta, decodificar en Gestivo), con un campo `formato` para cambiarlo después. Va en un bucket y no en la base, para no cargarla: la base atiende de a dos consultas. Se borra a los seis meses con el cron diario `limpiar-recorridos`; la fila y el resumen quedan, y el tamaño sin archivo dice que se borró.

## 4. API de la tableta

En `src/app/api/ruta/`, sin sesión (`src/proxy.ts` ya deja por fuera todo `/api/`) y protegida por la clave del equipo en el encabezado `x-ruta-key` (prefijo `rta_`, solo el SHA-256 en la base). Se reutilizan `hashApiKey`, `Limitador`, `generarCodigo` y `normalizarCodigo`.

| Ruta | Qué hace |
|---|---|
| `POST /api/ruta/vincular/iniciar` | La tableta pide un código de 6 dígitos |
| `POST /api/ruta/vincular/estado` | Sondeo; entrega la clave una sola vez. El secreto va en el cuerpo, no en la dirección |
| `GET /api/ruta/paquete` | Manifiesto: qué debe tener la tableta |
| `POST /api/ruta/informe` | La tableta cuenta con qué quedó: rutas y versiones, archivos que faltaron, versión de la app y batería |
| `POST /api/ruta/practicas` | Lote de resúmenes; `upsert` por `id`. Responde, para cada una sin recorrido, una URL firmada de subida |
| `PUT` a la URL firmada | El recorrido comprimido, directo al bucket `ruta-recorridos` (no pasa por la función de Vercel) |
| `POST /api/ruta/practicas/{id}/recorrido` | Confirma la subida: comprueba sha256 y tamaño y llena las columnas `recorrido_*`. Repetirla no duplica |

Construidas el 31-dic: las dos de `vincular`, `paquete` (hoy solo con `generado` y `rutas`) e `informe`. Un 401 le borra las rutas al equipo, así que una falla de la base responde 500, nunca 401.

Respuesta de `/api/ruta/paquete` cuando esté completa:

```jsonc
{
  "generado": "2026-12-22T15:04:00Z",
  "tableta": { "numero": 2, "nombre": "Tableta 2" },
  "appMinima": "1.0.0",
  "base": { "version": 3, "mapa": { "url": "…", "sha256": "…", "tamano": 11500000 },
                          "red":  { "url": "…", "sha256": "…", "tamano": 520000 } },
  "rutas": [ { "ruta": "A - 16 MIRAMAR", "version": 7, "url": "…", "sha256": "…",
              "fotos":  [ { "id": "…", "url": "…", "sha256": "…", "tamano": 148000 } ],
              "audios": [ { "id": "…", "url": "…", "sha256": "…", "tamano": 44000 } ] } ],
  "totalPorBajar": 6200000,
  "aspirantes": [ { "procesoId": "…", "nombre": "…", "rutasPendientes": ["…"] } ],
  "prestamo": { "id": "…", "personaTipo": "aspirante", "procesoId": "…", "nombre": "…", "ruta": "…" }
}
```

- Las URL son firmadas y cortas; la tableta baja solo lo que cambió (compara versión y sha256) y **no reemplaza** un archivo hasta comprobar el sha256 del nuevo.
- **Actualizar:** la misma consulta la hace la tableta sola al detectar el wifi y cuando se toca **Actualizar ahora**. `totalPorBajar` (lo que le falta a esa tableta, que manda lo que ya tiene) permite mostrar cuánto va a bajar antes de empezar. Nunca durante una práctica.
- **Las voces grabadas** se manejan igual que las fotos: archivo aparte con su `id`, se bajan una vez y se borran cuando ninguna ruta las usa.
- **Las fotos quedan guardadas en la tableta**, cada una como archivo aparte con su `id`. Así, publicar de nuevo una ruta no las vuelve a bajar si no cambiaron. Al cambiar de versión se borran las que ya no usa ninguna ruta. Si falta una foto, la ruta se usa igual y la pantalla de Inicio dice cuántas faltan.
- `aspirantes` sale de `pantallaReconocimiento()` (`src/lib/seleccion/reconocimiento-servidor.ts`): solo nombre y proceso, sin cédula ni teléfono.
- Clave revocada → 401 → la tableta borra todo lo local y vuelve a la pantalla del código.
- Al recibir prácticas: se valida la cédula del conductor contra la planta, se asocia el préstamo si faltaba (misma tableta, misma persona, hora dentro del préstamo) y se responde con los `id` aceptados; la tableta borra esos y los datos de la persona. **Así quedó (31-dic):** `POST /api/ruta/practicas`, una práctica por envío con su recorrido en base64, sin URL firmada. Con 200, 400 o 410 la tableta la quita de la cola; con lo demás la vuelve a mandar. Con 401 borra las rutas y los nombres, pero conserva la cola.

### Archivo de una ruta publicada

```jsonc
{
  "ruta": "A - 16 MIRAMAR", "version": 7, "kmlVersion": 4,
  "linea": [[lon, lat], …], "longitudM": 54500, "finIdaM": 27300, "toleranciaM": 30,
  "giros":   [ { "avanceM": 1240, "maniobra": "derecha", "calle": "Calle 30", "dificil": false } ],
  "puntos":  [ { "abreviatura": "K8-C38B", "nombre": "…", "orden": 1, "de": 6,
                 "avanceM": 8100, "radioM": 40,
                 "minutosPorHora": { "5": 24, "6": 26, "17": 31 }, "minutos": 26,
                 "fotos": ["…id…"] } ],
  "salida":  { "texto": "Patio de la terminal, frente a la caseta", "fotos": ["…id…"] },
  "cobertura": { "baseVersion": 3, "completa": true, "tramosFuera": [] },
  "tiempo":  { "aviso": "tarde_y_adelanto", "margenMin": 2 },
  "sol":     { "aviso": true },
  "limites": [ { "desdeM": 0, "hastaM": 900, "kph": 30 } ],
  "avisos":  [ { "id": "…", "tipo": "peligro", "icono": "colegio", "texto": "Colegio: baje a 30",
                 "voz": "Zona escolar", "vozAudio": null, "avanceM": 5200, "avanceFinM": null,
                 "metrosAntes": 150, "repetirCadaM": null, "limiteKph": 30, "horario": null, "fotos": [],
                 "critico": false, "soloConLluvia": false } ],
  "dificultad": { "nivel": "moderado", "km": 54.5, "giros": 140, "girosIzquierda": 58, "glorietas": 6 }
}
```

Los tipos están en `src/lib/ruta/paquete.ts` y los comparten quien publica y quien lee. Un campo `formato` permite que una app vieja rechace un paquete que no entiende, en vez de fallar.

## 5. Motor de guía

`guia-reglas.ts`: una función pura que recibe el estado anterior y una lectura del GPS y devuelve el estado nuevo, qué franja mostrar y qué decir. Sin reloj propio ni efectos: así se prueba con recorridos grabados y es **el mismo código** en la calle, en el modo estudio (lecturas inventadas que avanzan sobre la línea) y en la vista previa de Gestivo.

```
                 primera lectura buena
   BUSCANDO ───────────────────────────► EN RUTA ◄──────────────┐
                                           │  ▲                  │
              N lecturas seguidas fuera    │  │ vuelve a ≤ tol.  │
                                           ▼  │                  │
                                        FUERA ── hay camino ──► REGRESO
                                           │                     (giro a giro; si se
                              no hay camino└► dirección y        aparta, recalcula)
                                              distancia
   EN RUTA ── llega al final ──► TERMINADA
```

Reglas:

- **Avance con ventana** (`avance-reglas.ts`). `proyectar` busca en toda la línea; aquí se busca solo entre 100 m atrás y 500 m adelante del último avance, además del rumbo. Resuelve la ida y la vuelta por la misma calle (el caso de K8-C38B en la A -- 16). Si no hay nada en la ventana durante varias lecturas, se busca en toda la línea. Es una función nueva: **`proyectar` no se toca**, lo usa Operativo en vivo.
- **Eventos ordenados por avance:** giros, puntos de marcación, avisos y cambios de límite. Cada uno se anuncia `metros_antes` (giros: 200 m y otra vez a 50 m) y suena una vez por pasada.
- **Fotos:** el motor dice qué foto mostrar, igual que qué franja. La del reloj, desde 300 m antes hasta pasarlo. La de un aviso, mientras dura el aviso. Si coinciden, va la del reloj. En modo estudio, al llegar a un reloj o a un aviso con foto, devuelve «pausar» y el recorrido espera a que la persona siga.
- **Prioridad de la voz** (la misma lista del plan vivo): fuera de ruta, peligro (con los críticos y los arroyos con lluvia), punto de marcación, giro, exceso de velocidad, advertencia (con el sol de frente), tiempo entre relojes, recomendación. No se encima; lo que ya quedó atrás no se dice.
- **Sol de frente** (`sol-reglas.ts`, 23-dic): con la hora de la lectura (la del GPS, que viene de los satélites; si no hay, el reloj del sistema), la posición y la fecha se calcula la altura y el acimut del sol (fórmula astronómica simple, de medio grado de error, suficiente aquí). El frente del conductor es el sentido de avance de la línea en los próximos 300 m (`indexarLinea`), no el rumbo del GPS. Avisa si el sol está entre 0° y 15° de altura, a menos de 25° del frente y el tramo sigue así 200 m o más. Antes de un giro se evalúa también el tramo que sigue (desde el aviso de 200 m del giro): si después de girar queda de frente, la advertencia sale antes del cruce. Una vez por tramo; prioridad de advertencia; callado si `llovia` o si `sol.aviso` está apagado, y también en modo estudio y en la vista previa, donde no hay hora real. La misma hora sirve al tiempo entre relojes: `lectura-reglas.ts` entrega la hora del GPS y anota en el diagnóstico si el reloj del sistema se aparta más de 2 min.
- **Peligros críticos y arroyos:** un aviso `critico` suena como peligro a `metrosAntes` y otra vez a 50 m. Los `soloConLluvia` solo existen en la práctica si en Inicio se respondió que llueve; entonces van como peligro.
- **Voz de un aviso:** si trae `vozAudio`, suena ese archivo; si no, el texto con la voz del sistema (o el audio generado al publicar, si la comprobación corta de la fase P muestra que la voz del sistema no sirve sin internet). Un aviso de tramo suena al entrar y, con `repetirCadaM`, otra vez cada tantos metros mientras siga dentro y no haya algo de más prioridad.
- **Fuera de la ruta:** distancia mayor a la tolerancia en 3 lecturas seguidas (misma idea de `actualizarRachas`). Tolerancia inicial de 30 m, **por calibrar en la fase 6**: los 10 m de Operativo son para el GPS de GEMA.
- **Límite de velocidad:** se muestra siempre; si lo pasa, el número se pone rojo y se dice una vez por zona.
- **Tiempo entre relojes** (`tiempo-reglas.ts`, pedido del 22-dic): diferencia = minutos desde el despacho − minuto esperado en el avance, interpolado por distancia entre el reloj anterior y el siguiente. Siempre en pantalla; con voz solo al pasar el margen, una vez por tramo y otra si crece 3 min. Prioridad entre advertencia y recomendación. Callado fuera de la ruta y en modo estudio; sin voz si va en el límite o por encima, o en zona escolar o de peligro. Nunca dice «acelere» ni «corra». Reglas completas en el plan vivo.
- **Puntos de marcación:** franja negra antes de llegar; se da por pasado al entrar al radio. Si quedó atrás durante un desvío, lo dice.
- **Lecturas del GPS** (`lectura-reglas.ts`, de la prueba del 23-dic con exploraciclismus): una lectura con error mayor al umbral (45 m de partida, se calibra en la fase 6) no mueve el bus ni cuenta para la racha de «fuera de la ruta». Si llegan malas durante más de 10 s, se usan igual para avanzar sobre la línea (proyectadas dentro de la ventana), el estado lleva `gpsDebil` y la pantalla lo dice; nunca se congela el bus. Un salto de más de 200 m entre lecturas buenas (al recuperar señal) reinicia el suavizado en vez de arrastrarse varias lecturas. La cámara y el ícono del bus usan **la misma** posición ya filtrada: en la página de ciclismo la cámara iba a la lectura cruda y el punto a la suavizada, y quedaban separados.
- **Terminar** (`TERMINADA`): por avance, no por cercanía al final. Las rutas salen y vuelven a la terminal (la de ciclismo: salida y llegada a 130 m), así que se exige avance ≥ 97 % de `longitudM` y estar dentro del último tramo después de `finIdaM`. Si apaga antes, el resumen queda con el porcentaje que llevaba.

`regreso-reglas.ts`: A* sobre la red de calles, con las reglas ya medidas (sentido de vías, sin vueltas en U, penalización a residenciales, destino entre 300 m antes y 1,5 km después del punto de salida). Se agregan las prohibiciones de giro de OSM y una lista de calles vetadas que edita Operativo. La red va en un archivo binario compacto (nodos, aristas, banderas); se carga una vez en memoria.

## 6. Pantallas de la tableta

Horizontal, 8,7". Letra grande, alto contraste, **nada que tocar en movimiento**: mientras la velocidad pase de 5 km/h solo responde el botón «Terminar», con confirmación.

| # | Pantalla | Qué tiene |
|---|---|---|
| 1 | Vincular | Código en grande, «pídale a Sistemas que lo escriba en Gestivo» |
| 2 | Inicio | A quién está prestada y para qué ruta; fecha de lo que lleva y botón **Actualizar ahora**; foto del sitio de salida y del primer reloj; «mapa completo» o qué tramo falta (ver «Cobertura del mapa» en la sección 7); nivel de la ruta y botón **Hoja de ruta**; **«¿Está lloviendo?»** (sí / no, siempre obligatoria antes de salir a la calle: enciende los arroyos y calla el sol de frente; vale para toda la práctica); hora de despacho (propone la actual, se corrige con la cartulina); botones **Salir a la calle** y **Estudiar**; prácticas por subir |
| 3 | Elegir | Solo si no hay préstamo: lista de aspirantes o cédula del conductor, y la ruta |
| 4 | Guía | Ver abajo |
| 5 | Estudio | La misma guía, con 1×, 2×, 4×, pausa y devolver 30 s. Botón **Hoja de ruta**: la lista de la ruta; tocar una fila salta el recorrido a ese sitio |
| 6 | Fin | Porcentaje recorrido, puntos de marcación con su diferencia, tramo donde más perdió y donde más ganó, veces que se salió; «Devuelva la tableta al coordinador» |
| 7 | Sincronizar | Automática al detectar wifi, o con **Actualizar ahora**: antes de empezar dice cuánto va a bajar; luego el avance, y al final qué bajó, qué subió (resúmenes y recorridos) y si algo falló. Sin wifi: «Conéctese al wifi de la oficina» |

Pantalla de guía:

```
┌──────────────────────────────────────────────────────────────────────────┐
│ ↱  En 200 m gire a la derecha                              A - 16 MIRAMAR│
│    Calle 30                                                              │
├──────────────────────────────────────────────────────┬───────────────────┤
│                                                      │  LÍMITE           │
│                                                      │    (50)           │
│              mapa inclinado, girado con el rumbo     │  va a 42 km/h     │
│              trazado de la ruta resaltado            ├───────────────────┤
│              ▲ bus                                   │  PRÓXIMA MARCACIÓN│
│                                                      │  Calancala        │
│                                                      │  2 de 6 · 1,8 km  │
│                                                      │  minuto 46        │
│                                                      │  va 3 min tarde   │
├──────────────────────────────────────────────────────┴───────────────────┤
│ ⚠  Colegio: baje a 30                                    [ Terminar ]    │
└──────────────────────────────────────────────────────────────────────────┘
```

Con foto, el panel de la derecha la muestra arriba de «PRÓXIMA MARCACIÓN» (o del aviso) y el resto del panel se encoge. En estudio la foto ocupa la mitad de la pantalla.

**Flechas de sentido:** una capa de símbolos de MapLibre sobre la línea (`symbol-placement: line`, una flecha cada 120 px). La línea se parte por el avance: lo que falta va resaltado y con flechas; lo recorrido, más claro y sin flechas. Donde la ida y la vuelta se montan, solo se dibuja con flechas el sentido en curso. La misma capa se usa en la vista previa de Gestivo.

**Cámara como Waze** (`vista-reglas.ts`, pedido del 23-dic): siempre sigue al bus, que va un poco abajo del centro para ver más calle por delante. Tres vistas: **inclinada** (por defecto; `pitch` de unos 50°, girada con el rumbo), **plana girada** y **plana con el norte arriba**. Se cambian con el botón **Vista**, que como todo responde solo por debajo de 5 km/h; la tableta guarda la última escogida. Sin relieve ni edificios en 3D: la zona es casi plana y no hace falta bajar datos de elevación. El acercamiento sale de la velocidad (más lejos cuanto más rápido) y del próximo giro (desde 200 m antes se acerca y se inclina menos, para ver el cruce; al pasarlo vuelve), con transiciones suaves para que no salte. Ninguna vista deja de seguir el bus (en la página de ciclismo, pasar a 3D o arrastrar el mapa lo hacía). En estudio y en la vista previa, si alguien mueve el mapa, vuelve sola a seguir el bus a los 8 s sin tocarlo. La foto nunca se abre en una ventana encima del mapa: va en el panel. En estudio, los nombres de los relojes y de los avisos con foto se ven siempre sobre el mapa.

La franja de abajo cambia de color según el caso (negra, roja, amarilla, índigo), como en la tabla «Estados de la pantalla» del plan vivo. Fuera de la ruta, toda la franja de arriba se pone roja con «Vuelva por aquí» y el regreso se dibuja en otro color.

En el equipo: pantalla siempre encendida durante la práctica, orientación fija, voz del sistema en español (si la fase P muestra que no sirve sin internet, Gestivo genera los audios al publicar y van en el paquete), y fijación de pantalla de Android para que no salgan de la app.

## 7. Pantallas de Gestivo

### Guía de rutas (en el menú Operativo, con permiso propio, por ruta)

Un mapa con el trazado y, al lado, pestañas. Cada una edita una parte de `ruta_guias` o de las tablas de puntos y avisos. Arriba, la **ficha de dificultad** con su nivel (se recalcula al publicar y se ve también en la lista de rutas) y el botón **Hoja de ruta (PDF)**.

**Capa «Por dónde pasan»** (de `preparar-pasos`): la densidad de pasadas reales de los buses debajo del trazado, y la lista de `pasos_diferencias` («km 12,4 a 12,9: los buses van por otra calle, a 80 m; 18 de 20 viajes»). Cada diferencia lleva a corregir el trazado en Operativo › Rutas (cargando uno nuevo) o a marcarla como revisada. Se arma en la fase 2; lo que muestre se coteja con el recorrido de la fase 1.

| Pestaña | Qué se hace |
|---|---|
| Puntos de marcación | Arriba, la salida: texto y hasta 2 fotos. Luego «Proponer desde GEMA»; mover cada uno sobre el trazado; confirmar. No deja guardar fuera del orden de la planilla. Fotos de cada reloj (subir, ordenar, apagar; con su fecha). Aquí también: minutos programados por hora (solo lectura) y aviso de tiempo (encendido, margen, si dice el adelanto) |
| Giros | Lista generada; apagar los falsos (curvas suaves), corregir calle o maniobra, agregar uno, y marcar los **difíciles** (salen en la hoja de ruta y tienen hoja ampliada) |
| Límites | Tramos por colores; corregir el valor de un tramo |
| Avisos | Los automáticos (apagar o corregir; los críticos, marcados en rojo; cada uno con **Ver en Street View**, ver abajo) y los propios, incluidos los **arroyos** con «solo con lluvia»: clic en el mapa → punto o tramo → formulario con los campos de «Avisos propios», fotos incluidas. **Voz:** botón «Escuchar» con la voz del navegador para el texto, **Grabar** con el micrófono (hasta 15 s; `MediaRecorder` en Opus, se oye antes de guardar y se sube a `ruta-audios`) o **subir un archivo** de audio ya hecho (mismo tope de 15 s). En tramos, «repetir cada … m». Una capa muestra dónde se salieron las personas en las prácticas (de `ruta_practicas.salidas`, y con el recorrido completo, por dónde siguieron), para ver dónde hace falta foto o aviso |
| Vista previa | El modo estudio dentro de Gestivo, con el mismo motor. Al recorrerla completa se habilita **Publicar** |

Publicar crea la fila en `ruta_publicaciones`, arma el archivo, lo sube al bucket y deja la anterior sin vigencia.

**Cobertura del mapa** (`cobertura-reglas.ts`): antes de publicar se comprueba que toda la línea, más una franja de 1,5 km a cada lado (hasta donde puede mandar el regreso), cae dentro de la `ruta_base` vigente y de su red de calles. Si no, no deja publicar y dice qué tramo queda por fuera. La tableta guarda el resultado en el paquete y lo muestra en Inicio. Es la falla de la página de ciclismo: su «Ruta lista para usar sin señal» solo guarda vistas alrededor de cada punto y lo dice sin comprobar.

**Ver en Street View** (pedido del 23-dic): cada aviso automático, y también cada diferencia de la capa «Por dónde pasan», tiene un enlace que abre Google Maps a nivel de calle en ese punto, mirando en el sentido de la ruta. Así quien revisa confirma o apaga el aviso sin salir a la calle: si el reductor existe, si la calle es angosta, cómo se ve la glorieta. Es una URL de Google Maps (`https://www.google.com/maps/@?api=1&map_action=pano&viewpoint=LAT,LON&heading=RUMBO`), sin llave de API ni costo; el rumbo sale del trazado en el avance del aviso (`difAngular`/`proyectar` de `rutas-gps-reglas.ts`). Se arma en `src/lib/ruta/street-view.ts` (función pura, con prueba) y abre en una pestaña nueva. Solo lleva la coordenada, ningún dato de personas. Donde Google no tiene imágenes, muestra la más cercana o el mapa; las imágenes pueden tener años, así que la decisión final sigue siendo de quien conoce la ruta. Komoot propone otra cosa (analizar un video de satélite de Google Earth Studio), que se descartó: desde arriba no se ve un reductor ni el ancho de una calle.

**Hoja de ruta** (`hoja-ruta-reglas.ts`, idea de komoot del 23-dic): sale del paquete publicado, así que dice lo mismo que la tableta. En orden de avance: salida (con su foto), cada reloj (km, minuto, foto), giros a la izquierda y difíciles (km, calle), peligros y críticos, arroyos (con «con lluvia»), tramos con sol de frente para la hora de salida escogida y la fecha del día (calculados al armarla, no guardados), y llegada; arriba, la ficha de dificultad y un mapa pequeño de la ruta numerada. El PDF se arma con jsPDF, como los demás PDF de Gestivo (por ejemplo `src/lib/exportar/pdf-tabla.ts`), y se descarga desde la guía y desde el reconocimiento. En la tableta es la misma lista, en pantalla.

**Hojas ampliadas** (`hoja-mapas-navegador.ts`, idea de SolarPlot del 23-dic): después de la lista, una hoja A4 por sitio difícil: salida, relojes, críticos, glorietas, giros marcados como difíciles en el editor y arroyos; por defecto hasta 12, y quien arma el PDF marca o desmarca. Cada hoja: mapa a 1:2.500 centrado en el sitio, con el norte arriba, nombres de calles, trazado con flechas de sentido, el sitio numerado como en la lista, flecha del norte, barra de escala, foto y texto del aviso si los tiene. La primera hoja es la ruta completa numerada, ajustada a la página. Los mapas se dibujan **en el navegador** con MapLibre y el mismo `mapa.pmtiles` de la `ruta_base` vigente (URL firmada), con `preserveDrawingBuffer` para pasar cada vista a imagen; así no se piden teselas a servidores de terceros (los de OpenStreetMap no permiten uso masivo) y el mapa es idéntico al de la tableta. Sin foto de satélite: tiene dueño. La escala se fija con el zoom que da 1:2.500 a la resolución de impresión.

**Trazado en GPX** (pedido del 23-dic; opcional, no frena ninguna fase): el cargue de Operativo › Rutas acepta también .gpx, para que el profesor grabe el recorrido con el celular (Strava, OsmAnd) y lo suba. Sirve para la B-17 o para corregir un tramo; las otras cinco rutas no lo necesitan. Qué se toca:

- `src/lib/operativo/rutas-kml-archivo.ts`: `extensionKml` devuelve también `"gpx"` y `KML_ACCEPT` lo admite. La usan `src/app/api/operativo/rutas-kml/route.ts` y `rutas-client.tsx`.
- `src/lib/operativo/rutas-gpx-reglas.ts` (nuevo, puro, con prueba): `procesarGpx` lee los `trkpt` de cada `trk` (y, si no hay, los `rtept`) y devuelve el mismo `RutaProcesada` de `procesarKml`. Reutiliza `empalmar`, `sinDuplicados`, `simplificar`, la comprobación de que cae en Colombia y la de que termina donde empieza. De ahí en adelante todo sigue igual: `insertarVersion`, versiones, vista previa; el original queda en el bucket `operativo`.
- **Una grabación no es un dibujo.** Trae una lectura por segundo (la de la prueba de ciclismo, 8.077 puntos en 19 km; una ruta de 3,4 h, unas 12.000) y el temblor del GPS. Por eso el GPX se simplifica siempre, no solo al pasar de `KML_MAX_PUNTOS` (5.000), y con más tolerancia que el metro del KML: 3 m de partida, por ajustar con la primera grabación. Con esa misma grabación se comprueba que cabe en `KML_MAX_BYTES` (5 MB).
- La grabación incluye lo que hizo ese día el que grabó (una parada larga, un desvío por un cierre). Se revisa en la vista previa del cargue y contra la capa «Por dónde pasan», igual que un trazado dibujado.

Si llega un trazado nuevo (`insertarVersion` en `src/lib/operativo/rutas-kml.ts`), la guía pasa a `por_revisar`: se recalculan las anclas y las que queden a más de la tolerancia se marcan; la publicación vieja sigue vigente hasta que alguien revise.

### Tabletas (`/tabletas`)

Tarjeta por tableta con número, estado calculado, a quién está prestada y desde cuándo, última conexión, versión de la app y si lleva todo al día. Acciones: **Entregar** (persona de la lista del reconocimiento o cédula de conductor, y ruta), **Recibir** (estado del equipo; avisa si falta subir un resumen), y para Sistemas: vincular con código, pasar a «Con Sistemas», desautorizar.

### Reconocimiento (`/reconocimiento`)

En `client.tsx`, junto a «Registrar rutas», las prácticas de la persona: fecha, ruta, calle o estudio, porcentaje, puntos por los que pasó con su diferencia contra el minuto programado, lo que ganó o perdió en cada tramo entre relojes y dónde se salió (mapa pequeño).

**Ver recorrido** (pedido del 23-dic): abre el recorrido completo sobre el trazado, en Leaflet con `mapa-rutas.tsx` como base. La línea de la persona va en un color donde iba en ruta y en rojo donde se salió; encima, los relojes con su diferencia, las paradas de más de 3 min y los tramos por encima del límite. Una barra de tiempo con 1×, 4× y 16× mueve un ícono del bus y muestra hora y velocidad; tocar la línea salta a ese momento. El archivo se pide con una URL firmada corta y se decodifica en el navegador con `recorrido.ts`. Si ya se borró por antigüedad, lo dice y queda el resumen. El mismo visor sirve en la ficha del proceso. Lo ve quien ya tiene el permiso de Reconocimiento o de la ficha: no es una pantalla nueva y no lleva permiso aparte. Es información para el coordinador: **registrar la ruta como aprendida sigue siendo decisión suya**, con el mismo botón de hoy.

Junto a cada ruta pendiente del aspirante, su **nivel** (fácil, moderado o difícil) y la **hoja de ruta en PDF**, para que el coordinador escoja el orden y se la entregue para estudiar.

Regla del 11-dic (las tres pantallas de Candidatos): las prácticas son solo de lectura, así que basta con mostrarlas también en la ficha del proceso; no cambian ningún paso.

### Permisos

En `src/lib/permisos/catalogo.ts`, con su migración para los roles que hoy los necesitan (regla del 5-dic):

| Permiso | Quién lo recibe al crearlo |
|---|---|
| Operativo › Rutas: editar y publicar la guía | Los roles que hoy editan Rutas |
| Tabletas: ver | Coordinador de rutas, RRHH |
| Tabletas: entregar y recibir | Coordinador de rutas |
| Tabletas: vincular y desautorizar | Sistemas |

## 8. Preparación con OpenStreetMap

Scripts en `scripts/ruta/`, que corre Sistemas en un computador (no caben en una función de Vercel) y que dejan todo como **propuesta** en Gestivo:

| Script | Entrada | Salida |
|---|---|---|
| `preparar-base` | Extracto de OSM del área metropolitana | `mapa.pmtiles`, red de calles binaria; fila nueva en `ruta_base`. El mapa no hace falta generarlo: se recorta del mapa mundial de Protomaps con `pmtiles extract` y el rectángulo de la zona (-74,99 10,78 a -74,70 11,12). Medido el 23-dic leyendo el índice: **11 MB** hasta zoom 15 (todo el Atlántico, 15 MB) |
| `preparar-ruta` | Trazado vigente + red + OSM | Giros y límites en `ruta_guias` (borrador); avisos `auto` de colegios (≤ 70 m), cámaras (≤ 15 m), reductores, glorietas, puentes y calles de un carril o con ancho anotado menor a 6 m sobre el trazado; giros cerrados y combinados con `peligros-reglas.ts`. Las calles de un carril salen apagadas, como propuesta: un carril no siempre es angosta |
| `preparar-pasos` | Viajes de la ruta (`pa_ext_get_ViajesByFecha`) + recorrido de cada uno (`pa_ext_get_RecorridoByFecha`) | `ruta_guias.pasos_diferencias` y un archivo con la densidad de pasadas (celdas de 20 m) en el bucket `ruta-paquetes`, para la capa del editor. Unos 20 viajes por ruta en una semana, fuera de horas pico y de a uno, porque es consulta en vivo a GEMA; si GEMA queda limitada a una IP fija, corre desde donde corra la sincronización. Se le suman los recorridos de las prácticas |
| `preparar-zonas-velocidad` | `velocidades` de 30 días | Avisos `auto` en zonas con muchos registros de 60 km/h o más |

Volver a correrlos no duplica (`fuente_ref`) ni pisa lo que una persona ya corrigió o apagó. Los scripts del análisis del 15-dic no quedaron en el repositorio: se reescriben aquí, con las mismas reglas que dieron las cifras del plan vivo, y la primera verificación es reproducir esas cifras.

## 9. Fases y tareas

Reordenadas el 28-dic-2026, al retomar el proyecto ya aprobado por gerencia y con la tableta en mano. Reemplazan a las etapas 0 a 6 del 22-dic (están en el historial de git): el alcance es el mismo, cambia el orden. **Primero Gestivo:** las fases 1 a 5 no necesitan tableta, se prueban en Chrome contra desarrollo y dejan algo que sirve aunque la prueba en la calle salga mal. La tableta entra en la fase 6. La ruta piloto es la **A -- 16 MIRAMAR** (33,9 km, 5 relojes, con la ida y la vuelta por la misma calle en K8-C38B).

**Cambio de ruta piloto (29-dic-2026):** pasa a ser la **A - 16 MIRAMAR** (un guion: 54,5 km, 6 relojes), por tener más viajes: 2.267 contra 2.013 de la A -- 16 en la copia de desarrollo (15-nov a 17-dic). Donde las fases dicen «A -- 16», léase «A - 16»; las pruebas de la fase 1 sí se hicieron con la A -- 16. Para contar o escoger viajes se usa `ruta_reprogramada` de `historico_despacho`, no `ruta_programada`.

Por qué se cambió: la etapa 3 anterior juntaba unas 15 tareas que no se podían probar por partes; nada servía hasta la etapa 4 o 5; y más de la mitad del trabajo es de Gestivo, no de Android. El riesgo de dejar la calle para después se compensa con la comprobación corta (fase P).

| # | Fase | Dónde | Lista cuando |
|---|---|---|---|
| P | Comprobación corta en la tableta (en paralelo) | Tableta | Se sabe si el mapa local, la voz sin internet y el GPS funcionan |
| 1 | Cimientos y puntos de marcación | Gestivo | La A -- 16 tiene sus 5 relojes ubicados en orden y confirmados, con foto |
| 2 | Trazado contra los buses reales | Gestivo y GEMA | El trazado de la A -- 16 está revisado contra «Por dónde pasan» |
| 3 | Mapa de la zona y avisos | Gestivo y OSM | Giros, límites y avisos de la A -- 16 revisados en el editor |
| 4 | Motor de guía, vista previa y publicar | Gestivo | La A -- 16 se recorre completa en la vista previa y queda publicada |
| 5 | Hoja de ruta y ficha de dificultad | Gestivo | Un aspirante recibe el PDF y estudia la ruta en un computador |
| 6 | App en la tableta y prueba en la calle (**decide si sigue lo de Android**) | Tableta | Posición correcta toda la ruta, en modo avión; informe con tolerancias |
| 7 | Guía y estudio en la tableta | Tableta | Cada aviso suena en su sitio, devuelve a la ruta y se repasa sin ayuda |
| 8 | Tabletas, sincronización y prácticas | Gestivo y tableta | La práctica aparece sola en Gestivo al volver al wifi |
| 9 | Uso real y demás rutas | Operación | Gerencia decide si compra más y completa las otras rutas |

Cada fase termina con algo que se puede probar. «Personas» es lo que no es código y hay que pedir con tiempo.

### Fase P · Comprobación corta en la tableta
No frena nada; conviene hacerla mientras corren las fases 1 y 2. Medio día, sin código propio.
- Android Studio ya está instalado (28-dic; trae el JDK y `adb`; Node del equipo: 26.8). Falta comprobar qué versiones pide el Capacitor vigente, en su documentación.
- **No hace falta cuenta de desarrollador de Google** para instalarla por cable: se activa la depuración por USB en la tableta y Android Studio la instala firmada con su llave de pruebas. La cuenta de Play Console solo sería para publicarla en la tienda, que no está en el plan. La llave propia de la empresa se crea para la versión de uso real (fase 9); la verificación de desarrolladores que Google anunció para 2027 sigue por confirmar (ver «Riesgos técnicos» del plan vivo).
- Crear `ruta-app/` con una pantalla vacía; excluirla de `tsconfig.json`, de ESLint (`globalIgnores`) y de Vercel (`.vercelignore`, que hay que crear), y agregar a `.gitignore` lo que genera Android.
- Instalarla por cable en la tableta y, en modo avión: abrir un `.pmtiles` de prueba con MapLibre, decir una frase con la voz del sistema en español, y medir cuánto tarda la primera ubicación y si la lectura trae la hora del GPS.
- **Lista cuando:** hay un sí o un no para cada una de las tres, y `npm run build` de Gestivo sigue igual. Si la voz no sirve sin internet, la fase 4 genera los audios al publicar.
- **Resultado (31-dic-2026, Lenovo Tab One TB305FU, Android 15, modo avión):** mapa **sí** (abre en 2 a 3 s, con nombres de calles); voz **sí** en español (falta que una persona confirme que se entiende); GPS **no por ahora**: 0 satélites con señal, aunque la ficha de Lenovo dice que el modelo lo trae; se sospecha de esta unidad. La app usa Capacitor 9 y lee el GPS con un complemento propio (`GpsPlugin.java`), directo del proveedor satelital de Android. El mapa se copia a `ruta-app/public/mapa.pmtiles`, que no va en git.

### Fase 1 · Cimientos y puntos de marcación
- Migración: `ruta_guias`, `ruta_puntos_marcacion`, `ruta_fotos` (sin `aviso_id` todavía); buckets `ruta-fotos` y `ruta-paquetes`.
- Permiso de la guía en `src/lib/permisos/catalogo.ts`, con su migración para los roles que hoy editan Rutas.
- Guion `test:ruta` en `package.json` y la prueba de imports permitidos de `src/lib/ruta/`.
- `marcacion-reglas.ts` (ubicar en orden) y `avance-reglas.ts`, con pruebas que incluyan el caso de K8-C38B.
- Pantalla de la guía con la pestaña «Puntos de marcación»: proponer desde GEMA, mover, confirmar, salida (texto y fotos), minutos programados por hora y aviso de tiempo. Fotos con `fotos-navegador.ts`.
- **Personas:** Operativo confirma que los puntos de GEMA son donde se marca la cartulina, incluida la terminal. Alguien recorre la A -- 16, revisa el trazado y toma la foto de cada reloj y de los sitios confusos que vea (estas últimas se suben en la fase 3, con su aviso).
- **Lista cuando:** los 5 relojes de la A -- 16 están confirmados en desarrollo, con K8-C38B de primero, cada uno con su foto.
- **Avance (28-dic, sin commit):** código escrito y probado con datos reales, sin guardar nada (`scripts/ruta/probar-marcacion.mts`): en la A -- 16 K8-C38B queda de primero (km 6,2) y en la D - 7 salen bien las dos pasadas por Villa Carolina. La migración `20261228162150_gestivo_ruta_guia_puntos_de_marcacion_y_fotos.sql` está aplicada en desarrollo (falta producción) y la pantalla se probó en Chrome el mismo día: proponer, volver a proponer, mover (rechaza fuera del trazado), confirmar, subir y quitar foto, guardar salida y aviso de tiempo. En desarrollo quedaron los 5 relojes de la A -- 16 propuestos, sin confirmar. Diferencias con lo diseñado: `ruta_puntos_marcacion` lleva `origen` (geocerca, final, interpolado, manual); los minutos salen de la función `ruta_marcacion_gema`; la guía es una **opción propia del menú** («Guía de rutas», `/guia-rutas`: lista de rutas con su avance y, al entrar, la guía de cada una), con su módulo de permisos `guia_rutas` (ver y editar) en el catálogo, que se sincroniza solo (sin migración) y hay que asignar a los roles en Configuración › Usuarios; desde Operativo › Rutas hay un botón «Guía» que lleva allá; la fecha de la foto es la del archivo; las fotos se suben y se quitan, todavía no se ordenan ni se apagan. Hallazgos: las abreviaturas reales son `K8C-S`, `CALA-S`, `PRA-S`, `TROJ-S` y `TER-S`; **la terminal no tiene geocerca** en GEMA (queda al final del trazado, por revisar); la geocerca de **Hotel del Prado está a 250 m del trazado** (revisar el punto o el trazado en el recorrido).

### Fase 2 · Trazado contra los buses reales
- Antes que nada: comprobar qué columnas devuelve `pa_ext_get_RecorridoByFecha` (Gestivo nunca lo ha llamado) y desde dónde se puede consultar, porque GEMA evalúa limitar el acceso a una IP fija.
- `pasos-reglas.ts` y `preparar-pasos` para la A -- 16 (unos 20 viajes, fuera de horas pico y de a uno); capa «Por dónde pasan» y lista de diferencias en la guía.
- `street-view.ts` y el enlace **Ver en Street View** en cada diferencia.
- Cargue de trazados en .gpx: **solo si** aparece un tramo que conviene grabar de nuevo. Si el trazado está bien, queda para la B-17.
- **Avance (29-dic, sin commit):** escritas y probadas con recorridos inventados `pasos-reglas.ts` (cada viaje vota por celdas de 50 m; hay diferencia si más de la mitad, con al menos 3 viajes, va a más de 40 m del trazado) y `street-view.ts`. **Falta lo que depende de GEMA:** el 29-dic a las 3:48 p. m. no abrió la conexión desde el equipo de desarrollo, porque GEMA ya solo acepta la IP del servidor de Coolify; así que las columnas de `pa_ext_get_RecorridoByFecha` siguen sin conocerse. Después: `preparar-pasos`, la capa «Por dónde pasan» y la lista de diferencias. Los 40 m están por calibrar con viajes reales.
- **Comprobado con GEMA (29-dic, tarde, por el puente `gema-relay` de Coolify):** `pa_ext_get_RecorridoByFecha(pFecha, pHora1, pHora2, pCodigo)` (código del bus) devuelve, entre otras, `FechaHora`, `latitud`, `longitud`, `VelocidadKPH`, `rumbo` y `Odometro`; en el viaje medido, una lectura cada 20 s (30 como mucho) y 1,5 s por viaje. Las filas con `Registradora` son del contador de pasajeros y se descartan. `scripts/ruta/probar-pasos.mts` (solo lee) comparó 20 viajes de la A - 16: van por el trazado entre el 87 y el 96 % y hay **dos diferencias, en 20 de 20 viajes**: km 25,1 a 26,0 (a 212 m) y km 31,1 a 32,4 (a 167 m). Salen iguales con 30, 40 y 60 m: se dejan los 40. Falta corregir el trazado en esos tramos, guardar `pasos_diferencias` y la capa en la guía.
- **Capa «Por dónde pasan» (29-dic, sin migración):** en vez del script `preparar-pasos`, la guía tiene la pestaña **«Por dónde pasan»** con el botón «Traer viajes de GEMA» (`pasos-servidor.ts`: 20 viajes, uno a la vez, menos de un minuto). Guarda las diferencias en `ruta_guias.pasos_diferencias` (`{consultado_at, kml_id, viajes, buses, desde, hasta, diferencias}`, cada una con `revisada` y `revisada_por`) y las celdas de 20 m en `ruta-paquetes/pasos/`; no guarda bus, conductor ni hora. Si cambia el trazado, pide traer los viajes de nuevo; las demás pestañas avisan mientras haya tramos sin corregir ni revisar. Probada en Chrome con la A - 16 MIRAMAR: salen los dos tramos ya conocidos.
- **Lista cuando:** cada diferencia de la A -- 16 está corregida o marcada como revisada. Si GEMA no deja consultar, la fase se aplaza sin frenar las demás: el trazado queda revisado con el recorrido de la fase 1.

### Fase 3 · Mapa de la zona y avisos
- Migración: `ruta_avisos` (con las columnas de voz grabada y `repetir_cada_m`), `ruta_avisos_anclas`, `ruta_base`; `aviso_id` en `ruta_fotos`; bucket `ruta-audios`.
- **Adelantado el 28-dic (sin commit):** los **avisos propios con voz**, por pedido del usuario. Migración `20261228174949_gestivo_ruta_avisos_propios_con_voz.sql` (`ruta_avisos` completa, `ruta_avisos_anclas` y bucket `ruta-audios`; falta aplicarla en desarrollo y en producción). Pestaña **Avisos** en la guía de la ruta: clic sobre el trazado (si la ruta pasa varias veces por el sitio, se escoge la pasada o todas), punto o tramo con «repetir cada», tipo, «solo si está lloviendo», metros antes y la voz: lee el texto, lee otro texto, **grabación** (micrófono, hasta 15 s, se oye antes de guardar) o **archivo subido** (nota de voz, MP3, M4A, WAV; si pesa o no es de un formato de la tableta se vuelve a codificar en el navegador; más de 15 s se rechaza sin recortar), o no suena. Código: `avisos-reglas.ts` (pura, con pruebas), `avisos-servidor.ts`, `audio-navegador.ts`, `/api/guia-rutas/avisos` y `avisos-panel.tsx`. De esta fase quedan: los avisos automáticos, las fotos de los avisos (`aviso_id` en `ruta_fotos`), Street View, `ruta_base` y recalcular las anclas cuando cambia el trazado.
- **Avance (29-dic, sin commit):** `calles-reglas.ts` (por qué calle va cada parte del trazado, y límites), `giros-reglas.ts` y `peligros-reglas.ts`, con pruebas, y `scripts/ruta/probar-osm.mts`, que baja OSM, calcula e imprime sin guardar. En las cinco rutas: 97 a 98 % con nombre de calle, 44 a 57 % con límite en OSM, 6 a 17 avisos de colegio y 3 a 10 de cámara: coincide con lo medido el 15-dic. A - 16: 80 giros y 43 avisos (8 salen apagados). Falta guardarlos, las pestañas Giros y Límites, los automáticos en Avisos, `preparar-base` y revisar con alguien que conozca la ruta.
- **Guardado y pestañas (29-dic, sin commit, sin migración):** en vez del script `preparar-ruta`, la guía tiene el botón **«Calcular con el mapa»** (`osm-servidor.ts` baja OSM, `calculo-servidor.ts` calcula y guarda; unos 9 s). Pestañas **Giros** y **Límites** (`calles-panel.tsx`) y los automáticos dentro de **Avisos**, con filtros y encender/apagar desde la lista. Volver a calcular respeta lo corregido, apagado o agregado a mano (`propuesta-reglas.ts`): un aviso automático con `updated_by` ya lo tocó una persona. Un mismo aviso sirve a varias rutas (una ancla por ruta), así que apagarlo lo apaga en todas. Los automáticos se apagan, no se eliminan. Probado contra desarrollo y en Chrome con la A - 16. De la fase 3 quedan: fotos de los avisos, interruptor `sol_aviso`, zonas de velocidad y `preparar-base`.
- **Fotos, sol y zonas de velocidad (29-dic, probado en Chrome contra desarrollo):** migración `20261229221717_gestivo_ruta_fotos_de_los_avisos_y_zonas_de_velocidad.sql` (`aviso_id` en `ruta_fotos` y función `ruta_excesos_velocidad`; va **antes** de publicar la aplicación). Hasta 3 fotos por aviso (`fotos.tsx`); un aviso automático con foto queda con autor y el cálculo ya no lo borra. Interruptor `sol_aviso` en la pestaña Avisos. En vez de `preparar-zonas-velocidad`, «Calcular con el mapa» propone un aviso en tramo «Controle la velocidad» (`velocidad-zonas-reglas.ts`, fuente `vel_zona`): trozos de 100 m con 60 o más registros de 60 km/h o más en al menos 10 días de los últimos 30, juntando los que quedan a menos de 300 m. Con datos de desarrollo salen de 4 a 10 zonas por ruta. Los registros no traen el sentido: si la ida y la vuelta van por la misma calle, sale en las dos.
- **Mapa base y red de calles (29-dic):** `scripts/ruta/preparar-base.mts` (uso en su encabezado) con migración `20261229223002_gestivo_ruta_mapa_base_y_red_de_calles.sql` (`ruta_base` y `ruta_base_activar`). El mapa se recorta con `pmtiles extract` (11,5 MB, zoom 15). `red-reglas.ts` arma, codifica y lee la red: 33.810 cruces, 48.946 tramos, 615 giros prohibidos, 1,6 MB, se lee en 0,1 s en un computador. Deja por fuera Transmetro, parqueaderos y vías privadas, salvo las que usa una ruta. Comprueba que cada ruta quede a 1,5 km o más del borde del mapa (la menor queda a 6,9 km), sube los archivos a `ruta-paquetes/base/vN/`, los vuelve a bajar para comparar la huella y solo entonces activa la versión. Versión 1 guardada en desarrollo el 29-dic; en producción falta aplicar la migración y correrlo allá.
- `giros-reglas.ts` y `peligros-reglas.ts`; `preparar-ruta` (giros, límites, colegios, cámaras, reductores, glorietas, puentes, calles angostas, giros cerrados y combinados) y `preparar-zonas-velocidad`.
- Pestañas Giros, Límites y Avisos: los automáticos con **Ver en Street View**; los propios con fotos, voz grabada, repetición en tramos y arroyos con «solo con lluvia»; interruptor `sol_aviso`.
- Trazado nuevo: la guía pasa a `por_revisar` y se recalculan las anclas.
- **Personas:** Operativo entrega la lista de calles que se vuelven arroyo en la A -- 16 y el límite general. Quien revisa los avisos apaga los falsos.
- **Lista cuando:** se reproducen las cifras del 15-dic (97 % con nombre de calle, colegios y cámaras por ruta) y la A -- 16 tiene sus giros, límites y avisos revisados.

### Fase 4 · Motor de guía, vista previa y publicar
- Migración: `ruta_publicaciones`.
- `paquete.ts`, `lectura-reglas.ts`, `guia-reglas.ts`, `tiempo-reglas.ts`, `sol-reglas.ts`, `regreso-reglas.ts`, `estudio-reglas.ts` y `cobertura-reglas.ts`, con los casos de la sección 10. La tolerancia de desvío y el umbral del GPS van como valores del paquete, para calibrarlos en la fase 6 sin tocar el motor.
- Pestaña «Vista previa» con el mismo motor y flechas de sentido; **Publicar** arma el archivo con sus fotos y voces, comprueba la cobertura y lo sube a `ruta-paquetes`.
- Motor contra un viaje real (el recorrido de la fase 2); simulación de 2.000 salidas para el regreso; comparar la interpolación del tiempo por distancia con viajes reales.
- **Lista el 29-dic en desarrollo: la A - 16 se recorrió completa en Chrome y quedó publicada en versión 1 (en producción falta la migración `20261229232009_gestivo_ruta_publicaciones.sql`):** motor completo, pestaña **«Vista previa y publicar»** (`vista-previa.tsx`, `mapa-vista.tsx`) y `publicar-servidor.ts`. Se publica cuando se vieron todos los sitios donde pasa algo (110 en la A - 16, unos 12 minutos a 4×); con «Solo los sitios que faltan por ver» se pasan seguidos sin tocar nada; lo visto se guarda en el navegador y deja de contar si ese sitio cambia. El servidor vuelve a armar el paquete y solo publica si es igual al que se recorrió. Las fotos y voces se copian a `ruta-paquetes/medios/` por su sha256: quitar una foto de la guía no daña lo publicado. Los puntos sin confirmar se avisan, no impiden publicar.
- **Comprobado con `scripts/ruta/probar-motor.mts` (solo lee):** las cinco rutas de principio a fin con temblor de GPS, sin desvíos falsos y con todos sus relojes; 20 viajes de GEMA de la A - 16, con los dos tramos conocidos y pocos desvíos más; regreso: 97,2 % de 2.000 salidas (mediana 320 m, p90 656 m, peor 2,6 km), 96,3 % en las D - 6 y D - 7: las 57 sin camino son calles sin salida. Un viaje que arranca saliendo del patio no se toma por el final de la ruta.
- **Tiempo repartido por distancia:** en 12 viajes de la A - 16 (123 muestras a mitad de tramo) se aparta 1,0 minuto en la mediana, 3,8 en el p90 y 8,7 en el peor. Con margen de 2 minutos dirá a veces «tarde» sin serlo: se ajusta con la prueba en la calle, subiendo el margen o usando el tiempo típico de cada tramo. Falta medirlo en las D (GEMA cortó la conexión).
- **Las cinco rutas preparadas en desarrollo (29-dic):** `scripts/ruta/preparar-rutas.mts` trae los relojes de GEMA, calcula con el mapa y compara con los buses lo que le falte a cada ruta con trazado. La B - 17 no tiene trazado.
- **Lista cuando:** la A -- 16 se recorre completa en la vista previa y queda publicada en su versión 1.

### Fase 5 · Hoja de ruta y ficha de dificultad
- `dificultad-reglas.ts`: la ficha se calcula al publicar, va en el paquete y encabeza la hoja de ruta.
- `hoja-ruta-reglas.ts` y `hoja-mapas-navegador.ts`: hoja de ruta en PDF, con los tramos de sol de frente para la hora de salida y las hojas ampliadas.
- Nivel y PDF en la guía, la lista de rutas y `/reconocimiento`. La vista previa se abre también como «Estudiar la ruta» (solo lectura) para quien tiene el permiso de Reconocimiento: es el modo estudio en un computador de la oficina, antes de que exista la app.
- **Personas:** el coordinador de rutas ajusta los cortes de fácil, moderado y difícil.
- **Lista cuando:** se descarga el PDF de la A -- 16 y una persona repasa la ruta completa en un computador. Es la primera entrega que sirve sin tableta.

- **Avance (29-dic, probada en desarrollo; no lleva migración):** ficha y nivel al publicar, hoja de ruta en PDF desde la guía y desde Reconocimiento, y «Estudiar la ruta» en `/reconocimiento/estudiar` (solo rutas publicadas; lo repasado se guarda en ese navegador).
- **Cambios frente al diseño:** los mapas del PDF se dibujan con líneas desde la red de calles de `ruta_base`, no con MapLibre: no agrega paquetes, se imprime nítido y pesa menos de 1 MB con 12 hojas. El papel es carta. En Reconocimiento hay un solo botón que lleva a las rutas con su nivel y su PDF, no uno junto a cada ruta pendiente del aspirante.
- **Cortes provisionales** (en `CORTES`, `dificultad-reglas.ts`): moderado desde 80 y difícil desde 125. Dan A -- 16 fácil (60), A - 16 moderado (119), GAVIOTAS moderado (116), D - 6 difícil (128) y D - 7 difícil (138). Los confirma el coordinador.
- **Falta:** que un aspirante la use y que el coordinador confirme los cortes.

### Fase 6 · App en la tableta y prueba en la calle (decide si sigue lo de Android)
- La app de verdad sobre el `ruta-app/` de la fase P: mapa local, GPS, voz y el motor de la fase 4, leyendo el paquete publicado de la A -- 16. El mapa, la red y el paquete se copian a la tableta a mano.
- Una pantalla de diagnóstico que graba cada lectura (hora, precisión, distancia a la ruta) en un archivo, para analizar después.
- Las nueve pruebas de «Riesgos técnicos» del plan vivo, en la calle y en modo avión. La del GPS débil fija el umbral de `lectura-reglas.ts`.
- **Lista cuando:** muestra la posición correcta durante toda la ruta. **Entregable:** informe con las mediciones, la tolerancia y el umbral calibrados, la batería y la estimación de tiempos de las fases 7 a 9. Si no pasa, lo de las fases 1 a 5 sigue en uso y se decide qué hacer con la tableta.

### Fase 7 · Guía y estudio en la tableta
- `vista-reglas.ts` y las tres vistas (inclinada por defecto, botón Vista); flechas de sentido en el mapa de la app.
- Pantalla de guía completa: paneles, franjas, fotos, regreso dibujado.
- Un **Inicio mínimo**: hora de despacho y «¿Está lloviendo?». El Inicio completo (préstamo, actualizar, fotos de salida) es de la fase 8.
- Pantalla Estudio con sus controles y pausa con foto grande en relojes y sitios confusos; hoja de ruta en la tableta (Inicio y Estudio, con salto al sitio).
- Una vuelta completa en la calle.
- **Lista cuando:** cada aviso suena en su sitio, si el bus se sale lo devuelve, y una persona repasa la ruta completa sin ayuda.
- **Avance (31-dic-2026, sin commit):** adelantada con la Lenovo, que no recibe satélites. En `ruta-app/` ya están Inicio (lluvia y hora de la cartulina), Guía, Estudiar, Hoja de ruta con salto al sitio, Fin y las tres vistas, con el motor de `src/lib/ruta`. La app quedó en TypeScript sin React: son pocas pantallas. **Simular la calle** (`simulacion-reglas.ts`) usa la guía de la calle con un bus inventado; se puede sacar de la ruta en un cruce o debilitarle la señal. Probado en la tableta con la A - 16 publicada en desarrollo: avisos, voz, salida y regreso; 59 cuadros por segundo y nada pedido a internet. Las rutas se copian con `scripts/ruta/preparar-app.mts` y luego `npm run android`. Falta: fotos reales (la ruta no tiene), grabar las lecturas de la fase 6 y todo lo que necesita un GPS que funcione.
- **Pruebas a fondo (31-dic-2026, sin commit):** las cinco rutas en la tableta (`preparar-app.mts --borradores --fotos-prueba`; las no publicadas salen como «Borrador» y las fotos inventadas lo dicen).
  - **Situaciones adversas:** `scripts/ruta/probar-adversas.mts [n.º]` pasa cada ruta por 16: GPS débil, sin señal, saltos, congelado, sin rumbo ni velocidad, trancón, sentido contrario, salirse y volver, calle cerrada, cerrar la app… 80 de 80. Destaparon y se corrigieron en `guia-reglas.ts`: sin rumbo del GPS nunca reconocía que el bus había vuelto (ahora lo calcula); desvíos falsos por un salto, por el temblor en un trancón o por un error lateral de unos 30 m sostenido (ahora espera 8 lecturas si va casi encima y en el sentido); tras un rato sin señal, busca hasta donde pudo llegar.
  - **App:** si se cierra en la mitad ofrece «Seguir donde iba» (hasta 4 horas); la hora de la cartulina es la del día más cercano y manda la hora del GPS si el reloj de la tableta está mal; una foto que no abre se quita sin dejar hueco; avisa si la voz no funciona.
  - **Interfaz nueva:** mapa a pantalla completa con los tableros encima; sirve en tableta y en celular, parado o acostado.
  - **Falta:** todo se probó con lecturas inventadas; ninguna es de un GPS en la calle.

### Fase 8 · Tabletas, sincronización y prácticas
- Migración: `ruta_tabletas`, `ruta_vinculaciones`, `ruta_prestamos`, `ruta_practicas` (con las columnas `recorrido_*`); bucket `ruta-recorridos`; permisos de Tabletas.
- **Adelantado (31-dic-2026, sin commit), el lado de la app:** `descarga-reglas.ts` (qué bajar, qué borrar) y `ruta-app/src/actualizar.ts`, con la respuesta de `/api/ruta/paquete` de la sección 4. Los archivos se guardan con su sha256 por nombre y el índice se cambia al final. Probado en la tableta contra `scripts/ruta/servidor-pruebas.mts`: servidor caído, wifi con página de entrada, archivo dañado, corte a la mitad, foto que falta, ruta retirada, clave revocada y archivo dañado en la tableta. Salir a la calle cancela la descarga. El mapa y la red también bajan: ver «Mapa y red de calles por wifi».
- **Lado de Gestivo (31-dic-2026, sin commit):** migración `20261231201142_gestivo_ruta_tabletas_y_vinculaciones.sql` (aplicada en desarrollo; falta en producción, va **antes** de publicar la aplicación), `tabletas-reglas.ts`, `tabletas-servidor.ts`, la API y **Operativo › Tabletas** (`/tabletas`, permiso `tabletas`, ver y editar; hay que asignarlo a los roles). Probado con la Lenovo contra la base de desarrollo: código equivocado, vincular, bajar, «Al día», editar y pasar a Sistemas. Los archivos se bajan con `fetch`: `CapacitorHttp` convierte en objeto lo que llega como JSON y la ruta no pasaba la comprobación.
- **Icono (31-dic-2026):** el escudo de Gestivo con una ruta por dentro, en `ruta-app/icono.svg`; el de Android es el mismo dibujo en `drawable/ic_launcher_foreground.xml`.
- **Prácticas (31-dic-2026, commit 2ad89f4):** migración `20261231212103_gestivo_ruta_practicas_de_los_aspirantes.sql` (aplicada en desarrollo; falta en producción, va **antes** de publicar la aplicación), `practica-reglas.ts`, `recorrido.ts`, `practicas-servidor.ts`, `ruta-app/src/practicas.ts` y `src/components/ruta/practicas.tsx` con su visor. En la app se escoge «¿Quién practica?»; la simulada y «Otra persona» no se guardan, ni menos de 500 m en la calle o del 5 % en estudio. El recorrido se escribe cada 5 segundos: si la app se cierra, se sigue donde iba, y si no se sigue en 4 horas queda guardado lo que anduvo. Un estudio que se cierra a la mitad sí se pierde.
  - **Probado en la Lenovo contra `servidor-pruebas.mts`:** ruta completa, Gestivo caído, wifi con página de entrada, cierre a la mitad, dejarla, ruta que cambia de versión, vencida, permiso retirado y vuelto a dar, estudio con salto y simulada. El visor, en Chrome con un recorrido inventado. La migración, en una base temporal.
  - **Contra la base de desarrollo:** subida desde la Lenovo, repetida (una sola fila), inválida, candidato inexistente, recorrido dañado y clave mala; vista en Reconocimiento y en la ficha («Citas y profesor») con su recorrido. Los datos de prueba se borraron.
- **Préstamos (31-dic-2026, commit a2e2c1f):** migración `20261231220313_gestivo_ruta_prestamos_de_las_tabletas.sql` (aplicada en desarrollo; falta en producción, va **antes** de publicar la aplicación), `prestamos-reglas.ts`, `prestamos-servidor.ts` y `tabletas/prestar.tsx`. Entregar (aspirante, o conductor por cédula, y ruta) y Recibir (bien, o con un problema: pasa a Sistemas). Permiso nuevo `tabletas.prestar`; la migración se lo da al Coordinador de rutas junto con `tabletas.ver`. Con wifi, la app abre con esa persona y esa ruta, y se puede cambiar a mano. «Sin devolver» es lo entregado antes de las 6 p. m. que no ha vuelto; sale un correo al día desde el cron de seguimiento (Selección › Notificaciones). Probado con la Lenovo contra desarrollo: entregar a un aspirante y a un conductor, practicar, «Sin devolver», recibir bien y con un problema, y los rechazos (cédula que no existe, retirado, ruta sin publicar, prestada dos veces). El correo se arma y se registra, pero no se ha visto llegar: desarrollo no envía a destinatarios reales.
- **Mapa y red de calles por wifi (31-dic-2026, sin migración):** `/api/ruta/paquete` manda `base` con la versión vigente de `ruta_base`. La app sigue trayendo un mapa (`preparar-app.mts` anota cuál en `datos/base.json`): no lo baja otra vez y es el respaldo. Baja al final, después de rutas y fotos, y dice cuánto va. Mapa y red cambian juntos; si uno no llega, sigue la versión anterior. Si el archivo bajado falta o se daña, se usa el de la app. Tabletas dice «Por actualizar» y «Le falta el mapa nuevo de la ciudad» cuando la versión vigente se creó después de la última actualización del equipo. **Para publicar un mapa nuevo:** `scripts/ruta/preparar-base.mts … guardar`; las tabletas lo bajan solas.
  - **Probado en la Lenovo contra `servidor-pruebas.mts` (`/falla?base=`, `cortamapa`, `mapalento`):** la misma versión de la app, corte a la mitad, versión nueva, nada que bajar, dañado en la tableta, archivo que no es un mapa, salir a la calle mientras baja, cerrar la app mientras baja, Gestivo sin mapa y clave revocada. Contra desarrollo, con una versión 2 temporal que se retiró: 14 s por cable. No se probó con la memoria llena ni con un mapa de contenido distinto.
- **Prácticas de conductores (31-dic-2026):** migración `20261231224059_gestivo_ruta_practicas_de_los_conductores.sql` (aplicada en desarrollo; falta en producción, va después de `…212103` y `…220313`, y **antes** de publicar la aplicación). La tableta manda el `id` del préstamo y nunca conoce la cédula: Gestivo la toma del préstamo. Por eso solo se guardan las de un conductor al que se le registró la entrega; con «Otra persona» no quedan. Sirve aunque suban después de devolverla. Se ven en Tabletas («Ver prácticas») y en la ficha de Conductores, pestaña «Prácticas de ruta», que sale solo si hay alguna. Reemplaza lo de escribir la cédula en la tableta.
  - **Probado:** la migración en una base temporal; la app en la Lenovo contra `servidor-pruebas.mts` (sin internet, cerrada a la mitad, subida después de devolverla). Contra desarrollo: entregar a un conductor, practicar, subir, verla en Tabletas y en su ficha con el recorrido, recibir, préstamo inexistente y una de aspirante. Los datos de prueba se borraron.
- **Dónde se salen (31-dic-2026, sin migración):** pestaña propia en la guía de la ruta (no en Avisos), con el permiso de la guía. `salidas-reglas.ts` junta las salidas a menos de 150 m, separa ida y vuelta, y ubica las de trazados anteriores por su sitio. Dice cuántas personas se salieron de las que pasaron, sin nombres; pinta por dónde se fueron (hasta 20 recorridos) y abre un aviso nuevo en ese punto. «Con aviso» cuenta los propios y los de giro, carril, glorieta o sitio confuso; una cámara no.
- **Vista de navegación en la tableta (31-dic-2026, pedido del usuario: como Waze):** cámara más cerca y a 55°, bus como flecha, ruta gruesa con borde, vías principales en amarillo. A 60° la Lenovo bajó de 50 a 8 cuadros por segundo; a 55° hace entre 36 y 51.
- **Limpieza de recorridos (31-dic-2026, sin migración):** `limpiarRecorridosViejos` en `practicas-servidor.ts`, cron propio `limpiar-recorridos` (6:30 a. m.). Con esto la fase 8 queda escrita completa.
- `ruta_tabletas` y `ruta_vinculaciones` en la lista `NUNCA` de `src/lib/copia-dev/plan.ts`, junto a las de los televisores: guardan claves de equipos y no se copian a desarrollo.
- Las rutas de la API, con la subida del recorrido por URL firmada; `recorrido.ts`, `practica-reglas.ts`, `prestamos-reglas.ts`; grabación en la app; sincronización, cola y **Actualizar ahora**; pantallas Vincular, Inicio, Elegir, Fin, Sincronizar. La respuesta de lluvia se guarda en el resumen (`llovia`).
- `/tabletas`; prácticas y visor **Ver recorrido** en `/reconocimiento` y en la ficha; capa «dónde se salen» en la pestaña Avisos.
- Limpieza de recorridos viejos y aviso al coordinador de tableta «Sin devolver» en el cron diario (ver `docs/crons.md`).
- **Lista cuando:** la práctica aparece sola al volver al wifi.

### Fase 9 · Uso real y demás rutas
- Fijación de pantalla, soporte y cargador en el bus; aviso de tratamiento de datos; guía de una página para el coordinador.
- Aspirantes reales; comparar salidas necesarias con `seleccion_reconocimientos_ruta` y recoger la opinión de aspirantes y coordinador.
- Las demás rutas repiten las fases 1 a 5 solo con datos, sin código nuevo; la B-17 necesita primero su trazado (GPX).
- **Lista cuando:** gerencia decide si compra más y completa las demás rutas.

## 10. Verificación

| Qué | Cómo |
|---|---|
| Lógica pura | Pruebas junto a cada `*-reglas.ts`, con el mismo ejecutor de las `*.test.ts` actuales (`npm run test:ruta`). Casos: un GPX con dos `trk` y uno grabado a una lectura por segundo (queda simplificado y con la misma longitud, con un margen del 1 %), ida y vuelta por la misma calle, lectura suelta mala, 20 lecturas malas seguidas (el bus no se queda atrás ni se declara fuera), salto de 2 km al recuperar señal, ruta que sale y llega al mismo sitio (no termina al salir), aviso de tramo con `repetirCadaM`, giro cerrado a 100 m de una glorieta (crítico) y a 300 m (no), arroyo con y sin lluvia, trazado desplazado 80 m de los recorridos reales (diferencia detectada) y desplazado 10 m (no), misma ruta con más giros a la izquierda sube de nivel, enlace de Street View con el rumbo de la ida y el de la vuelta en el mismo punto, posición del sol contra la tabla del plan (Barranquilla, 21-dic 6:30 y 17:00), sol de frente en la ida y no en la vuelta por la misma calle, aviso antes de un giro que deja el sol de frente, sin aviso con lluvia, hora del GPS cuando el reloj de la tableta está corrido 10 min, acercamiento antes de un giro, recorrido que se codifica y decodifica igual, salirse y volver, saltarse un punto de marcación, aviso con horario, dos avisos en el mismo sitio, atraso que no se dice porque va en el límite, cambio de hora de despacho |
| Motor con datos reales | Reproducir un viaje real (recorrido de `pa_ext_get_RecorridoByFecha`, el mismo de `preparar-pasos`; `puntos_virtuales` no sirve porque sus posiciones se amontonan donde sube o baja gente) contra el motor: debe pasar por todos los puntos de marcación en orden y no declarar desvíos |
| Regreso | Repetir la simulación de 2.000 salidas; no debe bajar del 97 % sin explicación |
| Preparación | Reproducir las cifras del 15-dic (97 % con nombre de calle, colegios y cámaras por ruta) |
| API | Batería contra desarrollo: vincular, bajar, subir dos veces la misma práctica (una sola fila), subir el recorrido con un sha256 que no coincide (se rechaza), clave revocada (401), cédula que no existe |
| Gestivo | En Chrome contra desarrollo: editar un aviso, grabar su voz y oírla, vista previa, publicar, entregar y recibir una tableta, ver la práctica y repetir su recorrido. `npm run migracion:verificar`, lint y build |
| App | En el navegador con lecturas simuladas; en el celular y luego en la tableta, en modo avión, con las fotos a la vista y también con una foto borrada a propósito |
| En la calle | Las pruebas de la fase 6, y una vuelta completa en las fases 7 y 8 |

Las migraciones se aplican a mano primero en desarrollo y luego en producción, como siempre.

## 11. Por confirmar

Resuelto el 28-dic: gerencia aprobó, ya hay tableta y se empieza con la A -- 16 MIRAMAR. Ninguno de los puntos de abajo frena la fase 1; cada uno dice la fase que lo necesita.

1. **Gerencia:** cuántas tabletas en total, quién las cuida (fase 8) y quién revisa los avisos (fase 3).
2. **Operativo (fases 1 y 3):** que los puntos de control de GEMA son los sitios donde se marca la cartulina, incluida la terminal; el límite general a usar; y, para el aviso de tiempo, que `hora_cumplimiento` es la hora de la cartulina, el margen y si llegar adelantado se sanciona.
3. **Coordinador de rutas:** el manejo de préstamos de la sección 7 es una propuesta sin revisar (fase 8); los cortes de fácil, moderado y difícil de la ficha de dificultad (fase 5). **Operativo:** la lista de calles que se vuelven arroyo en cada ruta (OSM no las tiene).
4. **Sistemas (fase P):** quién instala Android Studio y firma la app; dónde se guarda la llave de firma.
5. **Legal (antes de la fase 9):** norma sobre pantallas en la cabina y aviso de tratamiento de datos (Ley 1581), que ahora debe incluir el recorrido completo; cuánto tiempo se guarda (seis meses).
6. **Técnico, se resuelve en la fase 6** (la fase P adelanta la voz sin internet y la hora del GPS)**:** voz sin internet, tolerancia de desvío, batería, que la hora de cada lectura venga del GPS y no del reloj del sistema (en Android depende del proveedor de ubicación que use el plugin), y las reglas de Google para instalar por fuera de la tienda.
