/**
 * Cómo se muestran los ajustes de la selección en Tiempos y reglas: agrupados
 * por etapa del proceso, con un nombre corto, una ayuda y la unidad junto al
 * campo. Los nombres largos de la base quedan de respaldo para los ajustes que
 * no estén aquí (van a «Otros ajustes»). Puro: lo usa la pantalla y se prueba.
 */
import type { AjusteSeleccion } from "./ajustes";
import { AJUSTE_DEFECTO_COPIA, AJUSTE_DEFECTO_CORREOS, NOTIFICACIONES } from "./notificaciones";

import { DEFINICIONES_ALERTAS } from "./alertas-indicadores";
import { SOLO_EN_ANTECEDENTES } from "./secciones-antecedentes";

/** Los ajustes de la pestaña Notificaciones (no salen en Tiempos y reglas). */
const AJUSTES_DE_NOTIFICACIONES: string[] = [
  AJUSTE_DEFECTO_CORREOS,
  AJUSTE_DEFECTO_COPIA,
  ...Object.values(NOTIFICACIONES).flatMap((d) => [d.activo, d.correos, d.copia].filter((x): x is string => !!x)),
];

export interface PresentacionAjuste {
  etiqueta: string;
  ayuda?: string;
  /** Unidad junto al campo («horas», «años»…). Si no está, sale de la unidad del ajuste. */
  sufijo?: string;
}

export interface SeccionAjustes {
  id: string;
  titulo: string;
  detalle: string;
  /** Ajustes en el orden en que se muestran. */
  ajustes: Record<string, PresentacionAjuste>;
}

