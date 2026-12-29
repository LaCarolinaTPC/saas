import { test } from "node:test";
import assert from "node:assert/strict";
import {
  citaDeLaPrueba,
  tocaRecordatorioExamenF2,
  tocaRecordatorioVispera,
  AJUSTES_AGENDA_POR_DEFECTO as A,
  accionAgenda,
  cuandoEs,
  fechaDeLlegada,
  llegadaConFecha,
  llegadaLejos,
  pasoLlegada,
  respondeLlegada,
  ajustesAgenda,
  citasAfectadas,
  fechaEnTexto,
  horaAvisoInasistencia,
  horaDelDia,
  horaEnTexto,
  interpretarRespuestaCita,
  leerRespuestaCita,
  proximaCita,
  proximaFechaReconocimiento,
  reprogramacionesDe,
  rutasAprendidas,
  siguienteDiaHabil,
  superaReprogramaciones,
  tocaAvisoInasistencia,
  type Cita,
} from "./agenda";

/** Instante de Bogotá (UTC-5) a partir de fecha y hora locales. */
const bogota = (fecha: string, hora: string) => new Date(`${fecha}T${hora}:00-05:00`);

const cita = (extra: Partial<Cita> = {}): Cita => ({
  id: "c1",
  proceso_id: "p1",
  tipo: "prueba_manejo",
  fecha: "2026-11-19",
  hora: "13:00:00",
  estado: "programada",
  reprogramada_por: null,
  confirmada_at: null,
  llego_at: null,
  recordatorio_at: null,
  alerta_at: null,
  inasistencia_at: null,
  creada_por: null,
  created_at: "2026-11-18T15:00:00Z",
  ...extra,
});

test("aviso a quien no asistió: el mismo día, horas después de la cita y una sola vez", () => {
  const dia = "2026-11-19";
  const falto = (extra: Partial<Cita> = {}) => cita({ estado: "no_asistio", inasistencia_at: "x", aviso_inasistencia_at: null, ...extra });
  // Por defecto, 5 horas (28-dic-2026): 1:00 p. m. → 6:00 p. m.; el sábado, 8:00 a. m. → 1:00 p. m.
  assert.equal(horaAvisoInasistencia("13:00:00", A), "18:00");
  assert.equal(horaAvisoInasistencia("08:00", A), "13:00");
  // Con 180 minutos de espera: sale a las 4:00.
  const tresHoras = { ...A, avisoInasistenciaMinutos: 180 };
  assert.equal(horaAvisoInasistencia("13:00:00", tresHoras), "16:00");
  assert.equal(tocaAvisoInasistencia(falto(), bogota(dia, "13:45"), tresHoras), false);
  assert.equal(tocaAvisoInasistencia(falto(), bogota(dia, "15:59"), tresHoras), false);
  assert.equal(tocaAvisoInasistencia(falto(), bogota(dia, "16:00"), tresHoras), true);
  // Sábado a las 8:00 a. m.
  assert.equal(horaAvisoInasistencia("08:00", tresHoras), "11:00");
  // Corregida (sí llegó), ya avisada, o de otro día: nada.
  assert.equal(tocaAvisoInasistencia(falto({ estado: "asistio" }), bogota(dia, "16:00"), tresHoras), false);
  assert.equal(tocaAvisoInasistencia(falto({ aviso_inasistencia_at: "x" }), bogota(dia, "16:00"), tresHoras), false);
  assert.equal(tocaAvisoInasistencia(falto(), bogota("2026-11-20", "16:00"), tresHoras), false);
  // La marcó una persona antes de la hora: se espera igual.
  assert.equal(tocaAvisoInasistencia(falto(), bogota(dia, "10:51"), tresHoras), false);
  // Cita tarde: sale antes de que termine el horario de los mensajes, nunca antes de la tolerancia.
  assert.equal(horaAvisoInasistencia("17:30", tresHoras, "20:00"), "19:30");
  assert.equal(horaAvisoInasistencia("19:15", tresHoras, "20:00"), "19:45");
  // El examen del laboratorio no lleva este aviso.
  assert.equal(tocaAvisoInasistencia(falto({ tipo: "examen_f1" }), bogota(dia, "18:00"), tresHoras), false);
});

test("próxima cita: hoy antes del mediodía; si no, el siguiente día hábil; el sábado, en la mañana", () => {
  // Jueves 19 a las 10:00 a. m.: hoy a la 1:00 p. m.
  assert.deepEqual(proximaCita(bogota("2026-11-19", "10:00"), A), { fecha: "2026-11-19", hora: "13:00" });
  // Jueves después del mediodía: viernes.
  assert.deepEqual(proximaCita(bogota("2026-11-19", "12:30"), A), { fecha: "2026-11-20", hora: "13:00" });
  // Viernes en la tarde: sábado a las 8:00 a. m.
  assert.deepEqual(proximaCita(bogota("2026-11-20", "15:00"), A), { fecha: "2026-11-21", hora: "08:00" });
  // Sábado a las 9:00 (ya pasó la hora del sábado): lunes; el domingo no cuenta.
  assert.deepEqual(proximaCita(bogota("2026-11-21", "09:00"), A), { fecha: "2026-11-23", hora: "13:00" });
  // Viernes 13 en la tarde: sábado 14; desde el sábado 14 en la tarde, salta el domingo y el lunes 16 festivo.
  assert.deepEqual(proximaCita(bogota("2026-11-14", "15:00"), A), { fecha: "2026-11-17", hora: "13:00" });
  // «Desde mañana» (para reprogramar): nunca el mismo día.
  assert.deepEqual(proximaCita(bogota("2026-11-19", "08:00"), A, [], true), { fecha: "2026-11-20", hora: "13:00" });
});

