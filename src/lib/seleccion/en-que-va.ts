/**
 * «En qué va» (16-dic-2026): el resumen que se ve apenas se abre la ficha. PURO.
 *
 * Gestión Humana preguntaba si «Antecedentes» quería decir que el aspirante tenía
 * una anotación o que iba por esa etapa. El resumen dice en una frase qué falta y
 * de quién depende; el detalle y los botones siguen en el panel. Lo de la base,
 * en ./en-que-va-servidor.
 */
import type { ProcesoEstado, ResultadoPreseleccionGuardado } from "@/lib/contratacion/constants";
import { fechaEnTexto, horaEnTexto, type EstadoCita } from "./agenda";
import { permiteSeguir, type VeredictoAntecedentes } from "./antecedentes";
import type { MotivoPersona, PlanPropuesta } from "./plan-propuesta";
import { FALTA_PENDIENTE_A_MANO, FALTA_REINGRESO, FALTA_TRASLADO, FALTAN_DATOS } from "./fases";

/** De quién depende el siguiente movimiento. «fecha»: ya está todo, se espera el día de la cita. */
export type DeQuien = "gestivo" | "aspirante" | "gh" | "profesor" | "laboratorio" | "rutas" | "fecha" | "nadie";

export const DE_QUIEN: Record<DeQuien, string> = {
  gestivo: "Lo hace Gestivo solo",
  aspirante: "Depende del aspirante",
  gh: "Le toca a Gestión Humana",
  profesor: "Le toca al profesor",
  laboratorio: "Depende del laboratorio",
  rutas: "Le toca al encargado de rutas",
  fecha: "Se espera el día",
  nadie: "Terminado",
};

type EstadoFuente = "limpio" | "hallazgo" | "error" | "pendiente" | "sin_consultar";
/** La última consulta de una fuente de la preselección; null si no se ha hecho. */
export type UltimaConsulta = "ok" | "error" | "pendiente" | null;

export interface DatosEnQueVa {
  estado: string;
  /** Hoy y la hora en Bogotá (AAAA-MM-DD, HH:MM). */
  hoy: string;
  hora: string;
  causaCierre: string | null;
  /** Hay un chat con el asistente funcionando: los datos se los pide él. */
  asistente: "activo" | "pausado" | "sin_chat";
  autorizacion: string | null;
  preseleccion: ResultadoPreseleccionGuardado | null;
  /** Si deja de cumplir, el proceso se cierra solo (los que creó el asistente). */
  cierraSolo: boolean;
  /** El RUNT dice que no y la persona insiste en que sí tiene la licencia (28-dic-2026). */
  insisteLicencia?: boolean;
  croma: "activo" | "pausado" | "sin_configurar";
  runt: UltimaConsulta;
  simit: UltimaConsulta;
  /** Lo que falta para citarlo (./fases). */
  faltan: readonly string[];
  antecedentes: {
    veredicto: VeredictoAntecedentes;
    decision: "aprobado" | "rechazado" | null;
    fuentes: { nombre: string; estado: EstadoFuente; accion?: string; motivo?: string | null }[];
    /** Opcionales que no han respondido: no frenan, pero Gestivo las espera antes de preguntarle. */
    sinRespuesta: string[];
  } | null;
  pregunta: { fecha: string; hora: string; otraFecha: boolean; envio: string | null; acepto: boolean; avisada: boolean; plan: PlanPropuesta | null } | null;
  /** Gestivo le va a ofrecer (o ya le ofreció) otra fecha a quien faltó o pidió cambio (28-dic-2026, ./otra-fecha). */
  otraFecha?: { ofrecida: string | null; porLlamar: boolean } | null;
  /** «Volver a contactar el…», si todavía no llega el día. */
  volverEl?: string | null;
  citaPrueba: { fecha: string; hora: string; estado: EstadoCita } | null;
  prueba: "aprobo" | "escuela" | "no_continua" | null;
  clases: { total: number; listo: boolean };
  citaFase1: { fecha: string; ordenEnviada: boolean } | null;
  citaFase2: { fecha: string } | null;
  fase1: "apto" | "no_apto" | "aplazado" | null;
  fase2: "apto" | "no_apto" | "aplazado" | null;
  reconocimiento: string | null;
  /** Lo que falta para contratar, sin el visto bueno (solo en las últimas etapas). */
  faltaContratar: { id: string; nombre: string; detalle: string }[];
  vistoBueno: boolean;
}

