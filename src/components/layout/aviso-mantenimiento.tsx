import { Wrench } from "lucide-react";
import { getModoMantenimiento } from "@/lib/modo-mantenimiento/servidor";
import { textoRegreso } from "@/lib/modo-mantenimiento/reglas";

/**
 * Franja de "Gestivo en mantenimiento" (se prende en Configuración). Va
 * arriba del contenido del panel y en las pantallas de ingreso. Solo
 * informa: no bloquea nada. Colores fijos: igual en claro y en oscuro.
 */
export async function AvisoMantenimiento({ flotante = false }: { flotante?: boolean }) {
  const modo = await getModoMantenimiento();
  if (!modo.activo) return null;
  const regreso = textoRegreso(modo.hasta, new Date());

  return (
    <div
      role="status"
      className={`flex items-start gap-3 px-4 py-2.5 text-sm print:hidden ${
        flotante ? "fixed inset-x-0 top-0 z-[9998] shadow-md" : "shrink-0 border-b"
      }`}
      style={{ backgroundColor: "#FEF3C7", color: "#78350F", borderColor: "#FCD34D" }}
    >
      <Wrench className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
      <p className="min-w-0">
        <span className="font-semibold">Gestivo en mantenimiento. </span>
        {modo.mensaje}
        {regreso && <span className="ml-1 font-medium">{regreso}</span>}
      </p>
    </div>
  );
}
