import Link from "next/link";
import { redirect } from "next/navigation";
import { ArrowLeft, Wallet } from "lucide-react";
import { canAccess, getCurrentPermissions } from "@/lib/permissions";
import { resolverRangoCostos } from "@/lib/seleccion/costos";
import { leerCostosSeleccion } from "@/lib/seleccion/costos-servidor";
import { gastoDelMes } from "@/lib/seleccion/consumos-servidor";
import { cargarPreciosIa, type PreciosGuardados } from "@/lib/seleccion/precios-ia-servidor";
import { PRECIOS_MODELO, PRECIOS_VOZ } from "@/lib/seleccion/consumos";
import type { PrecioModelo, PrecioVoz } from "@/lib/seleccion/precios-ia";
import type { ValorCromaDia } from "@/lib/seleccion/valor-croma";
import { MODELOS_ANTHROPIC } from "@/lib/comunicaciones/agente/opciones";
import { CostoSeccion } from "../costo-seccion";
import { PestanasIndicadores, periodoDeLaUrl } from "../pestanas-indicadores";
import { HerramientasIndicadores } from "@/components/indicadores/herramientas-indicadores";

export const dynamic = "force-dynamic";

type Parametro = string | string[] | undefined;
const primero = (v: Parametro) => (Array.isArray(v) ? v[0] : v);

/**
 * Candidatos › Indicadores › Costo (10-dic-2026): el costo de la selección en su propia pestaña,
 * para encontrarlo sin bajar por todos los indicadores. Tiene su periodo (`costo_desde` y
 * `costo_hasta`, el mes en curso por defecto); `dias`, `desde` y `hasta` se conservan para volver
 * a las otras pestañas con el suyo.
 */
export default async function IndicadoresCostoPage({ searchParams }: { searchParams: Promise<Record<string, Parametro>> }) {
  const perms = await getCurrentPermissions();
  if (!canAccess(perms, "candidatos")) redirect("/");
  const sp = await searchParams;
  const urlCosto = { costo_desde: primero(sp.costo_desde), costo_hasta: primero(sp.costo_hasta) };
  const periodo = resolverRangoCostos({ desde: urlCosto.costo_desde, hasta: urlCosto.costo_hasta });
  const periodoPagina = { dias: primero(sp.dias), desde: primero(sp.desde), hasta: primero(sp.hasta) };
  const [costos, gasto, precios] = await Promise.all([leerCostosSeleccion(periodo.rango), gastoDelMes().catch(() => null), cargarPreciosIa()]);

  return (
    <div className="mx-auto w-full max-w-6xl p-4 pb-20 sm:p-6 md:pb-6 lg:p-8">
      <Link href="/candidatos" className="mb-4 inline-flex items-center gap-1.5 text-xs text-text-tertiary hover:text-text-primary">
        <ArrowLeft className="h-3.5 w-3.5" /> Volver a Candidatos
      </Link>
      <div className="mb-4 flex flex-wrap items-start gap-3">
        <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-primary/10">
          <Wallet className="h-5 w-5 text-primary" />
        </div>
        <div className="min-w-0 flex-1 basis-60">
          <h1 className="text-xl font-bold tracking-tight text-text-primary sm:text-2xl">Costo de la selección</h1>
          <p className="mt-1 text-sm text-text-tertiary">Lo que cobran la IA, Croma y WhatsApp, en pesos, frente al tope del mes.</p>
        </div>
      </div>

      <PestanasIndicadores actual="costo" periodo={periodoDeLaUrl(sp)} />
      <HerramientasIndicadores titulo="Costo de la selección" contexto={`Del ${costos.detalle.rango.desde} al ${costos.detalle.rango.hasta}`} />

      <div id="indicadores-contenido" className="space-y-6">
        <CostoSeccion d={costos.detalle} gasto={gasto} aviso={periodo.aviso} periodoPagina={periodoPagina} elegido={!!(urlCosto.costo_desde || urlCosto.costo_hasta) && !periodo.aviso} />
        <PreciosIa precios={precios} croma={costos.detalle.cromaValores} />
      </div>
    </div>
  );
}

const FECHA = new Intl.DateTimeFormat("es-CO", { timeZone: "America/Bogota", day: "numeric", month: "long", year: "numeric", hour: "numeric", minute: "2-digit" });
const dolares = (v: number) => `US$ ${v.toLocaleString("es-CO", { maximumFractionDigits: 4 })}`;

