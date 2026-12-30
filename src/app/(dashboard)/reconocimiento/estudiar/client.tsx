"use client";

import dynamic from "next/dynamic";
import { HojaRuta } from "@/components/ruta/hoja-ruta";
import { Reproductor, useVistos } from "@/components/ruta/reproductor";
import type { RutaParaEstudiar } from "@/lib/ruta/publicadas-servidor";

function Estudiar({ datos: { paquete, urls } }: { datos: RutaParaEstudiar }) {
  const repaso = useVistos(paquete);
  const { sitios, faltan, setVistos } = repaso;
  const vistos = sitios.length - faltan.length;
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#E2E8F0] bg-white p-3">
        <p className="text-sm text-gray-600">
          {faltan.length ? `Ha repasado ${vistos} de ${sitios.length} sitios de la ruta en este computador.` : "Ya repasó toda la ruta."}{" "}
          {vistos > 0 && <button type="button" className="font-medium text-[#4F46E5] underline" onClick={() => setVistos(new Set())}>Empezar el repaso de nuevo</button>}
        </p>
        <HojaRuta ruta={paquete.ruta} />
      </div>
      <Reproductor paquete={paquete} urls={urls} {...repaso} />
    </div>
  );
}

/** Solo en el navegador: lo repasado se guarda ahí y el servidor no lo conoce. */
export const EstudiarClient = dynamic(() => Promise.resolve(Estudiar), {
  ssr: false,
  loading: () => <div className="h-[560px] w-full animate-pulse rounded-xl bg-[#E2E8F0]" />,
});
