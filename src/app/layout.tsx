import type { Metadata } from "next";
import { Inter } from "next/font/google";
import { Toaster } from "@/components/ui/sonner";
import { Confirmador } from "@/components/ui/confirmar";
import { TooltipProvider } from "@/components/ui/tooltip";
import { IndicadorEntorno } from "@/components/layout/indicador-entorno";
import "./globals.css";

const inter = Inter({
  variable: "--font-inter",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: "GESTIVO - Sistema de Gestión de Talento",
  description: "ERP de gestión humana: reclutamiento, selección, contratación y seguimiento de empleados",
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    // suppressHydrationWarning: el panel pone la clase `dark` antes de hidratar (src/components/layout/tema.tsx).
    <html lang="es" className={`${inter.variable} h-full antialiased`} suppressHydrationWarning>
      <body className="min-h-full flex flex-col">
        <TooltipProvider>
          {children}
        </TooltipProvider>
        <Toaster position="top-right" richColors />
        {/* Confirmaciones del sistema en lugar de las del navegador (27-nov-2026). */}
        <Confirmador />
        <IndicadorEntorno />
      </body>
    </html>
  );
}