export interface EnQueVa {
  titulo: string;
  detalle: string;
  deQuien: DeQuien;
  /** En «Antecedentes»: cómo salieron, para no confundir la etapa con una anotación. */
  antecedentes: { texto: string; tono: "bien" | "espera" | "revisar" } | null;
}

const lista = (xs: readonly string[]) => (xs.length < 2 ? (xs[0] ?? "") : `${xs.slice(0, -1).join(", ")} y ${xs[xs.length - 1]}`);
const sinPunto = (s: string) => s.trim().replace(/\.$/, "");
const cuando = (c: { fecha: string; hora?: string }) => `${fechaEnTexto(c.fecha)}${c.hora ? ` a la${/^0?1:|^13:/.test(c.hora) ? "" : "s"} ${horaEnTexto(c.hora)}` : ""}`;
/** Cierra la frase: «1:00 p. m.» ya trae su punto. */
const fin = (s: string) => (s.endsWith(".") ? s : `${s}.`);
const yaPaso = (c: { fecha: string; hora: string }, d: DatosEnQueVa) => c.fecha < d.hoy || (c.fecha === d.hoy && c.hora.slice(0, 5) <= d.hora);
const REQUISITO = { edad: "la edad", residencia: "la residencia", licencia: "la licencia", simit: "el SIMIT" } as const;

/** Lo que tiene que decir o mandar el aspirante: se lo pide el asistente o, sin él, una persona. */
function loPideElAsistente(d: DatosEnQueVa, sigue: string): { deQuien: DeQuien; detalle: string } {
  if (d.asistente === "activo") return { deQuien: "aspirante", detalle: `El asistente se lo pide por WhatsApp. ${sigue}` };
  return {
    deQuien: "gh",
    detalle: `${d.asistente === "pausado" ? "El asistente está en pausa en su chat" : "No tiene chat con el asistente"}: pídaselo y regístrelo en la ficha. ${sigue}`,
  };
}

function antecedentesEnTexto(a: DatosEnQueVa["antecedentes"]): EnQueVa["antecedentes"] {
  if (!a) return { texto: "Antecedentes sin consultar", tono: "espera" };
  if (a.decision === "rechazado") return { texto: "Antecedentes rechazados", tono: "revisar" };
  if (a.veredicto === "revision" || a.veredicto === "descarta")
    return a.decision === "aprobado" ? { texto: "Antecedentes aprobados por Gestión Humana", tono: "bien" } : { texto: "Antecedentes con algo por revisar", tono: "revisar" };
  if (a.veredicto === "pendiente") return { texto: "Antecedentes incompletos", tono: "espera" };
  const hallazgo = a.fuentes.some((f) => f.estado === "hallazgo");
  const base = hallazgo ? "Antecedentes aceptados por las reglas" : "Antecedentes limpios";
  return { texto: a.sinRespuesta.length ? `${base} (sin respuesta: ${lista(a.sinRespuesta)})` : base, tono: "bien" };
}

/** No cumple un requisito, falta un dato o una respuesta: lo mismo en las dos etapas antes de citar. */
function faltaDatos(d: DatosEnQueVa, sigue: string): Omit<EnQueVa, "antecedentes"> | null {
  const datos = d.faltan.find((f) => f.startsWith(FALTAN_DATOS));
  // La licencia la trae el RUNT, no el aspirante: se dice aparte.
  const nombres = datos ? sinPunto(datos.slice(FALTAN_DATOS.length)).split(", ").filter((x) => !x.startsWith("la licencia")) : [];
  if (d.faltan.includes(FALTA_TRASLADO)) nombres.push("si se traslada por su cuenta");
  return nombres.length ? { titulo: `${nombres.length === 1 ? "Falta" : "Faltan"}: ${lista(nombres)}`, ...loPideElAsistente(d, sigue) } : null;
}

