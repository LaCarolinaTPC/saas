import { test } from "node:test";
import assert from "node:assert/strict";
import { esErrorDeDato, evaluarCroma, evaluarEventos, evaluarIa, fallaDefinitivaIa, interpretarPaginaEstado } from "./estado-servicios";

const ahora = new Date("2026-11-24T15:00:00Z");
const hace = (min: number) => new Date(ahora.getTime() - min * 60_000).toISOString();

test("estado de servicios: fallando con 3 errores seguidos recientes", () => {
  const r = evaluarEventos([{ ok: false, at: hace(5), error: "timeout" }, { ok: false, at: hace(20) }, { ok: false, at: hace(40) }, { ok: true, at: hace(60) }], ahora);
  assert.equal(r.nivel, "fallando");
  assert.equal(r.seguidos, 3);
  assert.equal(r.ultimoError?.texto, "timeout");
  assert.equal(r.ultimoOkAt, hace(60));
});

test("estado de servicios: un error suelto o errores viejos no son «fallando»", () => {
  assert.equal(evaluarEventos([{ ok: false, at: hace(5) }, { ok: true, at: hace(10) }, { ok: true, at: hace(20) }], ahora).nivel, "ok");
  // Tres seguidos pero hace más de 3 horas (y nada desde entonces): no se avisa.
  assert.equal(evaluarEventos([{ ok: false, at: hace(200) }, { ok: false, at: hace(210) }, { ok: false, at: hace(220) }], ahora).nivel, "ok");
  assert.equal(evaluarEventos([], ahora).nivel, "sin_datos");
});

test("estado de servicios: la mitad de los intentos de la última hora fallaron", () => {
  const ev = [
    { ok: true, at: hace(1) },
    ...[5, 10, 15, 20, 25].map((m) => ({ ok: false, at: hace(m) })),
    ...[30, 35, 40].map((m) => ({ ok: true, at: hace(m) })),
  ];
  const r = evaluarEventos(ev, ahora);
  assert.equal(r.seguidos, 0);
  assert.equal(r.nivel, "fallando");
  assert.equal(r.errores24h, 5);
  assert.equal(r.total24h, 9);
});

const SIN_SALDO = "OpenRouter no transcribió (402): Insufficient credits. Add more using https://openrouter.ai/settings/credits";
const ia = (fuente: string, proveedor: string, ok: boolean, min: number, error: string | null = null) => ({ fuente, proveedor, modelo: proveedor === "anthropic" ? "claude-haiku-5-5" : "gpt4o_mini", ok, at: hace(min), error });

test("IA por uso: las notas de voz sin saldo se avisan aunque el chat responda bien", () => {
  // El caso real del 30-nov al 7-dic-2026.
  const chat = [1, 2, 3, 4].map((m) => ia("chat", "anthropic", true, m));
  const r = evaluarIa([...chat, ia("voz", "openrouter", false, 30, SIN_SALDO), ia("documentos", "anthropic", true, 50)], chat, ahora);
  assert.equal(r.resumen.nivel, "fallando");
  assert.equal(r.resumen.nombre, "IA › Notas de voz (OpenRouter)");
  assert.match(r.resumen.consejo ?? "", /OpenRouter no tiene saldo: hay que recargarlo en openrouter\.ai/);
  assert.match(r.resumen.consejo ?? "", /pide que se los escriban/);
  assert.deepEqual(r.partes.map((p) => [p.id, p.nivel]), [["voz", "fallando"], ["chat", "ok"], ["documentos", "ok"]]);
});

test("IA por uso: sin saldo, el aviso no caduca a las 3 horas; se quita cuando vuelve a responder", () => {
  assert.equal(evaluarIa([ia("voz", "openrouter", false, 20 * 60, SIN_SALDO)], [], ahora).resumen.nivel, "fallando");
  assert.equal(evaluarIa([ia("voz", "openrouter", false, 8 * 24 * 60, SIN_SALDO)], [], ahora).resumen.nivel, "sin_datos");
  assert.equal(evaluarIa([ia("voz", "openrouter", true, 5), ia("voz", "openrouter", false, 30, SIN_SALDO)], [{ ok: true, at: hace(5) }], ahora).resumen.nivel, "ok");
});

