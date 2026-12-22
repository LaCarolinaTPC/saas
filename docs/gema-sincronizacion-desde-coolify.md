# Plan: conectarse a GEMA desde el servidor de Coolify

**Estado:** en evaluación (19 dic 2026). No hay nada implementado.

## Por qué

GEMA (MySQL en AWS RDS, `us-east-2`) se quiere cerrar para que solo la
acepte una IP fija. Hoy todo lo que lee GEMA corre en Vercel, y Vercel sale a
internet por IPs que cambian. Las salidas posibles son:

| Opción | Costo | Comentario |
|---|---|---|
| Static IPs de Vercel | US$100/mes por proyecto + tráfico | Sin cambios de código. Las IPs son por región y, hasta donde sabemos, compartidas con otros clientes |
| Túnel SSH desde Vercel por el servidor de Coolify | US$0 | Cambio solo en `getGemaPool()`. Cada consulta da la vuelta Vercel → Coolify → AWS |
| **Correr en Coolify lo que lee GEMA** (este plan) | US$0 | IP fija del servidor y, además, escrituras locales en Supabase |

El servidor de Hostinger donde corre Coolify es el mismo del Supabase de
producción. Por eso la tercera opción gana algo más que la IP fija. Hoy la
sincronización escribe miles de filas en Supabase desde Vercel, con ~130 ms por
viaje y una base que atiende de a dos conexiones. Desde el mismo servidor, esas
escrituras son locales y desaparece el tope de 300 s de Vercel.

## Qué se conecta hoy a GEMA

Todo pasa por `getGemaPool()` en `src/lib/gema/client.ts`. No son solo los
crons: varias pantallas consultan GEMA en vivo.

| Qué | Dónde | Cuándo |
|---|---|---|
| Cron `sync-gema` (incluye Financiera, hitos del Plan Padrino y exámenes periódicos) | `src/app/api/cron/sync-gema/route.ts` | 3:00 a. m. |
| Cron `sync-gps` | `src/app/api/cron/sync-gps/route.ts` | 6:00 a. m. |
| «Sincronizar ahora» y recarga de ingreso tercero | `src/lib/gema/actions.ts` (Tesorería › Parámetros) | botón |
| Despacho del día | `src/lib/gema/despacho-al-dia.ts`: marcaciones, recobros, biométrico, rutas GPS, `/api/gema/despacho` (lo llama el agente del biométrico cada 10 min) | al abrir o refrescar |
| Recobros del día | `src/lib/gema/recobros-al-dia.ts`: cámaras, recobros, revisión de cartulina | al abrir o refrescar |
| GPS en vivo de la flota | `src/lib/operativo/gps-flota.ts` → `ultimasPosicionesEnVivo()`; `src/lib/tareas/registro.ts` → `guardarUltimasPosiciones()` | en vivo |
| Cartulina de hoy | `src/lib/tesoreria/cartulina-hoy.ts` (usa `callProc` directo) | en vivo |

Si GEMA se cierra a la IP del servidor, **todo** lo de esta tabla tiene que
salir desde Coolify, no solo los crons.

## Cómo quedaría

```mermaid
graph LR
    U[Usuarios] --> V[Vercel: la aplicación]
    V -->|lee y escribe| S[(Supabase prod<br/>servidor Coolify)]
    V -->|"pide refrescos en vivo<br/>(GEMA_REMOTO_URL + secreto)"| W[Instancia GEMA<br/>servidor Coolify]
    W -->|"crons 3:00 y 6:00<br/>(Scheduled Tasks)"| W
    W -->|IP fija| G[(GEMA<br/>AWS RDS)]
    W -->|red interna| S
```

- **Vercel** sigue atendiendo a los usuarios y a todos los demás crons (WhatsApp,
  reportes, MGX, riesgo, timbradas, vigilancia).
- **La instancia GEMA en Coolify** es la misma aplicación, del mismo repositorio,
  sin dominio público. Es la única que tiene las credenciales de GEMA. Corre los
  dos crons de GEMA y atiende los refrescos que le pide Vercel.
- **Vercel deja de tener `GEMA_DB_*`.** Así, cualquier camino que se haya
  quedado sin redirigir falla de inmediato en las pruebas y no en silencio
  después de cerrar RDS.

## Fases

### 0. Medir antes de decidir

Correr una vez la sincronización desde el servidor (contenedor temporal o
script por SSH) y comparar contra las corridas de Vercel guardadas en las
corridas de GEMA (Tesorería › Parámetros). Hay que medir dos cosas:

- **Escrituras en Supabase:** deberían bajar mucho.
- **Lecturas de GEMA:** dependen de dónde está el servidor de Hostinger. Vercel
  corre en Washington, a ~10 ms de Ohio. Si el servidor está lejos (Brasil,
  Europa), cada lectura tarda más. Hay que confirmar que el balance sea
  favorable.

Si la medición no muestra ganancia, conviene el túnel SSH: se obtiene la IP fija
con mucho menos trabajo.

### 1. Instancia GEMA y crons en Coolify

1. Nueva aplicación en Coolify desde el repositorio, rama de producción, con el
   `Dockerfile` que ya existe. Sin dominio público: se publica solo en la red
   interna, o con un dominio restringido por secreto.
2. Variables: `GEMA_DB_*`, `CRON_SECRET`, las de Supabase (con
   `SUPABASE_URL` apuntando a la dirección interna de Docker, sin pasar por
   Traefik) y las de correo y WhatsApp que usen Financiera, los hitos del Plan
   Padrino y los exámenes periódicos.
