/**
 * Ajustes de la selección (N5, B1): tiempos, reglas del semáforo y datos fijos,
 * cada uno con su valor sugerido. Validación pura de lo que edita Gestión
 * Humana, para que nada quede sin sentido (por ejemplo, edad mínima mayor que
 * la máxima o una hora mal escrita).
 */
import { MODOS_PEDIR } from "./dia-contratacion";

export interface AjusteSeleccion {
  clave: string;
  grupo: "tiempo" | "regla" | "dato";
  nombre: string;
  orden: number;
  valor: unknown;
  valor_sugerido: unknown;
  /** horas | dias | minutos | hora | numero | pesos | lista | texto */
  unidad: string;
  origen: string | null;
  entrega: number;
  actualizado_por: string | null;
  updated_at: string;
}

/** Límites razonables por clave (lo demás se valida por unidad). */
const RANGOS: Record<string, [number, number]> = {
  reactivacion_aviso1_horas: [1, 168],
  reactivacion_aviso2_horas: [1, 336],
  reactivacion_llamar_horas: [1, 336],
  incomunicado_dias: [1, 60],
  // 0 = no cerrar los chats por inactividad (30-nov-2026).
  chat_cierre_inactividad_dias: [0, 365],
  // 0 = la IA no retoma sola los chats que pasó a una persona (9-dic-2026).
  chat_retomar_ia_horas: [0, 23],
  tolerancia_inasistencia_minutos: [0, 240],
  // Desde la hora de la cita; tiene que salir el mismo día (15-dic-2026).
  aviso_inasistencia_minutos: [30, 480],
  preseleccion_cierre_minutos: [5, 1440],
  reprogramaciones_max: [0, 10],
  documentos_pendientes_dias: [1, 30],
  edad_minima: [16, 70],
  edad_maxima: [18, 80],
  simit_tope: [0, 100_000_000],
  experiencia_meses: [0, 240],
  // Entrega 3.
  ant_contraloria_anios_tolerado: [0, 50],
  ant_rnmc_max_toleradas: [0, 50],
  trm: [500, 20_000],
  // 28-dic-2026: reintentos de las fuentes y quien vive lejos.
  fuente_reintento1_minutos: [5, 1440],
  fuente_reintento2_minutos: [5, 1440],
  fuente_reintento3_minutos: [5, 1440],
  fuente_reintento_despues_horas: [1, 72],
  lejos_preguntar_dias: [1, 60],
  lejos_preguntar_veces: [1, 5],
};

const RANGO_UNIDAD: Record<string, [number, number]> = {
  horas: [0, 720],
  dias: [0, 365],
  minutos: [0, 1440],
  numero: [0, 1000],
  pesos: [0, 1_000_000_000],
  // 24-nov-2026: umbrales de las alertas y cortes de la psicotécnica.
  porcentaje: [0, 100],
  // 10-dic-2026: el valor del plan de Croma (con decimales, p. ej. 49,99).
  dolares: [0, 100_000],
};

/**
 * Ajustes de unidad «opcion»: se elige uno de estos valores. Hoy, qué hace
 * Gestivo con un hallazgo de antecedentes (src/lib/seleccion/antecedentes.ts).
 */
