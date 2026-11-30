-- seleccion plantillas de meta como quedaron en desarrollo
--
-- Contexto: las plantillas de WhatsApp se enviaron a Meta desde el entorno de
-- desarrollo (la cuenta de Meta es la misma que la de producción, así que ya
-- existen allá y no hay que volver a enviarlas). Pero varias versiones nuevas
-- (por ejemplo sel_examenes_fase1_v3, sel_examenes_fase2_v4,
-- sel_reconocimiento_ruta_v3) y algunos textos se cambiaron desde la pantalla,
-- no con migraciones: con solo las migraciones, producción quedaría con los
-- nombres y textos viejos, y la sincronización con Meta no adopta una versión
-- nueva si el texto del mensaje no coincide con el de Meta.
--
-- Este script deja en producción el texto y los datos de plantilla de cada
-- mensaje con plantilla (más correo_confirmar, editado solo en desarrollo) tal
-- como estaban en desarrollo el 30-nov-2026. Generado desde la base de
-- desarrollo; allí no cambia nada. El estado (APPROVED/PENDING) lo vuelve a
-- revisar solo el cron con Meta. Se puede correr más de una vez.
--
-- Va DESPUÉS de todas las migraciones de Selección (necesita sus columnas).
-- Ojo: si Gestión Humana edita estos mensajes en producción antes de correrlo,
-- este script los pisa con la versión de desarrollo.

-- autorizacion_datos: sel_autorizacion_datos (aprobada) + sel_autorizacion_datos_v2 (propuesta)
UPDATE seleccion_mensajes SET
  texto = $t$Para continuar necesitamos tu autorización para tratar tus datos personales, consultar tus antecedentes y conservar tu información para este y futuros procesos de selección de La Carolina, según la Ley 1581 de 2012. Puedes leer nuestra política de tratamiento de datos aquí: {enlace_politica}. ¿Nos autorizas? Responde SÍ o NO.$t$,
  variables = ARRAY[$t$nombre$t$, $t$enlace_politica$t$]::text[],
  plantilla_nombre = $t$sel_autorizacion_datos$t$,
  plantilla_variables = ARRAY[$t$nombre$t$, $t$enlace_politica$t$]::text[],
  plantilla_categoria = $t$UTILITY$t$,
  plantilla_estado = $t$APPROVED$t$,
  plantilla_texto_aprobado = $t$Hola, {{1}}. Para seguir con tu proceso como conductor necesitamos tu autorización para tratar tus datos personales, consultar tus antecedentes y conservar tu información para este y futuros procesos de selección de La Carolina, según la Ley 1581 de 2012. Política de datos: {{2}}. ¿Nos autorizas?$t$,
  plantilla_botones = ARRAY[$t$Sí, autorizo$t$, $t$No autorizo$t$]::text[],
  plantilla_propuesta_nombre = $t$sel_autorizacion_datos_v2$t$,
  plantilla_propuesta_texto = $t$Para continuar necesitamos tu autorización para tratar tus datos personales, consultar tus antecedentes y conservar tu información para este y futuros procesos de selección de La Carolina, según la Ley 1581 de 2012. Puedes leer nuestra política de tratamiento de datos aquí: {enlace_politica}. ¿Nos autorizas? Responde SÍ o NO.$t$,
  plantilla_propuesta_estado = $t$PENDING$t$,
  plantilla_propuesta_variables = ARRAY[$t$enlace_politica$t$]::text[],
  updated_at = now()
WHERE clave = 'autorizacion_datos';

-- reactivacion_1: sel_reactivacion_1
UPDATE seleccion_mensajes SET
  texto = $t$Hola, {nombre}. Vimos que te interesó trabajar como conductor en La Carolina. ¿Sigues interesado? Solo nos falta tu hoja de vida para seguir con tu proceso.$t$,
  variables = ARRAY[$t$nombre$t$]::text[],
  plantilla_nombre = $t$sel_reactivacion_1$t$,
  plantilla_variables = ARRAY[$t$nombre$t$]::text[],
  plantilla_categoria = $t$MARKETING$t$,
  plantilla_estado = $t$APPROVED$t$,
  plantilla_texto_aprobado = $t$Hola, {{1}}. Vimos que te interesó trabajar como conductor en La Carolina. ¿Sigues interesado? Solo nos falta tu hoja de vida para seguir con tu proceso.$t$,
  plantilla_botones = ARRAY[$t$Sí, sigo interesado$t$, $t$Ya no me interesa$t$]::text[],
  plantilla_propuesta_nombre = NULL,
  plantilla_propuesta_texto = NULL,
  plantilla_propuesta_estado = NULL,
  plantilla_propuesta_variables = NULL,
  updated_at = now()
WHERE clave = 'reactivacion_1';

-- reactivacion_2: sel_reactivacion_2
UPDATE seleccion_mensajes SET
  texto = $t$Hola, {nombre}. Todavía tenemos vacantes de conductor en La Carolina. Si tienes alguna duda, cuéntanos por aquí y te ayudamos.$t$,
  variables = ARRAY[$t$nombre$t$]::text[],
  plantilla_nombre = $t$sel_reactivacion_2$t$,
  plantilla_variables = ARRAY[$t$nombre$t$]::text[],
  plantilla_categoria = $t$MARKETING$t$,
  plantilla_estado = $t$APPROVED$t$,
  plantilla_texto_aprobado = $t$Hola, {{1}}. Todavía tenemos vacantes de conductor en La Carolina. Si tienes alguna duda, cuéntanos por aquí y te ayudamos.$t$,
  plantilla_botones = ARRAY[$t$Quiero continuar$t$]::text[],
  plantilla_propuesta_nombre = NULL,
  plantilla_propuesta_texto = NULL,
  plantilla_propuesta_estado = NULL,
  plantilla_propuesta_variables = NULL,
  updated_at = now()
