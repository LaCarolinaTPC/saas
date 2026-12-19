import { createClient } from "@/lib/supabase/server";
import { User, Shield, Bell, Sparkles, Wrench } from "lucide-react";
import { getCurrentPermissions } from "@/lib/permissions";
import { getEstadoClavesIA } from "@/lib/ia/claves";
import ClavesIAForm from "./claves-ia-form";
import ModoMantenimientoForm from "./modo-mantenimiento-form";
import { getModoMantenimiento } from "@/lib/modo-mantenimiento/servidor";
import { fechaHoraBogota, instanteABogota } from "@/lib/modo-mantenimiento/reglas";
import { PageHeader } from "@/components/layout/page-header";

export default async function ConfiguracionPage() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  const [perms, clavesIA, modo] = await Promise.all([getCurrentPermissions(), getEstadoClavesIA(), getModoMantenimiento()]);
  const estadoModo = modo.activo && modo.desde
    ? `Activo desde el ${fechaHoraBogota(modo.desde)}${modo.actualizadoPor ? ` · ${modo.actualizadoPor}` : ""}.`
    : !modo.activo && modo.actualizadoAt
      ? `Último cambio: ${fechaHoraBogota(modo.actualizadoAt)}${modo.actualizadoPor ? ` · ${modo.actualizadoPor}` : ""}.`
      : null;

  return (
    <div className="min-h-screen bg-[#F8FAFC]">
      <PageHeader titulo="Configuración" />

      <div className="mx-auto max-w-3xl px-6 py-8">
        {/* Modo mantenimiento: aviso para todos (src/lib/modo-mantenimiento) */}
        <div className="mb-6 rounded-xl border border-[#E2E8F0] bg-white p-6">
          <div className="flex items-center gap-3 mb-2">
            <Wrench className="h-5 w-5 text-[#D97706]" />
            <h2 className="text-base font-semibold text-gray-900">Modo mantenimiento</h2>
          </div>
          <ModoMantenimientoForm
            activo={modo.activo}
            mensaje={modo.mensaje}
            hastaLocal={instanteABogota(modo.hasta)}
            estadoTexto={estadoModo}
            editable={perms.isAdmin}
          />
        </div>

        {/* Profile Section */}
        <div className="rounded-xl border border-[#E2E8F0] bg-white p-6">
          <div className="flex items-center gap-3 mb-6">
            <User className="h-5 w-5 text-[#4F46E5]" />
            <h2 className="text-base font-semibold text-gray-900">Perfil</h2>
          </div>
          <div className="space-y-4">
            <div className="flex items-center justify-between py-3 border-b border-[#F1F5F9]">
              <div>
                <p className="text-sm font-medium text-gray-900">Correo electrónico</p>
                <p className="text-sm text-gray-500">{user?.email ?? "—"}</p>
              </div>
            </div>
            <div className="flex items-center justify-between py-3 border-b border-[#F1F5F9]">
              <div>
                <p className="text-sm font-medium text-gray-900">Nombre</p>
                <p className="text-sm text-gray-500">{user?.user_metadata?.full_name ?? "—"}</p>
              </div>
            </div>
          </div>
        </div>

        {/* Security Section */}
        <div className="mt-6 rounded-xl border border-[#E2E8F0] bg-white p-6">
          <div className="flex items-center gap-3 mb-6">
            <Shield className="h-5 w-5 text-[#4F46E5]" />
            <h2 className="text-base font-semibold text-gray-900">Seguridad</h2>
          </div>
          <div className="flex items-center justify-between py-3">
            <div>
              <p className="text-sm font-medium text-gray-900">Contraseña</p>
              <p className="text-sm text-gray-500">Última actualización: —</p>
            </div>
            <button className="rounded-lg border border-[#E2E8F0] px-4 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50">
              Cambiar
            </button>
          </div>
        </div>

        {/* Notifications Section */}
        <div className="mt-6 rounded-xl border border-[#E2E8F0] bg-white p-6">
          <div className="flex items-center gap-3 mb-6">
            <Bell className="h-5 w-5 text-[#4F46E5]" />
            <h2 className="text-base font-semibold text-gray-900">Notificaciones</h2>
          </div>
          <div className="space-y-4">
            <div className="flex items-center justify-between py-3 border-b border-[#F1F5F9]">
              <div>
                <p className="text-sm font-medium text-gray-900">Nuevos candidatos</p>
                <p className="text-sm text-gray-500">Recibir notificación cuando llega un nuevo candidato</p>
              </div>
              <div className="h-6 w-11 rounded-full bg-[#4F46E5] relative cursor-pointer">
                <div className="absolute right-0.5 top-0.5 h-5 w-5 rounded-full bg-white shadow" />
              </div>
            </div>
            <div className="flex items-center justify-between py-3">
              <div>
                <p className="text-sm font-medium text-gray-900">Documentos por vencer</p>
                <p className="text-sm text-gray-500">Alerta cuando un documento está próximo a vencer</p>
              </div>
              <div className="h-6 w-11 rounded-full bg-[#4F46E5] relative cursor-pointer">
                <div className="absolute right-0.5 top-0.5 h-5 w-5 rounded-full bg-white shadow" />
              </div>
            </div>
          </div>
        </div>

        {/* IA: API keys de los proveedores */}
        <div className="mt-6 rounded-xl border border-[#E2E8F0] bg-white p-6">
          <div className="flex items-center gap-3 mb-2">
            <Sparkles className="h-5 w-5 text-[#4F46E5]" />
            <h2 className="text-base font-semibold text-gray-900">Proveedores de IA</h2>
          </div>
          <ClavesIAForm estados={clavesIA} editable={perms.isAdmin} />
        </div>
      </div>
    </div>
  );
}
