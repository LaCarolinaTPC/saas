import { notFound } from "next/navigation";
import { DatabaseZap } from "lucide-react";
import { PageHeader } from "@/components/layout/page-header";
import { enviarTodoEnDesarrollo } from "@/lib/correo/enviar";
import { FaltaInstalar, basesDeCopia, tablasCopiables } from "@/lib/copia-dev/servidor";
import { rangoPorDefecto } from "@/lib/copia-dev/plan";
import { enDesarrollo } from "@/lib/entorno-pruebas";
import { hoyBogota } from "@/lib/operativo/constants";
import { getCurrentPermissions } from "@/lib/permissions";
import { CopiaCliente } from "./copia-cliente";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

const SQL = "scripts/copia-dev/instalar-en-desarrollo.sql";

async function cargar() {
  const bases = basesDeCopia();
  if (!bases.ok) return { falta: bases.motivo } as const;
  try {
    return { datos: await tablasCopiables() } as const;
  } catch (e) {
    if (e instanceof FaltaInstalar) {
      return {
        falta: `Falta instalar las funciones de la copia. Abra el Studio de la base de desarrollo, pegue entero el archivo ${SQL} en el SQL Editor, ejecútelo y recargue esta página. Es una sola vez.`,
      } as const;
    }
    return { falta: e instanceof Error ? e.message : String(e) } as const;
  }
}

/** Actualizar la base de desarrollo con los datos de producción. No existe fuera de desarrollo. */
export default async function CopiaDesarrolloPage() {
  if (!enDesarrollo()) notFound();
  const perms = await getCurrentPermissions();
  if (!perms.isAdmin) {
    return (
      <div className="min-h-screen">
        <PageHeader titulo="Copiar de producción" icono={DatabaseZap} />
        <p className="mx-auto max-w-md px-6 py-16 text-center text-sm text-gray-500">
          Solo un administrador puede actualizar la base de desarrollo.
        </p>
      </div>
    );
  }

  const hoy = hoyBogota();
  const r = await cargar();
  return (
    <div className="min-h-screen">
      <PageHeader titulo="Copiar de producción" icono={DatabaseZap} />
      <div className="mx-auto max-w-5xl px-6 py-8">
        {r.datos ? (
          <CopiaCliente
            tablas={r.datos.tablas}
            protegidas={r.datos.protegidas}
            soloDesarrollo={r.datos.soloDesarrollo}
            faltan={r.datos.faltan}
            bytes={r.datos.bytes}
            rangoInicial={rangoPorDefecto(hoy)}
            hoy={hoy}
            correoSaleATodos={enviarTodoEnDesarrollo()}
          />
        ) : (
          <div className="rounded-xl border border-amber-200 bg-amber-50 p-6 text-sm text-amber-900">
            <p className="font-medium">Todavía no se puede copiar</p>
            <p className="mt-1">{r.falta}</p>
          </div>
        )}
      </div>
    </div>
  );
}
