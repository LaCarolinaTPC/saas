import Link from "next/link";
import { redirect } from "next/navigation";
import { Check, ChevronRight, MapPinned, TriangleAlert } from "lucide-react";
import { PageHeader } from "@/components/layout/page-header";
import { getCurrentPermissions, tienePermiso } from "@/lib/permissions";
import { COLOR_NIVEL, ETIQUETA_NIVEL } from "@/lib/ruta/dificultad-reglas";
import { listarGuias, type ResumenGuia } from "@/lib/ruta/guia-lista-servidor";

export const dynamic = "force-dynamic";

const km = (n: number) => n.toLocaleString("es-CO", { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const fecha = (iso: string | null) =>
  iso ? new Date(iso).toLocaleDateString("es-CO", { timeZone: "America/Bogota", dateStyle: "medium" }) : "";

/** En qué va la guía de una ruta, en palabras. */
function avance(r: ResumenGuia): { texto: string; cls: string; listo: boolean } {
  if (!r.trazado) return { texto: "Sin trazado", cls: "bg-slate-100 text-slate-600", listo: false };
  if (!r.puntos) return { texto: "Sin empezar", cls: "bg-slate-100 text-slate-600", listo: false };
  if (r.confirmados < r.puntos) return { texto: `${r.confirmados} de ${r.puntos} puntos confirmados`, cls: "bg-amber-100 text-amber-800", listo: false };
  if (r.conFoto < r.puntos) return { texto: `Puntos confirmados · faltan ${r.puntos - r.conFoto} fotos`, cls: "bg-amber-100 text-amber-800", listo: false };
  return { texto: "Puntos confirmados y con foto", cls: "bg-emerald-100 text-emerald-800", listo: true };
}

/**
 * Guía de rutas (Gestivo Ruta, 28-dic-2026): lo que una persona necesita para
 * aprender cada ruta. Esta es la lista; cada ruta abre su guía. Diseño en
 * docs/gestivo-ruta-diseno.md.
 */
export default async function GuiaRutasPage() {
  const perms = await getCurrentPermissions();
  if (!perms.isAdmin && !tienePermiso(perms, "guia_rutas.ver")) redirect("/");

  let rutas: ResumenGuia[] = [];
  let error: string | null = null;
  try {
    rutas = await listarGuias();
  } catch (e) {
    // Sin la migración las tablas no existen: la pantalla lo dice en vez de caerse.
    error = e instanceof Error ? e.message : String(e);
  }

  return (
    <div className="min-h-screen bg-[#F8FAFC]">
      <PageHeader titulo="Guía de rutas" icono={MapPinned} />
      <div className="space-y-4 p-4 md:p-6">
        <p className="max-w-3xl text-sm text-gray-600">
          Lo que una persona necesita para aprender cada ruta: dónde se marca la cartulina, la salida y las fotos de cada sitio.
          Es lo que después baja a la tableta. El trazado de cada ruta se carga en Operativo › Rutas.
        </p>
        {error ? (
          <div className="flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-800">
            <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" />
            <span className="min-w-0 break-words">
              No se pudieron leer las guías: {error}. Si dice que falta una tabla, falta aplicar la migración
              20261228162150_gestivo_ruta_guia_puntos_de_marcacion_y_fotos.sql.
            </span>
          </div>
        ) : !rutas.length ? (
          <p className="rounded-xl border border-[#E2E8F0] bg-white p-4 text-sm text-gray-600">
            Ninguna ruta tiene trazado todavía. Cárguelo en Operativo › Rutas y la ruta aparece aquí.
          </p>
        ) : (
          <ul className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
            {rutas.map((r) => {
              const a = avance(r);
              const cuerpo = (
                <>
                  <div className="flex items-start justify-between gap-2">
                    <h2 className="font-semibold text-gray-900">{r.ruta}</h2>
                    {r.trazado && <ChevronRight className="mt-0.5 h-4 w-4 shrink-0 text-gray-400" />}
                  </div>
                  <p className="mt-0.5 text-xs text-gray-500">
                    {r.trazado ? `Trazado v${r.trazado.version} · ${km(r.trazado.longitudKm)} km` : "Cargue el trazado en Operativo › Rutas"}
                    {r.actualizada ? ` · editada el ${fecha(r.actualizada)}` : ""}
                  </p>
                  <span className={`mt-3 inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium ${a.cls}`}>
                    {a.listo && <Check className="h-3 w-3" />} {a.texto}
                  </span>
                  {r.publicada != null && (
                    <span className="ml-1.5 mt-3 inline-flex rounded-full bg-[#EEF2FF] px-2 py-0.5 text-xs font-medium text-[#4338CA]">Publicada v{r.publicada}</span>
                  )}
                  {r.nivel && (
                    <span className="ml-1.5 mt-3 inline-flex rounded-full px-2 py-0.5 text-xs font-medium" style={{ background: COLOR_NIVEL[r.nivel], color: "#fff" }}>{ETIQUETA_NIVEL[r.nivel]}</span>
                  )}
                </>
              );
              return (
                <li key={r.ruta}>
                  {r.trazado ? (
                    <Link
                      href={`/guia-rutas/ruta?ruta=${encodeURIComponent(r.ruta)}`}
                      className="block rounded-xl border border-[#E2E8F0] bg-white p-4 transition hover:border-[#4F46E5] hover:bg-[#F8FAFC]"
                    >
                      {cuerpo}
                    </Link>
                  ) : (
                    <div className="rounded-xl border border-dashed border-[#CBD5E1] bg-white p-4">{cuerpo}</div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </div>
  );
}