test("el profesor no puede o puede a otra hora: la cita salta ese día o toma esa hora", () => {
  const enfermo = [{ fecha: "2026-11-20", disponible: false, hora: null }];
  assert.equal(horaDelDia("2026-11-20", A, enfermo), null);
  assert.deepEqual(proximaCita(bogota("2026-11-19", "15:00"), A, enfermo), { fecha: "2026-11-21", hora: "08:00" });
  // Hoy no puede: aunque sea temprano, va al siguiente día.
  assert.deepEqual(proximaCita(bogota("2026-11-20", "08:00"), A, enfermo), { fecha: "2026-11-21", hora: "08:00" });
  // Puede a las 3:00 p. m.
  const tarde = [{ fecha: "2026-11-20", disponible: true, hora: "15:00:00" }];
  assert.equal(horaDelDia("2026-11-20", A, tarde), "15:00");
  assert.deepEqual(proximaCita(bogota("2026-11-19", "15:00"), A, tarde), { fecha: "2026-11-20", hora: "15:00" });
  // Domingo y festivo nunca tienen prueba.
  assert.equal(horaDelDia("2026-11-22", A), null);
  assert.equal(horaDelDia("2026-11-16", A), null);
  assert.equal(siguienteDiaHabil("2026-11-21"), "2026-11-23");
});

test("fecha y hora en palabras para los mensajes", () => {
  assert.equal(fechaEnTexto("2026-11-19"), "jueves 19 de noviembre");
  assert.equal(fechaEnTexto("2026-11-22"), "domingo 22 de noviembre");
  assert.equal(horaEnTexto("13:00:00"), "1:00 p. m.");
  assert.equal(horaEnTexto("08:00"), "8:00 a. m.");
  assert.equal(horaEnTexto("12:30"), "12:30 p. m.");
  assert.equal(horaEnTexto("00:15"), "12:15 a. m.");
});

test("acciones del día: recordatorio, alerta si no confirma y no asistió con tolerancia", () => {
  const dia = "2026-11-19";
  assert.equal(accionAgenda(cita(), bogota(dia, "07:30"), A), null);
  assert.equal(accionAgenda(cita(), bogota(dia, "08:05"), A), "recordatorio");
  assert.equal(accionAgenda(cita({ recordatorio_at: "x" }), bogota(dia, "08:20"), A), null);
  // 11:00 sin confirmar: llamar (antes que el recordatorio si los dos faltan).
  assert.equal(accionAgenda(cita({ recordatorio_at: "x" }), bogota(dia, "11:05"), A), "alerta_no_confirmo");
  assert.equal(accionAgenda(cita({ recordatorio_at: "x", estado: "confirmada" }), bogota(dia, "11:05"), A), null);
  assert.equal(accionAgenda(cita({ recordatorio_at: "x", alerta_at: "x" }), bogota(dia, "11:20"), A), null);
  // A la 1:15 todavía se le espera; a la 1:30 (30 min de tolerancia), no asistió.
  assert.equal(accionAgenda(cita({ recordatorio_at: "x", alerta_at: "x" }), bogota(dia, "13:15"), A), null);
  assert.equal(accionAgenda(cita({ recordatorio_at: "x", alerta_at: "x" }), bogota(dia, "13:30"), A), "inasistencia");
  assert.equal(accionAgenda(cita({ estado: "confirmada" }), bogota(dia, "13:45"), A), "inasistencia");
  // Con la llegada registrada, o ya marcada, nada.
  assert.equal(accionAgenda(cita({ estado: "asistio", llego_at: "x" }), bogota(dia, "13:45"), A), null);
  assert.equal(accionAgenda(cita({ estado: "no_asistio", inasistencia_at: "x" }), bogota(dia, "14:00"), A), null);
  // Otro día u otro tipo de cita: nada.
  assert.equal(accionAgenda(cita({ fecha: "2026-11-20" }), bogota(dia, "13:45"), A), null);
  assert.equal(accionAgenda(cita({ tipo: "examen_f1" }), bogota(dia, "13:45"), A), null);
});