function preseleccion(d: DatosEnQueVa): Omit<EnQueVa, "antecedentes"> {
  const pre = d.preseleccion;
  if (d.autorizacion === "no") return { titulo: "No autorizó el uso de sus datos", detalle: "Sin la autorización no se puede consultar nada ni seguir.", deQuien: "gh" };
  if (pre?.global === "no_cumple" && pre.incumplido === "licencia" && d.insisteLicencia)
    return {
      titulo: "Dice que sí tiene la licencia",
      detalle: `${sinPunto(pre.licencia.motivo)}. Revísela en la página del RUNT o en la foto y regístrela con «Lo revisé a mano»; si no la tiene, cierre el proceso.`,
      deQuien: "gh",
    };
  if (pre?.global === "no_cumple" && pre.incumplido)
    return {
      titulo: `No cumple ${REQUISITO[pre.incumplido]}`,
      detalle: `${sinPunto(pre[pre.incumplido].motivo)}. ${d.cierraSolo ? "Si no cambia, el proceso se cierra solo." : "Corrija el dato si está mal, o cierre el proceso."}`,
      deQuien: d.cierraSolo ? "gestivo" : "gh",
    };
  if (d.autorizacion !== "si") return { titulo: "Falta que autorice el uso de sus datos", ...loPideElAsistente(d, "Con eso empiezan las consultas.") };
  const datos = faltaDatos(d, "Con eso siguen las consultas.");
  if (datos) return datos;
  if (d.faltan.includes(FALTA_PENDIENTE_A_MANO))
    return { titulo: "Una persona lo dejó quieto en «Preselección»", detalle: "Gestivo no lo mueve. Para que siga, cambie el estado a «Antecedentes».", deQuien: "gh" };
  const faltan = pre ? (["edad", "residencia", "licencia", "simit"] as const).filter((k) => pre[k]?.color !== "verde") : [];
  if (faltan.includes("licencia") || faltan.includes("simit")) {
    const fuentes = [...(faltan.includes("licencia") ? ["el RUNT"] : []), ...(faltan.includes("simit") ? ["el SIMIT"] : [])];
    const estados = [...(faltan.includes("licencia") ? [d.runt] : []), ...(faltan.includes("simit") ? [d.simit] : [])];
    if (d.croma !== "activo")
      return { titulo: `Falta revisar a mano ${lista(fuentes)}`, detalle: `Las consultas automáticas están ${d.croma === "pausado" ? "en pausa" : "sin configurar"}: registre lo que encuentre con «Lo revisé a mano».`, deQuien: "gh" };
    if (estados.includes("error"))
      return { titulo: `No ha respondido ${lista(fuentes)}`, detalle: "Gestivo lo sigue intentando. Si no quiere esperar, revíselo en el portal oficial y use «Lo revisé a mano».", deQuien: "gestivo" };
    if (estados.includes("ok"))
      return { titulo: `Falta resolver ${lista(faltan.map((k) => REQUISITO[k]))}`, detalle: `${faltan.map((k) => sinPunto(pre![k].motivo)).join(". ")}.`, deQuien: "gh" };
    return { titulo: `Consultando ${lista(fuentes)}`, detalle: "Cuando responda, el proceso sigue solo.", deQuien: "gestivo" };
  }
  if (pre && faltan.length) return { titulo: `Falta resolver ${lista(faltan.map((k) => REQUISITO[k]))}`, detalle: `${faltan.map((k) => sinPunto(pre[k].motivo)).join(". ")}.`, deQuien: "gh" };
  return d.croma === "activo"
    ? { titulo: "Cumple los requisitos", detalle: "Gestivo lo pasa solo a «Antecedentes» para consultarlos.", deQuien: "gestivo" }
    : { titulo: "Revisando los requisitos", detalle: "Falta registrar lo que muestra el semáforo de la preselección.", deQuien: "gh" };
}

