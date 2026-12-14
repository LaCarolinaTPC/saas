/**
 * ¿A quién le toca contestar? PURO (se prueba con `npm run test:comunicaciones`).
 *
 * Cada mensaje entrante lanza su propia respuesta de la IA, que espera unos
 * segundos y piensa otros tantos. Contesta solo la del último que llegó: lee
 * todo el chat, así que una ráfaga recibe una sola respuesta.
 *
 * El orden es el de llegada a Gestivo (`created_at`), no la hora del mensaje:
 * WhatsApp la da en segundos y lo entrega un segundo después, así que un mensaje
 * que se cruza con nuestra respuesta parecía anterior a ella y quedaba sin
 * contestar (14-dic-2026: 43 casos en dos semanas).
 */
export interface MensajeTurno {
  id: string;
  direccion: "entrante" | "saliente";
  created_at: string;
  generado_por_ia: boolean | null;
  /** El correo de la persona de Gestivo, o el nombre del aviso automático. */
  enviado_por: string | null;
}

/**
 * `mensajeId`: el entrante que lanzó esta respuesta. Falso si llegó otro
 * después (contesta ese) o si ya le escribió una persona o un aviso de Gestivo
 * (con `soloPersonas`, el aviso no cuenta: salió mientras la IA pensaba). Una
 * respuesta de la IA posterior NO cuenta: es la de un mensaje anterior, que salió sin
 * haber leído este.
 */
export function leTocaContestar(mensajes: MensajeTurno[], mensajeId: string, opciones: { soloPersonas?: boolean } = {}): boolean {
  const este = mensajes.find((m) => m.id === mensajeId);
  if (!este) return false;
  return !mensajes.some((m) => {
    if (m.id === mensajeId || m.created_at <= este.created_at) return false;
    if (m.direccion === "entrante") return true;
    return !m.generado_por_ia && (!opciones.soloPersonas || !!m.enviado_por?.includes("@"));
  });
}

/** El historial (del más viejo al más nuevo) con el mensaje que se contesta al final, aunque se haya cruzado con una respuesta. */
export function conEsteAlFinal<T extends { id: string }>(historial: T[], mensajeId: string): T[] {
  const i = historial.findIndex((m) => m.id === mensajeId);
  return i < 0 || i === historial.length - 1 ? historial : [...historial.slice(0, i), ...historial.slice(i + 1), historial[i]];
}