WHERE clave = 'reactivacion_2';

-- citacion: sel_citacion_v2
UPDATE seleccion_mensajes SET
  texto = $t$Hola, {nombre}. Pasaste la primera revisión de tu proceso como conductor 🙌
Te esperamos el *{fecha} a las {hora}* en La Carolina para la prueba de manejo.
📍 *Lugar:* {direccion}
👤 *Pregunta por:* {contacto}
📄 *Importante:* trae tu hoja de vida impresa y zapatos cerrados; si tu licencia exige lentes, tráelos.
Durante la cita conocerás cómo acceder a beneficios como formación continua en nuestra Escuela de Conducción, apoyo para tener vivienda propia, descansos programados, facilidades para préstamos, convenios universitarios para ti y tu familia, y actividades de integración familiar.
¿Nos confirmas que vienes?$t$,
  variables = ARRAY[$t$hora$t$, $t$direccion$t$, $t$fecha$t$, $t$nombre$t$, $t$contacto$t$]::text[],
  plantilla_nombre = $t$sel_citacion_v2$t$,
  plantilla_variables = ARRAY[$t$nombre$t$, $t$fecha$t$, $t$hora$t$, $t$direccion$t$, $t$contacto$t$]::text[],
  plantilla_categoria = $t$UTILITY$t$,
  plantilla_estado = $t$APPROVED$t$,
  plantilla_texto_aprobado = $t$Hola, {{1}}. Pasaste la primera revisión de tu proceso como conductor 🙌
Te esperamos el *{{2}} a las {{3}}* en La Carolina para la prueba de manejo.
📍 *Lugar:* {{4}}
👤 *Pregunta por:* {{5}}
📄 *Importante:* trae tu hoja de vida impresa y zapatos cerrados; si tu licencia exige lentes, tráelos.
Durante la cita conocerás cómo acceder a beneficios como formación continua en nuestra Escuela de Conducción, apoyo para tener vivienda propia, descansos programados, facilidades para préstamos, convenios universitarios para ti y tu familia, y actividades de integración familiar.
¿Nos confirmas que vienes?$t$,
  plantilla_botones = ARRAY[$t$Sí, voy$t$, $t$Necesito otra fecha$t$]::text[],
  plantilla_propuesta_nombre = NULL,
  plantilla_propuesta_texto = NULL,
  plantilla_propuesta_estado = NULL,
  plantilla_propuesta_variables = NULL,
  updated_at = now()
WHERE clave = 'citacion';

-- cita_movida_empresa: sel_cita_movida_v2
UPDATE seleccion_mensajes SET
  texto = $t$Hola, {nombre}. Tuvimos que cambiar la fecha de tu prueba de manejo en La Carolina; disculpa las molestias 🙏
Tu nueva cita es el *{fecha} a las {hora}*
📍 *Lugar:* {direccion}
👤 *Pregunta por:* {contacto}
📄 *Importante:* trae tu hoja de vida impresa y zapatos cerrados; si tu licencia exige lentes, tráelos.
¿Nos confirmas que puedes venir?$t$,
  variables = ARRAY[$t$nombre$t$, $t$fecha$t$, $t$hora$t$, $t$direccion$t$, $t$contacto$t$]::text[],
  plantilla_nombre = $t$sel_cita_movida_v2$t$,
  plantilla_variables = ARRAY[$t$nombre$t$, $t$fecha$t$, $t$hora$t$, $t$direccion$t$, $t$contacto$t$]::text[],
  plantilla_categoria = $t$UTILITY$t$,
  plantilla_estado = $t$APPROVED$t$,
  plantilla_texto_aprobado = $t$Hola, {{1}}. Tuvimos que cambiar la fecha de tu prueba de manejo en La Carolina; disculpa las molestias 🙏
Tu nueva cita es el *{{2}} a las {{3}}*
📍 *Lugar:* {{4}}
👤 *Pregunta por:* {{5}}
📄 *Importante:* trae tu hoja de vida impresa y zapatos cerrados; si tu licencia exige lentes, tráelos.
¿Nos confirmas que puedes venir?$t$,
  plantilla_botones = ARRAY[$t$Sí, voy$t$, $t$Necesito otra fecha$t$]::text[],
  plantilla_propuesta_nombre = NULL,
  plantilla_propuesta_texto = NULL,
  plantilla_propuesta_estado = NULL,
  plantilla_propuesta_variables = NULL,
  updated_at = now()
WHERE clave = 'cita_movida_empresa';

-- recordatorio_cita: sel_recordatorio_cita_v2
UPDATE seleccion_mensajes SET
  texto = $t$Buenos días, {nombre}. *Te esperamos hoy a las {hora} en La Carolina* para tu prueba de manejo 🚌❤️
