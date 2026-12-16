import { test } from "node:test";
import assert from "node:assert/strict";
import { PROCESO_ESTADOS, type ResultadoPreseleccionGuardado } from "@/lib/contratacion/constants";
import { AYUDA_ETAPAS, resumirEnQueVa, type DatosEnQueVa } from "./en-que-va";
import { FALTA_PENDIENTE_A_MANO, FALTA_REINGRESO, faltasParaCitar } from "./fases";

const verde = { color: "verde" as const, motivo: "Cumple", origen: "verificado" as const };
const PASA: ResultadoPreseleccionGuardado = { edad: verde, residencia: verde, licencia: verde, simit: verde, global: "pasa", incumplido: null, evaluado_at: "2026-12-16T15:00:00Z" };
const FUENTES = ["Policía", "Procuraduría", "Contraloría", "RNMC"];
const LIMPIOS: DatosEnQueVa["antecedentes"] = { veredicto: "limpio", decision: null, fuentes: FUENTES.map((nombre) => ({ nombre, estado: "limpio" })), sinRespuesta: [] };
const d = (x: Partial<DatosEnQueVa>): DatosEnQueVa => ({
  estado: "antecedentes", hoy: "2026-12-16", hora: "14:00", causaCierre: null, asistente: "activo", autorizacion: "si", preseleccion: PASA, cierraSolo: false, croma: "activo", runt: "ok", simit: "ok",
  faltan: [], antecedentes: LIMPIOS, pregunta: null, citaPrueba: null, prueba: null, clases: { total: 0, listo: false }, citaFase1: null, citaFase2: null, fase1: null, fase2: null,
  reconocimiento: null, faltaContratar: [], vistoBueno: false, ...x,
});
const r = (x: Partial<DatosEnQueVa>) => resumirEnQueVa(d(x));
const PREGUNTA = { fecha: "2027-01-02", hora: "13:00", otraFecha: false, envio: "enviado", acepto: false, avisada: false, plan: { que: "recordar" as const, ya: false, motivo: null } };
const NUEVA = { que: "nueva_fecha" as const, ya: false, motivo: null };
const toca = (motivo: "pausado" | "limite" | "quedo_en_escribir" | "no_sigue") => ({ que: null, ya: false, motivo });

test("la pregunta de soporte: antecedentes limpios y solo falta que confirme la cita", () => {
  const x = r({ pregunta: { ...PREGUNTA, acepto: true } });
  assert.equal(x.titulo, "Falta que confirme la cita a la prueba de manejo");
  assert.equal(x.deQuien, "aspirante");
  assert.deepEqual(x.antecedentes, { texto: "Antecedentes limpios", tono: "bien" });
  assert.match(x.detalle, /sábado 2 de enero a la 1:00 p\. m\. Cuando/);
});

test("la pregunta de la cita según en qué quedó", () => {
  const borrador = r({ pregunta: { ...PREGUNTA, envio: "borrador", plan: { que: "reintentar", ya: false, motivo: null } } });
  assert.match(borrador.detalle, /p\. m\. Quedó como borrador en Comunicaciones\. Gestivo lo vuelve a enviar solo\./);
  assert.equal(borrador.deQuien, "gestivo");
  assert.match(r({ pregunta: PREGUNTA }).detalle, /Gestivo se lo recuerda solo/);
  assert.match(r({ pregunta: PREGUNTA }).titulo, /diga si puede venir/);
  assert.equal(r({ pregunta: { ...PREGUNTA, envio: "borrador" } }).titulo, "El mensaje de la cita no ha salido");
  const paso = r({ pregunta: { ...PREGUNTA, fecha: "2026-12-15", plan: NUEVA } });
  assert.equal(paso.deQuien, "gestivo");
  assert.match(paso.detalle, /propone otra fecha solo/);
  assert.match(r({ pregunta: { ...PREGUNTA, fecha: "2026-12-16", plan: NUEVA } }).titulo, /ya pasó/);
  const callado = r({ pregunta: { ...PREGUNTA, avisada: true, plan: NUEVA } });
  assert.equal(callado.titulo, "No ha contestado sobre la cita");
  assert.match(callado.detalle, /Ya se le recordó/);
  assert.equal(r({ pregunta: { ...PREGUNTA, otraFecha: true, plan: NUEVA } }).deQuien, "aspirante");
  // Lo que Gestivo no hace solo, con el porqué.
  assert.equal(r({ pregunta: { ...PREGUNTA, otraFecha: true, plan: toca("pausado") } }).deQuien, "gh");
  assert.match(r({ pregunta: { ...PREGUNTA, plan: toca("limite") } }).titulo, /llámelo/);
  assert.match(r({ pregunta: { ...PREGUNTA, fecha: "2026-12-15", plan: toca("pausado") } }).detalle, /está en pausa/);
  assert.equal(r({ pregunta: { ...PREGUNTA, otraFecha: true, plan: toca("quedo_en_escribir") } }).titulo, "Quedó en escribir cuando pueda venir");
  assert.match(r({ pregunta: { ...PREGUNTA, plan: toca("no_sigue") } }).titulo, /no sigue/);
});

