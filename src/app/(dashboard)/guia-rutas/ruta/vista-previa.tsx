"use client";

import { useMemo, useState } from "react";
import { toast } from "sonner";
import { Loader2, UploadCloud } from "lucide-react";
import { HojaRuta } from "@/components/ruta/hoja-ruta";
import { Reproductor, useVistos } from "@/components/ruta/reproductor";
import { confirmar } from "@/components/ui/confirmar";
import type { AvisoGuia } from "@/lib/ruta/avisos-servidor";
import { COLOR_NIVEL, ETIQUETA_NIVEL, fichaDe, textosDeFicha } from "@/lib/ruta/dificultad-reglas";
import { recorrerCompleta } from "@/lib/ruta/estudio-reglas";
import { prepararGuia } from "@/lib/ruta/guia-reglas";
import type { DatosGuia } from "@/lib/ruta/guia-servidor";
import { armarPaquete, huellaDe } from "@/lib/ruta/paquete";
import type { GiroGuia, LimiteGuia } from "@/lib/ruta/propuesta-reglas";
import type { Publicacion } from "@/lib/ruta/publicar-servidor";
import { publicarGuia } from "./actions";

const btnPrimario =
  "inline-flex items-center gap-1.5 rounded-lg bg-[#4F46E5] px-3 py-2 text-sm font-medium text-white hover:bg-[#4338CA] disabled:opacity-50";

const fechaHora = (iso: string) => new Date(iso).toLocaleString("es-CO", { timeZone: "America/Bogota", dateStyle: "medium", timeStyle: "short" });

/**
 * Vista previa: la ruta como la verá la tableta en modo estudio, con el mismo
 * motor. Al ver todos los sitios donde pasa algo se habilita Publicar.
 */