/** Por qué Gestivo no le escribe solo y qué hacer. */
const PARA_UNA_PERSONA: Record<Exclude<MotivoPersona, "quedo_en_escribir">, string> = {
  sin_chat: "No tiene un chat de WhatsApp abierto: llámelo, o cítelo en «Siguiente paso».",
  pausado: "El asistente está en pausa en su chat y Gestivo no le escribe: reactívelo, o siga en «Siguiente paso».",
  no_sigue: "Confírmelo y cierre el proceso.",
  no_sale: "WhatsApp no dejó salir el mensaje después de varios intentos: revise el número o llámelo.",
  limite: "Gestivo ya le escribió varias veces y no confirma: llámelo, o cierre el proceso.",
};

/** La cita propuesta que no ha confirmado: en qué quedó y lo que Gestivo va a hacer (./plan-propuesta). */
function citaPropuesta(p: NonNullable<DatosEnQueVa["pregunta"]>, d: DatosEnQueVa): Omit<EnQueVa, "antecedentes"> {
  const dia = cuando(p);
  const plan = p.plan;
  const paso = yaPaso(p, d);
  const noSalio = p.envio !== "enviado" && p.envio !== "prueba";
  if (plan?.motivo === "quedo_en_escribir") return { titulo: "Quedó en escribir cuando pueda venir", detalle: `Se le propuso el ${dia} y no podía. Gestivo no le insiste; cuando escriba, el asistente le ofrece la fecha que siga.`, deQuien: "aspirante" };
  const sigue: Pick<EnQueVa, "detalle" | "deQuien"> = plan?.motivo
    ? { detalle: PARA_UNA_PERSONA[plan.motivo], deQuien: "gh" }
    : plan?.que === "reintentar"
      ? { detalle: "Gestivo lo vuelve a enviar solo.", deQuien: "gestivo" }
      : plan?.que === "nueva_fecha"
        ? { detalle: "Gestivo le propone otra fecha solo.", deQuien: "gestivo" }
        : { detalle: "Siga en «Siguiente paso».", deQuien: "gh" };
  const con = (titulo: string, antes: string) => ({ titulo, ...sigue, detalle: `${antes} ${sigue.detalle}` });

  if (plan?.motivo === "no_sigue") return con("Escribió que no sigue", `Se le había propuesto la cita del ${fin(dia)}`);
  if (noSalio) return con("El mensaje de la cita no ha salido", paso ? `Era para el ${fin(dia)} Esa fecha ya pasó.` : p.envio === "borrador" ? `Es para el ${fin(dia)} Quedó como borrador en Comunicaciones.` : `Es para el ${fin(dia)}`);
  if (paso) return con("La fecha propuesta ya pasó y no confirmó", `Era el ${fin(dia)}`);
  if (p.otraFecha) {
    if (plan?.motivo) return con("Pidió otra fecha para la prueba de manejo", `No puede el ${fin(dia)}`);
    return { titulo: "Pidió otra fecha para la prueba de manejo", detalle: `No puede el ${fin(dia)} El asistente le ofrece el siguiente día disponible${plan ? " y, si deja de contestar, Gestivo le propone otra fecha solo" : ""}.`, deQuien: "aspirante" };
  }
  const que = p.acepto ? `Dijo que sí y ya tiene la citación del ${fin(dia)} Cuando la confirme, pasa a «Citado».` : `Se le preguntó si puede venir el ${fin(dia)} Cuando diga que sí, le llega la citación y la confirma.`;
  if (plan?.motivo) return con("No ha contestado sobre la cita: llámelo", que);
  const despues = plan?.que === "recordar" ? " Si no contesta, Gestivo se lo recuerda solo." : plan?.que === "nueva_fecha" ? " Ya se le recordó: si no contesta, Gestivo le propone otra fecha solo. Si es urgente, llámelo." : "";
  return {
    titulo: p.avisada ? "No ha contestado sobre la cita" : p.acepto ? "Falta que confirme la cita a la prueba de manejo" : "Falta que diga si puede venir a la prueba de manejo",
    detalle: `${que}${despues}`,
    deQuien: "aspirante",
  };
}

