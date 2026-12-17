import { redirect } from "next/navigation";
import { canAccess, getCurrentPermissions, puedeEditarEn } from "@/lib/permissions";
import { MODULE_HOME } from "@/lib/permissions-shared";
import { hoyBogota } from "@/lib/operativo/constants";
import { getNovedades, getRutasGema } from "@/lib/operativo/novedades";
import { googleConfigurado } from "@/lib/operativo/novedades-direccion-servidor";
import { FECHA_RE, MAX_DIAS_CONSULTA } from "@/lib/operativo/novedades-reglas";
import { EncabezadoOperativo, PestanasOperativo } from "../ui";
import { NovedadesClient } from "./novedades-client";

export const dynamic = "force-dynamic";
// «Verificar en la web» busca varias novedades por clic (cada búsqueda tarda unos segundos).
export const maxDuration = 300;

/**
 * Operativo · Novedades de la operación (30-nov-2026): lo que afectó el
 * servicio cada día (cierre de vías, congestión, clima, flota, personal…),
 * con detalles adicionales, cada uno con su hora. Por defecto, los últimos 7
 * días; `?desde=&hasta=` para otro periodo (máximo 62 días).
 */
export default async function NovedadesPage({
  searchParams,
}: {
  searchParams: Promise<{ desde?: string; hasta?: string; anuladas?: string }>;
}) {
  const perms = await getCurrentPermissions();
  if (!perms.isAdmin && !canAccess(perms, "operativo")) {
    redirect(perms.modules[0] ? (MODULE_HOME[perms.modules[0]] ?? "/login") : "/login");
  }
  const sp = await searchParams;
  const hoy = hoyBogota();
  const restar = (f: string, dias: number) => new Date(Date.parse(`${f}T12:00:00Z`) - dias * 864e5).toISOString().slice(0, 10);
  let hasta = sp.hasta && FECHA_RE.test(sp.hasta) && sp.hasta <= hoy ? sp.hasta : hoy;
  let desde = sp.desde && FECHA_RE.test(sp.desde) ? sp.desde : restar(hasta, 6);
  if (desde > hasta) [desde, hasta] = [hasta, desde];
  let aviso: string | null = null;
  if (desde < restar(hasta, MAX_DIAS_CONSULTA - 1)) {
    desde = restar(hasta, MAX_DIAS_CONSULTA - 1);
    aviso = `El periodo se recortó a ${MAX_DIAS_CONSULTA} días (desde el ${desde}): es el máximo que se consulta de una vez.`;
  }
  const incluirAnuladas = sp.anuladas === "1";
  const puedeEditar = perms.isAdmin || puedeEditarEn(perms, "operativo");
  const [{ novedades, error, sinVerificacion, sinDireccionGoogle }, rutasGema] = await Promise.all([
    getNovedades(desde, hasta, { incluirAnuladas }),
    // Solo quien edita elige rutas (validadas contra GEMA).
    puedeEditar ? getRutasGema(hoy) : Promise.resolve([] as string[]),
  ]);

  return (
    <div className="min-h-screen bg-[#F8FAFC]">
      <EncabezadoOperativo titulo="Operativo · Novedades de la operación">
        <PestanasOperativo activa="novedades" />
      </EncabezadoOperativo>
      <NovedadesClient
        hoy={hoy}
        desde={desde}
        hasta={hasta}
        incluirAnuladas={incluirAnuladas}
        novedades={novedades}
        error={error}
        aviso={aviso}
        puedeEditar={puedeEditar}
        rutasGema={rutasGema}
        sinVerificacion={sinVerificacion}
        google={sinDireccionGoogle ? "sin_migracion" : googleConfigurado() ? "listo" : "sin_llave"}
      />
    </div>
  );
}
