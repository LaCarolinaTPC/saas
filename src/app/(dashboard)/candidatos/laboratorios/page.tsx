import Link from "next/link";
import { redirect } from "next/navigation";
import { ArrowLeft, FlaskConical, Mail, MessageCircle, MessagesSquare, Settings } from "lucide-react";
import { canAccess, getCurrentPermissions, puedeEditarEn } from "@/lib/permissions";
import { conversacionLaboratorio, panelLaboratorios } from "@/lib/seleccion/panel-laboratorios-servidor";
import { ETIQUETA_RESPUESTA, filtrarOrdenes, resumenLaboratorios, type FilaOrden } from "@/lib/seleccion/panel-laboratorios";
import { ETIQUETA_RESULTADO, type ResultadoExamen } from "@/lib/seleccion/examenes";
import type { MensajeHiloLaboratorio } from "@/lib/seleccion/laboratorios-servidor";
import { AgendaExamenes } from "@/components/seleccion/agenda-examenes";

export const dynamic = "force-dynamic";

const RUTA = "/candidatos/laboratorios";
type Parametro = string | string[] | undefined;
const primero = (v: Parametro) => (Array.isArray(v) ? v[0] : v);
const fmt = (n: number) => n.toLocaleString("es-CO");
const FECHA_HORA = new Intl.DateTimeFormat("es-CO", { timeZone: "America/Bogota", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });
const fechaCorta = (f: string | null | undefined) => (f ? new Date(`${f}T12:00:00Z`).toLocaleDateString("es-CO", { timeZone: "UTC", weekday: "short", day: "numeric", month: "short" }) : "—");
const fechaLarga = (f: string) => new Date(`${f}T12:00:00Z`).toLocaleDateString("es-CO", { timeZone: "UTC", day: "numeric", month: "short", year: "numeric" });
const fechaValida = (v: string | undefined) => (v && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(`${v}T00:00:00Z`)) ? v : null);
const restarDias = (f: string, n: number) => {
  const d = new Date(`${f}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() - n);
  return d.toISOString().slice(0, 10);
};
const RESPUESTAS = ["respondio", "a_mano", "por_confirmar", "sin_respuesta"] as const;
const campo = "h-8 rounded-lg border border-border bg-white px-2 text-sm text-text-primary";

/**
 * Candidatos › Laboratorios (pedido de GH del 1-dic-2026): cada laboratorio, las
 * órdenes de exámenes que se le enviaron (las envía Gestivo) y qué respondió.
 * Filtro en la URL: `desde`/`hasta` (fecha del envío; por defecto, los últimos
 * 30 días), `laboratorio` (id) y `respuesta`. En pantalla ancha: las órdenes a la
 * izquierda y, a la derecha, lo que falta confirmar y la conversación.
 */
export default async function LaboratoriosPage({ searchParams }: { searchParams: Promise<Record<string, Parametro>> }) {
  const perms = await getCurrentPermissions();
  if (!canAccess(perms, "candidatos")) redirect("/");
  const sp = await searchParams;
  const hoy = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Bogota" }).format(new Date());
  let desde = fechaValida(primero(sp.desde)) ?? restarDias(hoy, 30);
  let hasta = fechaValida(primero(sp.hasta)) ?? hoy;
  if (desde > hasta) [desde, hasta] = [hasta, desde];
  const laboratorioId = (primero(sp.laboratorio) ?? "").trim() || null;
  const respuestaUrl = primero(sp.respuesta) ?? "";
  const respuesta = (RESPUESTAS as readonly string[]).includes(respuestaUrl) ? (respuestaUrl as FilaOrden["respuesta"]) : null;

  const periodo = { desde, hasta };
  const [panel, hilo] = await Promise.all([panelLaboratorios(periodo, hoy), laboratorioId ? conversacionLaboratorio(laboratorioId, periodo, hoy) : Promise.resolve([])]);
  const resumen = resumenLaboratorios(panel.filas);
  const filas = filtrarOrdenes(panel.filas, { laboratorioId, respuesta });
  const nombreLab = new Map(panel.laboratorios.map((l) => [l.id, l.nombre]));
  // Los activos y los que tuvieron órdenes en el periodo aunque ya no estén activos.
  const labs = panel.laboratorios.filter((l) => l.activo || resumen.has(l.id));
  const elegido = laboratorioId ? (panel.laboratorios.find((l) => l.id === laboratorioId) ?? null) : null;
  const url = (extra: Record<string, string | null>) => {
    const q = new URLSearchParams({ desde, hasta });
    for (const [k, v] of Object.entries({ laboratorio: laboratorioId, respuesta, ...extra })) if (v) q.set(k, v);
    return `${RUTA}?${q.toString()}`;
  };
  const textoPeriodo = `del ${fechaLarga(desde)} al ${fechaLarga(hasta)}`;

  return (
    <div className="mx-auto w-full max-w-[1600px] p-4 pb-20 md:pb-6 lg:px-6 lg:py-5">
      {/* Encabezado y filtro en una franja. */}
      <div className="mb-3 flex flex-wrap items-center gap-x-4 gap-y-2">
        <Link href="/candidatos" className="inline-flex items-center gap-1 text-xs text-text-tertiary hover:text-text-primary">
          <ArrowLeft className="h-3.5 w-3.5" /> Candidatos
        </Link>
        <h1 className="flex items-center gap-2 text-xl font-bold tracking-tight text-text-primary">
          <FlaskConical className="h-5 w-5 text-primary" /> Laboratorios
        </h1>
        <p className="min-w-0 flex-1 basis-72 text-xs text-text-tertiary">
          Órdenes de exámenes que Gestivo envió {textoPeriodo} y qué respondió cada laboratorio. Sin lo simulado ni los candidatos del chat de prueba.
        </p>
        <Link href="/candidatos/seleccion?pestana=laboratorios" className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-border bg-white px-3 text-sm text-text-secondary hover:bg-slate-50">
          <Settings className="h-4 w-4" /> Configurar
        </Link>
      </div>

      <form key={`${desde}|${hasta}|${laboratorioId ?? ""}|${respuesta ?? ""}`} action={RUTA} method="get" className="mb-3 flex flex-wrap items-center gap-2 rounded-xl border border-border bg-white px-3 py-2 text-sm">
        <span className="text-xs text-text-tertiary">Enviadas</span>
        <input type="date" name="desde" defaultValue={desde} required aria-label="Desde" className={campo} />
        <span className="text-xs text-text-tertiary">a</span>
        <input type="date" name="hasta" defaultValue={hasta} required aria-label="Hasta" className={campo} />
        <select name="laboratorio" defaultValue={laboratorioId ?? ""} aria-label="Laboratorio" className={campo}>
          <option value="">Todos los laboratorios</option>
          {labs.map((l) => (
            <option key={l.id} value={l.id}>
              {l.nombre}
            </option>
          ))}
        </select>
        <select name="respuesta" defaultValue={respuesta ?? ""} aria-label="Respuesta" className={campo}>
          <option value="">Todas las respuestas</option>
          {RESPUESTAS.map((r) => (
            <option key={r} value={r}>
              {ETIQUETA_RESPUESTA[r]}
            </option>
          ))}
        </select>
        <button type="submit" className="h-8 rounded-lg bg-primary px-4 text-sm font-medium text-white hover:opacity-90">
          Buscar
        </button>
        {(laboratorioId || respuesta) && (
          <Link href={`${RUTA}?desde=${desde}&hasta=${hasta}`} className="text-xs text-text-tertiary underline hover:text-text-primary">
            Quitar filtros
          </Link>
        )}
      </form>

      {panel.error && <p className="mb-3 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800">{panel.error}</p>}

      {/* Una tarjeta por laboratorio: se toca para filtrar. */}
      <section className="mb-4 grid gap-3 md:grid-cols-2 2xl:grid-cols-3">
        {labs.map((l) => {
          const r = resumen.get(l.id);
          const activo = laboratorioId === l.id;
          return (
            <Link
              key={l.id}
              href={url({ laboratorio: activo ? null : l.id })}
              className={`flex items-center gap-3 rounded-xl border bg-white px-3 py-2.5 transition hover:border-primary/50 ${activo ? "border-primary ring-1 ring-primary/30" : "border-border"}`}
            >
              <div className="min-w-0 flex-1">
                <p className="flex flex-wrap items-center gap-1.5 font-semibold text-text-primary">
                  {l.nombre}
                  {l.predeterminado && <span className="rounded-full bg-primary/10 px-1.5 py-px text-[10px] font-medium text-primary">Predeterminado</span>}
                  {!l.activo && <span className="rounded-full bg-slate-100 px-1.5 py-px text-[10px] text-text-tertiary">Inactivo</span>}
                </p>
                <p className="flex items-center gap-1 truncate text-xs text-text-tertiary">
                  {l.canal === "correo" ? <Mail className="h-3.5 w-3.5 shrink-0" /> : <MessageCircle className="h-3.5 w-3.5 shrink-0" />}
                  <span className="truncate">{l.canal === "correo" ? l.correos.join(", ") || "Sin correo" : (l.whatsapp ?? "Sin WhatsApp")}</span>
                </p>
                {(r?.atrasados || r?.fallidos) ? (
                  <p className="text-[11px] text-red-700">
                    {r?.atrasados ? `${fmt(r.atrasados)} atrasados` : ""}
                    {r?.atrasados && r?.fallidos ? " · " : ""}
                    {r?.fallidos ? `${fmt(r.fallidos)} envíos fallidos` : ""}
                  </p>
                ) : null}
              </div>
              <div className="grid shrink-0 grid-cols-5 gap-1 text-center">
                <Dato etiqueta="Enviados" valor={r?.enviados ?? 0} />
                <Dato etiqueta="Respondió" valor={r?.respondidos ?? 0} color="text-emerald-700" />
                <Dato etiqueta="A mano" valor={r?.aMano ?? 0} />
                <Dato etiqueta="Confirmar" valor={r?.porConfirmar ?? 0} color={r?.porConfirmar ? "text-amber-700" : undefined} />
                <Dato etiqueta="Sin resp." valor={r?.sinRespuesta ?? 0} color={r?.atrasados ? "text-red-700" : undefined} />
              </div>
            </Link>
          );
        })}
      </section>

      {/* Pantalla ancha: órdenes a la izquierda; lo pendiente y la conversación a la derecha. */}
      <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_420px]">
        <section className="flex min-w-0 flex-col rounded-xl border border-border bg-white">
          <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-border px-4 py-2.5">
            <h2 className="text-sm font-semibold text-text-primary">
              Órdenes enviadas <span className="font-normal text-text-tertiary">({fmt(filas.length)})</span>
              {elegido ? <span className="font-normal text-text-secondary"> · {elegido.nombre}</span> : null}
              {respuesta ? <span className="font-normal text-text-secondary"> · {ETIQUETA_RESPUESTA[respuesta]}</span> : null}
            </h2>
            <span className="text-[11px] text-text-tertiary">Una fila por aspirante y fase, con el último envío de su orden</span>
          </div>
          {filas.length === 0 ? (
            <p className="m-4 rounded-lg border border-dashed border-border p-8 text-center text-sm text-text-tertiary">No hay órdenes enviadas con esos filtros.</p>
          ) : (
            <div className="max-h-[calc(100vh-15rem)] min-h-[300px] overflow-auto">
              <table className="w-full min-w-[820px] text-[13px]">
                <thead className="sticky top-0 z-10 bg-slate-50 text-xs text-text-tertiary">
                  <tr>
                    <th className="px-3 py-2 text-left font-medium">Enviada</th>
                    {!elegido && <th className="px-3 py-2 text-left font-medium">Laboratorio</th>}
                    <th className="px-3 py-2 text-left font-medium">Aspirante</th>
                    <th className="px-3 py-2 text-left font-medium">Fase · cita</th>
                    <th className="px-3 py-2 text-left font-medium">Respuesta del laboratorio</th>
                    <th className="px-3 py-2 text-left font-medium">Estado del candidato</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {filas.map((f) => (
                    <tr key={f.citaId} className={f.respuesta === "sin_respuesta" && f.diasSinRespuesta > 1 ? "bg-red-50/40" : f.respuesta === "por_confirmar" ? "bg-amber-50/40" : ""}>
                      <td className="whitespace-nowrap px-3 py-1.5">
                        {FECHA_HORA.format(new Date(f.enviadaAt))}
                        <span className="block text-[11px] text-text-tertiary">
                          {f.canal === "correo" ? "Correo" : "WhatsApp"}
                          {f.envios > 1 ? ` · ${f.envios} envíos` : ""}
                          {f.envioFallido && <span className="text-red-700"> · falló</span>}
                        </span>
                      </td>
                      {!elegido && <td className="px-3 py-1.5">{(f.laboratorioId && nombreLab.get(f.laboratorioId)) || "—"}</td>}
                      <td className="px-3 py-1.5">
                        <span className="block font-medium text-text-primary">{f.nombre}</span>
                        <span className="text-[11px] text-text-tertiary">CC {f.cedula}</span>
                      </td>
                      <td className="whitespace-nowrap px-3 py-1.5">
                        Fase {f.fase}
                        <span className="block text-[11px] text-text-tertiary">
                          {fechaCorta(f.fechaCita)}
                          {f.citaEstado === "cancelada" || f.citaEstado === "reprogramada" ? ` · ${f.citaEstado}` : ""}
                        </span>
                      </td>
                      <td className="px-3 py-1.5">
                        <Respuesta f={f} />
                      </td>
                      <td className="px-3 py-1.5 text-text-secondary">{f.estadoEtiqueta ?? "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        <aside className="min-w-0 space-y-4 xl:sticky xl:top-4 xl:max-h-[calc(100vh-2rem)] xl:self-start xl:overflow-y-auto">
          {/* Lo mismo que en Candidatos › Agenda: respuestas por confirmar y citas de exámenes de los próximos días. */}
          <AgendaExamenes puedeEditar={puedeEditarEn(perms, "candidatos")} lateral />
          <section className="rounded-xl border border-border bg-white">
            <h2 className="flex items-center gap-1.5 border-b border-border px-3 py-2.5 text-sm font-semibold text-text-primary">
              <MessagesSquare className="h-4 w-4" /> {elegido ? `Conversación con ${elegido.nombre}` : "Conversación"}
            </h2>
            {!elegido ? (
              <p className="px-3 py-4 text-sm text-text-tertiary">Toque la tarjeta de un laboratorio para ver lo que se le envió y lo que respondió en el periodo.</p>
            ) : hilo.length === 0 ? (
              <p className="px-3 py-4 text-sm text-text-tertiary">Sin mensajes {textoPeriodo}.</p>
            ) : (
              <ul className="space-y-2 p-3">
                {hilo.map((m) => (
                  <Mensaje key={m.id} m={m} laboratorio={elegido.nombre} />
                ))}
              </ul>
            )}
          </section>
        </aside>
      </div>
    </div>
  );
}

function Dato({ etiqueta, valor, color }: { etiqueta: string; valor: number; color?: string }) {
  return (
    <div className="w-14 rounded-lg bg-slate-50 px-1 py-1">
      <p className={`text-base font-bold leading-tight tabular-nums ${color ?? "text-text-primary"}`}>{fmt(valor)}</p>
      <p className="text-[10px] leading-tight text-text-tertiary">{etiqueta}</p>
    </div>
  );
}

function Respuesta({ f }: { f: FilaOrden }) {
  if (f.respuesta === "respondio" || f.respuesta === "a_mano") {
    const r = ETIQUETA_RESULTADO[f.resultado as ResultadoExamen] ?? f.resultado;
    return (
      <span>
        <span className={f.resultado === "apto" ? "font-medium text-emerald-700" : "font-medium text-text-primary"}>{r}</span>
        {f.causa && <span className="text-[11px] text-text-tertiary"> · {f.causa}</span>}
        {f.respondioAt && <span className="block text-[11px] text-text-tertiary">{FECHA_HORA.format(new Date(f.respondioAt))}</span>}
        {f.respuesta === "a_mano" && <span className="block text-[11px] text-amber-700" title="Lo registró una persona: el laboratorio no respondió por aquí">Registrado a mano</span>}
      </span>
    );
  }
  if (f.respuesta === "por_confirmar") return <span className="font-medium text-amber-700">Respondió · falta confirmarlo</span>;
  return (
    <span className={f.diasSinRespuesta > 1 ? "font-medium text-red-700" : "text-text-tertiary"}>
      Sin respuesta
      {f.diasSinRespuesta > 0 && <span className="block text-[11px]">la cita fue hace {f.diasSinRespuesta} {f.diasSinRespuesta === 1 ? "día" : "días"}</span>}
    </span>
  );
}

function Mensaje({ m, laboratorio }: { m: MensajeHiloLaboratorio; laboratorio: string }) {
  const sale = m.direccion === "saliente";
  return (
    <li className={`rounded-lg border p-2.5 text-[13px] ${sale ? "ml-6 border-primary/20 bg-primary/5" : "mr-6 border-border bg-slate-50"}`}>
      <p className="mb-0.5 text-[11px] text-text-tertiary">
        {sale ? `Gestivo → ${m.canal === "correo" ? "correo" : "WhatsApp"}` : `${laboratorio} respondió`} · {FECHA_HORA.format(new Date(m.at))}
        {m.resultado === "fallido" && <span className="text-red-700"> · no salió{m.error ? `: ${m.error}` : ""}</span>}
      </p>
      {m.asunto && <p className="font-medium text-text-primary">{m.asunto}</p>}
      {m.aspirantes?.length ? <p className="text-xs text-text-secondary">{m.aspirantes.map((a) => `${a.nombre} (fase ${a.fase})`).join(" · ")}</p> : null}
      {m.aviso && (
        <p className="text-xs text-text-secondary">
          Gestivo leyó: {m.aviso.procesoNombre ?? m.aviso.nombre ?? "sin asociar a un aspirante"}
          {m.aviso.fase ? ` · fase ${m.aviso.fase}` : ""}
          {m.aviso.resultado ? ` · ${ETIQUETA_RESULTADO[m.aviso.resultado as ResultadoExamen] ?? m.aviso.resultado}` : ""} ·{" "}
          {m.aviso.estado === "pendiente" ? <span className="text-amber-700">falta confirmarlo</span> : m.aviso.estado === "confirmado" ? "confirmado" : "descartado"}
        </p>
      )}
      <details className="mt-0.5">
        <summary className="cursor-pointer text-[11px] text-text-tertiary">Ver el mensaje</summary>
        <p className="mt-1 whitespace-pre-wrap text-text-secondary">{m.texto || "(sin texto)"}</p>
        {sale && m.para?.length ? <p className="mt-1 text-[11px] text-text-tertiary">Para: {m.para.join(", ")}</p> : null}
        {m.adjuntos?.length ? <p className="mt-1 text-[11px] text-text-tertiary">Adjuntos: {m.adjuntos.map((a) => a.nombre).join(", ")}</p> : null}
      </details>
    </li>
  );
}