const ACCIONES_HALLAZGO: Record<string, string> = {
  tolera: "Pasa solo",
  revision: "Revisión manual",
  descarta: "Propone cierre",
};
/** Si la fuente no responde (25-nov-2026; antes, el sí/no «obligatoria»). */
const ACCIONES_SIN_RESPUESTA: Record<string, string> = {
  espera: "Espera a que responda",
  pasa: "Pasa solo (queda la observación)",
  revision: "Revisión manual",
};
/** Requisitos de la preselección que hoy cierran solos (SIMIT, licencia). */
const ACCIONES_REQUISITO: Record<string, string> = {
  descarta: "Propone cierre (cierra solo a los 30 min)",
  revision: "Revisión manual (no se cierra solo)",
};
/** Recordatorio de la prueba de manejo la tarde anterior (28-dic-2026). */
const MODOS_VISPERA: Record<string, string> = {
  siempre: "A todos los citados",
  manana: "Solo si la prueba es en la mañana",
  no: "No enviarlo",
};
export const OPCIONES_AJUSTE: Record<string, Record<string, string>> = {
  recordatorio_vispera: MODOS_VISPERA,
  ant_policia_sin_respuesta: ACCIONES_SIN_RESPUESTA,
  ant_procuraduria_sin_respuesta: ACCIONES_SIN_RESPUESTA,
  ant_contraloria_sin_respuesta: ACCIONES_SIN_RESPUESTA,
  ant_rnmc_sin_respuesta: ACCIONES_SIN_RESPUESTA,
  ant_nombre_no_coincide: { pasa: "Pasa solo (no se compara)", revision: "Revisión manual" },
  ant_simit_accion: ACCIONES_REQUISITO,
  ant_licencia_accion: ACCIONES_REQUISITO,
  ant_policia_accion: ACCIONES_HALLAZGO,
  ant_policia_cumplidos_accion: ACCIONES_HALLAZGO,
  ant_procuraduria_accion: ACCIONES_HALLAZGO,
  ant_contraloria_accion: ACCIONES_HALLAZGO,
  ant_rnmc_accion_exceso: ACCIONES_HALLAZGO,
  // 5-dic-2026: psicotécnica, entrevista e inducción para contratar.
  contratar_psicotecnica: MODOS_PEDIR,
  contratar_entrevista: MODOS_PEDIR,
  contratar_induccion: MODOS_PEDIR,
  // Entrega 4: con qué modelo se leen los documentos (src/lib/seleccion/lectura).
  lectura_modelo: {
    preciso: "Sonnet 5.5 (más preciso)",
    asistente: "El mismo del asistente (más barato)",
  },
  // Con qué modelo se transcriben los audios (src/lib/ia/transcripcion.ts), por OpenRouter.
  transcripcion_modelo: {
    gpt4o_mini: "GPT-4o mini Transcribe (mejor con ruido)",
    whisper: "Whisper large v3 turbo (más barato)",
  },
};

/** Listas que pueden quedar vacías (lo normal es que una lista vacía sea un error). */
const LISTAS_OPCIONALES = new Set(["causas_cierre_propias", "notif_defecto_correos", "notif_defecto_copia", "notif_examenes_correos", "notif_examenes_copia", "notif_laboratorio_correos", "notif_laboratorio_copia", "notif_documentos_correos", "notif_documentos_copia", "notif_chats_correos", "notif_chats_copia", "notif_listo_copia", "notif_tabletas_correos", "notif_tabletas_copia", "antecedentes_alerta_correos", "antecedentes_alerta_copia", "reporte_diario_correos", "reporte_diario_copia", "ant_rnmc_palabras_revision", "ant_rnmc_palabras_toleradas", "ant_policia_palabras_revision", "ant_procuraduria_palabras_revision", "ant_contraloria_palabras_revision", "whatsapp_prueba_desarrollo", "alerta_servicios_correos", "alerta_servicios_copia", "listo_contratar_correos"]);

export type ValidacionAjuste = { ok: true; valor: unknown } | { ok: false; error: string };

const HORA_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

/**
 * Horas del día de la cita que tienen que ir en orden (N5, 25-nov-2026). Se
 * miran contra la cita de lunes a viernes; la del sábado va más temprano y no
 * entra (ese día el recordatorio sale a la hora de la cita, si es antes).
 *   recordatorio  <  alerta «no confirmó»  <  hora de la cita
 *   límite para ofrecer la cita el mismo día  <  hora de la cita
 * Devuelve el motivo si el valor nuevo rompe el orden; null si está bien.
 */
const ORDEN_HORAS: { antes: string; despues: string; mensaje: string }[] = [
  { antes: "recordatorio_cita_hora", despues: "alerta_no_confirmo_hora", mensaje: "El recordatorio del día de la cita debe salir antes de la alerta para llamar a quien no confirmó" },
  { antes: "alerta_no_confirmo_hora", despues: "cita_hora_semana", mensaje: "La alerta para llamar a quien no confirmó debe ser antes de la hora de la cita de lunes a viernes" },
  { antes: "recordatorio_cita_hora", despues: "cita_hora_semana", mensaje: "El recordatorio del día de la cita debe salir antes de la hora de la cita de lunes a viernes" },
  { antes: "cita_limite_mismo_dia", despues: "cita_hora_semana", mensaje: "La hora límite para ofrecer la cita el mismo día debe ser antes de la hora de la cita de lunes a viernes" },
];
export function conflictoDeHoras(clave: string, valor: string, otra: (clave: string) => string | null): string | null {
  for (const r of ORDEN_HORAS) {
    if (clave !== r.antes && clave !== r.despues) continue;
    const antes = clave === r.antes ? valor : otra(r.antes);
    const despues = clave === r.despues ? valor : otra(r.despues);
    if (antes && despues && antes >= despues) return `${r.mensaje} (${antes} y ${despues}).`;
  }
  return null;
}

