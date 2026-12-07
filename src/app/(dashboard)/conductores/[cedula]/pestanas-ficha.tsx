"use client";

import { useEffect, useState } from "react";

export interface PestanaFicha {
  id: string;
  texto: string;
  /** Número al lado del nombre (p. ej. cuántas vinculaciones anteriores). */
  cuenta?: number;
  contenido: React.ReactNode;
}

/**
 * Pestañas de la ficha del conductor, con el mismo aspecto que las de la
 * ficha de Candidatos. El contenido llega ya armado desde el servidor; las
 * pestañas que no se ven quedan montadas (ocultas) para que no pierdan lo que
 * tengan a medias, como una consulta del SIMIT. La pestaña abierta va en el
 * `#` de la dirección: se conserva al recargar y se puede compartir.
 */
export function PestanasFicha({ pestanas }: { pestanas: PestanaFicha[] }) {
  const [activa, setActiva] = useState(pestanas[0]?.id ?? "");

  useEffect(() => {
    const deLaDireccion = () => {
      const id = window.location.hash.slice(1);
      if (pestanas.some((p) => p.id === id)) setActiva(id);
    };
    deLaDireccion();
    window.addEventListener("hashchange", deLaDireccion);
    return () => window.removeEventListener("hashchange", deLaDireccion);
  }, [pestanas]);

  const abrir = (id: string) => {
    setActiva(id);
    window.history.replaceState(null, "", `#${id}`);
  };

  return (
    <div className="space-y-5">
      <nav className="flex flex-wrap gap-0.5 rounded-xl border border-[#E2E8F0] bg-white p-2" aria-label="Secciones de la ficha">
        {pestanas.map((p) => (
          <button
            key={p.id}
            type="button"
            onClick={() => abrir(p.id)}
            aria-current={activa === p.id ? "page" : undefined}
            className={`whitespace-nowrap rounded-lg px-3 py-1.5 text-sm font-medium ${
              activa === p.id ? "bg-[#EEF2FF] text-[#4338CA]" : "text-gray-600 hover:bg-gray-100 hover:text-gray-900"
            }`}
          >
            {p.texto}
            {p.cuenta ? (
              <span className={`ml-1.5 rounded-full px-1.5 py-0.5 text-xs font-semibold ${activa === p.id ? "bg-white text-[#4338CA]" : "bg-[#F1F5F9] text-gray-600"}`}>
                {p.cuenta}
              </span>
            ) : null}
          </button>
        ))}
      </nav>
      {pestanas.map((p) => (
        <div key={p.id} hidden={activa !== p.id} className="space-y-5">
          {p.contenido}
        </div>
      ))}
    </div>
  );
}