export const SECCIONES_AJUSTES: SeccionAjustes[] = [
  {
    id: "asistente",
    titulo: "Asistente de IA",
    detalle: "Cómo se presenta el asistente que atiende a los aspirantes por WhatsApp.",
    ajustes: {
      asistente_nombre: {
        etiqueta: "Nombre del asistente",
        ayuda: "Con este nombre se presenta y saluda. En los mensajes va como {asistente}, por ejemplo en la bienvenida.",
      },
    },
  },
  {
    id: "reactivacion",
    titulo: "Reactivación",
    detalle:
      "Para quien dejó de responder sin enviar la hoja de vida. Va después del recordatorio de arriba y fuera de la ventana de 24 h, con las plantillas de Meta. Entre recordatorios y avisos, nadie recibe más de una serie completa en siete días, aunque conteste y se vuelva a quedar callado.",
    ajustes: {
      reactivacion_aviso1_horas: { etiqueta: "Primer aviso", ayuda: "Horas sin respuesta y sin hoja de vida." },
      reactivacion_aviso2_horas: { etiqueta: "Segundo aviso", ayuda: "Horas después del primero." },
      reactivacion_llamar_horas: { etiqueta: "Pasar a llamada", ayuda: "Horas después del segundo aviso: el chat queda para que Gestión Humana llame." },
      incomunicado_dias: { etiqueta: "Cerrar como «Incomunicado»", ayuda: "Días sin respuesta después de pasar a llamada." },
    },
  },
  {
    id: "comunicaciones",
    titulo: "Comunicaciones",
    detalle:
      "La bandeja de WhatsApp. Un chat cerrado sale de la bandeja y queda en «Cerrados» (y en la pestaña Chat de la ficha, si es de un candidato). No se borra nada, y se reabre solo si la persona escribe o si alguien le escribe. Los chats de procesos contratados o cerrados se cierran de una vez.",
    ajustes: {
      chat_cierre_inactividad_dias: {
        etiqueta: "Cerrar los chats sin mensajes",
        ayuda: "Días sin ningún mensaje (de la persona ni nuestro). 0 = no cerrar por inactividad. No se cierran los marcados como pendientes ni los que van a mitad de la reactivación.",
        sufijo: "días",
      },
      chat_retomar_ia_horas: {
        etiqueta: "La IA retoma los chats que pasó a una persona",
        ayuda:
          "Horas que la persona lleva esperando respuesta (volvió a escribir y nadie del equipo le contestó) antes de que la IA retome el chat sola y le conteste, como al pulsar «Reactivar IA». Máximo 23: después WhatsApp cierra la ventana y la IA ya no puede contestarle (la plantilla de reactivación no sale sola). Los chats pausados con «Pausar IA» no se tocan. 0 = no retomar.",
        sufijo: "horas",
      },
    },
  },
  {
    id: "requisitos",
    titulo: "Requisitos de la preselección",
    detalle:
      "Con los requisitos en verde y la autorización de datos aceptada, el proceso pasa solo a antecedentes. La experiencia no bloquea.",
    ajustes: {
      edad_minima: { etiqueta: "Edad mínima", sufijo: "años" },
      edad_maxima: { etiqueta: "Edad máxima", sufijo: "años" },
      confirmar_edad: {
        etiqueta: "Confirmar la edad antes de decirle que no cumple",
        ayuda: "Sí: si la edad queda fuera del rango, el asistente primero pregunta «Para confirmar: ¿naciste el…?», porque a veces la fecha es la de expedición de la cédula o quedó mal escrita. No: le dice enseguida que no cumple.",
      },
      ciudades: { etiqueta: "Ciudades", ayuda: "Donde debe vivir. Quien vive en otra y está dispuesto a trasladarse también cumple. Separadas por comas." },
      licencias: { etiqueta: "Categorías de licencia" },
      licencia_vigencia_minima_meses: {
        etiqueta: "Vigencia mínima de la licencia",
        ayuda: "Meses que le deben quedar el día que se revisa en el RUNT; después no se vuelve a contar. 0 = basta con que no esté vencida.",
        sufijo: "meses",
      },
      simit_tope: { etiqueta: "Tope de multas en el SIMIT" },
      licencia_insiste_revision: {
        etiqueta: "Si el RUNT no le muestra la licencia y dice que sí la tiene, revisarlo a mano",
        ayuda: "El RUNT puede tardar en mostrar una licencia recién sacada o renovada. Sí: el proceso no se cierra solo, el asistente pide la foto y llega el aviso para revisarla («Lo revisé a mano»). No: se cierra como los demás.",
      },
      experiencia_meses: { etiqueta: "Experiencia pedida", ayuda: "No excluyente: quien tiene menos sigue el proceso.", sufijo: "meses" },
      preseleccion_cierre_minutos: {
        etiqueta: "Cerrar solo a quien no cumple, después de",
        ayuda: "Minutos con un requisito en rojo, sin cambios y sin mensajes nuevos del aspirante, antes de cerrar el proceso con su causa. Da tiempo a que corrija un dato o acepte trasladarse.",
      },
    },
  },
  {
    id: "verificaciones",
    titulo: "Verificaciones con Croma",
    detalle:
      "El SIMIT y el RUNT. El valor del plan y el aviso de créditos están en «Proveedores: saldo y avisos». Qué pasa con cada respuesta de Croma (hallazgos, fuente que no responde, nombre que no coincide) está en la pestaña Antecedentes.",
    ajustes: {
      croma_pausado: {
        etiqueta: "Pausar Croma",
        ayuda: "Sí: no se consulta nada en Croma (por ejemplo, si está caído). El proceso sigue como si las verificaciones no fueran obligatorias, el asistente pide la licencia y todo queda para revisar a mano («Lo revisé a mano» en la ficha); nadie se cita solo. Al volver a «no», la revisión automática retoma lo pendiente.",
      },
      rnmc_respaldo_portal: {
        etiqueta: "Si Croma no responde el RNMC, consultarlo en el portal de la Policía",
        ayuda: "Sí: si Croma falla (caído, demorado más de un minuto o sin créditos) o está en pausa, Gestivo consulta enseguida el RNMC en la página de la Policía (tarda cerca de un minuto) y sigue solo; en pausa, nadie se cita solo. La conducta de cada medida (artículo, relato de los hechos) se trae de Croma por el número de expediente y, si Croma no responde, del portal. Si la Policía cambia su página, esto deja de funcionar y queda «Lo revisé a mano».",
      },
      runt_obligatorio: {
        etiqueta: "RUNT obligatorio",
        ayuda: "Para pasar a antecedentes. No: si Croma no responde el RUNT, el asistente pide la categoría y una foto de la licencia, y vale la que dice el aspirante (con la observación). Sí: hace falta el RUNT o que una persona verifique la licencia a mano.",
      },
      simit_obligatorio: { etiqueta: "SIMIT obligatorio", ayuda: "Para pasar a antecedentes." },
      fuente_reintento1_minutos: {
        etiqueta: "Procuraduría o Contraloría no responde: primer reintento",
        ayuda: "Minutos desde que falló. Cada consulta fallida gasta tiempo y puede gastar créditos; por eso las siguientes van más espaciadas.",
      },
      fuente_reintento2_minutos: { etiqueta: "Segundo reintento", ayuda: "Minutos desde el primero." },
      fuente_reintento3_minutos: { etiqueta: "Tercer reintento", ayuda: "Minutos desde el segundo. Si también falla, llega el aviso para revisarla a mano." },
      fuente_reintento_despues_horas: { etiqueta: "Después, volver a intentar cada" },
      // croma_cache_dias se quitó el 30-nov-2026 (sin caché de Croma; migración 20261130144452).
    },
  },
  {
    id: "citacion",
    titulo: "Citación y prueba de manejo",
    detalle: "Cuándo y cómo se cita a la prueba de manejo, y qué pasa si no llega.",
    ajustes: {
      cita_automatica: { etiqueta: "Citar automáticamente", ayuda: "Al quedar «Listo para citar», Gestivo le propone la cita. No: la cita una persona." },
      citar_exige_antecedentes: { etiqueta: "Exigir antecedentes resueltos para citar" },
      cita_hora_semana: { etiqueta: "Hora de la cita, lunes a viernes" },
      cita_hora_sabado: { etiqueta: "Hora de la cita, sábados" },
      cita_limite_mismo_dia: { etiqueta: "Ofrecer cita el mismo día hasta", ayuda: "Hora límite para ofrecer la cita ese mismo día." },
      recordatorio_vispera: {
        etiqueta: "Recordar la prueba la tarde anterior",
        ayuda: "No sale si la cita se guardó hace menos de 6 horas o pidió otra fecha.",
      },
      recordatorio_vispera_hora: { etiqueta: "Hora del recordatorio de la tarde anterior", ayuda: "Desde esta hora, el día anterior a la prueba. Debe estar dentro del horario de los mensajes de WhatsApp." },
      recordatorio_cita_hora: { etiqueta: "Recordatorio el día de la cita" },
      cambio_mismo_dia_minutos: {
        etiqueta: "El profesor cambia las citas de hoy hasta",
        ayuda: "Minutos antes de la primera cita (y de la hora nueva). Hoy solo por un imprevisto, con la explicación escrita, para alcanzar a avisar a los aspirantes. Gestión Humana, desde la Agenda, puede siempre.",
        sufijo: "min antes",
      },
      alerta_no_confirmo_hora: { etiqueta: "Alerta para llamar si no confirmó" },
      tolerancia_inasistencia_minutos: { etiqueta: "Tolerancia antes de marcar «No asistió»" },
      aviso_inasistencia_minutos: {
        etiqueta: "Escribirle a quien no asistió",
        ayuda: "Minutos después de la hora de la cita. El mismo día le llega solo el mensaje para reprogramar. Ese tiempo es para que el profesor registre la prueba de quien sí llegó y quedó «No asistió» (suele hacerlo entre 3 y 4 horas después). Para revisarlo antes de enviar, cambie el modo del mensaje «Inasistencia».",
        sufijo: "min después",
      },
      otra_fecha_activa: {
        etiqueta: "Ofrecer otra fecha a quien no asistió o pidió cambio",
        ayuda: "Sí: desde el día siguiente Gestivo le propone una fecha concreta y, si dice que sí, la cita queda movida. No se le escribe a quien dijo que no sigue ni si el chat lo lleva una persona.",
      },
      otra_fecha_hora: { etiqueta: "Hora para ofrecer otra fecha", ayuda: "Desde esta hora, a partir del día siguiente, dentro del horario de los mensajes de WhatsApp." },
      otra_fecha_intentos: { etiqueta: "Veces que se le ofrece otra fecha", ayuda: "Después pasa a «Por llamar»; el proceso no se cierra solo.", sufijo: "veces" },
      otra_fecha_horas: { etiqueta: "Entre una oferta de fecha y la siguiente" },
      lejos_espera_llegada: {
        etiqueta: "A quien vive lejos, preguntarle qué día llega antes de citarlo",
        ayuda: "Sí: si se va a trasladar y no ha dicho cuándo, Gestivo le pregunta el día y la cita se propone desde esa fecha. No: se le propone la cita como a los demás, con unos días para llegar.",
      },
      lejos_preguntar_dias: { etiqueta: "Volver a preguntarle qué día llega cada" },
      lejos_preguntar_veces: { etiqueta: "Veces que se le pregunta qué día llega", ayuda: "Después pasa a «Por llamar»; el proceso no se cierra solo.", sufijo: "veces" },
      reprogramaciones_max: { etiqueta: "Reprogramaciones permitidas", ayuda: "Después, el proceso se cierra por desistimiento.", sufijo: "veces" },
      volver_a_contactar_hora: {
        etiqueta: "Hora para volver a contactar",
        ayuda: "El día elegido en «Volver a contactar el…» (en la ficha), Gestivo le escribe desde esta hora, dentro del horario de los mensajes de WhatsApp.",
      },
      por_llamar_horas: { etiqueta: "Pasar a «Por llamar» a quien espera a una persona, después de", ayuda: "Horas desde su último mensaje sin que nadie del equipo le conteste en el chat." },
      direccion_sede: { etiqueta: "Dirección de la sede", ayuda: "Va en la citación como {direccion}." },
      contacto_cita: {
        etiqueta: "Persona por la que pregunta",
        ayuda: "Va en la citación como «Pregunta por: …» ({contacto}). Vacío: la línea no sale, pero la plantilla de Meta no se puede enviar sin él.",
      },
    },
  },
  {
    id: "despues",
    titulo: "Escuela, exámenes y contratación",
    detalle: "Lo que sigue a la prueba de manejo, y el cierre.",
    ajustes: {
      causas_cierre_propias: {
        etiqueta: "Otras causas de cierre",
        ayuda: "Se suman a las que ya trae Gestivo al cerrar un proceso (tablero, ficha e «Inscribir a mano»). Separadas por comas o una por línea.",
      },
      recordatorio_escuela_hora: { etiqueta: "Recordatorio diario de escuela" },
      laboratorio_hora: { etiqueta: "Hora en el laboratorio" },
      recordatorio_examen_f2_activo: {
        etiqueta: "Recordar la fase 2 de exámenes la víspera",
        ayuda: "La tarde anterior a la cita le llega «Le recordamos que mañana… en completo ayuno». No se envía si la citación salió hace menos de 6 horas.",
      },
      recordatorio_examen_f2_hora: { etiqueta: "Hora del recordatorio de la fase 2", ayuda: "Desde esta hora, el día anterior a la cita, dentro del horario de los mensajes de WhatsApp." },
      laboratorio_nombre: { etiqueta: "Laboratorio (respaldo)", ayuda: "Solo se usa si no hay laboratorios configurados en la pestaña Laboratorios. Va en los mensajes de exámenes como {laboratorio}." },
      orden_laboratorio_automatica: {
        etiqueta: "Enviar la orden al laboratorio automáticamente",
        ayuda: "Sí: al laboratorio por WhatsApp le llega apenas se cita al aspirante; al de correo, un correo al día con todos los citados del siguiente día hábil, a la hora de abajo. No: se envía a mano con «Enviar» en la pestaña Laboratorios.",
      },
      orden_laboratorio_hora: { etiqueta: "Hora del correo diario con las órdenes", ayuda: "Solo para los laboratorios por correo, con el envío automático." },
      cargo_documentos: {
        etiqueta: "Cargo en la carta y la orden",
        ayuda: "Va como {cargo} en la carta del banco y en la orden de exámenes, en mayúsculas. Vacío: «CONDUCTOR - COBRADOR».",
      },
      reconocimiento_hora: {
        etiqueta: "Hora del reconocimiento de ruta",
        ayuda: "A esta hora se cita cada salida, el siguiente día hábil en que el profesor puede. El recordatorio sale a la hora del recordatorio de las citas, si es antes.",
      },
      rutas_minimas: {
        etiqueta: "Rutas del reconocimiento de ruta",
        ayuda: "Cuántas debe aprender, entre ellas todas las obligatorias de la lista de abajo. Si hay más obligatorias que este número, se exigen todas.",
        sufijo: "rutas",
      },
      correo_psico_activo: {
        etiqueta: "Pedir el correo para la prueba psicotécnica",
        ayuda: "Al entrar a exámenes · fase 1 se le pide por WhatsApp, se le pregunta si está bien escrito y le llega un correo con un enlace para confirmarlo. Con el correo confirmado sale en Candidatos › «Psicotécnica: por inscribir».",
      },
      correo_psico_horas: { etiqueta: "Recordar el correo cada", ayuda: "Horas sin escribirlo o sin confirmarlo antes de cada recordatorio (dentro del horario de los recordatorios de WhatsApp)." },
      correo_psico_recordatorios: { etiqueta: "Recordatorios del correo", ayuda: "Después, el chat queda para una persona.", sufijo: "veces" },
      certificado_banco_activo: {
        etiqueta: "Recordar el certificado bancario",
        ayuda: "Después de la pregunta del banco en la fase 1, si no envía el certificado de su cuenta del Banco de Bogotá se le recuerda por WhatsApp. Se detiene cuando lo envía o el ítem de la carpeta deja de estar pendiente.",
      },
      certificado_banco_horas: { etiqueta: "Recordar el certificado cada", ayuda: "Horas sin enviarlo antes de cada recordatorio (dentro del horario de los recordatorios de WhatsApp)." },
      certificado_banco_espera_apertura_horas: { etiqueta: "Si no tenía cuenta, el primero a las", ayuda: "Tiempo para abrir la cuenta con la carta antes del primer recordatorio." },
      certificado_banco_recordatorios: { etiqueta: "Recordatorios del certificado", ayuda: "Después, el chat queda para una persona.", sufijo: "veces" },
      documentos_pendientes_dias: { etiqueta: "Recordatorio de documentos pendientes", ayuda: "Días para recordarle lo que falta en la carpeta." },
      carpeta_items: {
        etiqueta: "Documentos de la carpeta",
        ayuda: "Lo que debe estar validado para contratar, separado por comas. Es una lista de prueba: falta la de Gestión Humana.",
      },
      contratar_exige_condiciones: {
        etiqueta: "Exigir las condiciones para contratar",
        ayuda: "Exámenes de las dos fases aptos, rutas aprendidas, carpeta completa, visto bueno de la directora y lo que abajo esté en «Exigir». No: se puede contratar sin revisarlas.",
      },
      contratar_psicotecnica: {
        etiqueta: "Prueba psicotécnica para contratar",
        ayuda: "Exigir: sin el resultado apto no se puede contratar ni queda «Listo para contratar». Opcional: se puede registrar en «Día de contratación», pero no frena. No pedir: no aparece en la ficha ni en «Inscribir a mano».",
      },
      contratar_entrevista: {
        etiqueta: "Entrevista para contratar",
        ayuda: "Exigir: debe estar registrada en «Día de contratación». Opcional: se puede registrar, pero no frena. No pedir: no aparece.",
      },
      contratar_induccion: {
        etiqueta: "Inducción para contratar",
        ayuda: "Exigir: debe estar registrada en «Día de contratación». Opcional: se puede registrar, pero no frena. No pedir: no aparece.",
      },
    },
  },
  {
    id: "lectura",
    titulo: "Lectura de documentos y audios",
    detalle:
      "Lo que se lee queda como propuesta en la ficha («Documentos leídos»): solo llena datos vacíos y nada pone un requisito en rojo sin que una persona lo confirme.",
    ajustes: {
      lectura_activa: {
        etiqueta: "Leer los documentos con IA",
        ayuda: "Cédula, licencia, hoja de vida y carta laboral, en foto, PDF o Word, con la IA de «Documentos» de la pestaña IA. No: solo se lee la cédula, como antes.",
      },
      validar_cartas_auto: {
        etiqueta: "Validar sola la carta laboral que coincide",
        ayuda: "Si la carta es del aspirante, de una empresa de su hoja de vida, con las mismas fechas (±2 meses) y cargo de conducción, el empleo queda verificado sin esperar a que alguien la acepte. Lo que no coincide sigue esperando a una persona.",
      },
      validar_documentos_auto: {
        etiqueta: "Validar solos los documentos de la carpeta que coinciden",
        ayuda: "Sí: quedan «validados» en la carpeta, con el motivo, la hoja de vida con la cédula o el nombre del aspirante, la cédula con el número del proceso, la licencia a su nombre y ya verificada (RUNT o a mano), el certificado del Banco de Bogotá vigente a su nombre y la carta laboral que se validó sola. Lo que tenga dudas y las referencias los valida una persona. No: todo lo valida una persona.",
      },
      transcribir_audios: {
        etiqueta: "Transcribir los audios",
        ayuda: "Con la IA de «Voz» de la pestaña IA. El asistente entiende lo que dijo y deja de pedir que lo escriba.",
      },
    },
  },
  {
    id: "costo",
    titulo: "Costo del asistente",
    detalle: "Al llegar al 80 % del tope se avisa aquí; al 100 % se detienen los envíos y las consultas automáticas. Lo que hace una persona a mano sigue.",
    ajustes: {
      tope_mensual_cop: { etiqueta: "Tope mensual" },
      trm_automatica: {
        etiqueta: "Actualizar la TRM cada día con la oficial",
        ayuda: "Sí: cada mañana, antes del reporte diario, se guarda la TRM oficial de la Superintendencia Financiera (datos.gov.co), y cada gasto de la IA se pasa a pesos con la TRM del día en que ocurrió (también lo de días anteriores). No: todo se pasa con la que se escriba abajo.",
      },
      trm: {
        etiqueta: "Pesos por dólar",
        ayuda: "Con la TRM automática es la de hoy: se cambia sola cada mañana (en el historial figura la Superfinanciera) y se usa solo para un día que no tenga la suya. Sin ella, se usa esta para todo.",
        sufijo: "COP",
      },
      // croma_costo_consulta se quitó el 10-dic-2026: se calcula del plan (Proveedores: saldo y avisos).
    },
  },
  {
    id: "proveedores",
    titulo: "Proveedores: saldo y avisos",
    detalle:
      "Claude (la IA del asistente y los documentos), Croma (las consultas) y OpenRouter (las notas de voz). Cuando a uno le queda menos del porcentaje, se avisa en la barra de estado y por correo a los destinatarios de la alerta de servicios, y se recuerda cada 24 horas hasta que se recargue.",
    ajustes: {
      croma_plan_usd: {
        etiqueta: "Cuánto se paga a Croma al mes",
        ayuda: "Con los créditos del plan, que Croma informa en cada respuesta (cada consulta gasta 10), Gestivo calcula cuánto vale una consulta y la usa en el costo del asistente y en Indicadores, pasada a pesos con la TRM del día. Si se cambia de plan, cambie solo este valor.",
        sufijo: "US$ al mes",
      },
      croma_creditos_aviso_pct: {
        etiqueta: "Avisar cuando a Croma le quede menos de",
        ayuda: "De los créditos del mes. Sin créditos, el RNMC pasa al portal de la Policía y lo demás queda para revisar a mano.",
        sufijo: "%",
      },
      claude_saldo_usd: {
        etiqueta: "Saldo de Claude",
        ayuda: "Claude no deja leer el saldo con la clave de la API: escriba el que muestra su consola (platform.claude.com › Billing) cada vez que recargue. Gestivo le descuenta lo que la IA registra con Claude desde ese momento (el asistente y los documentos de Selección). En 0 no se mide ni se avisa.",
        sufijo: "US$",
      },
      claude_aviso_pct: {
        etiqueta: "Avisar cuando a Claude le quede menos de",
        ayuda: "Del saldo escrito arriba. Sin saldo, el asistente de Selección deja de responder.",
        sufijo: "%",
      },
      openrouter_aviso_pct: {
        etiqueta: "Avisar cuando a OpenRouter le quede menos de",
        ayuda: "De la última recarga. El saldo se lee de OpenRouter y la recarga se nota sola: no hay que escribir nada. Sin saldo, las notas de voz dejan de transcribirse.",
        sufijo: "%",
      },
    },
  },
  {
    id: "alertas",
    titulo: "Alertas del reporte diario",
    detalle:
      "Si un indicador cruza su umbral, sale como alerta arriba del reporte diario (y el asunto lo dice) y en Candidatos › Indicadores, con una sugerencia para los anuncios, las promociones o el proceso. 0 apaga una alerta de mínimo; 100 %, una de máximo. Los porcentajes solo se calculan con suficientes casos (10 o más).",
    ajustes: Object.fromEntries(
      DEFINICIONES_ALERTAS.map((d) => [
        d.ajuste,
        {
          etiqueta: `${d.etiqueta}: ${d.tipo === "min" ? "alertar si es menor que" : "alertar si es mayor que"}`,
          ayuda: d.accion,
          sufijo: d.unidad === "porcentaje" ? "%" : undefined,
        },
      ])
    ),
  },
  {
    id: "psicotecnica",
    titulo: "Prueba psicotécnica (PsicoAlianza)",
    detalle: "Para Candidatos › Psicotécnica. Si el informe no trae el concepto escrito (Ethikos lo trae como imagen), sale del porcentaje con estos cortes; una persona lo confirma.",
    ajustes: {
      psico_corte_no_recomendado: { etiqueta: "No recomendado hasta", ayuda: "Un porcentaje igual o menor es «no recomendado» (no apto).", sufijo: "%" },
      psico_corte_con_sugerencias: { etiqueta: "Recomendado con sugerencias hasta", ayuda: "Entre el corte anterior y este, «recomendado con sugerencias» (apto con observaciones); por encima, «recomendado».", sufijo: "%" },
      psico_dias_para_presentar: { etiqueta: "Días para presentarla", ayuda: "Después de inscrito, si pasan más días sin resultado sale en rojo en «Esperando resultado»." },
    },
  },
  {
    id: "pruebas",
    titulo: "Entorno de pruebas",
    detalle: "Solo cuenta en el entorno de pruebas (copia de producción), donde el WhatsApp no sale a sus destinatarios reales. En producción no hace nada.",
    ajustes: {
      // correos_prueba_desarrollo se quitó el 30-nov-2026 (migración 20261130145032): el correo sale a todos en desarrollo.
      whatsapp_prueba_desarrollo: {
        etiqueta: "Números de WhatsApp de prueba que sí reciben",
        ayuda: "Separados por comas. Lo que va a estos números sale de verdad (por ejemplo, un laboratorio al que se le puso un número de prueba). Lo que respondan desde allí llega a producción, no aquí: la respuesta del laboratorio se escribe en el chat de prueba.",
      },
    },
  },
  {
    id: "politica",
    titulo: "Política de tratamiento de datos",
    detalle: "Completan la página pública /politica-de-datos y el enlace de la autorización. Lo que quede vacío se omite.",
    ajustes: {
      enlace_politica: { etiqueta: "Enlace a la política", ayuda: "Va en la autorización como {enlace_politica}. Sin enlace, la autorización se pide sin él." },
      empresa_razon_social: { etiqueta: "Razón social" },
      empresa_nit: { etiqueta: "NIT" },
      empresa_domicilio: { etiqueta: "Domicilio principal" },
      empresa_correo_datos: { etiqueta: "Correo para consultas y reclamos" },
      empresa_telefono_datos: { etiqueta: "Teléfono para consultas y reclamos" },
      politica_vigencia: { etiqueta: "Fecha de vigencia" },
    },
  },
];