/** Valida y normaliza el valor nuevo de un ajuste, mirando también los relacionados. */
export function validarAjuste(a: Pick<AjusteSeleccion, "clave" | "unidad" | "nombre">, valor: unknown, todos: Pick<AjusteSeleccion, "clave" | "valor">[] = []): ValidacionAjuste {
  const otro = (clave: string) => todos.find((t) => t.clave === clave)?.valor;
  switch (a.unidad) {
    case "si_no": {
      const t = String(valor ?? "").trim().toLowerCase();
      if (valor === true || ["true", "si", "sí", "1"].includes(t)) return { ok: true, valor: true };
      if (valor === false || ["false", "no", "0"].includes(t)) return { ok: true, valor: false };
      return { ok: false, error: `${a.nombre}: elija sí o no.` };
    }
    case "opcion": {
      const v = String(valor ?? "").trim();
      const opciones = OPCIONES_AJUSTE[a.clave] ?? {};
      if (!(v in opciones)) return { ok: false, error: `${a.nombre}: elija una de las opciones.` };
      return { ok: true, valor: v };
    }
    case "hora": {
      const v = String(valor ?? "").trim();
      if (!HORA_RE.test(v)) return { ok: false, error: `${a.nombre}: escriba la hora como HH:MM (24 horas), por ejemplo 08:00.` };
      const conflicto = conflictoDeHoras(a.clave, v, (c) => {
        const o = otro(c);
        return typeof o === "string" && HORA_RE.test(o) ? o : null;
      });
      if (conflicto) return { ok: false, error: conflicto };
      return { ok: true, valor: v };
    }
    case "lista": {
      const lista = (Array.isArray(valor) ? valor : String(valor ?? "").split(/[,\n]/))
        .map((x) => String(x).trim())
        .filter(Boolean);
      if (!lista.length && !LISTAS_OPCIONALES.has(a.clave)) return { ok: false, error: `${a.nombre}: no puede quedar vacía.` };
      if (a.clave === "licencias") {
        const malas = lista.filter((l) => !/^[ABC][123]$/i.test(l));
        if (malas.length) return { ok: false, error: `Categorías no válidas: ${malas.join(", ")}. Use A1, A2, B1, B2, B3, C1, C2 o C3.` };
        return { ok: true, valor: [...new Set(lista.map((l) => l.toUpperCase()))] };
      }
      if (a.clave === "whatsapp_prueba_desarrollo") {
        const numeros = lista.map((l) => {
          const d = l.replace(/\D/g, "");
          return d.length === 10 ? `57${d}` : d;
        });
        const malos = lista.filter((_, i) => numeros[i].length < 11 || numeros[i].length > 15);
        if (malos.length) return { ok: false, error: `Números no válidos: ${malos.join(", ")}. Escriba el celular (3001234567) o con indicativo (573001234567).` };
        return { ok: true, valor: [...new Set(numeros)] };
      }
      if (a.clave === "alerta_servicios_correos" || a.clave === "alerta_servicios_copia" || a.clave === "listo_contratar_correos") {
        const malos = lista.filter((l) => !/^[^\s@]+@[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,}$/i.test(l));
        if (malos.length) return { ok: false, error: `Correos no válidos: ${malos.join(", ")}.` };
        return { ok: true, valor: [...new Set(lista.map((l) => l.toLowerCase()))] };
      }
      if (a.clave === "causas_cierre_propias" && lista.some((l) => l.length > 100)) return { ok: false, error: `${a.nombre}: cada causa, hasta 100 caracteres.` };
      return { ok: true, valor: [...new Set(lista)] };
    }
    case "texto": {
      const v = String(valor ?? "").trim();
      if (v.length > 300) return { ok: false, error: `${a.nombre}: máximo 300 caracteres.` };
      if (a.clave === "asistente_nombre" && (!v || v.length > 40 || /[{}]/.test(v))) {
        return { ok: false, error: "Escriba el nombre del asistente (hasta 40 caracteres), por ejemplo Angie." };
      }
      if (a.clave === "enlace_politica" && v && !/^https:\/\/\S+$/.test(v)) {
        return { ok: false, error: "El enlace a la política debe empezar por https://" };
      }
      if (a.clave === "empresa_correo_datos" && v && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v)) {
        return { ok: false, error: "Escriba un correo válido, por ejemplo datospersonales@empresa.com" };
      }
      return { ok: true, valor: v };
    }
    default: {
      // En pesos el punto es separador de miles (3.000.000); en lo demás, decimal (1.5 horas).
      const limpio = String(valor ?? "").replace(a.unidad === "pesos" ? /\D/g : /[^\d.]/g, "");
      const n = typeof valor === "number" ? valor : Number(limpio);
      if (!Number.isFinite(n) || String(valor ?? "").trim() === "") return { ok: false, error: `${a.nombre}: escriba un número.` };
      const [min, max] = RANGOS[a.clave] ?? RANGO_UNIDAD[a.unidad] ?? [0, Number.MAX_SAFE_INTEGER];
      if (n < min || n > max) return { ok: false, error: `${a.nombre}: debe estar entre ${min.toLocaleString("es-CO")} y ${max.toLocaleString("es-CO")}.` };
      const v = a.unidad === "pesos" || a.unidad === "numero" || a.unidad === "dias" || a.unidad === "minutos" ? Math.round(n) : n;
      if (a.clave === "edad_minima" && Number(otro("edad_maxima")) && v >= Number(otro("edad_maxima"))) {
        return { ok: false, error: "La edad mínima debe ser menor que la máxima." };
      }
      if (a.clave === "edad_maxima" && Number(otro("edad_minima")) && v <= Number(otro("edad_minima"))) {
        return { ok: false, error: "La edad máxima debe ser mayor que la mínima." };
      }
      // Cortes de la psicotécnica: «no recomendado» va por debajo de «con sugerencias».
      if (a.clave === "psico_corte_no_recomendado" && Number(otro("psico_corte_con_sugerencias")) && v >= Number(otro("psico_corte_con_sugerencias"))) {
        return { ok: false, error: "El corte de «no recomendado» debe ser menor que el de «recomendado con sugerencias»." };
      }
      if (a.clave === "psico_corte_con_sugerencias" && Number(otro("psico_corte_no_recomendado")) && v <= Number(otro("psico_corte_no_recomendado"))) {
        return { ok: false, error: "El corte de «recomendado con sugerencias» debe ser mayor que el de «no recomendado»." };
      }
      return { ok: true, valor: v };
    }
  }
}

