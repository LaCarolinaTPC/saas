/**
 * Diagnóstico del correo de salida, paso a paso (30-nov-2026): configuración,
 * DNS, conexión al puerto, inicio de sesión SMTP, página de estado de Brevo,
 * registros del dominio remitente (SPF, DKIM, DMARC), la bitácora
 * `correo_envios` y, si se da un destinatario, un envío real por enviarCorreo
 * (el mismo camino que usa Gestivo, con sus reglas de desarrollo).
 *
 * Lo usan Selección › Tiempos y reglas › «Probar el correo» y
 * `npm run correo:diagnostico`. Nunca lanza. Solo servidor.
 */
import dns from "node:dns/promises";
import net from "node:net";
import nodemailer from "nodemailer";
import { esErrorDeCredenciales, interpretarEstadoBrevo, olvidarSaludCorreo, URL_ESTADO_BREVO } from "./salud";

export type NivelDiagnostico = "ok" | "aviso" | "error" | "info";

export interface PasoDiagnostico {
  id: string;
  titulo: string;
  /** El peor nivel de sus líneas. */
  nivel: NivelDiagnostico;
  lineas: { nivel: NivelDiagnostico; texto: string }[];
}

export interface DiagnosticoCorreo {
  pasos: PasoDiagnostico[];
  /** Lo que impide (o puede impedir) que el correo llegue. Vacío: todo bien. */
  problemas: string[];
  at: string;
}

const PESO: Record<NivelDiagnostico, number> = { info: 0, ok: 1, aviso: 2, error: 3 };