test("respuesta del aspirante a la cita (los botones llegan como texto)", () => {
  assert.equal(interpretarRespuestaCita("Sí, voy"), "confirma");
  assert.equal(interpretarRespuestaCita("si señora"), "confirma");
  assert.equal(interpretarRespuestaCita("Ahí estaré"), "confirma");
  assert.equal(interpretarRespuestaCita("ok"), "confirma");
  assert.equal(interpretarRespuestaCita("Necesito otra fecha"), "pide_otra_fecha");
  assert.equal(interpretarRespuestaCita("Sí, reprogramar"), "pide_otra_fecha");
  assert.equal(interpretarRespuestaCita("no puedo ir mañana"), "pide_otra_fecha");
  assert.equal(interpretarRespuestaCita("Ya no me interesa"), "no_interesa");
  // Preguntas o mensajes largos no se interpretan: los atiende el asistente.
  assert.equal(interpretarRespuestaCita("¿a qué hora es?"), null);
  assert.equal(interpretarRespuestaCita("si pero quería saber si puedo llevar la hoja de vida en una usb porque no tengo impresora"), null);
  assert.equal(interpretarRespuestaCita(""), null);
});

// Caso real del 11-dic-2026 (soporte): textos como salieron, sin datos de la persona.
const SAB = "2026-12-12";
const LUN = "2026-12-14";
const PREGUNTA_SAB = "Hola. Pasaste la primera revisión de tu proceso como conductor 🙌\nEl siguiente paso es la prueba de manejo en La Carolina.\n📍 *Lugar:* Carrera 14 #54-110, Soledad\n¿Puedes venir el *sábado 12 de diciembre a las 8:00 a. m.*? Respóndenos por aquí, por favor. Recuerda que tu traslado corre completamente por tu cuenta.";
const INSISTE_SAB = "El traslado es decisión tuya y corre completamente por tu cuenta.\n\n¿Podrías venir ese sábado 12 de diciembre a las 8:00 a. m. con tus propios medios?";
const OFRECE_LUN = "Entiendo. Te ofrecemos otra opción: el lunes 14 de diciembre a la 1:00 p. m. en La Carolina, Carrera 14 #54-110, Soledad.\n\n¿Podrías venir ese día?";
const CITACION_LUN = "Hola. Te esperamos el *lunes 14 de diciembre a la 1:00 p. m.* en La Carolina para la prueba de manejo.\n👤 *Pregunta por:* Yisseth\n¿Nos confirmas que vienes?";
const PERSONA = "Entiendo. Como ese día no te sirve, una persona de Gestión Humana te escribirá para acordar la cita.";
const RECORDATORIO = "Buenos días. *Te esperamos hoy a las 8:00 a. m. en La Carolina* para tu prueba de manejo 🚌\n¡No faltes a tu cita! Confirma tu asistencia respondiendo *CONFIRMO* por este chat.";
const leer = (texto: string, anterior: string | null, fecha = SAB, estado: Parameters<typeof leerRespuestaCita>[1]["estado"] = "propuesta") => {
  const r = leerRespuestaCita(texto, { fecha, anterior, estado });
  return r.enDuda ? "en_duda" : r.respuesta;
};

test("el «sí» solo vale para la fecha del último mensaje (caso del 11-dic-2026)", () => {
  assert.equal(leer("No es muy pronto para el día jueves", PREGUNTA_SAB), "pide_otra_fecha");
  assert.equal(leer("No", INSISTE_SAB), "pide_otra_fecha");
  assert.equal(leer("Si", OFRECE_LUN), "en_duda"); // antes: salía la citación del sábado
  assert.equal(leer("Yo le estaré avisando", CITACION_LUN, LUN), null);
  assert.equal(leer("No me sirve", CITACION_LUN, LUN), "pide_otra_fecha");
  assert.equal(leer("Ok", PERSONA), "en_duda"); // antes: la cita del sábado quedaba confirmada
  assert.equal(leer("Ok", PERSONA, SAB, "programada"), "en_duda");
});

test("«mañana nos vemos» confirma la cita de mañana (caso del 15-dic-2026)", () => {
  const MIE = "2026-12-16";
  const CITACION = "Te esperamos el *miércoles 16 de diciembre a la 1:00 p. m.* en La Carolina para la prueba de manejo.";
  const SALUDO = "¡A ti! Que tengas un excelente día.";
  const l = (texto: string, anterior: string | null, hoy = "2026-12-15", estado: Parameters<typeof leerRespuestaCita>[1]["estado"] = "propuesta") => {
    const r = leerRespuestaCita(texto, { fecha: MIE, anterior, estado, hoy });
    return r.enDuda ? "en_duda" : r.respuesta;
  };
  // Contestó después de un saludo, que no nombra ningún día: él sí lo nombró.
  for (const t of ["Mañana nos vems", "Mañana nos vemos", "Listo, nos vemos mañana a la 1", "Nos vemos el miércoles", "Si Dios quiere mañana nos vemos"]) {
    assert.equal(l(t, CITACION), "confirma", t);
    assert.equal(l(t, SALUDO), "confirma", t);
  }
  assert.equal(l("Allá nos vemos", CITACION), "confirma");
  assert.equal(l("Nos vemos", SALUDO), "en_duda"); // puede ser solo una despedida
  assert.equal(l("Mañana nos vemos", SALUDO, "2026-12-13"), "en_duda"); // mañana no es el día de la cita
  assert.equal(l("Listo, mañana", CITACION, "2026-12-13"), "en_duda");
  assert.equal(l("Si, en la mañana", CITACION, "2026-12-13"), "confirma"); // la hora, no el día
  assert.equal(l("Mañana nos vemos", PERSONA), "en_duda");
  for (const t of ["Nos vemos en enero", "Nos vemos el lunes", "Nos vemos luego", "No nos vemos mañana", "¿Mañana nos vemos a qué hora?", "Mañana le aviso"]) {
    assert.notEqual(l(t, CITACION), "confirma", t);
  }
});