const SUFIJO_UNIDAD: Record<string, string> = { horas: "horas", dias: "días", minutos: "min", porcentaje: "%" };

export interface FilaPresentada {
  ajuste: AjusteSeleccion;
  etiqueta: string;
  ayuda?: string;
  sufijo?: string;
}

export interface SeccionPresentada {
  id: string;
  titulo: string;
  detalle: string;
  filas: FilaPresentada[];
}

/**
 * Ajustes que se manejan en otra pantalla (no van en «Otros ajustes»). Los
 * modelos de lectura y transcripción pasaron a la pestaña IA de Selección (21-nov-2026)
 * y sus ajustes quedan sin uso.
 */
export const EN_OTRA_PANTALLA = new Set([
  // 27-nov-2026: a quién llega cada aviso se configura en Selección › Notificaciones.
  ...AJUSTES_DE_NOTIFICACIONES,
  "carta_banco_ruta", "carta_firmante", "carta_firmante_cargo", "laboratorio_reparto", "laboratorio_fecha_profesor", "lectura_modelo", "transcripcion_modelo",
  // 5-dic-2026: el sí/no de la psicotécnica pasó a tres opciones (contratar_psicotecnica); queda de respaldo.
  "contratar_exige_psicotecnica",
  // 10-dic-2026: las fuentes de Croma apagadas mientras fallan se manejan desde la barra de estado.
  "croma_fuentes_apagadas",
  // Lista de una sola vez que consume el cron (recuperar-chats.ts).
  "chats_por_retomar",
  // 25-nov-2026: las reglas de antecedentes tienen su pestaña (Selección › Antecedentes).
  ...SOLO_EN_ANTECEDENTES,
]);