function antecedentes(d: DatosEnQueVa): Omit<EnQueVa, "antecedentes"> {
  const a = d.antecedentes;
  if (a?.decision === "rechazado") return { titulo: "Gestión Humana rechazó los antecedentes", detalle: "Falta cerrar el proceso.", deQuien: "gh" };
  if (a && (a.veredicto === "revision" || a.veredicto === "descarta") && !permiteSeguir(a.veredicto, a.decision)) {
    const conAlgo = a.fuentes.filter((f) => f.accion === "revision" || f.accion === "descarta");
    const que = conAlgo.map((f) => (f.motivo ? `${f.nombre}: ${sinPunto(f.motivo)}` : f.nombre)).join(" · ");
    return { titulo: "Hay algo en los antecedentes: decida si sigue", detalle: `${que ? `${que}. ` : ""}Se decide en la pestaña «Antecedentes».`, deQuien: "gh" };
  }
  const pre = d.preseleccion;
  if (pre?.global === "no_cumple" && pre.incumplido) return { titulo: `Ya no cumple ${REQUISITO[pre.incumplido]}`, detalle: `${sinPunto(pre[pre.incumplido].motivo)}. Corrija el dato si está mal, o cierre el proceso.`, deQuien: "gh" };
  const datos = faltaDatos(d, "Con eso sigue el proceso.");
  if (datos) return datos;
  if (d.croma !== "activo" && !a) return { titulo: "Faltan los antecedentes", detalle: "Las consultas automáticas no están activas: revíselos en los portales y regístrelos a mano.", deQuien: "gh" };
  if (d.croma === "activo" && (!a || a.veredicto === "pendiente")) {
    const mal = a?.fuentes.filter((f) => f.estado === "error").map((f) => f.nombre) ?? [];
    if (mal.length) return { titulo: `No ha respondido: ${lista(mal)}`, detalle: "No quiere decir que tenga una anotación. Gestivo lo sigue intentando; si no quiere esperar, revíselo a mano en la pestaña «Antecedentes».", deQuien: "gestivo" };
    const faltan = a?.fuentes.filter((f) => f.estado === "pendiente" || f.estado === "sin_consultar").map((f) => f.nombre) ?? [];
    return { titulo: "Consultando los antecedentes", detalle: `${faltan.length ? `Falta la respuesta de ${lista(faltan)}. ` : ""}Cuando respondan, el proceso sigue solo.`, deQuien: "gestivo" };
  }
  if (d.faltan.includes(FALTA_REINGRESO)) return { titulo: "Es un reingreso: decida si sigue", detalle: "Trabajó antes en la empresa, por eso Gestivo no lo cita solo. Se decide en «Siguiente paso».", deQuien: "gh" };
  if (d.faltan.length) return { titulo: "Todavía no se puede citar", detalle: d.faltan.join(" "), deQuien: "gh" };

  if (d.pregunta) return citaPropuesta(d.pregunta, d);
  if (a?.sinRespuesta.length) return { titulo: "Casi listo para citar", detalle: `Gestivo espera la respuesta de ${lista(a.sinRespuesta)}. Si no quiere esperar, siga en «Siguiente paso».`, deQuien: "gestivo" };
  return { titulo: "Listo para citar a la prueba de manejo", detalle: "Falta preguntarle si puede venir: está en «Siguiente paso».", deQuien: "gh" };
}

