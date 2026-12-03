"use client";

import { useEffect } from "react";

/**
 * Antepone un prefijo al título de la pestaña ("[DEV] GESTIVO …") y, si se
 * da, cambia el ícono de la pestaña (3-dic-2026: ámbar en desarrollo, rojo en
 * local contra producción). Los mantiene cuando Next cambia el <head> al navegar.
 */
export function PrefijoTitulo({ prefijo, icono }: { prefijo: string; icono?: string }) {
  useEffect(() => {
    const aplicar = () => {
      if (!document.title.startsWith(prefijo)) {
        document.title = prefijo + document.title;
      }
      if (icono) {
        for (const l of document.querySelectorAll<HTMLLinkElement>('link[rel~="icon"]')) {
          if (!l.href.endsWith(icono)) l.href = icono;
        }
      }
    };
    aplicar();
    // Al poner el título se dispara otra mutación; aplicar() ya no cambia nada
    // porque el prefijo y el ícono ya están, así que no hay ciclo.
    const observador = new MutationObserver(aplicar);
    observador.observe(document.head, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ["href"] });
    return () => observador.disconnect();
  }, [prefijo, icono]);

  return null;
}