test("quien se llama Julio, Abril, Mayo o Domingo también confirma (16-dic-2026)", () => {
  for (const n of ["Julio", "Abril", "Mayo", "Domingo"]) {
    assert.equal(leer("Si estare hay", PREGUNTA_SAB.replace("Hola.", `Hola, ${n}.`)), "confirma", n);
    assert.equal(leer("Si voy", CITACION_LUN.replace("Hola.", `¡Hola, ${n}!`), LUN), "confirma", n);
    // Si de verdad le ofrecimos otro día, sigue en duda.
    assert.equal(leer("Si", `${n}, ${OFRECE_LUN}`), "en_duda", n);
  }
  for (const otro of ["¿Te sirve en julio?", "¿Te sirve el 12 de julio?", "¿Puedes venir el domingo?", "¿Puedes venir este domingo?", "¿Te sirve domingo 13?"]) {
    assert.equal(leer("Si", `Hola, Julio. ${otro}`), "en_duda", otro);
  }
  assert.equal(leer("Si, en julio", PREGUNTA_SAB), "en_duda");
});

test("lo que confirma sigue confirmando", () => {
  for (const t of ["Sí, puedo", "Si", "ok", "Listo"]) assert.equal(leer(t, PREGUNTA_SAB), "confirma", t);
  assert.equal(leer("Sí, voy", CITACION_LUN, LUN), "confirma");
  assert.equal(leer("Si", INSISTE_SAB), "confirma");
  assert.equal(leer("si el lunes", CITACION_LUN, LUN), "confirma");
  assert.equal(leer("Sí", null), "confirma");
  // El recordatorio dice «hoy», sin fecha.
  assert.equal(leer("CONFIRMO", RECORDATORIO, SAB, "programada"), "confirma");
  assert.equal(leer("ok", RECORDATORIO, SAB, "programada"), "confirma");
  assert.equal(leer("Sí, voy", RECORDATORIO, SAB, "pide_otra_fecha"), "confirma");
  assert.equal(leer("Listo", "Te esperamos el sábado 12 de diciembre a las 8:00 a. m.", SAB, "programada"), "confirma");
});

test("lo que no es claro lo resuelve el asistente", () => {
  assert.equal(leer("Si pero el lunes", PREGUNTA_SAB), "en_duda");
  assert.equal(leer("Listo, en enero", PREGUNTA_SAB), "en_duda");
  assert.equal(leer("Si el 14", PREGUNTA_SAB), "en_duda");
  assert.equal(leer("Si", "¿Por qué no puedes ir el sábado 12 de diciembre?"), "en_duda");
  assert.equal(leer("Si", "No te preocupes. ¿Te sirve el lunes?"), "en_duda");
  assert.equal(leer("Listo, ahí estaré pendiente", PERSONA, SAB, "programada"), "en_duda");
  // Un «no» a otra pregunta no es rechazar la cita.
  assert.equal(leer("No", "Tu prueba es el sábado 12 de diciembre a las 8:00 a. m. ¿Tienes alguna otra duda?", SAB, "confirmada"), null);
  assert.equal(leer("No me sirve", OFRECE_LUN, SAB, "confirmada"), null);
  // Lo explícito vale siempre.
  assert.equal(leer("Necesito otra fecha", OFRECE_LUN), "pide_otra_fecha");
  assert.equal(leer("Ya no me interesa", PERSONA), "no_interesa");
});

test("reprogramaciones: solo cuentan las del aspirante", () => {
  const citas = [
    cita({ estado: "reprogramada", reprogramada_por: "aspirante" }),
    cita({ estado: "reprogramada", reprogramada_por: "empresa" }),
    cita({ estado: "reprogramada", reprogramada_por: null }),
    cita({ estado: "programada" }),
  ];
  assert.equal(reprogramacionesDe(citas), 2);
  assert.equal(superaReprogramaciones(citas, A), false);
  assert.equal(superaReprogramaciones([...citas, cita({ estado: "reprogramada", reprogramada_por: "aspirante" })], A), true);
});

test("citas afectadas cuando el profesor no puede o cambia la hora", () => {
  const citas = [
    cita({ id: "a", fecha: "2026-11-20" }),
    cita({ id: "b", fecha: "2026-11-20", estado: "confirmada" }),
    cita({ id: "c", fecha: "2026-11-20", estado: "asistio" }),
    cita({ id: "d", fecha: "2026-11-21" }),
    cita({ id: "e", fecha: "2026-11-20", tipo: "examen_f1" }),
  ];
  assert.deepEqual(citasAfectadas(citas, { fecha: "2026-11-20", disponible: false, hora: null }).map((c) => c.id), ["a", "b"]);
  // Puede a la misma hora: ninguna; a otra hora: las dos.
  assert.deepEqual(citasAfectadas(citas, { fecha: "2026-11-20", disponible: true, hora: "13:00" }), []);
  assert.deepEqual(citasAfectadas(citas, { fecha: "2026-11-20", disponible: true, hora: "15:00" }).map((c) => c.id), ["a", "b"]);
});

