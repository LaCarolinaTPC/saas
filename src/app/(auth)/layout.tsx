import { AvisoMantenimiento } from "@/components/layout/aviso-mantenimiento";

export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <>
      {/* Aviso de mantenimiento también en el ingreso (se prende en Configuración). */}
      <AvisoMantenimiento flotante />
      {children}
    </>
  );
}
