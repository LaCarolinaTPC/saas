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
import { useCallback, useState } from "react";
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
  const [recargando, setRecargando] = useState<false | "siempre" | "si_cambio">(false);
  // El proceso con el que se montó el formulario: los avisos lo recargan sin volverlo a montar.
  const [montado, setMontado] = useState(proceso.updated_at);
  const [visto, setVisto] = useState(proceso);
  if (proceso !== visto) {
    setVisto(proceso);
    if (recargando) {
      setRecargando(false);
      if (recargando === "siempre" || montado !== proceso.updated_at) {
        setMontado(proceso.updated_at);
        setVersion((v) => v + 1);
      }
    }
  }
  const recargar = useCallback(() => {
    setRecargando("siempre");
    router.refresh();
  }, [router]);
  // «Actualizar» del resumen (16-dic-2026): si el proceso no cambió, se queda en la pestaña que estaba viendo.
  const actualizar = useCallback(() => {
    setRecargando("si_cambio");
    router.refresh();
  }, [router]);

  return (
    <>
      {otros > 0 && (
        <p className="mb-2 text-xs text-gray-500">
          Tiene {otros} {otros === 1 ? "proceso anterior" : "procesos anteriores"}; aquí se muestra el más reciente.
        </p>
      )}
      <ProcesoFormDialog key={`${proceso.id}-${version}`} proceso={proceso} vacancies={vacantes} enPagina onClose={recargar} onActualizar={actualizar} onDescartar={() => setVersion((v) => v + 1)} />
    </>
  );
}