test("ajustes de la agenda: lo que falte o esté mal escrito queda con el valor por defecto; 0 es válido", () => {
  const a = ajustesAgenda([
    { clave: "cita_hora_semana", valor: "14:00" },
    { clave: "cita_hora_sabado", valor: "8 am" },
    { clave: "tolerancia_inasistencia_minutos", valor: 0 },
    { clave: "reprogramaciones_max", valor: "3" },
  ]);
  assert.equal(a.citaHoraSemana, "14:00");
  assert.equal(a.citaHoraSabado, "08:00");
  assert.equal(a.toleranciaInasistenciaMinutos, 0);
  assert.equal(a.reprogramacionesMax, 3);
  assert.equal(a.rutasMinimas, 2);
  assert.deepEqual(ajustesAgenda([]), A);
});

test("rutas aprendidas: cuenta la ruta con al menos una salida aprendida, sin repetir", () => {
  assert.deepEqual(
    rutasAprendidas([
      { ruta: "A1", resultado: "repetir" },
      { ruta: "A1", resultado: "aprendida" },
      { ruta: "A1", resultado: "aprendida" },
      { ruta: "B2", resultado: "repetir" },
    ]),
    ["A1"]
  );
});

test("reconocimiento de ruta: se recuerda, se alerta y se marca como la prueba de manejo", () => {
  const dia = "2026-11-19";
  const ruta = cita({ tipo: "reconocimiento", fecha: dia, hora: "09:00:00" });
  assert.equal(accionAgenda(ruta, bogota(dia, "08:05"), A), "recordatorio");
  // Ya pasó la hora: se le espera hasta la tolerancia y luego «no asistió».
  assert.equal(accionAgenda(ruta, bogota(dia, "09:10"), A), null);
  assert.equal(accionAgenda(ruta, bogota(dia, "09:31"), A), "inasistencia");
  assert.equal(accionAgenda(cita({ tipo: "reconocimiento", fecha: dia, hora: "09:00:00", llego_at: "x" }), bogota(dia, "09:31"), A), null);
  // Las de laboratorio no se recuerdan con esto.
  assert.equal(accionAgenda(cita({ tipo: "examen_f2", fecha: dia, hora: "06:30:00" }), bogota(dia, "08:05"), A), null);
});

test("reconocimiento de ruta: siguiente día hábil en que el profesor puede", () => {
  // Jueves 19 → viernes 20; si el viernes no puede → sábado 21; el domingo no cuenta → lunes 23.
  assert.equal(proximaFechaReconocimiento("2026-11-19"), "2026-11-20");
  assert.equal(proximaFechaReconocimiento("2026-11-19", [{ fecha: "2026-11-20", disponible: false, hora: null }]), "2026-11-21");
  assert.equal(proximaFechaReconocimiento("2026-11-21"), "2026-11-23");
  // Si ese día puede a otra hora, igual hay reconocimiento (a su propia hora).
  assert.equal(proximaFechaReconocimiento("2026-11-19", [{ fecha: "2026-11-20", disponible: true, hora: "15:00" }]), "2026-11-20");
  assert.equal(ajustesAgenda([{ clave: "reconocimiento_hora", valor: "07:30" }]).reconocimientoHora, "07:30");
  assert.equal(ajustesAgenda([]).reconocimientoHora, "09:00");
});

test("reconocimiento de ruta: reprogramaciones aparte y solo lo afecta un día sin profesor", () => {
  const citas = [
    cita({ tipo: "prueba_manejo", estado: "reprogramada", reprogramada_por: "aspirante" }),
    cita({ tipo: "reconocimiento", estado: "reprogramada", reprogramada_por: "aspirante" }),
    cita({ tipo: "reconocimiento", estado: "reprogramada", reprogramada_por: "aspirante" }),
    cita({ tipo: "reconocimiento", estado: "reprogramada", reprogramada_por: "empresa" }),
  ];
  assert.equal(reprogramacionesDe(citas), 1);
  assert.equal(reprogramacionesDe(citas, "reconocimiento"), 2);
  assert.equal(superaReprogramaciones(citas, A, "reconocimiento"), false);
  const ruta = cita({ tipo: "reconocimiento", fecha: "2026-11-20", hora: "09:00:00" });
  // Desde el 24-nov-2026 el reconocimiento no depende del profesor: nunca lo afecta su día.
  assert.equal(citasAfectadas([ruta], { fecha: "2026-11-20", disponible: false, hora: null }).length, 0);
  // El profesor cambió la hora de la prueba: la salida de reconocimiento sigue a su hora.
  assert.equal(citasAfectadas([ruta], { fecha: "2026-11-20", disponible: true, hora: "15:00" }).length, 0);
});

