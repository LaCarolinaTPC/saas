import { Suspense } from "react";
import Link from "next/link";
import { redirect } from "next/navigation";
import { ArrowLeft, PhoneCall } from "lucide-react";
import { canAccess, getCurrentPermissions, puedeEditarEn, tienePermiso } from "@/lib/permissions";
import { leerPorLlamar } from "@/lib/seleccion/por-llamar-servidor";
import { PorLlamarClient } from "./por-llamar-client";

export const dynamic = "force-dynamic";

/** Candidatos › Por llamar (28-dic-2026): a quién llamar y por qué, hasta que alguien registre la llamada. */
export default async function PorLlamarPage() {
  const perms = await getCurrentPermissions();
  if (!canAccess(perms, "candidatos")) redirect("/");
  if (!tienePermiso(perms, "candidatos.por_llamar")) redirect("/candidatos");
  return (
    <div className="mx-auto w-full max-w-[1100px] p-4 pb-20 md:pb-6 lg:px-6 lg:py-5">
      <div className="mb-3 flex flex-wrap items-center gap-x-4 gap-y-1">
        <Link href="/candidatos" className="inline-flex items-center gap-1 text-xs text-text-tertiary hover:text-text-primary">
          <ArrowLeft className="h-3.5 w-3.5" /> Candidatos
        </Link>
        <h1 className="flex items-center gap-2 text-xl font-bold tracking-tight text-text-primary">
          <PhoneCall className="h-5 w-5 text-primary" /> Por llamar
        </h1>
        <p className="min-w-0 flex-1 basis-72 text-xs text-text-tertiary">Quien espera una llamada, primero el que más lleva. Sale de la lista al registrar la llamada, o solo si se resuelve por el chat.</p>
      </div>
      <Suspense fallback={<p className="rounded-xl border border-border bg-white p-10 text-center text-sm text-text-tertiary">Leyendo a quién hay que llamar…</p>}>
        <Contenido puedeEditar={puedeEditarEn(perms, "candidatos")} />
      </Suspense>
    </div>
  );
}

async function Contenido({ puedeEditar }: { puedeEditar: boolean }) {
  const lista = await leerPorLlamar().catch((e) => {
    console.error("[candidatos] por llamar:", e);
    return null;
  });
  return <PorLlamarClient inicial={lista} puedeEditar={puedeEditar} />;
}