test("IA por uso: Haiku caído en el chat, y un error suelto no avisa", () => {
  const caido = "Anthropic o el modelo «claude-haiku-5-5» no está disponible en este momento. Intenta de nuevo en unos minutos (HTTP 529).";
  const r = evaluarIa([5, 10, 15].map((m) => ia("chat", "anthropic", false, m, caido)), [5, 10, 15].map((m) => ({ ok: false, at: hace(m), error: caido })), ahora);
  assert.equal(r.resumen.nombre, "IA › Chat con los aspirantes (Claude · claude-haiku-5-5)");
  assert.match(r.resumen.consejo ?? "", /puede ser pasajero/);
  assert.match(r.resumen.consejo ?? "", /Requieren humano/);
  assert.equal(evaluarIa([ia("chat", "anthropic", false, 5, caido), ia("chat", "anthropic", true, 8)], [{ ok: true, at: hace(1) }], ahora).resumen.nivel, "ok");
});

test("IA por uso: sin la tabla de llamadas sigue valiendo lo del asistente", () => {
  const r = evaluarIa([], [5, 10, 15].map((m) => ({ ok: false, at: hace(m), error: "x" })), ahora);
  assert.equal(r.resumen.nivel, "fallando");
  assert.equal(r.resumen.nombre, "Asistente de IA");
});

test("IA: qué es falta de saldo o de clave y qué es pasajero", () => {
  assert.equal(fallaDefinitivaIa("Anthropic no tiene saldo. Hay que recargar créditos en x (HTTP 400)."), "saldo");
  assert.equal(fallaDefinitivaIa("La API key de OpenRouter llegó a su límite de gasto. Súbelo en openrouter.ai"), "saldo");
  assert.equal(fallaDefinitivaIa("La API key de Anthropic no es válida o fue revocada. Revísala (HTTP 401)."), "clave");
  assert.equal(fallaDefinitivaIa("Anthropic tardó demasiado en responder."), null);
});

test("alerta de IA: si en el mismo episodio empieza a fallar otro uso, se avisa de una vez", async () => {
  const { errorDeEpisodio, usosNuevosIa } = await import("./alerta-servicios");
  const voz = evaluarIa([ia("voz", "openrouter", false, 30, SIN_SALDO)], [], ahora);
  const s1 = { id: "ia" as const, ...voz.resumen, partes: voz.partes };
  const guardado = errorDeEpisodio(s1);
  assert.match(guardado ?? "", /^\[voz\] OpenRouter/);
  assert.deepEqual(usosNuevosIa(s1, guardado), []);
  const dos = evaluarIa([ia("voz", "openrouter", false, 30, SIN_SALDO), ...[1, 2, 3].map((m) => ia("chat", "anthropic", false, m, "timeout"))], [], ahora);
  assert.deepEqual(usosNuevosIa({ id: "ia", partes: dos.partes }, guardado), ["chat"]);
  assert.deepEqual(usosNuevosIa({ id: "croma", partes: dos.partes }, null), []);
});