test("agenda: el profesor cambia las citas de hoy solo por un imprevisto y con tiempo para avisar", async () => {
  const { validarCambioMismoDia } = await import("./agenda");
  const base = { fecha: "2026-11-24", hoy: "2026-11-24", ahora: "09:00", disponible: false, motivo: "enfermedad", nota: "Amanecí con fiebre alta", afectadas: ["13:00"] };
  // Otro día, o sin citas que mover: libre.
  assert.equal(validarCambioMismoDia({ ...base, fecha: "2026-11-25", motivo: "permiso", nota: "" }, 120), null);
  assert.equal(validarCambioMismoDia({ ...base, afectadas: [] }, 120), null);
  // Hoy, por enfermedad, con la nota y 4 horas antes: sí.
  assert.equal(validarCambioMismoDia(base, 120), null);
  assert.equal(validarCambioMismoDia({ ...base, motivo: "imprevisto", nota: "Se varó el carro en la vía" }, 120), null);
  // Un permiso u «otro» no: se pide con anticipación.
  assert.match(validarCambioMismoDia({ ...base, motivo: "permiso" }, 120)!, /imprevisto/);
  assert.match(validarCambioMismoDia({ ...base, motivo: "otro" }, 120)!, /imprevisto/);
  // Sin explicar qué pasó, no.
  assert.match(validarCambioMismoDia({ ...base, nota: "x" }, 120)!, /qué pasó/);
  // Muy tarde: la cita es a la 1:00 p. m. y son las 11:30 (faltan 90 min de 120).
  assert.match(validarCambioMismoDia({ ...base, ahora: "11:30" }, 120)!, /Ya no se puede cambiar.*13:00.*2 h/);
  // «Otra hora» hoy: la hora nueva también con tiempo para llegar.
  const otraHora = { ...base, disponible: true, motivo: "otra_hora", hora: "10:00" };
  assert.match(validarCambioMismoDia(otraHora, 120)!, /hora nueva/);
  assert.equal(validarCambioMismoDia({ ...otraHora, hora: "15:00" }, 120), null);
});

test("agenda: la fecha y la hora que elige el profesor para exámenes (27-nov-2026)", async () => {
  const { validarFechaElegida } = await import("./agenda");
  const ahora = new Date("2026-11-27T15:00:00Z"); // 10:00 a. m. en Bogotá
  assert.match(validarFechaElegida({ fecha: "2026-11-27", hora: "09:30" }, ahora) ?? "", /anteriores/);
  assert.match(validarFechaElegida({ fecha: "2026-11-26", hora: "14:00" }, ahora) ?? "", /anteriores/);
  assert.equal(validarFechaElegida({ fecha: "2026-11-27", hora: "10:30" }, ahora), null);
  assert.equal(validarFechaElegida({ fecha: "2026-11-28", hora: "06:30" }, ahora), null);
  assert.match(validarFechaElegida({ fecha: "2027-03-01", hora: "06:30" }, ahora) ?? "", /próximos 60 días/);
  assert.match(validarFechaElegida({ fecha: "", hora: "06:30" }, ahora) ?? "", /fecha/);
  assert.match(validarFechaElegida({ fecha: "2026-11-28", hora: "6:30" }, ahora) ?? "", /hora/);
});

test("recordatorio de la fase 2 la víspera (27-nov-2026)", () => {
  const a = { recordatorioExamenF2Activo: true, recordatorioExamenF2Hora: "18:00" };
  // Jueves 26-nov-2026; 18:30 en Bogotá = 23:30 UTC.
  const tarde = new Date("2026-11-26T23:30:00Z");
  const cita = { tipo: "examen_f2" as const, fecha: "2026-11-27", estado: "programada" as const, recordatorio_at: null, created_at: "2026-11-25T15:00:00Z" };
  assert.equal(tocaRecordatorioExamenF2(cita, tarde, a), true);
  assert.equal(tocaRecordatorioExamenF2(cita, new Date("2026-11-26T22:30:00Z"), a), false, "17:30: todavía no");
  assert.equal(tocaRecordatorioExamenF2({ ...cita, fecha: "2026-11-28" }, tarde, a), false, "es pasado mañana");
  assert.equal(tocaRecordatorioExamenF2({ ...cita, recordatorio_at: "2026-11-26T23:00:00Z" }, tarde, a), false, "ya se le recordó");
  assert.equal(tocaRecordatorioExamenF2({ ...cita, created_at: "2026-11-26T21:00:00Z" }, tarde, a), false, "la citación salió hace 2 h y media");
  assert.equal(tocaRecordatorioExamenF2({ ...cita, tipo: "examen_f1" }, tarde, a), false);
  assert.equal(tocaRecordatorioExamenF2({ ...cita, estado: "cancelada" }, tarde, a), false);
  assert.equal(tocaRecordatorioExamenF2(cita, tarde, { ...a, recordatorioExamenF2Activo: false }), false);
});

