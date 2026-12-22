# Gestivo Ruta: plan detallado y diseño

Diseño aprobado el 22-dic-2026. Complementa a [plan-app-conductor.md](plan-app-conductor.md). **Todavía no hay código:** la etapa 0 no ha empezado.

## Contexto

`docs/plan-app-conductor.md` (15-dic-2026) ya dice **qué** es Gestivo Ruta y por qué: una tableta solo wifi con la que un aspirante o un conductor aprende una ruta, guiada por GPS y voz, sin internet en la calle. Tiene las decisiones, las mediciones de datos, los riesgos y las seis etapas. Lo que no tiene es el **cómo**: tablas, API, formato de lo que baja la tableta, pantallas, estructura del código y las tareas de cada etapa. Este documento es eso.

No repite lo que ya está en el plan vivo; donde hace falta, lo cita. Si los dos documentos se contradicen, manda `plan-app-conductor.md` para decisiones y este para diseño.

Sigue sin presentarse a gerencia y sin código. Los tiempos se estiman al terminar la etapa 2, como quedó acordado.

## 1. Arquitectura

```
 OFICINA (wifi)                                         CALLE (sin internet)
┌──────────────────────────── Gestivo (Next.js, Vercel) ┐
│ Operativo › Rutas › Guía      Tabletas (prestar)      │
│   puntos, giros, avisos,      Reconocimiento          │
│   vista previa, publicar      (prácticas recibidas)   │
│            │                          ▲               │
│            ▼                          │               │
│   Supabase: tablas ruta_*      POST /api/ruta/practicas
│   Storage: ruta-paquetes       GET  /api/ruta/paquete │
└────────────┬──────────────────────────┬───────────────┘
             │ baja paquete             │ sube resúmenes
             ▼                          │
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

## 2. Estructura del código

```
ruta-app/                       ← proyecto aparte: Vite + React + Capacitor
  package.json                    (dependencias propias; no entran al build de Next)
  vite.config.ts                  alias @ruta → ../src/lib/ruta, @operativo → ../src/lib/operativo
  capacitor.config.ts
  android/                        proyecto de Android Studio (generado)
  src/
    pantallas/                    vincular, inicio, elegir, guia, estudio, fin, sincronizar
    dispositivo/                  gps.ts, voz.ts, archivos.ts, red.ts (envoltorios de Capacitor)
    sincronizacion/               paquete.ts, cola-practicas.ts
    mapa/                         MapLibre + protocolo pmtiles sobre archivo local

src/lib/ruta/                   ← compartido, lógica pura con pruebas
  paquete.ts                      tipos del paquete (contrato tableta ↔ Gestivo)
  avance-reglas.ts                proyección con ventana de avance
  guia-reglas.ts                  motor: de una lectura GPS a «qué mostrar y qué decir»
  giros-reglas.ts                 trazado + calles → lista de giros
  marcacion-reglas.ts             ubicar puntos de marcación en orden
  regreso-reglas.ts               camino de vuelta a la ruta (A*)
  practica-reglas.ts              resumen de una práctica
  prestamos-reglas.ts             estados de tableta y préstamo
  *-servidor.ts                   lectura y escritura en Supabase (solo servidor)