export function VistaPrevia({ datos, giros, limites, avisos, sol, publicaciones, errorPublicar, puedeEditar, guardando }: {
  datos: DatosGuia;
  giros: GiroGuia[];
  limites: LimiteGuia[];
  avisos: AvisoGuia[];
  sol: boolean;
  publicaciones: Publicacion[];
  errorPublicar: string | null;
  puedeEditar: boolean;
  guardando: boolean;
}) {
  const { ruta, guia, puntos, fotos, planilla } = datos;
  const trazado = datos.trazado!;
  const paquete = useMemo(
    () => armarPaquete({
      ruta, trazado, puntos, planilla, fotos, avisos,
      guia: {
        salida_texto: guia?.salida_texto ?? null, tiempo_aviso: guia?.tiempo_aviso ?? "tarde_y_adelanto", tiempo_margen_min: guia?.tiempo_margen_min ?? 2,
        sol_aviso: sol, giros, limites,
      },
    }, ""),
    [ruta, trazado, puntos, planilla, fotos, avisos, guia, sol, giros, limites]
  );
  const g = useMemo(() => prepararGuia(paquete, { modo: "estudio", llueve: false, despachoT: null, red: null }), [paquete]);
  const ficha = useMemo(() => fichaDe(paquete), [paquete]);
  const huella = useMemo(() => huellaDe(paquete), [paquete]);
  const repaso = useVistos(paquete);
  const { sitios, faltan } = repaso;
  const revision = useMemo(() => recorrerCompleta(g), [g]);
  const urls = useMemo(
    () => Object.fromEntries(
      [...[...fotos, ...avisos.flatMap((a) => a.fotos)].map((f) => [f.id, f.url] as const), ...avisos.map((a) => [a.id, a.audioUrl] as const)]
        .filter((x): x is readonly [string, string] => Boolean(x[1]))
    ),
    [fotos, avisos]
  );

  const [publicando, setPublicando] = useState(false);

  const vigente = publicaciones.find((p) => p.vigente) ?? null;
  const sinCambios = vigente?.huella === huella;
  const porConfirmar = puntos.filter((p) => !p.confirmado).length;
  const porRevisar = avisos.filter((a) => a.estado !== "apagado" && a.anclas.some((x) => x.por_revisar)).length;

  const publicar = async () => {
    const ojo = [
      porConfirmar ? `${porConfirmar} puntos de marcación están sin confirmar.` : "",
      porRevisar ? `${porRevisar} avisos quedaron por revisar con el trazado nuevo y no van en la tableta.` : "",
    ].filter(Boolean).join(" ");
    if (!(await confirmar(`${ojo ? `${ojo} ` : ""}Se publica la versión ${(publicaciones[0]?.version ?? 0) + 1} de ${ruta}. Es la que bajarán las tabletas. ¿Publicar?`))) return;
    setPublicando(true);
    try {
      const r = await publicarGuia(ruta, huella);
      if (!r.success) toast.error(r.error, { duration: 12_000 });
      else toast.success(`Publicada la versión ${r.data!.version} (${(r.data!.tamano / 1e6).toLocaleString("es-CO", { maximumFractionDigits: 1 })} MB)`);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    } finally {
      setPublicando(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2 text-sm text-gray-600">
        <span className="rounded-full px-2.5 py-0.5 text-xs font-semibold" style={{ background: COLOR_NIVEL[ficha.nivel], color: "#fff" }}>{ETIQUETA_NIVEL[ficha.nivel]}</span>
        {textosDeFicha(ficha).join(" · ")}
      </div>

      <Reproductor paquete={paquete} urls={urls} {...repaso} />

      {/* ── Publicar ── */}
      <section className="space-y-3 rounded-xl border border-[#E2E8F0] bg-white p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-semibold text-gray-900">Publicar</h3>
            <p className="text-sm text-gray-600">
              {vigente
                ? `Versión ${vigente.version}, publicada el ${fechaHora(vigente.publicado_at)}${vigente.publicado_por ? ` por ${vigente.publicado_por}` : ""}. ${sinCambios ? "No hay cambios desde entonces." : "Hay cambios sin publicar."}`
                : "Esta ruta no se ha publicado."}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
          {vigente && <HojaRuta key={vigente.version} ruta={ruta} />}
          {puedeEditar && !errorPublicar && (
            <button type="button" className={btnPrimario} onClick={publicar} disabled={publicando || guardando || sinCambios || faltan.length > 0 || !sitios.length}>
              {publicando ? <Loader2 className="h-4 w-4 animate-spin" /> : <UploadCloud className="h-4 w-4" />} {publicando ? "Publicando…" : "Publicar"}
            </button>
          )}
          </div>
        </div>
        {errorPublicar ? (
          <p className="text-sm text-amber-700">No se pudieron leer las publicaciones: {errorPublicar}. Si dice que falta una tabla, falta aplicar la migración 20261229232009_gestivo_ruta_publicaciones.sql.</p>
        ) : (
          <>
            <div className="h-2 overflow-hidden rounded-full bg-[#E2E8F0]"><div className="h-full" style={{ width: `${sitios.length ? (100 * (sitios.length - faltan.length)) / sitios.length : 0}%`, background: "#059669" }} /></div>
            <p className="text-sm text-gray-600">
              {!sitios.length
                ? "Todavía no hay giros, relojes ni avisos que mostrar."
                : faltan.length
                  ? `Vistos ${sitios.length - faltan.length} de ${sitios.length} sitios. Para publicar hay que verlos todos; con «Solo los sitios que faltan por ver» se recorren seguidos.`
                  : "Ya se vieron todos los sitios de la ruta."}
            </p>
          </>
        )}
        {porConfirmar > 0 && <p className="text-sm text-amber-700">{porConfirmar} puntos de marcación sin confirmar.</p>}
        {porRevisar > 0 && <p className="text-sm text-amber-700">{porRevisar} avisos por revisar: no van en la tableta hasta que los ubique de nuevo.</p>}
        {revision.sinDecir.length > 0 && (
          <details className="text-sm text-amber-700">
            <summary className="cursor-pointer">La voz no alcanza a decir {revision.sinDecir.length} aviso{revision.sinDecir.length === 1 ? "" : "s"} porque hay varios juntos. En la pantalla sí salen.</summary>
            <ul className="mt-1 list-disc pl-5">{revision.sinDecir.map((t) => <li key={t}>{t}</li>)}</ul>
          </details>
        )}
      </section>
    </div>
  );
}