📍 *Lugar:* {direccion}
Queremos que conozcas algunos de los beneficios de ser parte de nuestra empresa:
🎓 Formación continua en nuestra Escuela de Conducción.
🏠 Apoyo para cumplir el sueño de tener vivienda propia.
🗓️ Descansos programados.
💰 Facilidades de préstamos.
📚 Convenios universitarios para ti y tu familia.
👨‍👩‍👧‍👦 Actividades que integran a tu familia.
Hoy podrás conocer en detalle estos beneficios y cómo acceder a ellos.
¡No faltes a tu cita! Confirma tu asistencia respondiendo *CONFIRMO* por este chat.
La Carolina, transporte con corazón ❤️$t$,
  variables = ARRAY[$t$direccion$t$, $t$nombre$t$, $t$hora$t$]::text[],
  plantilla_nombre = $t$sel_recordatorio_cita_v2$t$,
  plantilla_variables = ARRAY[$t$nombre$t$, $t$hora$t$, $t$direccion$t$]::text[],
  plantilla_categoria = $t$MARKETING$t$,
  plantilla_estado = $t$APPROVED$t$,
  plantilla_texto_aprobado = $t$Buenos días, {{1}}. *Te esperamos hoy a las {{2}} en La Carolina* para tu prueba de manejo 🚌❤️
📍 *Lugar:* {{3}}
Queremos que conozcas algunos de los beneficios de ser parte de nuestra empresa:
🎓 Formación continua en nuestra Escuela de Conducción.
🏠 Apoyo para cumplir el sueño de tener vivienda propia.
🗓️ Descansos programados.
💰 Facilidades de préstamos.
📚 Convenios universitarios para ti y tu familia.
👨‍👩‍👧‍👦 Actividades que integran a tu familia.
Hoy podrás conocer en detalle estos beneficios y cómo acceder a ellos.
¡No faltes a tu cita! Confirma tu asistencia respondiendo *CONFIRMO* por este chat.
La Carolina, transporte con corazón ❤️$t$,
  plantilla_botones = ARRAY[$t$Sí, voy$t$, $t$Necesito otra fecha$t$]::text[],
  plantilla_propuesta_nombre = NULL,
  plantilla_propuesta_texto = NULL,
  plantilla_propuesta_estado = NULL,
  plantilla_propuesta_variables = NULL,
  updated_at = now()
WHERE clave = 'recordatorio_cita';

-- inasistencia: sel_inasistencia
UPDATE seleccion_mensajes SET
  texto = $t$Hola, {nombre}. Te esperábamos hoy a las {hora} para la prueba de manejo. ¿Quieres que la reprogramemos para el próximo día hábil?$t$,
  variables = ARRAY[$t$nombre$t$, $t$hora$t$]::text[],
  plantilla_nombre = $t$sel_inasistencia$t$,
  plantilla_variables = ARRAY[$t$nombre$t$, $t$hora$t$]::text[],
  plantilla_categoria = $t$UTILITY$t$,
  plantilla_estado = $t$APPROVED$t$,
  plantilla_texto_aprobado = $t$Hola, {{1}}. Te esperábamos hoy a las {{2}} para la prueba de manejo. ¿Quieres que la reprogramemos para el próximo día hábil?$t$,
  plantilla_botones = ARRAY[$t$Sí, reprogramar$t$, $t$Ya no me interesa$t$]::text[],
  plantilla_propuesta_nombre = NULL,
  plantilla_propuesta_texto = NULL,
  plantilla_propuesta_estado = NULL,
  plantilla_propuesta_variables = NULL,
  updated_at = now()
WHERE clave = 'inasistencia';

-- escuela: sel_escuela
UPDATE seleccion_mensajes SET
  texto = $t$Buenos días, {nombre}. Hoy sigues con la clase de refuerzo con el profesor a las {hora} en La Carolina. ¡Te esperamos!$t$,
  variables = ARRAY[$t$nombre$t$, $t$hora$t$]::text[],
  plantilla_nombre = $t$sel_escuela$t$,
  plantilla_variables = ARRAY[$t$nombre$t$, $t$hora$t$]::text[],
  plantilla_categoria = $t$UTILITY$t$,
  plantilla_estado = $t$APPROVED$t$,
  plantilla_texto_aprobado = $t$Buenos días, {{1}}. Hoy sigues con la clase de refuerzo con el profesor a las {{2}} en La Carolina. ¡Te esperamos!$t$,
  plantilla_botones = ARRAY[]::text[],
  plantilla_propuesta_nombre = NULL,
  plantilla_propuesta_texto = NULL,
  plantilla_propuesta_estado = NULL,
  plantilla_propuesta_variables = NULL,
  updated_at = now()
WHERE clave = 'escuela';

-- examenes_fase1: sel_examenes_fase1_v3
UPDATE seleccion_mensajes SET
  texto = $t$Buen día, señor(a) {nombre}.
Le informamos que continuaremos con su proceso de selección en Empresa Metropolitana de Transporte La Carolina S.A.S., por lo que se ha programado la primera fase de sus exámenes médicos.
Para ello, deberá presentarse en la siguiente dirección:
📍 Dirección: {laboratorio}
📅 Fecha: {fecha}
⏰ Hora: {hora}
Adicionalmente, queremos consultarle si actualmente tiene cuenta de ahorros en el Banco de Bogotá. Esto con el fin de indicarle el procedimiento correspondiente para gestionar su cuenta de nómina.
Quedamos atentos a su respuesta. ¡Muchas gracias!$t$,
  variables = ARRAY[$t$nombre$t$, $t$laboratorio$t$, $t$fecha$t$, $t$hora$t$]::text[],
  plantilla_nombre = $t$sel_examenes_fase1_v3$t$,
  plantilla_variables = ARRAY[$t$nombre$t$, $t$laboratorio$t$, $t$fecha$t$, $t$hora$t$]::text[],
  plantilla_categoria = $t$UTILITY$t$,
  plantilla_estado = $t$APPROVED$t$,
  plantilla_texto_aprobado = $t$Buen día, señor(a) {{1}}.
