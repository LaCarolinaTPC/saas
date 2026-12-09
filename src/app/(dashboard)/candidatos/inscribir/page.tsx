import { redirect } from "next/navigation";
import { canAccess, getCurrentPermissions, puedeEditarEn, tienePermiso } from "@/lib/permissions";
import { getActiveVacancies } from "@/lib/actions";
import { entornoInscripcion, inscripcionesEnCurso, vistaInscripcion } from "@/lib/seleccion/inscripcion-servidor";
import { InscribirClient } from "./inscribir-client";

export const dynamic = "force-dynamic";
// Las consultas a Croma pueden tardar hasta un minuto cada una.
export const maxDuration = 300;

/**
 * Candidatos › Inscribir a mano (pedido de GH del 4-dic-2026): el mismo camino del
 * asistente de WhatsApp, con «Siguiente», para quien llega sin él. `?proceso=<id>`
 * sigue con uno que va a mitad de camino.
 */
export default async function InscribirPage({ searchParams }: { searchParams: Promise<{ proceso?: string }> }) {
  const perms = await getCurrentPermissions();
  if (!canAccess(perms, "candidatos")) redirect("/");
  const { proceso } = await searchParams;
  const [entorno, enCurso, vacantes, vista] = await Promise.all([
    entornoInscripcion(),
    inscripcionesEnCurso(),
    getActiveVacancies(),
    proceso ? vistaInscripcion(proceso) : Promise.resolve(null),
  ]);
  return (
    <InscribirClient
      entorno={entorno}
      enCurso={enCurso}
      vacantes={(vacantes as { id: string; title: string }[]).map((v) => ({ id: v.id, title: v.title }))}
      inicial={vista}
      puedeEditar={puedeEditarEn(perms, "candidatos")}
      puedeDecidirAntecedentes={tienePermiso(perms, "candidatos.decidir_antecedentes")}
    />
  );
}