/** Texto legible del valor de un ajuste, para la pantalla y el historial. */
export function mostrarValor(unidad: string, valor: unknown): string {
  if (valor === null || valor === undefined || valor === "") return "—";
  switch (unidad) {
    case "opcion":
      // Las opciones de hoy comparten textos; una clave nueva con otros textos cae en el valor tal cual.
      return ACCIONES_HALLAZGO[String(valor)] ?? ACCIONES_SIN_RESPUESTA[String(valor)] ?? (MODOS_PEDIR as Record<string, string>)[String(valor)] ?? MODOS_VISPERA[String(valor)] ?? String(valor);
    case "si_no":
      return valor === true || valor === "true" ? "Sí" : "No";
    case "horas":
      return `${valor} ${Number(valor) === 1 ? "hora" : "horas"}`;
    case "dias":
      return `${valor} ${Number(valor) === 1 ? "día" : "días"}`;
    case "minutos":
      return `${valor} minutos`;
    case "pesos":
      return `$${Number(valor).toLocaleString("es-CO")}`;
    case "porcentaje":
      return `${valor} %`;
    case "dolares":
      return `US$ ${Number(valor).toLocaleString("es-CO")}`;
    case "lista":
      return Array.isArray(valor) ? valor.join(", ") || "—" : String(valor);
    default:
      return String(valor);
  }
}