Le informamos que continuaremos con su proceso de selección en Empresa Metropolitana de Transporte La Carolina S.A.S., por lo que se ha programado la primera fase de sus exámenes médicos.
Para ello, deberá presentarse en la siguiente dirección:
📍 Dirección: {{2}}
📅 Fecha: {{3}}
⏰ Hora: {{4}}
Adicionalmente, queremos consultarle si actualmente tiene cuenta de ahorros en el Banco de Bogotá. Esto con el fin de indicarle el procedimiento correspondiente para gestionar su cuenta de nómina.
Quedamos atentos a su respuesta. ¡Muchas gracias!$t$,
  plantilla_botones = ARRAY[$t$Sí, tengo cuenta$t$, $t$No tengo cuenta$t$]::text[],
  plantilla_propuesta_nombre = NULL,
  plantilla_propuesta_texto = NULL,
  plantilla_propuesta_estado = NULL,
  plantilla_propuesta_variables = NULL,
  updated_at = now()
WHERE clave = 'examenes_fase1';

-- pedir_correo: sel_pedir_correo
UPDATE seleccion_mensajes SET
  texto = $t$Hola, {nombre}. Para continuar con tu proceso necesitamos tu correo electrónico: allí te llegará la información para presentar la prueba psicotécnica. ¿Nos lo escribes por aquí, por favor?$t$,
  variables = ARRAY[$t$nombre$t$]::text[],
  plantilla_nombre = $t$sel_pedir_correo$t$,
  plantilla_variables = ARRAY[$t$nombre$t$]::text[],
  plantilla_categoria = $t$UTILITY$t$,
  plantilla_estado = $t$APPROVED$t$,
  plantilla_texto_aprobado = $t$Hola, {{1}}. Para continuar con tu proceso necesitamos tu correo electrónico: allí te llegará la información para presentar la prueba psicosensotécnica. ¿Nos lo escribes por aquí, por favor?$t$,
  plantilla_botones = ARRAY[]::text[],
  plantilla_propuesta_nombre = NULL,
  plantilla_propuesta_texto = NULL,
  plantilla_propuesta_estado = NULL,
  plantilla_propuesta_variables = NULL,
  updated_at = now()
WHERE clave = 'pedir_correo';

-- correo_confirmar: sin plantilla
UPDATE seleccion_mensajes SET
  texto = $t$¿Tu correo es {correo}? Revísalo bien, por favor: allí te llegará la información para la prueba psicotécnica.$t$,
  variables = ARRAY[$t$correo$t$]::text[],
  plantilla_nombre = NULL,
  plantilla_variables = ARRAY[]::text[],
  plantilla_categoria = $t$UTILITY$t$,
  plantilla_estado = NULL,
  plantilla_texto_aprobado = NULL,
  plantilla_botones = ARRAY[]::text[],
  plantilla_propuesta_nombre = NULL,
  plantilla_propuesta_texto = NULL,
  plantilla_propuesta_estado = NULL,
  plantilla_propuesta_variables = NULL,
  updated_at = now()
WHERE clave = 'correo_confirmar';

-- recordatorio_certificado_banco: sel_recordatorio_certificado_banco
UPDATE seleccion_mensajes SET
  texto = $t$Hola, {nombre}. Le recordamos que necesitamos el certificado bancario de su cuenta de ahorros del Banco de Bogotá: es la cuenta donde la empresa le consignará los pagos. Puede enviarlo por este mismo medio (foto o PDF). Si todavía no ha abierto la cuenta, puede hacerlo con la carta de autorización que le enviamos.$t$,
  variables = ARRAY[$t$nombre$t$]::text[],
  plantilla_nombre = $t$sel_recordatorio_certificado_banco$t$,
  plantilla_variables = ARRAY[$t$nombre$t$]::text[],
  plantilla_categoria = $t$UTILITY$t$,
  plantilla_estado = $t$PENDING$t$,
  plantilla_texto_aprobado = NULL,
  plantilla_botones = ARRAY[]::text[],
  plantilla_propuesta_nombre = NULL,
  plantilla_propuesta_texto = NULL,
  plantilla_propuesta_estado = NULL,
  plantilla_propuesta_variables = NULL,
  updated_at = now()
WHERE clave = 'recordatorio_certificado_banco';

-- reconocimiento_aviso: sel_reconocimiento_aviso
UPDATE seleccion_mensajes SET
  texto = $t$Señor(a) {nombre}, como parte de su proceso de selección también deberá realizar el reconocimiento de las rutas de la empresa.
¿Conoce ya algunas rutas de la empresa? Por favor, indíquenos cuántas.
Esta información nos permitirá orientarlo sobre los siguientes pasos. ¡Muchas gracias!$t$,
  variables = ARRAY[$t$nombre$t$]::text[],
  plantilla_nombre = $t$sel_reconocimiento_aviso$t$,
  plantilla_variables = ARRAY[$t$nombre$t$]::text[],
  plantilla_categoria = $t$UTILITY$t$,
  plantilla_estado = $t$PENDING$t$,
  plantilla_texto_aprobado = NULL,
  plantilla_botones = ARRAY[]::text[],
  plantilla_propuesta_nombre = NULL,
  plantilla_propuesta_texto = NULL,
  plantilla_propuesta_estado = NULL,
  plantilla_propuesta_variables = NULL,
  updated_at = now()
WHERE clave = 'reconocimiento_aviso';

