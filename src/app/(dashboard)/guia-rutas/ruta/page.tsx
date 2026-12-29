import { redirect } from "next/navigation";
import { MapPinned } from "lucide-react";
import { PageHeader } from "@/components/layout/page-header";
import { getCurrentPermissions, tienePermiso } from "@/lib/permissions";
import { getDatosGuia, type DatosGuia } from "@/lib/ruta/guia-servidor";
import { getAvisosRuta, type AvisoGuia } from "@/lib/ruta/avisos-servidor";
import { getPublicaciones, type Publicacion } from "@/lib/ruta/publicar-servidor";
import { GuiaClient } from "./guia-client";

export const dynamic = "force-dynamic";
// «Calcular con el mapa» baja las calles de OpenStreetMap (unos 10 s; hasta 90 si toca el segundo servidor).
export const maxDuration = 120;

/**
 * Guía de una ruta (Gestivo Ruta). Fase 1: puntos de marcación (dónde se
 * marca la cartulina), salida, fotos y aviso de tiempo. Diseño en
 * docs/gestivo-ruta-diseno.md.
 */
export default async function GuiaRutaPage({ searchParams }: { searchParams: Promise<{ ruta?: string }> }) {
  const perms = await getCurrentPermissions();
  if (!perms.isAdmin && !tienePermiso(perms, "guia_rutas.ver")) redirect("/");
  const ruta = ((await searchParams).ruta ?? "").trim();
  if (!ruta) redirect("/guia-rutas");

  let datos: DatosGuia | null = null;
  let error: string | null = null;
  let avisos: AvisoGuia[] = [];
  let errorAvisos: string | null = null;
  let publicaciones: Publicacion[] = [];
  let errorPublicar: string | null = null;
  try {
    // Los avisos tienen su propia migración: si falta, el resto de la guía sigue sirviendo.
    const [d, a, p] = await Promise.all([
      getDatosGuia(ruta),
      getAvisosRuta(ruta).catch((e) => {
        errorAvisos = e instanceof Error ? e.message : String(e);
        return [] as AvisoGuia[];
      }),
      getPublicaciones(ruta).catch((e) => {
        errorPublicar = e instanceof Error ? e.message : String(e);
        return [] as Publicacion[];
      }),
    ]);
    datos = d;
    avisos = a;
    publicaciones = p;
  } catch (e) {
    // Sin la migración las tablas no existen: la pantalla lo dice en vez de caerse.
    error = e instanceof Error ? e.message : String(e);
  }

  return (
    <div className="min-h-screen bg-[#F8FAFC]">
      <PageHeader titulo={ruta} icono={MapPinned} volver={{ href: "/guia-rutas", label: "Guía de rutas" }} />
      <div className="space-y-4 p-4 md:p-6">
        {error || !datos ? (
          <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-800">
            No se pudo leer la guía de esta ruta: {error}
            <p className="mt-1 text-xs">
              Si dice que falta una tabla, una columna o una función, falta aplicar una de las migraciones «gestivo_ruta» (la última es
              20261229221717_gestivo_ruta_fotos_de_los_avisos_y_zonas_de_velocidad.sql).
            </p>
          </div>
        ) : (
          <GuiaClient datos={datos} avisos={avisos} errorAvisos={errorAvisos} publicaciones={publicaciones} errorPublicar={errorPublicar} puedeEditar={perms.isAdmin || tienePermiso(perms, "guia_rutas.editar")} />
        )}
      </div>
    </div>
  );
}
