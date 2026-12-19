import { cookies } from "next/headers";
import { Sidebar } from "@/components/layout/sidebar";
import { AplicarTema } from "@/components/layout/tema";
import { COOKIE_TEMA, temaValido } from "@/lib/tema";
import { SidebarProvider } from "@/components/layout/sidebar-provider";
import { LatidoTareas } from "@/components/layout/latido-tareas";
import { BuscadorGlobal } from "@/components/layout/buscador-global";
import { PermisosProvider } from "@/components/permisos/permisos-provider";
import { pantallasVisibles } from "@/lib/buscador/pantallas";
import { getCurrentPermissions } from "@/lib/permissions";
import { entornoActual } from "@/lib/entorno";
import { AvisoMantenimiento } from "@/components/layout/aviso-mantenimiento";

export default async function DashboardLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const perms = await getCurrentPermissions();
  // El super los tiene todos: no hace falta mandar la lista.
  const permisos = perms.isAdmin ? [] : [...perms.efectivos.permisos];

  const tema = temaValido((await cookies()).get(COOKIE_TEMA)?.value);

  return (
    // El provider abarca menú y contenido: las preferencias del menú (ancho,
    // grupos abiertos) viven en el navegador y las comparten ambos lados.
    <SidebarProvider>
      {/* Modo oscuro: solo dentro del panel (src/components/layout/tema.tsx). */}
      <AplicarTema inicial={tema} />
      <div className="flex h-screen overflow-hidden">
        <Sidebar
          // Permisos efectivos: el menú los filtra con el mismo motor que el
          // proxy (src/lib/permisos/motor.ts).
          permisos={permisos}
          isAdmin={perms.isAdmin}
          userEmail={perms.userEmail}
          rol={perms.rol}
          entorno={(() => {
            const e = entornoActual();
            return e ? { tipo: e.tipo, insignia: e.insignia } : null;
          })()}
        />
        {/* min-w-0: sin esto el flex item se estira al ancho de su contenido (min-width:auto),
            y una tabla ancha se sale del contenedor `overflow-hidden` sin generar scroll. */}
        {/* --fondo-panel: crema en el entorno de pruebas (src/components/layout/indicador-entorno.tsx). */}
        <main className="flex min-w-0 flex-1 flex-col overflow-auto bg-[var(--fondo-panel,#F8FAFC)]">
          {/* Aviso de mantenimiento (se prende en Configuración). */}
          <AvisoMantenimiento />
          <PermisosProvider permisos={permisos} superUsuario={perms.isAdmin}>
            {children}
          </PermisosProvider>
        </main>
      </div>
      {/* Tareas programadas estilo wp-cron: ver src/lib/tareas. */}
      <LatidoTareas />
      <BuscadorGlobal pantallas={pantallasVisibles(perms.efectivos)} />
    </SidebarProvider>
  );
}