test("una fuente que no responde no se confunde con una anotación", () => {
  const con = (estado: "error" | "pendiente") => ({ ...LIMPIOS!, veredicto: "pendiente" as const, fuentes: FUENTES.map((nombre) => ({ nombre, estado: nombre === "RNMC" ? estado : ("limpio" as const) })) });
  const mal = r({ antecedentes: con("error"), faltan: ["Los antecedentes todavía no terminan"] });
  assert.equal(mal.titulo, "No ha respondido: RNMC");
  assert.equal(mal.antecedentes?.tono, "espera");
  const va = r({ antecedentes: con("pendiente"), faltan: ["Los antecedentes todavía no terminan"] });
  assert.equal(va.titulo, "Consultando los antecedentes");
  assert.equal(va.deQuien, "gestivo");
});

test("una anotación: decide Gestión Humana; aprobada, sigue", () => {
  const a = { ...LIMPIOS!, veredicto: "revision" as const, fuentes: [{ nombre: "RNMC", estado: "hallazgo" as const, accion: "revision", motivo: "Riña en 2024." }] };
  const x = r({ antecedentes: a, faltan: ["falta el visto bueno"] });
  assert.equal(x.deQuien, "gh");
  assert.match(x.detalle, /^RNMC: Riña en 2024\. Se decide/);
  assert.equal(x.antecedentes?.tono, "revisar");
  assert.equal(r({ antecedentes: { ...a, decision: "aprobado" } }).titulo, "Listo para citar a la prueba de manejo");
});

test("los datos que faltan salen de las mismas faltas de la cita", () => {
  const faltan = faltasParaCitar({
    estado: "antecedentes", autorizacion: "si", reingreso: false, preseleccion: PASA, croma: "activo", antecedentes: { permite: true, veredicto: "limpio" },
    prefiltro: { cedula: "1", fecha_expedicion: "2010-01-01", edad: 30, ciudad: "Soledad" },
  });
  assert.equal(r({ faltan }).titulo, "Falta: la hoja de vida");
  assert.equal(r({ faltan }).deQuien, "aspirante");
  assert.equal(r({ faltan, asistente: "pausado" }).deQuien, "gh");
  assert.match(r({ faltan, asistente: "sin_chat" }).detalle, /^No tiene chat/);
});