test("alerta por correo (10-dic-2026): dice solo la fuente que falla, con lo suyo", async () => {
  const { armarCorreoAlerta, errorDeEpisodio, partesNuevas } = await import("./alerta-servicios");
  const err = "Procuraduría is temporarily unavailable right now. This is usually brief, so try the same request again in a few seconds.";
  const filas = [
    ...Array.from({ length: 30 }, (_, i) => ({ fuente: "procuraduria", ok: false, at: hace(i * 2), error: err })),
    { fuente: "runt", ok: true, at: hace(15) },
    { fuente: "policia", ok: true, at: hace(25) },
  ];
  const c = evaluarCroma(filas, ahora);
  const s = { id: "croma" as const, ...c.resumen, partes: c.partes };
  const fallan = c.partes.filter((p) => p.nivel === "fallando");
  const correo = armarCorreoAlerta("falla", s, { desarrollo: false, url: "u", partes: fallan });
  assert.equal(correo.asunto, "Gestivo: Croma › Procuraduría está fallando");
  assert.match(correo.texto, /• Procuraduría: 30 errores seguidos/);
  assert.match(correo.texto, /no está disponible por ahora, según Croma/);
  assert.doesNotMatch(correo.texto, /intentos fallaron en las últimas 24 horas/);
  assert.match(correo.texto, /No se repite cada vez que falla/);
  // Se guardan las fuentes; si después cae también el RNMC, es una falla nueva (se avisa de una vez).
  const guardado = errorDeEpisodio(s);
  assert.match(guardado ?? "", /^\[procuraduria\] /);
  assert.deepEqual(partesNuevas(s, guardado), []);
  const dos = evaluarCroma([...filas, ...[1, 2, 3].map((m) => ({ fuente: "rnmc", ok: false, at: hace(m), error: "502" }))], ahora);
  assert.deepEqual(partesNuevas({ id: "croma", partes: dos.partes }, guardado), ["rnmc"]);
  // Un episodio viejo (sin las fuentes guardadas) no repite el aviso.
  assert.deepEqual(partesNuevas({ id: "croma", partes: dos.partes }, "timeout"), []);
});

test("alerta por correo (10-dic-2026): «volvió a funcionar» solo con evidencia, no por unas horas sin consultas", async () => {
  const { cierreDelEpisodio, nombreRecuperado } = await import("./alerta-servicios");
  const episodio = { ultimo_error: "[procuraduria] no está disponible", ultimo_aviso_at: hace(60) };
  const fallas = Array.from({ length: 5 }, (_, i) => ({ fuente: "procuraduria", ok: false, at: hace(200 + i * 5), error: "502" }));
  const demas = [{ fuente: "runt", ok: true, at: hace(10) }, { fuente: "runt", ok: true, at: hace(20) }];
  // Más de 3 horas sin consultar la Procuraduría: ya no está «fallando», pero tampoco se recuperó.
  const noche = evaluarCroma([...fallas, ...demas], ahora);
  const sNoche = { id: "croma" as const, ...noche.resumen, partes: noche.partes };
  assert.notEqual(sNoche.nivel, "fallando");
  assert.equal(cierreDelEpisodio(sNoche, episodio, ahora).accion, "sigue");
  // Una sola respuesta buena entre errores: todavía no.
  const una = evaluarCroma([{ fuente: "procuraduria", ok: true, at: hace(40) }, ...fallas, ...demas], ahora);
  assert.equal(cierreDelEpisodio({ id: "croma", ...una.resumen, partes: una.partes }, episodio, ahora).accion, "sigue");
  // Dos buenas seguidas y el último error hace más de 30 minutos: volvió a funcionar, con su nombre.
  const dos = evaluarCroma([{ fuente: "procuraduria", ok: true, at: hace(10) }, { fuente: "procuraduria", ok: true, at: hace(40) }, ...fallas, ...demas], ahora);
  const c = cierreDelEpisodio({ id: "croma", ...dos.resumen, partes: dos.partes }, episodio, ahora);
  assert.equal(c.accion, "recuperado");
  assert.equal(nombreRecuperado({ id: "croma", nombre: dos.resumen.nombre }, c.partes), "Croma › Procuraduría");
  // Tres días sin fallar ni recuperarse (no se volvió a consultar): se cierra sin correo.
  assert.equal(cierreDelEpisodio(sNoche, { ...episodio, ultimo_aviso_at: hace(4 * 24 * 60) }, ahora).accion, "cerrar");
  // WhatsApp (sin partes): dos envíos buenos seguidos.
  const wa = evaluarEventos([{ ok: true, at: hace(5) }, { ok: true, at: hace(45) }, { ok: false, at: hace(50), error: "x" }], ahora);
  assert.equal(cierreDelEpisodio({ id: "whatsapp", ...wa }, { ultimo_error: "x", ultimo_aviso_at: hace(60) }, ahora).accion, "recuperado");
});

