"use client";

/**
 * El proceso de selección dentro del perfil del candidato (/candidatos/[id]).
 *
 * 11-dic-2026 (GH): es la ficha que más usan, así que aquí va la ficha completa del
 * proceso, editable, la misma del lápiz de la lista (ProcesoFormDialog en modo página):
 * datos, etapa, fechas (también la de contratación, con su permiso), Plan Padrino,
 * eliminar, y a la derecha el panel de selección. Antes solo mostraba los datos y para
 * cambiar algo había que volver a la lista.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import type { ProcesoContratacion } from "@/lib/contratacion/constants";
import { useAvisosProcesos } from "@/hooks/use-avisos-procesos";
import { ProcesoFormDialog, type VacanteOption } from "@/components/contratacion/procesos-client";

export function ProcesoDelCandidato({
  proceso,
  otros,
  vacantes = [],
}: {
  proceso: ProcesoContratacion;
  otros: number;
  vacantes?: VacanteOption[];
}) {
  const router = useRouter();
  // Se actualiza solo cuando cambia el proceso, una cita o un registro del profesor.
  useAvisosProcesos(useCallback(() => router.refresh(), [router]));

  // El formulario toma los datos al montarse. Tras guardar (o descartar) se vuelve a montar
  // cuando llega el proceso recargado; un cambio que llega solo (el cron, otra persona) no lo
  // reinicia, para no borrar lo que se está escribiendo.
  const [version, setVersion] = useState(0);
  const recargando = useRef(false);
  useEffect(() => {
    if (!recargando.current) return;
    recargando.current = false;
    setVersion((v) => v + 1);
  }, [proceso]);
  const recargar = useCallback(() => {
    recargando.current = true;
    router.refresh();
  }, [router]);

  return (
    <>
      {otros > 0 && (
        <p className="mb-2 text-xs text-gray-500">
          Tiene {otros} {otros === 1 ? "proceso anterior" : "procesos anteriores"}; aquí se muestra el más reciente.
        </p>
      )}
      <ProcesoFormDialog key={`${proceso.id}-${version}`} proceso={proceso} vacancies={vacantes} enPagina onClose={recargar} onDescartar={() => setVersion((v) => v + 1)} />
    </>
  );
}