-- correo_corregir: sel_correo_corregir
UPDATE seleccion_mensajes SET
  texto = $t$Está bien. Escríbenos tu correo electrónico correcto, por favor.$t$,
  variables = ARRAY[]::text[],
  plantilla_nombre = $t$sel_correo_corregir$t$,
  plantilla_variables = ARRAY[]::text[],
  plantilla_categoria = $t$UTILITY$t$,
  plantilla_estado = $t$APPROVED$t$,
  plantilla_texto_aprobado = $t$Está bien. Escríbenos tu correo electrónico correcto, por favor.$t$,
  plantilla_botones = ARRAY[]::text[],
  plantilla_propuesta_nombre = NULL,
  plantilla_propuesta_texto = NULL,
  plantilla_propuesta_estado = NULL,
  plantilla_propuesta_variables = NULL,
  updated_at = now()
WHERE clave = 'correo_corregir';

-- orden_laboratorio: sel_orden_laboratorio
UPDATE seleccion_mensajes SET
  texto = $t$Buen día. El {fecha} a las {hora} se acerca {nombre}, C.C. {cedula}, aspirante al cargo de {cargo}, para la fase {fase} de los exámenes médicos de ingreso de Transportes La Carolina. Quedamos atentos a los resultados por este medio.$t$,
  variables = ARRAY[$t$fecha$t$, $t$hora$t$, $t$nombre$t$, $t$cedula$t$, $t$cargo$t$, $t$fase$t$]::text[],
  plantilla_nombre = $t$sel_orden_laboratorio$t$,
  plantilla_variables = ARRAY[$t$fecha$t$, $t$hora$t$, $t$nombre$t$, $t$cedula$t$, $t$cargo$t$, $t$fase$t$]::text[],
  plantilla_categoria = $t$MARKETING$t$,
  plantilla_estado = $t$APPROVED$t$,
  plantilla_texto_aprobado = $t$Buen día. El {{1}} a las {{2}} se acerca {{3}}, C.C. {{4}}, aspirante al cargo de {{5}}, para la fase {{6}} de los exámenes médicos de ingreso de Transportes La Carolina. Quedamos atentos a los resultados por este medio.$t$,
  plantilla_botones = ARRAY[]::text[],
  plantilla_propuesta_nombre = NULL,
  plantilla_propuesta_texto = NULL,
  plantilla_propuesta_estado = NULL,
  plantilla_propuesta_variables = NULL,
  updated_at = now()
WHERE clave = 'orden_laboratorio';

-- recordatorio_correo: sel_recordatorio_correo
UPDATE seleccion_mensajes SET
  texto = $t$Hola, {nombre}. Te recordamos que necesitamos tu correo electrónico para la prueba psicotécnica. Es necesario para continuar con tu proceso. Escríbelo aquí, por favor.$t$,
  variables = ARRAY[$t$nombre$t$]::text[],
  plantilla_nombre = $t$sel_recordatorio_correo$t$,
  plantilla_variables = ARRAY[$t$nombre$t$]::text[],
  plantilla_categoria = $t$UTILITY$t$,
  plantilla_estado = $t$APPROVED$t$,
  plantilla_texto_aprobado = $t$Hola, {{1}}. Te recordamos que necesitamos tu correo electrónico para la prueba psicosensotécnica. Es necesario para continuar con tu proceso. Escríbelo aquí, por favor.$t$,
  plantilla_botones = ARRAY[]::text[],
  plantilla_propuesta_nombre = NULL,
  plantilla_propuesta_texto = NULL,
  plantilla_propuesta_estado = NULL,
  plantilla_propuesta_variables = NULL,
  updated_at = now()
WHERE clave = 'recordatorio_correo';

-- reconocimiento_ruta: sel_reconocimiento_ruta_v3
UPDATE seleccion_mensajes SET
  texto = $t$¡Felicitaciones, {nombre}! 🎉 Tus exámenes médicos salieron aptos. Sigue el reconocimiento de ruta: vas a salir con nuestro profesor a aprender {rutas} rutas.
Te esperamos el *{fecha} a las {hora}*
📍 *Lugar:* {direccion}
👤 *Pregunta por:* {contacto}
¿Nos confirmas que vienes?$t$,
  variables = ARRAY[$t$nombre$t$, $t$rutas$t$, $t$fecha$t$, $t$hora$t$, $t$direccion$t$, $t$contacto$t$]::text[],
  plantilla_nombre = $t$sel_reconocimiento_ruta_v3$t$,
  plantilla_variables = ARRAY[$t$nombre$t$, $t$rutas$t$, $t$fecha$t$, $t$hora$t$, $t$direccion$t$, $t$contacto$t$]::text[],
  plantilla_categoria = $t$UTILITY$t$,
  plantilla_estado = $t$APPROVED$t$,
  plantilla_texto_aprobado = $t$¡Felicitaciones, {{1}}! 🎉 Tus exámenes médicos salieron aptos. Sigue el reconocimiento de ruta: vas a salir con nuestro profesor a aprender {{2}} rutas.
Te esperamos el *{{3}} a las {{4}}*
📍 *Lugar:* {{5}}
👤 *Pregunta por:* {{6}}
¿Nos confirmas que vienes?$t$,
  plantilla_botones = ARRAY[$t$Sí, voy$t$, $t$Necesito otra fecha$t$]::text[],
  plantilla_propuesta_nombre = NULL,
  plantilla_propuesta_texto = NULL,
  plantilla_propuesta_estado = NULL,
  plantilla_propuesta_variables = NULL,
  updated_at = now()
WHERE clave = 'reconocimiento_ruta';