export async function diagnosticarCorreo(opciones: { para?: string | null } = {}): Promise<DiagnosticoCorreo> {
  const pasos: PasoDiagnostico[] = [];
  const problemas: string[] = [];
  const paso = (id: string, titulo: string) => {
    const p: PasoDiagnostico = { id, titulo, nivel: "info", lineas: [] };
    pasos.push(p);
    const linea = (nivel: NivelDiagnostico) => (texto: string) => {
      p.lineas.push({ nivel, texto });
      if (PESO[nivel] > PESO[p.nivel]) p.nivel = nivel;
    };
    return { ok: linea("ok"), aviso: linea("aviso"), error: linea("error"), info: linea("info") };
  };

  const { SMTP_HOST, SMTP_USER, SMTP_PASS, SMTP_FROM } = process.env;
  const puerto = Number(process.env.SMTP_PORT || 587);
  const brevo = /brevo|sendinblue/i.test(SMTP_HOST ?? "");
  const desarrollo = process.env.GESTIVO_ENTORNO?.trim().toLowerCase() === "desarrollo";

  // 1. Configuración ──────────────────────────────────────────────────────────
  const conf = paso("config", "Configuración");
  conf.info(`Entorno: ${desarrollo ? "desarrollo" : "producción"}`);
  conf.info(`Servidor: ${SMTP_HOST ?? "(falta SMTP_HOST)"}:${puerto}${puerto === 465 ? " (SSL directo)" : " (STARTTLS)"}`);
  conf.info(`Usuario: ${SMTP_USER ?? "(falta SMTP_USER)"}`);
  conf.info(`Clave: ${SMTP_PASS ? `${SMTP_PASS.length} caracteres${brevo ? (SMTP_PASS.startsWith("xsmtpsib-") ? ", clave SMTP de Brevo" : "") : ""}` : "(falta SMTP_PASS)"}`);
  conf.info(`Remitente: ${SMTP_FROM ?? "(falta SMTP_FROM)"}`);
  if (!SMTP_HOST || !SMTP_USER || !SMTP_PASS || !SMTP_FROM) {
    conf.error("Faltan variables SMTP: sin las cuatro, Gestivo no envía nada. Se ponen en .env.local y en Vercel.");
    problemas.push("El correo de salida no está configurado.");
    return { pasos, problemas, at: new Date().toISOString() };
  }
  if (SMTP_PASS !== SMTP_PASS.trim()) {
    conf.error("La clave tiene espacios al principio o al final.");
    problemas.push("La clave SMTP tiene espacios sobrantes.");
  }
  if (brevo && !SMTP_PASS.startsWith("xsmtpsib-")) {
    conf.aviso("La clave SMTP de Brevo empieza por «xsmtpsib-». Una que empieza por «xkeysib-» es de la API y no sirve aquí.");
    problemas.push("La clave no parece una clave SMTP de Brevo.");
  }
  const remitente = SMTP_FROM.match(/<([^>]+)>/)?.[1] ?? SMTP_FROM.replace(/"/g, "").trim();
  const dominio = remitente.split("@")[1]?.toLowerCase() ?? "";
  if (!dominio) {
    conf.error(`No se entiende la dirección del remitente: ${SMTP_FROM}`);
    problemas.push("SMTP_FROM mal escrito.");
  }
  const { enviarTodoEnDesarrollo } = await import("./enviar");
  if (desarrollo && enviarTodoEnDesarrollo()) {
    conf.aviso("Enviar todo en desarrollo está activado (CORREO_ENVIAR_TODO_DESARROLLO): los correos salen a sus destinatarios reales, igual que en producción.");
  } else if (desarrollo) {
    const { listasDePrueba } = await import("@/lib/entorno-pruebas");
    const correos = (await listasDePrueba()).correos;
    const desvio = process.env.CORREO_DESVIO_DESARROLLO?.trim();
    conf.info(`Correos de prueba (CORREO_PERMITIDOS_DESARROLLO): ${correos.join(", ") || "(ninguno)"}${desvio ? ` · desvío: ${desvio}` : ""}`);
    if (!desvio) conf.aviso("En desarrollo solo salen los correos a los correos de prueba. Los demás se bloquean a propósito y no quedan en la bitácora. Para que salgan todos: CORREO_ENVIAR_TODO_DESARROLLO=si en .env.local.");
  }

  // 2. DNS y conexión ─────────────────────────────────────────────────────────
  const red = paso("red", "DNS y conexión al servidor");
  try {
    const ips = await dns.lookup(SMTP_HOST, { all: true });
    red.ok(`${SMTP_HOST} → ${ips.map((x) => x.address).join(", ")}`);
  } catch (e) {
    red.error(`No se resuelve ${SMTP_HOST}: ${(e as Error).message}`);
    problemas.push("El nombre del servidor SMTP no se resuelve.");
  }
  const tiempo = await new Promise<number | null>((resolve) => {
    const t0 = Date.now();
    const s = net.connect({ host: SMTP_HOST, port: puerto, timeout: 8000 });
    s.once("connect", () => {
      s.destroy();
      resolve(Date.now() - t0);
    });
    s.once("timeout", () => {
      s.destroy();
      resolve(null);
    });
    s.once("error", () => resolve(null));
  });
  if (tiempo !== null) red.ok(`Puerto ${puerto} abierto (${tiempo} ms).`);
  else {
    red.error(`No hay conexión al puerto ${puerto}: un firewall puede bloquearlo. Con Brevo se puede probar 2525 o 465.`);
    problemas.push(`El puerto ${puerto} no responde.`);
  }

  // 3. Inicio de sesión ───────────────────────────────────────────────────────
  const sesion = paso("sesion", "Inicio de sesión SMTP (sin enviar nada)");
  const transporte = nodemailer.createTransport({
    host: SMTP_HOST,
    port: puerto,
    secure: puerto === 465,
    auth: { user: SMTP_USER, pass: SMTP_PASS },
    connectionTimeout: 10000,
    greetingTimeout: 10000,
    socketTimeout: 15000,
  });
  let sesionOk = false;
  try {
    await transporte.verify();
    sesionOk = true;
    sesion.ok("El servidor aceptó el usuario y la clave.");
  } catch (e) {
    const x = e as { code?: string; response?: string; message?: string };
    const texto = String(x.response ?? x.message ?? e).slice(0, 300);
    sesion.error(`Rechazado: ${texto}${x.code ? ` (${x.code})` : ""}`);
    if (esErrorDeCredenciales(`${x.code ?? ""} ${texto}`)) {
      sesion.info("Usuario o clave incorrectos, o la clave se desactivó o se regeneró. Revise Brevo › Settings › SMTP & API › SMTP. Si hay clave nueva, cámbiela en .env.local y en Vercel (y vuelva a desplegar).");
      problemas.push("El servidor rechaza el usuario o la clave (535).");
    } else problemas.push(`No se pudo iniciar sesión: ${texto}`);
  } finally {
    transporte.close();
  }

  // 4. Página de estado de Brevo ─────────────────────────────────────────────
  if (brevo) {
    const st = paso("brevo", "Página de estado de Brevo");
    try {
      const res = await fetch(`${URL_ESTADO_BREVO}/api/v2/summary.json`, { cache: "no-store", signal: AbortSignal.timeout(8000) });
      const json = (await res.json()) as { incidents?: { name?: string; status?: string }[] };
      const r = interpretarEstadoBrevo(json);
      if (r.estado === "operativo") st.ok(r.texto ?? "Operativa");
      else if (r.estado === "problemas") {
        st.error(`Con problemas: ${r.texto}`);
        problemas.push(`Brevo reporta problemas: ${r.texto}`);
      } else st.aviso(r.texto ?? "No se entendió la respuesta.");
      for (const inc of json.incidents ?? []) st.aviso(`Incidente abierto: ${inc.name} (${inc.status})`);
    } catch (e) {
      st.aviso(`No se pudo leer status.brevo.com: ${(e as Error).message}`);
    }
  }

  // 5. Dominio remitente ──────────────────────────────────────────────────────
  if (dominio) {
    const dom = paso("dominio", `Dominio del remitente (${dominio})`);
    const txt = async (n: string) => {
      try {
        return (await dns.resolveTxt(n)).map((r) => r.join(""));
      } catch {
        return [];
      }
    };
    const raiz = await txt(dominio);
    const spf = raiz.filter((r) => r.toLowerCase().startsWith("v=spf1"));
    if (!spf.length) dom.aviso(`Sin registro SPF. ${brevo ? "Con Brevo no impide la entrega (firma con DKIM), pero ayuda contra el spam: v=spf1 include:spf.brevo.com ~all (más los demás que envíen por el dominio, como Microsoft 365)." : "Puede hacer que el correo llegue a spam."}`);
    else if (brevo && !/sendinblue|brevo/i.test(spf.join(" "))) dom.aviso(`SPF sin Brevo: ${spf.join(" | ")}`);
    else dom.ok(`SPF: ${spf.join(" | ")}`);
    const dmarc = await txt(`_dmarc.${dominio}`);
    if (dmarc.length) dom.ok(`DMARC: ${dmarc.join(" | ")}`);
    else dom.aviso("Sin DMARC.");
    if (brevo) {
      const dkim: string[] = [];
      for (const k of ["brevo1._domainkey", "brevo2._domainkey", "mail._domainkey"]) {
        try {
          await dns.resolveCname(`${k}.${dominio}`);
          dkim.push(k);
        } catch {
          if ((await txt(`${k}.${dominio}`)).length) dkim.push(k);
        }
      }
      if (dkim.length) dom.ok(`DKIM de Brevo: ${dkim.join(", ")}`);
      else {
        dom.error("No aparece el DKIM de Brevo. Sin el dominio autenticado (Brevo › Senders, Domains & Dedicated IPs › Domains), Brevo puede aceptar el correo y no entregarlo.");
        problemas.push("El dominio remitente no tiene el DKIM de Brevo.");
      }
      if (raiz.some((r) => /brevo-code|sendinblue-code/i.test(r))) dom.ok("Dominio verificado en Brevo (brevo-code).");
    }
  }

  // 6. Bitácora ───────────────────────────────────────────────────────────────
  const bit = paso("bitacora", "Últimos envíos de Gestivo");
  try {
    const { createAdminClient } = await import("@/lib/supabase/admin");
    const { data, error } = await createAdminClient()
      .from("correo_envios")
      .select("created_at, resultado, asunto, error")
      .order("created_at", { ascending: false })
      .limit(10);
    if (error) bit.aviso(`No se pudo leer la bitácora (¿falta la migración 20261127215621 en esta base?): ${error.message}`);
    else if (!data?.length) bit.info("Sin envíos anotados.");
    else {
      const fallidos = data.filter((r) => r.resultado === "fallido");
      bit.info(`Últimos ${data.length}: ${data.length - fallidos.length} enviados, ${fallidos.length} fallidos.`);
      for (const r of data) {
        const f = new Date(r.created_at as string).toLocaleString("es-CO", { timeZone: "America/Bogota", dateStyle: "short", timeStyle: "short" });
        const t = `${f} · ${String(r.asunto ?? "").slice(0, 90)}${r.error ? ` — ${r.error}` : ""}`;
        if (r.resultado === "enviado") bit.ok(t);
        else bit.error(t);
      }
      if (data[0]?.resultado === "fallido") problemas.push(`El último envío de Gestivo falló: ${data[0].error}`);
    }
  } catch (e) {
    bit.aviso(`No se pudo leer la bitácora: ${(e as Error).message}`);
  }

  // 7. Envío real ─────────────────────────────────────────────────────────────
  const para = opciones.para?.trim().toLowerCase();
  if (para) {
    const env = paso("envio", `Envío de prueba a ${para}`);
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(para)) {
      env.error("La dirección no es válida.");
      problemas.push("Destinatario de prueba no válido.");
    } else if (!sesionOk) {
      env.error("No se intentó: el inicio de sesión falló.");
    } else {
      const { enviarCorreo } = await import("./enviar");
      const ahora = new Date().toLocaleString("es-CO", { timeZone: "America/Bogota" });
      const r = await enviarCorreo({
        para: [para],
        asunto: `Prueba de correo de Gestivo — ${ahora}`,
        texto: `Este es un correo de prueba de Gestivo (Selección › Tiempos y reglas › Probar el correo).\n\nSi lo recibió, el correo de salida funciona.\n\nServidor: ${SMTP_HOST}:${puerto}\nRemitente: ${SMTP_FROM}\nEntorno: ${desarrollo ? "desarrollo" : "producción"}\nHora: ${ahora}`,
      });
      if (r.ok) {
        env.ok("El servidor lo aceptó. Debe llegar en un minuto o dos; si no, revise spam.");
        if (r.id) env.info(`Identificador: ${r.id} (para buscarlo en Brevo › Transactional › Logs, que dice si se entregó, rebotó o se bloqueó).`);
      } else if (/^En desarrollo/.test(r.error)) {
        // El bloqueo de desarrollo no es una falla del correo.
        env.aviso(`No se envió: en desarrollo solo salen los correos a los correos de prueba, y ${para} no está en la lista.`);
        env.info("Para que salgan todos los correos en desarrollo, ponga CORREO_ENVIAR_TODO_DESARROLLO=si en .env.local; para una sola dirección, agréguela a CORREO_PERMITIDOS_DESARROLLO.");
      } else {
        env.error(r.error);
        if (/sender|not (valid|verified|allowed)/i.test(r.error)) env.info(`El remitente ${remitente} no está verificado en Brevo › Senders.`);
        problemas.push(`El envío de prueba no salió: ${r.error}`);
      }
    }
  }

  // Que la barra de estado vuelva a revisar con lo que se acaba de ver.
  olvidarSaludCorreo();
  return { pasos, problemas, at: new Date().toISOString() };
}