3. Scheduled Tasks para `sync-gema` y `sync-gps`, como describe
   `docs/crons.md` › «Si producción vuelve a Coolify». El horario va según la
   zona horaria del servidor.
4. Quitar esos dos crons de `vercel.json` en el mismo despliegue, para que no
   corran dos veces.
5. Si cambian las horas, actualizar `src/lib/sincronizacion/problemas.ts`: allí
   está el horario que vigila `vigilar-sincronizaciones`, que se queda en
   Vercel.
6. Presupuesto de tiempo: sin el tope de 300 s se puede subir
   `GEMA_SYNC_BUDGET_MS`, pero **primero** hay que ampliar con una migración el
   umbral de 6 minutos del candado `gema_abrir_corrida`. Si no, una corrida viva
   podría tener otra encima.

### 2. Refrescos en vivo por la instancia GEMA

1. En la instancia GEMA, rutas internas protegidas con un secreto nuevo (por
   ejemplo `GEMA_REMOTO_SECRET`), una por cada uso de la tabla de arriba:
   despacho del día, recobros del día, GPS en vivo, cartulina de hoy,
   sincronizar ahora y recarga de ingreso tercero.
2. En Vercel, la variable `GEMA_REMOTO_URL`. Cuando existe, esas funciones le
   piden el trabajo a la instancia GEMA en vez de abrir conexión a MySQL. Sin
   la variable, se conectan directo como hoy.
3. «Sincronizar ahora» puede tardar más que una función de Vercel. Se dispara
   sin esperar la respuesta, y la pantalla sigue el avance en las corridas de
   GEMA, que ya existen.
4. El agente del biométrico sigue llamando `/api/gema/despacho` en Vercel. No
   hay que tocar nada en el PC de ZKAccess.

### 3. Cerrar GEMA

1. Comprobar en producción que no queda nada que se conecte a GEMA desde Vercel.
   Como Vercel ya no tendría `GEMA_DB_*`, lo que falte falla de inmediato.
2. Pasarle al equipo de GEMA la IP pública del servidor (`curl ifconfig.me`
   desde el servidor) para la lista blanca de RDS.
3. Actualizar `docs/crons.md` y `docs/modulos/gema.md`.

## Despliegues

Cada push a la rama de producción dispara dos despliegues independientes:
Vercel, como hoy, y la instancia GEMA en Coolify.

- **No terminan a la vez.** Vercel tarda 2–3 minutos y Coolify puede tardar más.
  Durante esos minutos los dos lados corren versiones distintas. Esto no causa
  problemas si el contrato entre los dos (qué rutas existen y qué devuelven)
  cambia poco y siempre de forma compatible hacia atrás. Cuando no se pueda,
  primero se despliega la instancia GEMA.
- **Compilar fuera del servidor.** Compilar Next consume mucha CPU y memoria, y
  el servidor es el mismo del Supabase de producción. La idea es que GitHub
  Actions compile la imagen, la suba al registro de GitHub y avise a Coolify por
  webhook para que solo la descargue y reinicie. El filtro `paths` del workflow
  hace que solo se compile cuando cambia algo de GEMA (`src/lib/gema/`,
  `src/lib/sincronizacion/`, `src/app/api/cron/sync-*`, las rutas internas) o
  sus dependencias.
- **Horario.** Un despliegue de la instancia GEMA corta la corrida en curso. Hay
  que evitar desplegar entre las 3:00 y las 6:30 a. m. de Colombia. Una corrida
  cortada la recupera la siguiente, porque retoma desde su marcador.
- **Migraciones:** se siguen aplicando a mano antes del push y sirven a los dos
  lados por igual.
- **Verificación:** se agrega el estado de la instancia GEMA (versión desplegada
  y si responde) a la barra de «Avisos si falla una sincronización».

## Preguntas abiertas

1. **Desarrollo.** Si RDS acepta solo la IP del servidor, los equipos de los
   desarrolladores y las vistas previas de Vercel (rama `Desarrollo`) también
   pierden acceso a GEMA. No sirve apuntarlas a la instancia de producción:
   escribiría en el Supabase de producción mientras la vista previa lee el de
   desarrollo. Hay tres opciones:
   - una segunda instancia GEMA en Coolify que escriba en el Supabase de
     desarrollo;
   - túnel SSH para desarrollo;
   - pedir que también se autorice la IP de la oficina.
2. **Ubicación del servidor de Hostinger** frente a AWS Ohio: la medición de la
   fase 0 lo resuelve.
3. **Recursos del servidor:** memoria y CPU libres para una instancia más de
   Next junto a Supabase. Conviene limitarle recursos al contenedor en Coolify.
4. **Qué pasa si el servidor se cae.** La sincronización y los refrescos en vivo
   fallan. Ya pasa hoy, porque la base de la aplicación está ahí mismo, así que
   no es un punto de falla nuevo. `vigilar-sincronizaciones` sigue en Vercel y
   avisa.

## Cómo volver atrás

Mientras GEMA siga abierta, basta con quitar `GEMA_REMOTO_URL` en Vercel,
devolver los dos crons a `vercel.json`, volver a poner `GEMA_DB_*` en Vercel y
apagar las Scheduled Tasks de Coolify. Una vez GEMA cerrada a la IP del
servidor, volver a Vercel exige Static IPs (y que GEMA autorice esas IPs) o el
túnel SSH.