src/app/api/ruta/               ← API de la tableta
src/app/(dashboard)/operativo/rutas/guia/    ← editor
src/app/(dashboard)/tabletas/                ← préstamos y administración
scripts/ruta/                   ← preparación con OpenStreetMap
```

Ajustes obligatorios al crear `ruta-app/`:

- `tsconfig.json` incluye `**/*.ts`: agregar `ruta-app` a `exclude`.
- Ignorarla en ESLint y en `.vercelignore`.
- La app importa de `src/lib/ruta/` y de `src/lib/operativo/rutas-gps-reglas.ts`; por eso esos archivos **no pueden importar** nada de Next, Supabase ni Node. Una prueba lo comprueba (lista de imports permitidos).

**Por qué React en la app:** es lo que ya usa Gestivo; el mapa es MapLibre (gira con el rumbo; Leaflet, que usa Gestivo, no). El editor y la vista previa de Gestivo siguen en Leaflet, con `mapa-rutas.tsx` como base.

## 3. Modelo de datos

Una migración por etapa, creada con `npm run migracion:nueva -- "..."`, idempotente, con RLS activado, `REVOKE` a `anon` y `GRANT` a `service_role` en cada tabla (patrón de `20261121230433_seleccion_rutas_del_reconocimiento.sql`). La ruta se identifica por su **nombre exacto de GEMA**, igual que `operativo_rutas_kml`.

### Guía de la ruta

**`ruta_guias`**, una fila por ruta: lo que se edita.

| Columna | Tipo | Nota |
|---|---|---|
| `ruta` | text, llave | Nombre de GEMA |
| `kml_id` | bigint | Versión del trazado con la que se calculó |
| `fin_ida_m` | numeric | Avance donde termina la ida; se marca en el editor |
| `giros` | jsonb | `[{id, avance_m, lat, lon, maniobra, calle, origen, apagado}]` |
| `limites` | jsonb | `[{desde_m, hasta_m, kph, fuente}]`; fuente: `osm`, `ley`, `operativo` |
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

Los minutos por hora de salida **no tienen tabla**: se calculan desde `cumplimientos` (últimos 30 días, mediana por hora de despacho) en el momento de publicar y van dentro del paquete.

**`ruta_avisos`**: los propios y los automáticos, en la misma tabla.

| Columna | Tipo | Nota |
|---|---|---|
| `id` | uuid | |
| `origen` | text | `manual` o `auto` |
| `fuente` | text | `osm_colegio`, `osm_camara`, `velocidades`; nulo en los manuales |
| `fuente_ref` | text | Identificador en la fuente, para no duplicar al volver a preparar |
| `tipo` | text | `peligro`, `advertencia`, `recomendacion` |
| `icono` | text | colegio, curva, accidente, giro, carril, camara, otro |
| `texto` | text | Máximo 35 letras |
| `voz_modo`, `voz_texto` | text | `igual`, `otro`, `ninguna` |
| `lat`, `lon`, `lat_fin`, `lon_fin` | | Punto, o tramo si trae fin |
| `metros_antes` | int | 150 por defecto |
| `limite_kph` | int | Opcional |
| `horario` | jsonb | Opcional: `{dias:[1..7], desde, hasta}` |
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

**`ruta_practicas`**

| Columna | Nota |
|---|---|
| `id` | uuid **creado en la tableta**: subir dos veces no duplica |
| `tableta_id`, `prestamo_id` | El préstamo puede ser nulo (se escogió en la tableta sin wifi) |
| `persona_tipo`, `proceso_id`, `cedula`, `cedula_valida` | La cédula del conductor se valida al recibir |
| `ruta`, `publicacion_version` | Con qué versión practicó |
| `modo` | `calle` o `estudio` |
| `inicio`, `fin`, `duracion_s`, `distancia_m`, `porcentaje` | |
| `puntos` | jsonb: `[{abreviatura, hora, minuto}]` por los que pasó |
| `salidas` | jsonb: `[{lat, lon, avance_m, hora, regreso_m, volvio}]` |
| `app_version`, `recibido_at` | |

El estado que muestra Gestivo (Disponible, Prestada, Sin devolver, Con Sistemas, Desautorizada) **se calcula**, no se guarda: sale de `situacion` y del préstamo abierto (`prestamos-reglas.ts`).

No se guarda el recorrido completo punto por punto: solo el resumen. Menos datos personales y menos peso.

## 4. API de la tableta

En `src/app/api/ruta/`, pública para la sesión (como `/api/display`; hay que agregarla a la misma lista de rutas sin login) y protegida por la clave del equipo en el encabezado `x-ruta-key` (prefijo `rta_`, solo el SHA-256 en la base). Se reutilizan `hashApiKey`, `Limitador`, `generarCodigo` y `normalizarCodigo`.

| Ruta | Qué hace |
|---|---|
| `POST /api/ruta/vincular/iniciar` | La tableta pide un código de 6 dígitos |
| `GET /api/ruta/vincular/estado` | Sondeo; entrega la clave una sola vez |
| `GET /api/ruta/paquete` | Manifiesto: qué debe tener la tableta |
| `POST /api/ruta/practicas` | Lote de resúmenes; `upsert` por `id` |

Respuesta de `/api/ruta/paquete` (la tableta manda su versión de app y batería en la consulta):

```jsonc
{
  "generado": "2026-12-22T15:04:00Z",
  "tableta": { "numero": 2, "nombre": "Tableta 2" },
  "appMinima": "1.0.0",
  "base": { "version": 3, "mapa": { "url": "…", "sha256": "…", "tamano": 41000000 },
                          "red":  { "url": "…", "sha256": "…", "tamano": 520000 } },
  "rutas": [ { "ruta": "A - 16 MIRAMAR", "version": 7, "url": "…", "sha256": "…" } ],
  "aspirantes": [ { "procesoId": "…", "nombre": "…", "rutasPendientes": ["…"] } ],
  "prestamo": { "id": "…", "personaTipo": "aspirante", "procesoId": "…", "nombre": "…", "ruta": "…" }
}
```

- Las URL son firmadas y cortas; la tableta baja solo lo que cambió (compara versión y sha256) y **no reemplaza** un archivo hasta comprobar el sha256 del nuevo.
- `aspirantes` sale de `pantallaReconocimiento()` (`src/lib/seleccion/reconocimiento-servidor.ts`): solo nombre y proceso, sin cédula ni teléfono.
- Clave revocada → 401 → la tableta borra todo lo local y vuelve a la pantalla del código.
- Al recibir prácticas: se valida la cédula del conductor contra la planta, se asocia el préstamo si faltaba (misma tableta, misma persona, hora dentro del préstamo) y se responde con los `id` aceptados; la tableta borra esos y los datos de la persona.

### Archivo de una ruta publicada

```jsonc
{
  "ruta": "A - 16 MIRAMAR", "version": 7, "kmlVersion": 4,
  "linea": [[lon, lat], …], "longitudM": 54500, "finIdaM": 27300, "toleranciaM": 30,
  "giros":   [ { "avanceM": 1240, "maniobra": "derecha", "calle": "Calle 30" } ],
  "puntos":  [ { "abreviatura": "K8-C38B", "nombre": "…", "orden": 1, "de": 6,
                 "avanceM": 8100, "radioM": 40,
                 "minutosPorHora": { "5": 24, "6": 26, "17": 31 }, "minutos": 26 } ],
  "limites": [ { "desdeM": 0, "hastaM": 900, "kph": 30 } ],
  "avisos":  [ { "id": "…", "tipo": "peligro", "icono": "colegio", "texto": "Colegio: baje a 30",
                 "voz": "Zona escolar", "avanceM": 5200, "avanceFinM": null,
                 "metrosAntes": 150, "limiteKph": 30, "horario": null } ]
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
- **Prioridad de la voz:** fuera de ruta, peligro, punto de marcación, giro, advertencia, recomendación. No se encima; lo que ya quedó atrás no se dice.
- **Fuera de la ruta:** distancia mayor a la tolerancia en 3 lecturas seguidas (misma idea de `actualizarRachas`). Tolerancia inicial de 30 m, **por calibrar en la etapa 2**: los 10 m de Operativo son para el GPS de GEMA.
- **Límite de velocidad:** se muestra siempre; si lo pasa, el número se pone rojo y se dice una vez por zona. Nunca dice «va atrasado».
- **Puntos de marcación:** franja negra antes de llegar; se da por pasado al entrar al radio. Si quedó atrás durante un desvío, lo dice.

`regreso-reglas.ts`: A* sobre la red de calles, con las reglas ya medidas (sentido de vías, sin vueltas en U, penalización a residenciales, destino entre 300 m antes y 1,5 km después del punto de salida). Se agregan las prohibiciones de giro de OSM y una lista de calles vetadas que edita Operativo. La red va en un archivo binario compacto (nodos, aristas, banderas); se carga una vez en memoria.

## 6. Pantallas de la tableta

Horizontal, 8,7". Letra grande, alto contraste, **nada que tocar en movimiento**: mientras la velocidad pase de 5 km/h solo responde el botón «Terminar», con confirmación.

| # | Pantalla | Qué tiene |
|---|---|---|
| 1 | Vincular | Código en grande, «pídale a Sistemas que lo escriba en Gestivo» |
| 2 | Inicio | A quién está prestada y para qué ruta; fecha de lo que lleva; botones **Salir a la calle** y **Estudiar**; prácticas por subir |
| 3 | Elegir | Solo si no hay préstamo: lista de aspirantes o cédula del conductor, y la ruta |
| 4 | Guía | Ver abajo |
| 5 | Estudio | La misma guía, con 1×, 2×, 4×, pausa y devolver 30 s |
| 6 | Fin | Porcentaje recorrido, puntos de marcación, veces que se salió; «Devuelva la tableta al coordinador» |
| 7 | Sincronizar | Automática al detectar wifi; muestra qué bajó, qué subió y si algo falló |

Pantalla de guía:

```
┌──────────────────────────────────────────────────────────────────────────┐
│ ↱  En 200 m gire a la derecha                              A - 16 MIRAMAR│
│    Calle 30                                                              │
├──────────────────────────────────────────────────────┬───────────────────┤
│                                                      │  LÍMITE           │
│                                                      │    (50)           │
│              mapa girado con el rumbo                │  va a 42 km/h     │
│              trazado de la ruta resaltado            ├───────────────────┤
│              ▲ bus                                   │  PRÓXIMA MARCACIÓN│
│                                                      │  Calancala        │
│                                                      │  2 de 6 · 1,8 km  │
│                                                      │  minuto 46        │
├──────────────────────────────────────────────────────┴───────────────────┤
│ ⚠  Colegio: baje a 30                                    [ Terminar ]    │
└──────────────────────────────────────────────────────────────────────────┘
```

La franja de abajo cambia de color según el caso (negra, roja, amarilla, índigo), como en la tabla «Estados de la pantalla» del plan vivo. Fuera de la ruta, toda la franja de arriba se pone roja con «Vuelva por aquí» y el regreso se dibuja en otro color.

En el equipo: pantalla siempre encendida durante la práctica, orientación fija, voz del sistema en español (si la etapa 2 muestra que no sirve sin internet, Gestivo genera los audios al publicar y van en el paquete), y fijación de pantalla de Android para que no salgan de la app.

## 7. Pantallas de Gestivo

### Operativo › Rutas › Guía (por ruta)

Un mapa con el trazado y, al lado, pestañas. Cada una edita una parte de `ruta_guias` o de las tablas de puntos y avisos.

| Pestaña | Qué se hace |
|---|---|
| Puntos de marcación | «Proponer desde GEMA»; mover cada uno sobre el trazado; confirmar. No deja guardar fuera del orden de la planilla |
| Giros | Lista generada; apagar los falsos (curvas suaves), corregir calle o maniobra, agregar uno |
| Límites | Tramos por colores; corregir el valor de un tramo |
| Avisos | Los automáticos (apagar o corregir) y los propios: clic en el mapa → punto o tramo → formulario con los campos de «Avisos propios» |
| Vista previa | El modo estudio dentro de Gestivo, con el mismo motor. Al recorrerla completa se habilita **Publicar** |

Publicar crea la fila en `ruta_publicaciones`, arma el archivo, lo sube al bucket y deja la anterior sin vigencia. Si llega un trazado nuevo (`insertarVersion` en `src/lib/operativo/rutas-kml.ts`), la guía pasa a `por_revisar`: se recalculan las anclas y las que queden a más de la tolerancia se marcan; la publicación vieja sigue vigente hasta que alguien revise.

### Tabletas (`/tabletas`)

Tarjeta por tableta con número, estado calculado, a quién está prestada y desde cuándo, última conexión, versión de la app y si lleva todo al día. Acciones: **Entregar** (persona de la lista del reconocimiento o cédula de conductor, y ruta), **Recibir** (estado del equipo; avisa si falta subir un resumen), y para Sistemas: vincular con código, pasar a «Con Sistemas», desautorizar.

### Reconocimiento (`/reconocimiento`)

En `client.tsx`, junto a «Registrar rutas», las prácticas de la persona: fecha, ruta, calle o estudio, porcentaje, puntos por los que pasó y dónde se salió (mapa pequeño). Es información para el coordinador: **registrar la ruta como aprendida sigue siendo decisión suya**, con el mismo botón de hoy.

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
| `preparar-base` | Extracto de OSM del área metropolitana | `mapa.pmtiles`, red de calles binaria; fila nueva en `ruta_base` |
| `preparar-ruta` | Trazado vigente + red + OSM | Giros y límites en `ruta_guias` (borrador); avisos `auto` de colegios (≤ 70 m) y cámaras (≤ 15 m) |
| `preparar-zonas-velocidad` | `velocidades` de 30 días | Avisos `auto` en zonas con muchos registros de 60 km/h o más |

Volver a correrlos no duplica (`fuente_ref`) ni pisa lo que una persona ya corrigió o apagó. Los scripts del análisis del 15-dic no quedaron en el repositorio: se reescriben aquí, con las mismas reglas que dieron las cifras del plan vivo, y la primera verificación es reproducir esas cifras.

## 9. Etapas y tareas

Las seis etapas del plan vivo, más una de preparación. Cada una termina con algo que se puede probar.

### Etapa 0 · Preparación
- Instalar Android Studio y comprobar la versión de Node que pide Capacitor (consultar la documentación vigente al instalar; el plan vivo anota Capacitor 8).
- Crear `ruta-app/` con una pantalla vacía, excluirla de `tsconfig.json`, ESLint y Vercel.
- Instalarla por cable en un celular Android.
- **Lista cuando:** la app vacía abre en el celular y `npm run build` de Gestivo sigue igual.

### Etapa 1 · Completar una ruta
- Migración: `ruta_guias`, `ruta_puntos_marcacion`.
- `marcacion-reglas.ts` (ubicar en orden) y `avance-reglas.ts`, con pruebas que incluyan el caso de la A -- 16.
- Pestaña «Puntos de marcación» y permiso de la guía.
- Confirmar con Operativo que los puntos de GEMA son donde se marca la cartulina; recorrer la ruta para revisar el trazado.
- **Lista cuando:** la ruta elegida tiene sus puntos confirmados en Gestivo.

### Etapa 2 · Prueba técnica (decide si el proyecto sigue)
- `preparar-base`; mapa local en la app; GPS; voz; `regreso-reglas.ts` con la red de calles.
- Una pantalla de diagnóstico que graba cada lectura (hora, precisión, distancia a la ruta) en un archivo, para analizar después.
- Las siete pruebas de «Riesgos técnicos» del plan vivo, en la calle y en modo avión.
- **Lista cuando:** muestra la posición correcta durante toda la ruta. **Entregable:** informe con las mediciones, la tolerancia calibrada y la estimación de tiempos de las etapas 3 a 6.

### Etapa 3 · Guía con voz y avisos
- Migración: `ruta_avisos`, `ruta_avisos_anclas`, `ruta_publicaciones`, `ruta_base`; bucket `ruta-paquetes`.
- `giros-reglas.ts`, `guia-reglas.ts`; `preparar-ruta` y `preparar-zonas-velocidad`.
- Pestañas Giros, Límites, Avisos y Vista previa; publicar.
- Pantalla de guía en la app, leyendo un paquete copiado a mano.
- **Lista cuando:** cada aviso suena en su sitio y, si el bus se sale, lo devuelve.

### Etapa 4 · Modo estudio
- Simulador de lecturas sobre la línea; pantalla Estudio con sus controles.
- **Lista cuando:** una persona repasa la ruta completa sin ayuda.

### Etapa 5 · Resumen en Gestivo y préstamos
- Migración: `ruta_tabletas`, `ruta_vinculaciones`, `ruta_prestamos`, `ruta_practicas`; permisos de Tabletas.
- Las cuatro rutas de la API; sincronización y cola en la app; pantallas Vincular, Inicio, Elegir, Fin, Sincronizar.
- `/tabletas`; prácticas en `/reconocimiento` y en la ficha.
- Aviso al coordinador de tableta «Sin devolver» al final del día (cron existente; ver `docs/crons.md`).
- **Lista cuando:** la práctica aparece sola al volver al wifi.

### Etapa 6 · Uso real
- Fijación de pantalla, soporte y cargador en el bus; aviso de tratamiento de datos; guía de una página para el coordinador.
- Aspirantes reales; comparar salidas necesarias con `seleccion_reconocimientos_ruta` y recoger la opinión de aspirantes y coordinador.
- **Lista cuando:** gerencia decide si compra más y completa las demás rutas.

## 10. Verificación

| Qué | Cómo |
|---|---|
| Lógica pura | Pruebas junto a cada `*-reglas.ts`, con el mismo ejecutor de las `*.test.ts` actuales. Casos: ida y vuelta por la misma calle, lectura suelta mala, salirse y volver, saltarse un punto de marcación, aviso con horario, dos avisos en el mismo sitio |
| Motor con datos reales | Reproducir un viaje real de `puntos_virtuales` (posiciones de un bus en una ruta) contra el motor: debe pasar por todos los puntos de marcación en orden y no declarar desvíos |
| Regreso | Repetir la simulación de 2.000 salidas; no debe bajar del 97 % sin explicación |
| Preparación | Reproducir las cifras del 15-dic (97 % con nombre de calle, colegios y cámaras por ruta) |
| API | Batería contra desarrollo: vincular, bajar, subir dos veces la misma práctica (una sola fila), clave revocada (401), cédula que no existe |
| Gestivo | En Chrome contra desarrollo: editar un aviso, vista previa, publicar, entregar y recibir una tableta, ver la práctica. `npm run migracion:verificar`, lint y build |
| App | En el navegador con lecturas simuladas; en el celular y luego en la tableta, en modo avión |
| En la calle | Las pruebas de la etapa 2, y una vuelta completa por etapa desde la 3 |

Las migraciones se aplican a mano primero en desarrollo y luego en producción, como siempre.

## 11. Por confirmar antes de empezar

1. **Gerencia:** cuántas tabletas, con qué ruta se empieza, quién las cuida y quién revisa los avisos (las cuatro decisiones del plan vivo).
2. **Operativo:** que los puntos de control de GEMA son los sitios donde se marca la cartulina, incluida la terminal; y el límite general a usar.
3. **Coordinador de rutas:** el manejo de préstamos de la sección 7 es una propuesta sin revisar.
4. **Sistemas:** quién instala Android Studio y firma la app; dónde se guarda la llave de firma.
5. **Legal:** norma sobre pantallas en la cabina y aviso de tratamiento de datos (Ley 1581).
6. **Técnico, se resuelve en la etapa 2:** voz sin internet, tolerancia de desvío, batería, y las reglas de Google para instalar por fuera de la tienda.
