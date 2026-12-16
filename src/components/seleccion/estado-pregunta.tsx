import { fechaEnTexto, horaEnTexto } from "@/lib/seleccion/agenda";

export interface PreguntaCita {
  fecha: string;
  hora: string;
  otraFecha: boolean;
  envio: string | null;
  acepto: boolean;
}

/** La pregunta «¿puede venir?»: si salió, si quedó como borrador o si no hay a dónde enviarla. */
export function EstadoPregunta({ pregunta }: { pregunta: PreguntaCita }) {
  const cuando = `el ${fechaEnTexto(pregunta.fecha)} a las ${horaEnTexto(pregunta.hora)}`;
  const salio = !pregunta.envio || pregunta.envio === "enviado" || pregunta.envio === "prueba";
  if (salio) {
    return (
      <p className="rounded-lg bg-sky-50 px-3 py-2 text-sm text-sky-900">
        Se le preguntó si puede venir {cuando}
        {pregunta.otraFecha
          ? " y dijo que no puede. Si no quiere esperar, propóngale otra fecha aquí."
          : pregunta.acepto
            ? " y dijo que sí: ya tiene la citación. La cita se guarda cuando la confirme."
            : `${cuando.endsWith(".") ? "" : "."} Cuando diga que sí le llega la citación, y la cita se guarda cuando la confirme.`}
      </p>
    );
  }
  const porque =
    pregunta.envio === "borrador"
      ? "quedó como borrador en la bandeja de Comunicaciones (el mensaje está en «revisar antes de enviar», o pasaron más de 24 horas y no hay plantilla aprobada)"
      : pregunta.envio === "sin_conversacion"
        ? "no salió: el proceso no tiene celular ni chat de WhatsApp"
        : `no salió (${(pregunta.envio ?? "").replace(/_/g, " ")})`;
  return (
    <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
      <p>
        Gestivo propuso la cita {cuando}, pero la pregunta <span className="font-semibold">{porque}</span>. Todavía no se le ha escrito.
      </p>
      <p className="mt-1">
        Si no quiere esperar a que Gestivo la vuelva a enviar, envíela desde Comunicaciones o, si ya habló con él, use «Citar a la prueba de manejo» y elija «Sí, ya la acordamos»: la cita se guarda y sale la citación.
      </p>
    </div>
  );
}