function citado(d: DatosEnQueVa): Omit<EnQueVa, "antecedentes"> {
  const c = d.citaPrueba;
  if (!c) return { titulo: "Está en «Citado», pero no tiene cita en la agenda", detalle: "Cítelo en la pestaña «Citas y profesor».", deQuien: "gh" };
  const dia = cuando(c);
  const o = d.otraFecha;
  if ((c.estado === "no_asistio" || c.estado === "pide_otra_fecha") && o) {
    const titulo = c.estado === "no_asistio" ? "No asistió a la prueba de manejo" : "Pidió otra fecha para la prueba de manejo";
    const era = c.estado === "no_asistio" ? `Era el ${fin(dia)}` : `La tenía el ${fin(dia)}`;
    if (o.porLlamar) return { titulo: `${titulo}: llámelo`, detalle: `${era} No acordó otra fecha por WhatsApp: está en «Por llamar».`, deQuien: "gh" };
    return o.ofrecida
      ? { titulo, detalle: `${era} Se le ofreció el ${fechaEnTexto(o.ofrecida)}: si dice que sí, la cita queda movida; si no contesta, pasa a «Por llamar».`, deQuien: "aspirante" }
      : { titulo, detalle: `${era} Gestivo le ofrece otra fecha desde el día siguiente, salvo que haya dicho que no sigue.`, deQuien: "gestivo" };
  }
  if (c.estado === "no_asistio") return { titulo: "No asistió a la prueba de manejo", detalle: `Era el ${fin(dia)} Falta darle otra fecha o cerrar el proceso.`, deQuien: "gh" };
  if (c.estado === "pide_otra_fecha") return { titulo: "Pidió otra fecha para la prueba de manejo", detalle: `La tenía el ${fin(dia)} Falta acordar la nueva.`, deQuien: "gh" };
  if (c.estado === "asistio") return { titulo: "Llegó a la prueba: falta el resultado", detalle: "Lo registra el profesor (o usted en «Siguiente paso»).", deQuien: "profesor" };
  if (c.fecha < d.hoy) return { titulo: "La cita ya pasó y nadie marcó si llegó", detalle: `Era el ${fin(dia)} Márquelo en «Citas y profesor».`, deQuien: "gh" };
  if (yaPaso(c, d)) return { titulo: "La prueba de manejo era hoy: falta marcar si llegó", detalle: `Era a la${c.hora.startsWith("13:") ? "" : "s"} ${horaEnTexto(c.hora)} Se marca en «Citas y profesor»; si nadie lo marca, Gestivo lo pone en «No asistió» pasado un rato.`, deQuien: "profesor" };
  if (c.estado === "confirmada") return { titulo: `Viene a la prueba de manejo el ${dia}`, detalle: "Ya confirmó.", deQuien: "fecha" };
  return { titulo: "Falta que confirme la cita a la prueba de manejo", detalle: `Es el ${fin(dia)} Gestivo se la recuerda ese día.`, deQuien: "aspirante" };
}

/** «No apto» o «aplazado»: lo mismo en las dos fases. */
function examenConNovedad(fase: 1 | 2, r: DatosEnQueVa["fase1"]): Omit<EnQueVa, "antecedentes"> | null {
  if (r === "no_apto") return { titulo: `No apto en los exámenes de la fase ${fase}: decida si sigue`, detalle: "Se decide en «Citas y profesor», en los exámenes médicos.", deQuien: "gh" };
  if (r === "aplazado") return { titulo: `Exámenes de la fase ${fase} aplazados`, detalle: "El laboratorio pidió algo más antes de dar el resultado: revise la observación en «Citas y profesor».", deQuien: "gh" };
  return null;
}

function faltaReconocimiento(r: string | null): Omit<EnQueVa, "antecedentes"> | null {
  if (r === "finalizado") return null;
  if (r === "por_verificar") return { titulo: "Dice que conoce las rutas: falta verificarlo", detalle: "Lo hace el encargado en «Reconocimiento».", deQuien: "rutas" };
  if (r === "en_curso") return { titulo: "Está haciendo el reconocimiento de ruta", detalle: "Termina cuando el encargado registre las rutas y lo dé por terminado.", deQuien: "rutas" };
  return { titulo: "Falta citarlo al reconocimiento de ruta", detalle: "Lo cita el encargado en «Reconocimiento».", deQuien: "rutas" };
}

/** Con los exámenes aptos: el reconocimiento y lo demás que se exige para contratar. */
function alFinal(d: DatosEnQueVa): Omit<EnQueVa, "antecedentes"> {
  const reco = d.faltaContratar.some((c) => c.id === "rutas") ? faltaReconocimiento(d.reconocimiento) : null;
  const otras = d.faltaContratar.filter((c) => c.id !== "rutas");
  if (reco) return { ...reco, detalle: `${reco.detalle}${otras.length ? ` También falta: ${otras.map((c) => c.nombre.toLowerCase()).join(", ")}.` : ""}` };
  if (otras.length) return { titulo: `Falta para contratar: ${otras.map((c) => c.nombre.toLowerCase()).join(", ")}`, detalle: `${otras.map((c) => sinPunto(c.detalle)).join(". ")}.`, deQuien: "gh" };
  return { titulo: "Cumple todo para contratar", detalle: d.vistoBueno ? "Ya tiene el visto bueno: falta pasarlo a «Contratado»." : "Falta el visto bueno y pasarlo a «Contratado».", deQuien: "gh" };
}

