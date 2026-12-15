/**
 * Los pasos de la reactivación (silencio del aspirante) en palabras, para el
 * chat de prueba: lo que saldría, cómo y cuándo. Lo usan «Simular silencio»
 * y el simulador del cron (27-nov-2026). Solo servidor.
 */
import { leerConfigSeguimiento } from "@/lib/comunicaciones/seguimiento-ejecutar";
import { leerAjustes, leerMensajes, leerReglas, valoresFijos } from "./servidor";
import { motivoParaNoEscribir, soloFaltaHojaDeVida } from "./a-quien-escribir";
import type { DatosPrefiltro } from "./extraccion";
import { NOMBRE_DE_RESPALDO, primerNombre, renderizarConLineas, parametrosPlantilla } from "./mensajes";
import { tiemposDesdeAjustes } from "./reactivacion";
import { simularSilencio } from "./simulacion";

export interface PasoSilencio {
  horas: number;
  accion: "aviso1" | "aviso2" | "llamar" | "incomunicado";
  /** Cómo saldría: texto libre, plantilla de Meta, borrador para revisar, o no sale. */
  como: "texto" | "plantilla" | "borrador" | "no_sale" | "marca";
  plantilla: string | null;
  estadoPlantilla: string | null;
  texto: string | null;
  nota: string;
}

export async function pasosDeSilencio(p: {
  horas: number;
  ahora?: string | null;
  hojaVida: boolean;
  buscaTrabajo: boolean;
  nombre: string | null;
  /** Los datos del chat, para decir lo mismo que el cron (15-dic-2026): a quién no se le escribe y con qué texto. */
  prefiltro?: Partial<DatosPrefiltro> | null;
}): Promise<{ ok: true; pasos: PasoSilencio[]; horario: string } | { ok: false; error: string }> {
  const horas = Math.min(Math.max(Number(p.horas) || 0, 1), 24 * 14);
  const ahora = p.ahora ? new Date(p.ahora) : new Date();
  const [ajustes, mensajes, seguimiento, reglas] = await Promise.all([leerAjustes(), leerMensajes(), leerConfigSeguimiento(), leerReglas().catch(() => null)]);
  if (!mensajes.length) return { ok: false, error: "Falta aplicar la migración del catálogo de selección." };
  const tiempos = tiemposDesdeAjustes(ajustes, seguimiento.config);
  const { pasos } = simularSilencio({
    horas,
    ahora: Number.isNaN(ahora.getTime()) ? new Date() : ahora,
    tiempos,
    hojaVida: !!p.hojaVida,
    buscaTrabajo: p.buscaTrabajo && !(p.prefiltro && motivoParaNoEscribir({ preseleccion: null, prefiltro: p.prefiltro, reglas, ahora })),
    procesoEstado: null,
  });
  const valores = { ...valoresFijos(ajustes), nombre: primerNombre(p.nombre ?? undefined) };
  // Si falta algo más que la hoja de vida, el primer aviso lleva el texto general y no se repite en el segundo.
  const general = !!p.prefiltro && !soloFaltaHojaDeVida(p.prefiltro);
  const salida: PasoSilencio[] = pasos.filter((x) => !(general && x.accion === "aviso2")).map((x) => {
    if (x.accion === "llamar") {
      return { ...x, como: "marca", plantilla: null, estadoPlantilla: null, texto: null, nota: "El chat queda marcado «Llamar» en la bandeja para que Gestión Humana lo llame." };
    }
    if (x.accion === "incomunicado") {
      return { ...x, como: "marca", plantilla: null, estadoPlantilla: null, texto: null, nota: "El proceso se cierra con la causa «Incomunicado» (queda en el historial)." };
    }
    const primero = mensajes.find((y) => y.clave === "reactivacion_1")!;
    const segundo = mensajes.find((y) => y.clave === "reactivacion_2")!;
    const m = x.accion === "aviso2" ? segundo : general ? { ...segundo, modo: primero.modo } : primero;
    let texto = renderizarConLineas(m.texto, valores);
    // Variables del texto que quedan vacías (27-nov-2026): la observación lo dice, para que se vea al probar.
    const vacias = [...new Set([...m.texto.matchAll(/\{([a-z_]+)\}/g)].map((g) => g[1]))].filter((k) => !String((valores as Record<string, unknown>)[k] ?? "").trim());
    const falta = (como: "texto" | "plantilla" | "borrador") =>
      vacias.length
        ? ` Falta ${vacias.map((k) => `{${k}}`).join(", ")}: ${
            como === "plantilla" && vacias.every((k) => k === "nombre")
              ? `la plantilla sale con «${NOMBRE_DE_RESPALDO}» en su lugar (Meta no acepta variables vacías).`
              : "esa parte se quita del mensaje («Hola, {nombre}.» queda «Hola.»). Revise que el chat tenga el dato."
          }`
        : "";
    // A las 24 h o más sin que el aspirante escriba, la ventana de WhatsApp ya está cerrada.
    const ventanaAbierta = x.horas < 23.75;
    if (m.modo === "revisar") {
      return { ...x, como: "borrador", plantilla: m.plantilla_nombre, estadoPlantilla: m.plantilla_estado, texto, nota: `Queda sugerido en el chat de la bandeja para que una persona lo revise y lo envíe.${falta("borrador")}` };
    }
    if (ventanaAbierta) return { ...x, como: "texto", plantilla: null, estadoPlantilla: null, texto, nota: `Sale como mensaje normal (la ventana de 24 h sigue abierta).${falta("texto")}` };
    const aprobada = m.plantilla_estado === "APPROVED";
    const params = parametrosPlantilla(m.plantilla_variables, valores);
    if (!aprobada) {
      return { ...x, como: "no_sale", plantilla: m.plantilla_nombre, estadoPlantilla: m.plantilla_estado, texto, nota: "No sale: la ventana está cerrada y Meta todavía no aprueba la plantilla. Se reintenta cada 15 minutos." };
    }
    if (!params) {
      return { ...x, como: "no_sale", plantilla: m.plantilla_nombre, estadoPlantilla: m.plantilla_estado, texto, nota: "No sale: falta el nombre del aspirante para la plantilla." };
    }
    // Como plantilla, el nombre que falta va como «qué tal»: se muestra tal cual saldría.
    if (vacias.includes("nombre")) texto = renderizarConLineas(m.texto, { ...valores, nombre: NOMBRE_DE_RESPALDO });
    return { ...x, como: "plantilla", plantilla: m.plantilla_nombre, estadoPlantilla: m.plantilla_estado, texto, nota: `Sale como plantilla aprobada de Meta.${falta("plantilla")}` };
  });
  return { ok: true, pasos: salida, horario: `${seguimiento.config.horaDesde} a ${seguimiento.config.horaHasta}` };
}