-- recordatorio_validar_correo: sel_recordatorio_validar_correo
UPDATE seleccion_mensajes SET
  texto = $t$Hola, {nombre}. Te enviamos un correo a {correo} para confirmarlo y todavía no lo has abierto. Búscalo (también en spam o correo no deseado) y toca «Sí, es mi correo». Es necesario para continuar con tu proceso. Si el correo está mal, escríbenos el correcto aquí.$t$,
  variables = ARRAY[$t$nombre$t$, $t$correo$t$]::text[],
  plantilla_nombre = $t$sel_recordatorio_validar_correo$t$,
  plantilla_variables = ARRAY[$t$nombre$t$, $t$correo$t$]::text[],
  plantilla_categoria = $t$UTILITY$t$,
  plantilla_estado = $t$APPROVED$t$,
  plantilla_texto_aprobado = $t$Hola, {{1}}. Te enviamos un correo a {{2}} para confirmarlo y todavía no lo has abierto. Búscalo (también en spam o correo no deseado) y toca «Sí, es mi correo». Es necesario para continuar con tu proceso. Si el correo está mal, escríbenos el correcto aquí.$t$,
  plantilla_botones = ARRAY[]::text[],
  plantilla_propuesta_nombre = NULL,
  plantilla_propuesta_texto = NULL,
  plantilla_propuesta_estado = NULL,
  plantilla_propuesta_variables = NULL,
  updated_at = now()
WHERE clave = 'recordatorio_validar_correo';

-- reconocimiento_siguiente: sel_reconocimiento_siguiente_v2
UPDATE seleccion_mensajes SET
  texto = $t$Hola, {nombre}. Llevas {aprendidas} de {rutas} rutas aprendidas en el reconocimiento de ruta 💪
Tu siguiente salida es el *{fecha} a las {hora}*
📍 *Lugar:* {direccion}
👤 *Pregunta por:* {contacto}
¿Nos confirmas que vienes?$t$,
  variables = ARRAY[$t$nombre$t$, $t$aprendidas$t$, $t$rutas$t$, $t$fecha$t$, $t$hora$t$, $t$direccion$t$, $t$contacto$t$]::text[],
  plantilla_nombre = $t$sel_reconocimiento_siguiente_v2$t$,
  plantilla_variables = ARRAY[$t$nombre$t$, $t$aprendidas$t$, $t$rutas$t$, $t$fecha$t$, $t$hora$t$, $t$direccion$t$, $t$contacto$t$]::text[],
  plantilla_categoria = $t$MARKETING$t$,
  plantilla_estado = $t$APPROVED$t$,
  plantilla_texto_aprobado = $t$Hola, {{1}}. Llevas {{2}} de {{3}} rutas aprendidas en el reconocimiento de ruta 💪
Tu siguiente salida es el *{{4}} a las {{5}}*
📍 *Lugar:* {{6}}
👤 *Pregunta por:* {{7}}
¿Nos confirmas que vienes?$t$,
  plantilla_botones = ARRAY[$t$Sí, voy$t$, $t$Necesito otra fecha$t$]::text[],
  plantilla_propuesta_nombre = NULL,
  plantilla_propuesta_texto = NULL,
  plantilla_propuesta_estado = NULL,
  plantilla_propuesta_variables = NULL,
  updated_at = now()
WHERE clave = 'reconocimiento_siguiente';

-- psico_inscrito: sel_psico_inscrito
UPDATE seleccion_mensajes SET
  texto = $t$Hola, {nombre}. Ya te inscribimos en la plataforma de la prueba psicotécnica. En las próximas horas te llegará un correo a {correo} con la información para presentarla. Revisa también la carpeta de spam o correo no deseado.$t$,
  variables = ARRAY[$t$nombre$t$, $t$correo$t$]::text[],
  plantilla_nombre = $t$sel_psico_inscrito$t$,
  plantilla_variables = ARRAY[$t$nombre$t$, $t$correo$t$]::text[],
  plantilla_categoria = $t$UTILITY$t$,
  plantilla_estado = $t$APPROVED$t$,
  plantilla_texto_aprobado = $t$Hola, {{1}}. Ya te inscribimos en la plataforma de la prueba psicosensotécnica. En las próximas horas te llegará un correo a {{2}} con la información para presentarla. Revisa también la carpeta de spam o correo no deseado.$t$,
  plantilla_botones = ARRAY[]::text[],
  plantilla_propuesta_nombre = NULL,
  plantilla_propuesta_texto = NULL,
  plantilla_propuesta_estado = NULL,
  plantilla_propuesta_variables = NULL,
  updated_at = now()
WHERE clave = 'psico_inscrito';

-- correo_validado: sel_correo_validado
UPDATE seleccion_mensajes SET
  texto = $t$¡Gracias, {nombre}! Tu correo {correo} quedó confirmado. Te avisaremos cuando te inscribamos en la plataforma de la prueba psicotécnica.$t$,
  variables = ARRAY[$t$nombre$t$, $t$correo$t$]::text[],
  plantilla_nombre = $t$sel_correo_validado$t$,
  plantilla_variables = ARRAY[$t$nombre$t$, $t$correo$t$]::text[],
  plantilla_categoria = $t$UTILITY$t$,
  plantilla_estado = $t$APPROVED$t$,
  plantilla_texto_aprobado = $t$¡Gracias, {{1}}! Tu correo {{2}} quedó confirmado. Te avisaremos cuando te inscribamos en la plataforma de la prueba psicosensotécnica.$t$,
  plantilla_botones = ARRAY[]::text[],
  plantilla_propuesta_nombre = NULL,
  plantilla_propuesta_texto = NULL,
  plantilla_propuesta_estado = NULL,
  plantilla_propuesta_variables = NULL,
  updated_at = now()