function segunEtapa(d: DatosEnQueVa): Omit<EnQueVa, "antecedentes"> {
  switch (d.estado) {
    case "pendiente":
      return preseleccion(d);
    case "antecedentes":
      return antecedentes(d);
    case "citado":
      return citado(d);
    case "prueba_manejo":
      if (d.prueba === "aprobo") return { titulo: "Aprobó la prueba de manejo", detalle: "Falta citarlo a los exámenes médicos en «Siguiente paso».", deQuien: "gh" };
      if (d.prueba === "escuela") return { titulo: "El profesor dice que necesita escuela", detalle: "Falta pasarlo a «En escuela».", deQuien: "gh" };
      if (d.prueba === "no_continua") return { titulo: "El profesor dice que no continúa", detalle: "Falta cerrar el proceso.", deQuien: "gh" };
      return { titulo: "Falta el resultado de la prueba de manejo", detalle: "Lo registra el profesor (o usted en «Siguiente paso»).", deQuien: "profesor" };
    case "en_escuela":
      if (d.clases.listo) return { titulo: "Terminó la escuela", detalle: "Falta citarlo a los exámenes médicos en «Siguiente paso».", deQuien: "gh" };
      return { titulo: "Está en escuela con el profesor", detalle: `${d.clases.total ? `Lleva ${d.clases.total} ${d.clases.total === 1 ? "clase" : "clases"}.` : "Todavía no tiene clases registradas."} Sigue cuando el profesor lo marque listo.`, deQuien: "profesor" };
    case "en_examenes": {
      const novedad = examenConNovedad(1, d.fase1);
      if (novedad) return novedad;
      if (d.fase1 === "apto") return { titulo: "Apto en la fase 1", detalle: "Falta pasarlo a la fase 2.", deQuien: "gh" };
      const c = d.citaFase1;
      if (c && !c.ordenEnviada) return { titulo: "La orden de los exámenes no ha salido al laboratorio", detalle: `Los exámenes son el ${fin(cuando(c))} Revise la orden en «Citas y profesor».`, deQuien: "gh" };
      if (c && c.fecha >= d.hoy) return { titulo: `Exámenes médicos de la fase 1: ${fechaEnTexto(c.fecha)}`, detalle: "Después se espera el resultado del laboratorio.", deQuien: "fecha" };
      return { titulo: "Falta el resultado de los exámenes de la fase 1", detalle: "Lo envía el laboratorio. Si ya lo sabe, regístrelo en «Citas y profesor».", deQuien: "laboratorio" };
    }
    case "en_examenes_fase2": {
      const novedad = examenConNovedad(2, d.fase2);
      if (novedad) return novedad;
      if (d.fase2 === "apto") return alFinal(d);
      const c = d.citaFase2;
      const reco = d.faltaContratar.some((x) => x.id === "rutas") ? " El reconocimiento de ruta va al mismo tiempo y todavía no termina." : "";
      if (c && c.fecha >= d.hoy) return { titulo: `Exámenes médicos de la fase 2: ${fechaEnTexto(c.fecha)}`, detalle: `Después se espera el resultado del laboratorio.${reco}`, deQuien: "fecha" };
      return { titulo: "Falta el resultado de los exámenes de la fase 2", detalle: `Lo envía el laboratorio. Si ya lo sabe, regístrelo en «Citas y profesor».${reco}`, deQuien: "laboratorio" };
    }
    case "reconocimiento_ruta":
      return alFinal(d);
    case "listo_contratar":
      return d.vistoBueno
        ? { titulo: "Listo: falta pasarlo a «Contratado»", detalle: "Cumple todo y ya tiene el visto bueno.", deQuien: "gh" }
        : { titulo: "Cumple todo: falta el visto bueno", detalle: "Revíselo, dé el visto bueno y páselo a «Contratado».", deQuien: "gh" };
    case "contratado":
      return { titulo: "Contratado", detalle: "La selección terminó. El alta sigue en Recursos Humanos.", deQuien: "nadie" };
    case "cierre":
      return { titulo: `Proceso cerrado${d.causaCierre ? `: ${d.causaCierre}` : ""}`, detalle: "Las acciones de selección ya no aparecen. Si fue un error, cambie el estado a la etapa en la que iba y guarde.", deQuien: "nadie" };
    default:
      return { titulo: "Etapa sin reconocer", detalle: `El proceso está en «${d.estado}».`, deQuien: "gh" };
  }
}

