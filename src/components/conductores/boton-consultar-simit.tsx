"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Loader2, Search } from "lucide-react";
import { toast } from "sonner";
import { consultarSimitAccion } from "@/app/(dashboard)/conductores/simit-actions";
import { ETIQUETAS_SIMIT } from "@/lib/conductores/simit";

const pesos = (n: number | null) => (n == null ? "—" : n.toLocaleString("es-CO", { style: "currency", currency: "COP", maximumFractionDigits: 0 }));

/** «Consultar SIMIT» en la ficha del conductor (2-dic-2026). Cada consulta se cobra en Croma. */
export function BotonConsultarSimit({ cedula, pendiente }: { cedula: string; pendiente: boolean }) {
  const router = useRouter();
  const [ocupado, iniciar] = useTransition();
  const [espera, setEspera] = useState(false);

  const consultar = () => {
    setEspera(true);
    iniciar(async () => {
      const r = await consultarSimitAccion(cedula);
      setEspera(false);
      if (!r.ok) {
        toast.error(r.error);
        return;
      }
      if (r.estado === "pendiente") toast.info("Croma sigue consultando el SIMIT: se actualiza solo en unos minutos.");
      else if (r.estado === "error") toast.error(`El SIMIT no respondió: ${r.error ?? "inténtelo más tarde."}`);
      else toast.success(`${ETIQUETAS_SIMIT[r.estado]}${r.estado === "hallazgo" ? `: ${pesos(r.total)}` : ""}.`);
      router.refresh();
    });
  };

  const trabajando = ocupado || espera;
  return (
    <button
      type="button"
      onClick={consultar}
      disabled={trabajando || pendiente}
      title={pendiente ? "Ya hay una consulta en curso" : "Consulta el SIMIT en Croma (se cobra)"}
      className="inline-flex items-center gap-1.5 rounded-lg border border-[#4F46E5] bg-white px-3 py-1.5 text-sm font-medium text-[#4F46E5] hover:bg-[#4F46E5]/5 disabled:opacity-50"
    >
      {trabajando ? <Loader2 className="h-4 w-4 animate-spin" /> : <Search className="h-4 w-4" />}
      {trabajando ? "Consultando… (hasta 1 min)" : "Consultar SIMIT"}
    </button>
  );
}