WHERE clave = 'correo_validado';

-- recordatorio_reconocimiento: sel_recordatorio_reconocimiento
UPDATE seleccion_mensajes SET
  texto = $t$Buenos días, {nombre}. *Te esperamos hoy a las {hora}* para tu reconocimiento de ruta 🚌
📍 *Lugar:* {direccion}
👤 *Pregunta por:* {contacto}
Confirma tu asistencia por este chat.$t$,
  variables = ARRAY[$t$nombre$t$, $t$hora$t$, $t$direccion$t$, $t$contacto$t$]::text[],
  plantilla_nombre = $t$sel_recordatorio_reconocimiento$t$,
  plantilla_variables = ARRAY[$t$nombre$t$, $t$hora$t$, $t$direccion$t$, $t$contacto$t$]::text[],
  plantilla_categoria = $t$UTILITY$t$,
  plantilla_estado = $t$APPROVED$t$,
  plantilla_texto_aprobado = $t$Buenos días, {{1}}. *Te esperamos hoy a las {{2}}* para tu reconocimiento de ruta 🚌
📍 *Lugar:* {{3}}
👤 *Pregunta por:* {{4}}
Confirma tu asistencia por este chat.$t$,
  plantilla_botones = ARRAY[$t$Sí, voy$t$, $t$Necesito otra fecha$t$]::text[],
  plantilla_propuesta_nombre = NULL,
  plantilla_propuesta_texto = NULL,
  plantilla_propuesta_estado = NULL,
  plantilla_propuesta_variables = NULL,
  updated_at = now()
WHERE clave = 'recordatorio_reconocimiento';

-- inasistencia_reconocimiento: sel_inasistencia_reconocimiento
UPDATE seleccion_mensajes SET
  texto = $t$Hola, {nombre}. Te esperábamos hoy a las {hora} para el reconocimiento de ruta. ¿Quieres que lo reprogramemos para el próximo día hábil?$t$,
  variables = ARRAY[$t$nombre$t$, $t$hora$t$]::text[],
  plantilla_nombre = $t$sel_inasistencia_reconocimiento$t$,
  plantilla_variables = ARRAY[$t$nombre$t$, $t$hora$t$]::text[],
  plantilla_categoria = $t$UTILITY$t$,
  plantilla_estado = $t$APPROVED$t$,
  plantilla_texto_aprobado = $t$Hola, {{1}}. Te esperábamos hoy a las {{2}} para el reconocimiento de ruta. ¿Quieres que lo reprogramemos para el próximo día hábil?$t$,
  plantilla_botones = ARRAY[$t$Sí, reprogramar$t$, $t$Ya no me interesa$t$]::text[],
  plantilla_propuesta_nombre = NULL,
  plantilla_propuesta_texto = NULL,
  plantilla_propuesta_estado = NULL,
  plantilla_propuesta_variables = NULL,
  updated_at = now()
WHERE clave = 'inasistencia_reconocimiento';

-- examenes_fase2: sel_examenes_fase2_v4
UPDATE seleccion_mensajes SET
  texto = $t$Buen día, señor(a) {nombre}.
Nos permitimos informarle que ha avanzado a la segunda fase de exámenes médicos dentro de su proceso de selección con Empresa Metropolitana de Transporte La Carolina S.A.S.
Por este motivo, deberá presentarse nuevamente en el laboratorio donde realizó la primera fase:
📍 Laboratorio: {laboratorio}
📅 Fecha: {fecha}
⏰ Hora: {hora}
¡Importante! Para esta segunda fase deberá asistir en completo ayuno, siguiendo las indicaciones médicas correspondientes.
¡Muchas gracias!$t$,
  variables = ARRAY[$t$nombre$t$, $t$laboratorio$t$, $t$fecha$t$, $t$hora$t$]::text[],
  plantilla_nombre = $t$sel_examenes_fase2_v4$t$,
  plantilla_variables = ARRAY[$t$nombre$t$, $t$laboratorio$t$, $t$fecha$t$, $t$hora$t$]::text[],
  plantilla_categoria = $t$MARKETING$t$,
  plantilla_estado = $t$APPROVED$t$,
  plantilla_texto_aprobado = $t$Buen día, señor(a) {{1}}.
Nos permitimos informarle que ha avanzado a la segunda fase de exámenes médicos dentro de su proceso de selección con Empresa Metropolitana de Transporte La Carolina S.A.S.
Por este motivo, deberá presentarse nuevamente en el laboratorio donde realizó la primera fase:
📍 Laboratorio: {{2}}
📅 Fecha: {{3}}
⏰ Hora: {{4}}
¡Importante! Para esta segunda fase deberá asistir en completo ayuno, siguiendo las indicaciones médicas correspondientes.
¡Muchas gracias!$t$,
  plantilla_botones = ARRAY[]::text[],
  plantilla_propuesta_nombre = NULL,
  plantilla_propuesta_texto = NULL,
  plantilla_propuesta_estado = NULL,
  plantilla_propuesta_variables = NULL,
  updated_at = now()
WHERE clave = 'examenes_fase2';

-- reconocimiento_reprogramado: sel_reconocimiento_reprogramado_v2
UPDATE seleccion_mensajes SET
  texto = $t$Listo, {nombre}. Tu reconocimiento de ruta quedó para el *{fecha} a las {hora}*