test("alerta por correo: en pruebas lo dice en el asunto y al comienzo; en producción no", async () => {
  const { armarCorreoAlerta } = await import("./alerta-servicios");
  const s = { nombre: "Croma (RUNT, SIMIT y antecedentes)", seguidos: 4, errores24h: 6, total24h: 18, ultimoError: { texto: "timeout", at: hace(5) }, ultimoOkAt: hace(90), consejo: "Páuselo." };
  const dev = armarCorreoAlerta("falla", s, { desarrollo: true, url: "http://x/estado" });
  assert.match(dev.asunto, /^\[PRUEBAS\] Gestivo: Croma .* está fallando$/);
  assert.match(dev.texto, /ENTORNO DE PRUEBAS/);
  assert.match(dev.html, /ENTORNO DE PRUEBAS/);
  assert.match(dev.texto, /4 errores seguidos · 6 de 18/);
  assert.match(dev.texto, /timeout/);
  const prod = armarCorreoAlerta("falla", s, { desarrollo: false, url: "http://x/estado" });
  assert.doesNotMatch(prod.asunto, /PRUEBAS/);
  assert.doesNotMatch(prod.texto, /ENTORNO DE PRUEBAS/);
  const ok = armarCorreoAlerta("recuperado", s, { desarrollo: false, url: "http://x", desdeAt: hace(120) });
  assert.match(ok.asunto, /volvió a funcionar/);
  assert.equal(armarCorreoAlerta("recordatorio", s, { desarrollo: false, url: "u" }).asunto, "Gestivo: Croma (RUNT, SIMIT y antecedentes) sigue fallando");
});

test("estado de servicios: una fuente de Croma caída entre respuestas buenas de las demás (RNMC, 26-nov-2026)", () => {
  const filas = [
    { fuente: "rnmc", ok: false, at: hace(5), error: "The operation was aborted due to timeout" },
    { fuente: "runt", ok: true, at: hace(7) },
    { fuente: "rnmc", ok: false, at: hace(50), error: "The operation was aborted due to timeout" },
    { fuente: "rnmc", ok: false, at: hace(53), error: "The operation was aborted due to timeout" },
    { fuente: "policia", ok: true, at: hace(54) },
    { fuente: "contraloria", ok: true, at: hace(55) },
    { fuente: "rnmc", ok: false, at: hace(56), error: "The operation was aborted due to timeout" },
    { fuente: "simit", ok: true, at: hace(57) },
  ];
  // Juntas, como antes, nunca suman tres errores seguidos.
  assert.equal(evaluarEventos(filas, ahora).nivel, "ok");
  const r = evaluarCroma(filas, ahora);
  assert.equal(r.resumen.nivel, "fallando");
  assert.equal(r.resumen.nombre, "Croma › RNMC (medidas correctivas)");
  assert.match(r.resumen.consejo ?? "", /Lo revisé a mano/);
  assert.equal(r.resumen.seguidos, 4);
  assert.equal(r.partes[0].id, "rnmc");
  assert.equal(r.partes.find((p) => p.id === "runt")?.nivel, "ok");
});

test("estado de servicios: errores de dato (fecha que no coincide, RNMC sin nombre) no son caídas", () => {
  assert.equal(esErrorDeDato("La fecha de expedición 2004-12-02 no coincide con la cédula según el RNMC."), true);
  assert.equal(esErrorDeDato("El RNMC respondió sin el nombre de la persona y el RUNT no la ha confirmado"), true);
  assert.equal(esErrorDeDato("The operation was aborted due to timeout"), false);
  const filas = [1, 2, 3, 4].map((i) => ({ fuente: "rnmc", ok: false, at: hace(i * 5), error: "La fecha de expedición no coincide con la cédula según el RNMC." }));
  assert.equal(evaluarCroma(filas, ahora).resumen.nivel, "ok");
});