test("desde cuándo citar a quien vive lejos (15-dic-2026)", async () => {
  const { noCitarAntesDe, proximaCita: proxima } = await import("./agenda");
  const hoy = "2026-12-15"; // martes
  const lejos = (llegada: string | null, ciudad = "Villeta, Cundinamarca") => noCitarAntesDe({ viveFuera: true, ciudad, llegada }, hoy);
  assert.equal(noCitarAntesDe({ viveFuera: false, ciudad: "Soledad", llegada: null }, hoy), null);
  assert.equal(lejos(null), "2026-12-18");
  assert.equal(lejos("inmediatamente"), "2026-12-18");
  assert.equal(lejos("el 20 de diciembre"), "2026-12-20");
  assert.equal(lejos("la próxima semana"), "2026-12-21");
  assert.equal(lejos("en 15 días"), "2026-12-30");
  assert.equal(lejos("después del 10 de enero"), "2027-01-10");
  assert.equal(lejos("en enero"), "2027-01-01");
  assert.equal(lejos("ya estoy allá"), null);
  // Dijo que llegaba el 1 y ya es 15: ya está (28-dic-2026; antes, el plazo por defecto).
  assert.equal(lejos("el 1 de diciembre"), null);
  // Vecinos de Barranquilla: como quien vive en la ciudad.
  assert.equal(lejos(null, "Malambo"), null);
  // La cita queda en el primer día con prueba desde esa fecha.
  assert.equal(proxima(bogota("2026-12-15", "09:00"), A, [], true, "2026-12-20").fecha, "2026-12-21");
  assert.equal(proxima(bogota("2026-12-15", "09:00"), A, [], true, null).fecha, "2026-12-16");
});

test("pide anular la cita: no viene ese día, y no se le dice «te esperamos hoy» (15-dic-2026)", async () => {
  const { interpretarRespuestaCita: leer } = await import("./agenda");
  assert.equal(leer("Por favor anular la cita no  pude salir del lugar por el transporte"), "pide_otra_fecha");
  assert.equal(leer("Buenas noches, quiero cancelar mi cita de mañana porque se me enfermó el niño"), "pide_otra_fecha");
  assert.equal(leer("cancelen la cita, ya no quiero seguir"), "no_interesa");
  assert.equal(leer("por favor no me cancelen la cita"), null);
  assert.equal(leer("¿Se puede cancelar la cita?"), null);
  const hoy = { fecha: "2026-11-19", hora: "13:00" };
  assert.equal(accionAgenda(cita({ ...hoy, estado: "programada" }), bogota("2026-11-19", "08:05"), A), "recordatorio");
  assert.equal(accionAgenda(cita({ ...hoy, estado: "pide_otra_fecha" }), bogota("2026-11-19", "08:05"), A), null);
});

test("recordatorio de la prueba la tarde anterior (28-dic-2026)", () => {
  const a = { recordatorioVispera: "siempre" as const, recordatorioVisperaHora: "18:00" };
  // Viernes 18-dic-2026, 18:10 en Bogotá; la cita es el sábado a las 8:00.
  const tarde = new Date("2026-12-18T23:10:00Z");
  const cita = { tipo: "prueba_manejo" as const, fecha: "2026-12-19", hora: "08:00:00", estado: "confirmada" as const, recordatorio_vispera_at: null, created_at: "2026-12-17T15:00:00Z" };
  assert.equal(tocaRecordatorioVispera(cita, tarde, a), true);
  assert.equal(tocaRecordatorioVispera(cita, new Date("2026-12-18T22:50:00Z"), a), false, "17:50: todavía no");
  assert.equal(tocaRecordatorioVispera({ ...cita, fecha: "2026-12-21" }, tarde, a), false, "no es mañana");
  assert.equal(tocaRecordatorioVispera({ ...cita, recordatorio_vispera_at: "2026-12-18T23:00:00Z" }, tarde, a), false, "ya salió");
  assert.equal(tocaRecordatorioVispera({ ...cita, created_at: "2026-12-18T20:00:00Z" }, tarde, a), false, "la cita es de hace tres horas");
  assert.equal(tocaRecordatorioVispera({ ...cita, estado: "pide_otra_fecha" }, tarde, a), false);
  assert.equal(tocaRecordatorioVispera({ ...cita, tipo: "reconocimiento" }, tarde, a), false);
  assert.equal(tocaRecordatorioVispera(cita, tarde, { ...a, recordatorioVispera: "no" }), false);
  assert.equal(tocaRecordatorioVispera(cita, tarde, { ...a, recordatorioVispera: "manana" }), true);
  assert.equal(tocaRecordatorioVispera({ ...cita, hora: "13:00" }, tarde, { ...a, recordatorioVispera: "manana" }), false);
});

test("la cita de una prueba registrada: la de ese día aunque quedara en «No asistió»", () => {
  const c = (id: string, fecha: string, estado: string, tipo = "prueba_manejo") => ({ id, fecha, estado, tipo, hora: "13:00" }) as unknown as Cita;
  assert.equal(citaDeLaPrueba([c("a", "2026-12-17", "no_asistio")], "2026-12-17")?.id, "a");
  assert.equal(citaDeLaPrueba([c("a", "2026-12-10", "no_asistio")], "2026-12-17"), null, "esa inasistencia sí fue");
  assert.equal(citaDeLaPrueba([c("b", "2026-12-17", "confirmada"), c("a", "2026-12-10", "no_asistio")], "2026-12-17")?.id, "b");
  assert.equal(citaDeLaPrueba([c("a", "2026-12-17", "no_asistio", "reconocimiento")], "2026-12-17"), null);
});

