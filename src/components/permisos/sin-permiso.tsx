"use client";

import { Lock } from "lucide-react";
import { faltaPermiso } from "@/lib/permisos/explicar";

/** Aviso de un permiso que falta: qué no se puede hacer y a quién pedirlo (4-dic-2026). */
export function SinPermiso({ paraQue, permiso, className = "" }: { paraQue: string; permiso: string; className?: string }) {
  return (
    <p className={`flex items-start gap-2 rounded-lg bg-slate-50 px-3 py-2 text-xs text-gray-600 ${className}`}>
      <Lock className="mt-0.5 h-3.5 w-3.5 shrink-0 text-gray-400" />
      <span>{faltaPermiso(paraQue, permiso)}</span>
    </p>
  );
}