/** Ajustes agrupados por sección, en el orden de la pantalla; los desconocidos van a «Otros ajustes». */
export function agruparAjustes(ajustes: AjusteSeleccion[]): SeccionPresentada[] {
  const porClave = new Map(ajustes.map((a) => [a.clave, a]));
  // La plantilla de la carta del banco se sube en la pestaña Laboratorios.
  const usadas = new Set<string>(EN_OTRA_PANTALLA);
  const secciones: SeccionPresentada[] = SECCIONES_AJUSTES.map((s) => ({
    id: s.id,
    titulo: s.titulo,
    detalle: s.detalle,
    filas: Object.entries(s.ajustes).flatMap(([clave, p]) => {
      const a = porClave.get(clave);
      if (!a) return [];
      usadas.add(clave);
      return [{ ajuste: a, etiqueta: p.etiqueta, ayuda: p.ayuda, sufijo: p.sufijo ?? SUFIJO_UNIDAD[a.unidad] }];
    }),
  }));
  const otros = ajustes
    .filter((a) => !usadas.has(a.clave))
    .sort((x, y) => x.orden - y.orden)
    .map((a) => ({ ajuste: a, etiqueta: a.nombre, sufijo: SUFIJO_UNIDAD[a.unidad] }));
  if (otros.length) secciones.push({ id: "otros", titulo: "Otros ajustes", detalle: "Ajustes nuevos que todavía no tienen sección.", filas: otros });
  return secciones.filter((s) => s.filas.length > 0);
}