export function resumirEnQueVa(d: DatosEnQueVa): EnQueVa {
  // Con fecha para volver a contactarlo no hay nada que hacer hasta ese día (con una cita en pie, manda la cita).
  const sinCita = !d.citaPrueba || d.citaPrueba.estado === "no_asistio" || d.citaPrueba.estado === "pide_otra_fecha";
  if (d.volverEl && ["pendiente", "antecedentes", "citado"].includes(d.estado) && sinCita)
    return {
      titulo: `Quedó en volver a contactarlo el ${fechaEnTexto(d.volverEl)}`,
      detalle: "Ese día Gestivo le escribe. Hasta entonces no se le insiste.",
      deQuien: "fecha",
      antecedentes: d.estado === "antecedentes" ? antecedentesEnTexto(d.antecedentes) : null,
    };
  return { ...segunEtapa(d), antecedentes: d.estado === "antecedentes" ? antecedentesEnTexto(d.antecedentes) : null };
}

/** «¿Qué significa cada etapa?»: qué pasa en ella y cuándo pasa a la siguiente. */
export const AYUDA_ETAPAS: Record<ProcesoEstado, { que: string; avanza: string }> = {
  pendiente: {
    que: "Se reúnen los datos y la autorización, y se revisan los cuatro requisitos: edad, residencia, licencia (RUNT) y SIMIT.",
    avanza: "Pasa sola cuando los cuatro están en verde.",
  },
  antecedentes: {
    que: "Se consultan Policía, Procuraduría, Contraloría y RNMC, y se acuerda la cita a la prueba de manejo. Estar aquí no quiere decir que tenga una anotación.",
    avanza: "Con los antecedentes resueltos y la hoja de vida, se le pregunta si puede venir. Pasa cuando confirma la cita.",
  },
  citado: { que: "Confirmó la cita y se espera el día de la prueba de manejo.", avanza: "Pasa cuando se marca que llegó." },
  prueba_manejo: { que: "Llegó y el profesor lo evalúa.", avanza: "Si aprueba, va a los exámenes. Si le falta práctica, va a escuela." },
  en_escuela: { que: "Practica con el profesor antes de los exámenes. No todos pasan por aquí.", avanza: "Pasa a los exámenes cuando el profesor lo marca listo." },
  en_examenes: { que: "Va al laboratorio a los exámenes de la fase 1. También se le pregunta por la cuenta del banco y las rutas que conoce.", avanza: "Pasa sola cuando se registra «apto»." },
  en_examenes_fase2: { que: "Exámenes de la fase 2 y, al mismo tiempo, el reconocimiento de ruta con su encargado.", avanza: "Pasa con el «apto» de la fase 2." },
  reconocimiento_ruta: { que: "Los exámenes ya están y termina de conocer las rutas. Los reingresos no lo hacen.", avanza: "Pasa sola cuando cumple todo lo que se exige para contratar." },
  listo_contratar: { que: "Cumple todo. Gestión Humana lo revisa y da el visto bueno.", avanza: "Pasa cuando una persona lo contrata." },
  contratado: { que: "La selección terminó. El alta sigue en Recursos Humanos.", avanza: "Es la última etapa." },
  cierre: { que: "El proceso terminó sin contratar. La causa queda en la ficha.", avanza: "Se puede reabrir cambiando el estado." },
};