test("estado de servicios: una fuente caída con muchos reintentos no es «todo Croma» (10-dic-2026)", () => {
  // La Procuraduría falló 30 veces en la última hora (reintentos); las demás respondieron bien.
  const filas = [
    ...Array.from({ length: 30 }, (_, i) => ({ fuente: "procuraduria", ok: false, at: hace(i * 2), error: "Procuraduría is temporarily unavailable right now. This is usually brief, so try the same request again in a few seconds." })),
    { fuente: "runt", ok: true, at: hace(15) },
    { fuente: "simit", ok: true, at: hace(20) },
    { fuente: "policia", ok: true, at: hace(25) },
  ];
  const r = evaluarCroma(filas, ahora);
  assert.equal(r.resumen.nivel, "fallando");
  assert.equal(r.resumen.nombre, "Croma › Procuraduría");
  assert.doesNotMatch(r.resumen.consejo ?? "", /páuselo/);
  assert.match(r.resumen.consejo ?? "", /Lo revisé a mano/);
  assert.match(r.resumen.ultimoError?.texto ?? "", /^Procuraduría no está disponible por ahora, según Croma/);
  assert.equal(r.partes.filter((p) => p.nivel === "ok").length, 3);
});

test("estado de servicios: tres fuentes caídas a la vez es Croma completo (consejo de pausar)", () => {
  const filas = ["rnmc", "policia", "simit"].flatMap((fuente) => [1, 2, 3].map((i) => ({ fuente, ok: false, at: hace(i * 3), error: "502" })));
  const r = evaluarCroma(filas, ahora);
  assert.equal(r.resumen.nivel, "fallando");
  assert.equal(r.resumen.nombre, "Croma (RUNT, SIMIT y antecedentes)");
  assert.match(r.resumen.consejo ?? "", /páuselo/);
});

test("página de estado de Croma (27-nov-2026): operativa, con problemas o ilegible", () => {
  assert.deepEqual(interpretarPaginaEstado("<html><h1>Croma Status</h1><div>All Systems Operational</div><span>API</span><span>Operational</span></html>"), { estado: "operativo", texto: "All Systems Operational" });
  assert.equal(interpretarPaginaEstado("<div>API</div><div>Major Outage</div>").estado, "problemas");
  assert.equal(interpretarPaginaEstado("<p>Degraded Performance</p>").texto, "Degraded Performance");
  assert.equal(interpretarPaginaEstado("<p>Hola</p>").estado, "desconocido");
});

test("IA por uso: si el saldo de OpenRouter está bien después de la falla, se quita el aviso sin esperar otro audio", () => {
  const sinSaldo = [ia("voz", "openrouter", false, 30, SIN_SALDO), ia("voz", "openrouter", false, 90, SIN_SALDO)];
  const revisado = (ok: boolean, min: number) => [{ proveedor: "openrouter", ok, at: new Date(ahora.getTime() - min * 60_000).toISOString() }];
  // Clave nueva con saldo, revisada hace 1 minuto.
  const r = evaluarIa(sinSaldo, [], ahora, revisado(true, 1));
  assert.notEqual(r.resumen.nivel, "fallando");
  assert.equal(r.resumen.consejo, null);
  assert.equal(r.partes[0].nivel, "ok");
  assert.equal(r.partes[0].seguidos, 0);
  // La revisión dice que no hay saldo, o es de antes de la falla: sigue el aviso.
  assert.equal(evaluarIa(sinSaldo, [], ahora, revisado(false, 1)).resumen.nivel, "fallando");
  assert.equal(evaluarIa(sinSaldo, [], ahora, revisado(true, 60)).resumen.nivel, "fallando");
  // La revisión es de OpenRouter: no tapa una falla de otro proveedor.
  const claveOpenAi = [ia("voz", "openai", false, 30, "OpenAI no transcribió (401): Incorrect API key")];
  assert.equal(evaluarIa(claveOpenAi, [], ahora, revisado(true, 1)).resumen.nivel, "fallando");
  // Un error pasajero (no de saldo ni clave) no lo borra la revisión: se evalúa como siempre.
  const caidos = [5, 10, 15].map((m) => ia("voz", "openrouter", false, m, "OpenRouter no respondió (HTTP 503)"));
  assert.equal(evaluarIa(caidos, [], ahora, revisado(true, 1)).resumen.nivel, "fallando");
});

test("alerta por correo (10-dic-2026): el primer recordatorio a las 6 horas, después uno al día", async () => {
  const { horasParaRecordar } = await import("./alerta-servicios");
  assert.equal(horasParaRecordar(1), 6);
  assert.equal(horasParaRecordar(2), 24);
  assert.equal(horasParaRecordar(14), 24);
});
