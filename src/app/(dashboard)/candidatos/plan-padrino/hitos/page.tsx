import { HandCoins } from "lucide-react";
import { redirect } from "next/navigation";
import { canAccessSub, getCurrentPermissions, puedeAdministrarPoliticaPadrino, puedeEditarEn } from "@/lib/permissions";
import { MODULE_HOME } from "@/lib/permissions-shared";
import { PageHeader } from "@/components/layout/page-header";
import { cedulaDelUsuario, hoyBogota, listarHitos, VISTAS_HITOS } from "@/lib/padrino/datos";
import { idDeHito, motivoNoSeDecide } from "@/lib/padrino/aviso-aprobacion";
import { correosAprobacion } from "@/lib/padrino/aviso-aprobacion-servidor";
import { NavPadrino } from "../nav-padrino";
import { HitosClient } from "./hitos-client";

export const dynamic = "force-dynamic";

const FECHA_RE = /^\d{4}-\d{2}-\d{2}$/;

export default async function HitosPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const perms = await getCurrentPermissions();
  if (!canAccessSub(perms, "candidatos", "padrino_consulta")) {
    redirect(perms.modules[0] ? (MODULE_HOME[perms.modules[0]] ?? "/login") : "/login");
  }
  const sp = await searchParams;
  const edita = puedeEditarEn(perms, "candidatos.padrino_consulta", "candidatos.padrino_registro", "candidatos.padrino_aprobacion", "candidatos.padrino_pago");
  const puedeAprobar = edita && canAccessSub(perms, "candidatos", "padrino_aprobacion");
  const puedePagar = edita && canAccessSub(perms, "candidatos", "padrino_pago");
  const vistaDefecto = puedePagar && !puedeAprobar ? "aprobado" : "por_aprobar";
  // Enlace del correo de aprobación: abre ese hito, sin los filtros de la pantalla.
  const hitoEnlace = idDeHito(sp.hito);
  const filtros = hitoEnlace ? { vista: "por_aprobar", desde: null, hasta: null, q: "" } : {
    vista: VISTAS_HITOS.some((v) => v.value === sp.vista) ? (sp.vista as string) : vistaDefecto,
    desde: FECHA_RE.test(sp.desde ?? "") ? (sp.desde as string) : null,
    hasta: FECHA_RE.test(sp.hasta ?? "") ? (sp.hasta as string) : null,
    q: sp.q ?? "",
  };

  const cedula = await cedulaDelUsuario(perms.userId, perms.userEmail);
  const { hitos, error } = await listarHitos(filtros, cedula).then(
    (h) => ({ hitos: h, error: null as string | null }),
    (e: Error) => ({ hitos: [], error: e.message })
  );
  let enlace: { id: string | null; motivo: string | null } | null = null;
  if (hitoEnlace && !error) {
    // Si ya no está por aprobar, se busca entre todos para decir en qué quedó.
    const h =
      hitos.find((x) => x.id === hitoEnlace) ??
      (await listarHitos({ ...filtros, vista: "todos" }, cedula).catch(() => [])).find((x) => x.id === hitoEnlace) ??
      null;
    const motivo = motivoNoSeDecide(h, { puedeAprobar, usuarioId: perms.userId });
    enlace = { id: motivo ? null : hitoEnlace, motivo };
  }
  const correosAviso = puedeAdministrarPoliticaPadrino(perms) ? await correosAprobacion().catch(() => ({ para: [], copia: [] })) : null;

  return (
    <div className="min-h-screen shrink-0 bg-[#F8FAFC]">
      <PageHeader
        titulo="Hitos del Plan Padrino"
        icono={HandCoins}
        volver={{ href: "/candidatos", label: "Candidatos" }}
        descripcion="Cada hito se causa a su fecha si el referido sigue activo y el padrino mantiene contrato vigente. Se evalúan cada día después del sync de GEMA."
      >
        <NavPadrino activa="hitos" />
      </PageHeader>
      <HitosClient
        key={hitoEnlace ?? ""}
        enlace={enlace}
        correosAviso={correosAviso}
        hitos={hitos}
        error={error}
        filtros={filtros}
        hoy={hoyBogota()}
        usuarioId={perms.userId}
        puedeAprobar={puedeAprobar}
        puedePagar={puedePagar}
        puedeExportar={canAccessSub(perms, "candidatos", "padrino_pago") || canAccessSub(perms, "candidatos", "padrino_aprobacion")}
      />
    </div>
  );
}