test("ajustes de la víspera: por defecto a todos a las 18:00, y lo que no se entiende cae en eso", () => {
  assert.equal(ajustesAgenda([]).recordatorioVispera, "siempre");
  assert.equal(ajustesAgenda([{ clave: "recordatorio_vispera", valor: "xx" }]).recordatorioVispera, "siempre");
  const a = ajustesAgenda([{ clave: "recordatorio_vispera", valor: "no" }, { clave: "recordatorio_vispera_hora", valor: "17:30" }]);
  assert.deepEqual([a.recordatorioVispera, a.recordatorioVisperaHora], ["no", "17:30"]);
});

test("cuándo llega: lo que escriben de verdad (28-dic-2026)", () => {
  const hoy = "2026-12-28"; // lunes
  const casos: [string, string | null][] = [
    ["el 30 de enero", "2027-01-30"],
    ["para el 5 de enero de 2027", "2027-01-05"],
    ["1 de enero", "2027-01-01"],
    ["el 31 de diciembre", "2026-12-31"],
    ["Desde el 14", "2027-01-14"],
    ["El 30", "2026-12-30"],
    ["5 días", "2027-01-02"],
    ["en una semana", "2027-01-04"],
    ["en un mes", "2027-01-27"],
    ["mañana", "2026-12-29"],
    ["Para mañana mismo", "2026-12-29"],
    ["hoy mismo salgo", "2026-12-29"],
    ["a mediados de enero", "2027-01-15"],
    ["a finales de enero", "2027-01-25"],
    ["después de reyes", null],
    ["el próximo mes", "2027-01-01"],
    ["ya estoy en Soledad", "ya"],
    ["el 20 de diciembre", "ya"],
    ["cuando me llamen", "cuando_digan"],
    ["cualquier día", "cuando_digan"],
    ["A la fecha que tu me digas", "cuando_digan"],
    ["inmediatamente", "cuando_digan"],
    ["cuando le salga el trabajo", null],
    ["cuando termine el proceso y comience a laborar", null],
    ["apenas tenga algo estable", null],
    ["el 31 de febrero", null],
  ];
  for (const [t, f] of casos) assert.equal(fechaDeLlegada(t, hoy), f, t);
});

test("la llegada se guarda con su fecha para que no se corra", () => {
  const g = llegadaConFecha("en 15 días", "2026-12-28");
  assert.equal(g, "en 15 días (hacia el 12 de enero)");
  assert.equal(fechaDeLlegada(g, "2027-01-05"), "2027-01-12", "una semana después sigue siendo el 12");
  assert.equal(llegadaConFecha("el 5 de enero", "2026-12-28"), "el 5 de enero");
  assert.equal(llegadaConFecha("no sé", "2026-12-28"), "no sé");
});

test("quien vive lejos: se le pregunta, se espera y al final se llama", () => {
  const ahora = new Date("2026-12-28T15:00:00Z");
  const a = { lejosEsperaLlegada: true, lejosPreguntarDias: 7, lejosPreguntarVeces: 2 };
  const l = (llegada: string | null, ciudad = "Bogotá") => llegadaLejos({ viveFuera: true, ciudad, llegada }, "2026-12-28");
  const hace = (d: number) => new Date(ahora.getTime() - d * 86_400_000).toISOString();
  assert.equal(pasoLlegada(l(null), [], a, ahora), "preguntar");
  assert.equal(pasoLlegada(l(null), [hace(2)], a, ahora), "esperar");
  assert.equal(pasoLlegada(l(null), [hace(7)], a, ahora), "preguntar");
  assert.equal(pasoLlegada(l(null), [hace(7), hace(14)], a, ahora), "llamar");
  assert.equal(pasoLlegada(l("el 5 de enero"), [], a, ahora), "proponer");
  assert.equal(pasoLlegada(l("en marzo"), [], a, ahora), "esperar");
  assert.equal(pasoLlegada(l(null, "Malambo"), [], a, ahora), "proponer");
  assert.equal(pasoLlegada(l(null), [], { ...a, lejosEsperaLlegada: false }, ahora), "proponer");
});

test("respuesta a «¿qué día estarías aquí?»: solo lo claro", () => {
  const r = (t: string) => respondeLlegada(t, "2026-12-28");
  assert.equal(r("El 10 de enero estoy allá"), "2027-01-10");
  assert.equal(r("Ya estoy en Barranquilla"), "ya");
  for (const t of ["mañana te aviso", "No sé todavía, en enero quizás", "¿El 10 de enero sirve?", "ok gracias", "No puedo el 5 de enero"]) assert.equal(r(t), null, t);
});

test("la cita es hoy, mañana o ya pasó", () => {
  const c = { fecha: "2026-12-16", hora: "13:00:00" };
  assert.equal(cuandoEs(c, "2026-12-15", "09:00"), "mañana");
  assert.equal(cuandoEs(c, "2026-12-16", "12:59"), "hoy");
  assert.equal(cuandoEs(c, "2026-12-16", "13:30"), "hoy");
  assert.equal(cuandoEs(c, "2026-12-16", "16:53"), "pasada");
  assert.equal(cuandoEs(c, "2026-12-17", "08:00"), "pasada");
  assert.equal(cuandoEs(c, "2026-12-10", "08:00"), null);
});