📍 *Lugar:* {direccion}
👤 *Pregunta por:* {contacto}
¿Nos confirmas que vienes?$t$,
  variables = ARRAY[$t$nombre$t$, $t$fecha$t$, $t$hora$t$, $t$direccion$t$, $t$contacto$t$]::text[],
  plantilla_nombre = $t$sel_reconocimiento_reprogramado_v2$t$,
  plantilla_variables = ARRAY[$t$nombre$t$, $t$fecha$t$, $t$hora$t$, $t$direccion$t$, $t$contacto$t$]::text[],
  plantilla_categoria = $t$UTILITY$t$,
  plantilla_estado = $t$APPROVED$t$,
  plantilla_texto_aprobado = $t$Listo, {{1}}. Tu reconocimiento de ruta quedó para el *{{2}} a las {{3}}*
📍 *Lugar:* {{4}}
👤 *Pregunta por:* {{5}}
¿Nos confirmas que vienes?$t$,
  plantilla_botones = ARRAY[$t$Sí, voy$t$, $t$Necesito otra fecha$t$]::text[],
  plantilla_propuesta_nombre = NULL,
  plantilla_propuesta_texto = NULL,
  plantilla_propuesta_estado = NULL,
  plantilla_propuesta_variables = NULL,
  updated_at = now()
WHERE clave = 'reconocimiento_reprogramado';

-- recordatorio_examen_f2: sel_recordatorio_examen_f2
UPDATE seleccion_mensajes SET
  texto = $t$Buenas tardes, señor(a) {nombre}.
Le recordamos que mañana tiene la segunda fase de exámenes médicos:
📍 Laboratorio: {laboratorio}
📅 Fecha: {fecha}
⏰ Hora: {hora}
¡Importante! Debe asistir en completo ayuno.
¡Muchas gracias!$t$,
  variables = ARRAY[$t$nombre$t$, $t$laboratorio$t$, $t$fecha$t$, $t$hora$t$]::text[],
  plantilla_nombre = $t$sel_recordatorio_examen_f2$t$,
  plantilla_variables = ARRAY[$t$nombre$t$, $t$laboratorio$t$, $t$fecha$t$, $t$hora$t$]::text[],
  plantilla_categoria = $t$UTILITY$t$,
  plantilla_estado = $t$PENDING$t$,
  plantilla_texto_aprobado = NULL,
  plantilla_botones = ARRAY[]::text[],
  plantilla_propuesta_nombre = NULL,
  plantilla_propuesta_texto = NULL,
  plantilla_propuesta_estado = NULL,
  plantilla_propuesta_variables = NULL,
  updated_at = now()
WHERE clave = 'recordatorio_examen_f2';

-- no_seleccionado: sel_no_seleccionado
UPDATE seleccion_mensajes SET
  texto = $t$Te agradecemos sinceramente tu interés en la vacante de conductor, así como el tiempo y la disposición que tuviste durante nuestro proceso de selección.
Luego de la revisión correspondiente, en esta oportunidad no fuiste seleccionado para continuar en el proceso. Esta decisión responde a los criterios de la vacante actual y no desmerita tu experiencia ni tus capacidades.
Gracias por tu interés en ser parte de la familia La Carolina; esperamos que encuentres nuevas oportunidades que se ajusten a tu perfil. No te desanimes: te deseamos muchos éxitos en tus próximos proyectos laborales.$t$,
  variables = ARRAY[]::text[],
  plantilla_nombre = $t$sel_no_seleccionado$t$,
  plantilla_variables = ARRAY[]::text[],
  plantilla_categoria = $t$UTILITY$t$,
  plantilla_estado = $t$APPROVED$t$,
  plantilla_texto_aprobado = $t$Te agradecemos sinceramente tu interés en la vacante de conductor, así como el tiempo y la disposición que tuviste durante nuestro proceso de selección.
Luego de la revisión correspondiente, en esta oportunidad no fuiste seleccionado para continuar en el proceso. Esta decisión responde a los criterios de la vacante actual y no desmerita tu experiencia ni tus capacidades.
Gracias por tu interés en ser parte de la familia La Carolina; esperamos que encuentres nuevas oportunidades que se ajusten a tu perfil. No te desanimes: te deseamos muchos éxitos en tus próximos proyectos laborales.$t$,
  plantilla_botones = ARRAY[]::text[],
  plantilla_propuesta_nombre = NULL,
  plantilla_propuesta_texto = NULL,
  plantilla_propuesta_estado = NULL,
  plantilla_propuesta_variables = NULL,
  updated_at = now()
WHERE clave = 'no_seleccionado';

-- documentos_pendientes: sel_documentos_pendientes
UPDATE seleccion_mensajes SET
  texto = $t$Hola, {nombre}. Para tu contratación nos falta: {pendientes}. ¿Nos lo puedes traer o enviar por aquí?$t$,
  variables = ARRAY[$t$nombre$t$, $t$pendientes$t$]::text[],
  plantilla_nombre = $t$sel_documentos_pendientes$t$,
  plantilla_variables = ARRAY[$t$nombre$t$, $t$pendientes$t$]::text[],
  plantilla_categoria = $t$UTILITY$t$,
  plantilla_estado = $t$APPROVED$t$,
  plantilla_texto_aprobado = $t$Hola, {{1}}. Para tu contratación nos falta: {{2}}. ¿Nos lo puedes traer o enviar por aquí?$t$,
  plantilla_botones = ARRAY[]::text[],
  plantilla_propuesta_nombre = NULL,
  plantilla_propuesta_texto = NULL,
  plantilla_propuesta_estado = NULL,
  plantilla_propuesta_variables = NULL,
  updated_at = now()
WHERE clave = 'documentos_pendientes';