/** Los precios con que se calcula el costo de cada llamada a Claude (10-dic-2026). */
function PreciosIa({ precios, croma }: { precios: PreciosGuardados | null; croma: ValorCromaDia[] }) {
  const filas: [string, PrecioModelo][] = precios
    ? Object.entries(precios.modelos)
        // Los que se pueden elegir en la pestaña IA, en el mismo orden.
        .filter(([id]) => MODELOS_ANTHROPIC.some((m) => m.id === id))
        .sort(([a], [b]) => MODELOS_ANTHROPIC.findIndex((m) => m.id === a) - MODELOS_ANTHROPIC.findIndex((m) => m.id === b))
    : Object.entries(PRECIOS_MODELO).map(([id, [entrada, salida]]) => [id, { entrada, salida, cacheLectura: entrada * 0.1, cacheEscritura: entrada * 1.25 }]);
  const th = "px-3 py-2 text-left text-[11px] font-medium uppercase tracking-wide text-text-tertiary";
  const td = "px-3 py-2 text-right tabular-nums";
  return (
    <section className="rounded-2xl border border-border bg-white p-4 sm:p-5">
      <h2 className="text-base font-semibold text-text-primary">Precios de la IA y de Croma</h2>
      <p className="mt-0.5 text-xs text-text-tertiary">
        {precios
          ? `Dólares por millón de tokens, de la lista pública de OpenRouter (los mismos que cobra la API de Claude), actualizados el ${FECHA.format(new Date(precios.at))}. Se vuelven a leer una vez al día; con ellos se calcula el costo de cada llamada nueva (lo ya registrado no cambia).`
          : "No se pudo leer la lista de OpenRouter: se usan los precios guardados en Gestivo (entrada y salida; la caché, al 10 % y 125 % de la entrada)."}
      </p>
      <div className="mt-3 overflow-x-auto">
        <table className="w-full min-w-[560px] text-sm">
          <thead>
            <tr className="border-b border-border">
              <th className={th}>Modelo</th>
              <th className={`${th} text-right`}>Entrada</th>
              <th className={`${th} text-right`}>Salida</th>
              <th className={`${th} text-right`}>Caché (lectura)</th>
              <th className={`${th} text-right`}>Caché (escritura)</th>
              <th className={th}>Prompts largos</th>
            </tr>
          </thead>
          <tbody>
            {filas.map(([id, p]) => (
              <tr key={id} className="border-b border-border/60 last:border-0">
                <td className="px-3 py-2 text-text-primary">{id}</td>
                <td className={td}>{dolares(p.entrada)}</td>
                <td className={td}>{dolares(p.salida)}</td>
                <td className={td}>{dolares(p.cacheLectura)}</td>
                <td className={td}>{dolares(p.cacheEscritura)}</td>
                <td className="px-3 py-2 text-xs text-text-tertiary">
                  {p.largo ? `Desde ${p.largo.desdeTokens.toLocaleString("es-CO")} tokens: ${dolares(p.largo.entrada)} / ${dolares(p.largo.salida)}` : "—"}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <PreciosVoz voz={precios?.voz ?? null} />
      <ValoresCroma valores={croma} />
    </section>
  );
}

const DIA = new Intl.DateTimeFormat("es-CO", { timeZone: "UTC", day: "numeric", month: "long", year: "numeric" });

/** El valor de la consulta a Croma por día (10-dic-2026): cada consulta se cobra con el de su día. */
function ValoresCroma({ valores }: { valores: ValorCromaDia[] }) {
  const recientes = [...valores].reverse();
  return (
    <div className="mt-4">
      <h3 className="mb-1 text-sm font-medium text-text-secondary">Consulta a Croma</h3>
      <p className="mb-2 text-xs text-text-tertiary">
        Lo que se paga a Croma al mes entre las consultas que trae el plan (cada una gasta 10 créditos). Como la TRM: se guarda cada día que cambia (si se cambia de
        plan o de precio) y cada consulta se cobra con el valor de su día; las anteriores al primero, con el primero.
      </p>
      {recientes.length ? (
        <ul className="space-y-1 text-sm">
          {recientes.map((v, i) => (
            <li key={v.desde} className="flex flex-wrap justify-between gap-2 border-b border-border/60 py-1 last:border-0">
              <span className="text-text-primary">{i === 0 ? `Desde el ${DIA.format(new Date(`${v.desde}T12:00:00Z`))} (vigente)` : `Desde el ${DIA.format(new Date(`${v.desde}T12:00:00Z`))}`}</span>
              <span className="tabular-nums text-text-secondary">{dolares(v.usd)} por consulta</span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-xs text-amber-700">Todavía no se conoce: falta lo que se paga al mes (Tiempos y reglas › Proveedores) o una respuesta de Croma con los créditos del plan.</p>
      )}
    </div>
  );
}

/** Los modelos de las notas de voz (10-dic-2026): se usan si OpenRouter u OpenAI no informan el costo del audio. */
const VOZ: { id: string; nombre: string }[] = [
  { id: "gpt-4o-mini-transcribe", nombre: "GPT-4o mini (OpenRouter y OpenAI)" },
  { id: "whisper-large-v3-turbo", nombre: "Whisper large v3 turbo (OpenRouter)" },
  { id: "whisper-1", nombre: "Whisper (OpenAI)" },
];

function PreciosVoz({ voz }: { voz: Record<string, PrecioVoz> | null }) {
  const texto = (p: PrecioVoz | undefined) =>
    !p ? "—" : p.tipo === "tokens" ? `${dolares(p.entrada)} / ${dolares(p.salida)} por millón de tokens (entrada / salida)` : `${dolares(p.usd)} por minuto de audio`;
  return (
    <div className="mt-4">
      <h3 className="mb-1 text-sm font-medium text-text-secondary">Notas de voz</h3>
      <p className="mb-2 text-xs text-text-tertiary">
        {voz ? "De la misma lista. OpenRouter suele informar el costo de cada audio y ese es el que se guarda; estos precios se usan cuando no lo informa, y con OpenAI." : "Precios guardados en Gestivo (no se pudo leer la lista)."}
      </p>
      <ul className="space-y-1 text-sm">
        {VOZ.map((m) => (
          <li key={m.id} className="flex flex-wrap justify-between gap-2 border-b border-border/60 py-1 last:border-0">
            <span className="text-text-primary">{m.nombre}</span>
            <span className="tabular-nums text-text-secondary">{texto(voz?.[m.id] ?? PRECIOS_VOZ[m.id])}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