test("reingreso y preselección", () => {
  assert.match(r({ faltan: [FALTA_REINGRESO] }).titulo, /reingreso/);
  const falta = { color: "pendiente" as const, motivo: "Sin consultar", origen: null };
  const pre = { ...PASA, simit: falta, global: "incompleto" as const };
  assert.equal(r({ estado: "pendiente", preseleccion: pre, simit: null }).titulo, "Consultando el SIMIT");
  assert.equal(r({ estado: "pendiente", preseleccion: pre, simit: "error" }).titulo, "No ha respondido el SIMIT");
  assert.equal(r({ estado: "pendiente", preseleccion: pre, croma: "pausado" }).deQuien, "gh");
  assert.match(r({ estado: "pendiente", faltan: [FALTA_PENDIENTE_A_MANO] }).titulo, /lo dejó quieto/);
  assert.match(r({ estado: "pendiente", autorizacion: null }).titulo, /autorice/);
  const rojo = { ...PASA, edad: { color: "rojo" as const, motivo: "Tiene 60 años.", origen: null }, global: "no_cumple" as const, incumplido: "edad" as const };
  assert.equal(r({ estado: "pendiente", preseleccion: rojo, cierraSolo: true }).deQuien, "gestivo");
  assert.equal(r({ estado: "pendiente", preseleccion: rojo }).deQuien, "gh");
});

test("de la cita a la contratación", () => {
  const cita = (estado: "programada" | "confirmada" | "asistio" | "no_asistio", fecha = "2026-12-17") => r({ estado: "citado", citaPrueba: { fecha, hora: "13:00:00", estado } });
  assert.equal(r({ estado: "citado" }).deQuien, "gh");
  assert.equal(cita("programada").deQuien, "aspirante");
  assert.equal(cita("confirmada").titulo, "Viene a la prueba de manejo el jueves 17 de diciembre a la 1:00 p. m.");
  assert.match(cita("confirmada", "2026-12-16").titulo, /era hoy/);
  assert.match(r({ pregunta: { ...PREGUNTA, envio: "borrador", fecha: "2026-12-03", plan: NUEVA } }).detalle, /Esa fecha ya pasó\. Gestivo le propone otra/);
  assert.equal(cita("asistio").deQuien, "profesor");
  assert.match(cita("confirmada", "2026-12-15").titulo, /ya pasó/);
  assert.equal(r({ estado: "prueba_manejo" }).deQuien, "profesor");
  assert.match(r({ estado: "en_escuela", clases: { total: 1, listo: false } }).detalle, /^Lleva 1 clase\./);
  assert.equal(r({ estado: "en_examenes", citaFase1: { fecha: "2026-12-18", ordenEnviada: true } }).deQuien, "fecha");
  assert.equal(r({ estado: "en_examenes", citaFase1: { fecha: "2026-12-15", ordenEnviada: true } }).deQuien, "laboratorio");
  assert.match(r({ estado: "en_examenes", citaFase1: { fecha: "2026-12-18", ordenEnviada: false } }).titulo, /no ha salido/);
  assert.match(r({ estado: "en_examenes_fase2", fase2: "no_apto" }).titulo, /fase 2: decida/);
  const rutas = { id: "rutas", nombre: "Reconocimiento de ruta terminado", detalle: "1 de 3" };
  const carpeta = { id: "carpeta", nombre: "Carpeta completa y validada", detalle: "Falta validar: RUT" };
  const x = r({ estado: "reconocimiento_ruta", fase2: "apto", reconocimiento: "en_curso", faltaContratar: [rutas, carpeta] });
  assert.equal(x.deQuien, "rutas");
  assert.match(x.detalle, /También falta: carpeta/);
  assert.equal(r({ estado: "reconocimiento_ruta", faltaContratar: [carpeta] }).deQuien, "gh");
  assert.match(r({ estado: "listo_contratar", vistoBueno: false }).titulo, /visto bueno/);
  assert.equal(r({ estado: "cierre", causaCierre: "Desistimiento" }).titulo, "Proceso cerrado: Desistimiento");
});

test("el resumen y la ayuda cubren todas las etapas, y solo «Antecedentes» dice cómo salieron", () => {
  for (const { value } of PROCESO_ESTADOS) {
    const x = r({ estado: value });
    assert.ok(x.titulo && x.detalle && !/undefined|null/.test(x.titulo + x.detalle), value);
    assert.equal(x.antecedentes !== null, value === "antecedentes", value);
    assert.ok(AYUDA_ETAPAS[value].que && AYUDA_ETAPAS[value].avanza, value);
  }
});
