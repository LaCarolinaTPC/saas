"use client";

import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Ban, CircleHelp, Clock, ExternalLink, Globe, MapPin, MapPinCheck, Pencil, Plus, Route, Search, ShieldCheck, Trash2, TriangleAlert, X } from "lucide-react";
import { toast } from "sonner";
import {
  CATEGORIAS_NOVEDAD, MAX_DETALLE, SEPARADOR_RUTAS, agruparPorDia, colorCategoria, conteoPorCategoria, etiquetaCategoria, horaAhoraBogota,
  horaLegible, separarRutas,
  type Novedad,
} from "@/lib/operativo/novedades-reglas";
import {
  agregarDetalle, anularNovedad, comprobarDireccion, crearNovedad, editarNovedad, quitarDetalle, verificarDireccionNovedad, verificarNovedades,
  type ResultadoVerificar,
} from "./actions";
import { MIGRACION_DIRECCION_GOOGLE, SIN_LLAVE_GOOGLE, enlaceMapa, type DireccionGoogle } from "@/lib/operativo/novedades-direccion";
import { MAX_POR_CLIC, esVerificable } from "@/lib/operativo/novedades-verificacion";
import { colores } from "@/lib/tema-color";
import { CampoDireccionColombia } from "@/components/direccion-colombia-campo";
import { CIUDAD_POR_DEFECTO, direccionVacia, type DireccionCo } from "@/lib/direccion-colombia";

/** Si se puede verificar la dirección con Google: falta la migración, falta la llave, o listo. */
type EstadoGoogle = "listo" | "sin_llave" | "sin_migracion";

const ESTILO_GOOGLE: Record<DireccionGoogle["estado"], { texto: string; clase: string }> = {
  confirmada: { texto: "Dirección confirmada en Google", clase: "bg-emerald-50 text-emerald-700 ring-1 ring-inset ring-emerald-200" },
  aproximada: { texto: "Dirección aproximada en Google", clase: "border border-[#FDE68A] bg-[#FFFBEB] text-[#92400E]" },
  no_encontrada: { texto: "Google no encontró la dirección", clase: "bg-[#F1F5F9] text-gray-600" },
};

/** Lo que contestó Google sobre la dirección: el estado, cómo la escribe Google (con enlace al mapa) y el porqué. */
function DireccionEnGoogle({ g }: { g: DireccionGoogle }) {
  const e = ESTILO_GOOGLE[g.estado];
  const mapa = enlaceMapa(g);
  return (
    <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-gray-600">
      <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 font-medium ${e.clase}`}>
        <MapPinCheck className="h-3 w-3" /> {e.texto}
      </span>
      {g.formateada &&
        (mapa ? (
          <a href={mapa} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 underline underline-offset-2 hover:text-gray-900" title="Ver el punto en Google Maps">
            {g.formateada} <ExternalLink className="h-3 w-3" />
          </a>
        ) : (
          <span>{g.formateada}</span>
        ))}
      {g.nota && <span>{g.nota}</span>}
    </p>
  );
}

type NovedadVista = Novedad & { anulada: { at: string; por: string | null; motivo: string | null } | null };

const inputCls =
  "h-9 rounded-lg border border-[#E2E8F0] bg-white px-2 text-sm text-gray-700 outline-none focus:border-[#4F46E5] disabled:bg-[#F8FAFC] disabled:text-gray-500";
const labelCls = "mb-1 block text-xs font-medium text-gray-600";
const btnPrimario = "inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#4F46E5] px-3 text-sm font-medium text-white hover:bg-[#4338CA] disabled:opacity-50";
const btnSecundario = "inline-flex h-9 items-center gap-1.5 rounded-lg border border-[#E2E8F0] bg-white px-3 text-sm font-medium text-gray-700 hover:bg-[#F8FAFC] disabled:opacity-50";

function fechaLarga(f: string): string {
  const t = new Date(`${f}T12:00:00Z`).toLocaleDateString("es-CO", { timeZone: "UTC", weekday: "long", day: "numeric", month: "long", year: "numeric" });
  return t.charAt(0).toUpperCase() + t.slice(1);
}

function restarDias(f: string, dias: number): string {
  return new Date(Date.parse(`${f}T12:00:00Z`) - dias * 864e5).toISOString().slice(0, 10);
}

/**
 * Rutas afectadas: se marcan de las rutas de GEMA (3-dic-2026); el servidor vuelve a validarlas.
 * Una ruta que la novedad ya tenía y GEMA dejó de usar se muestra aparte y se puede quitar.
 */
function SelectorRutas({ rutasGema, valor, onCambio, disabled }: { rutasGema: string[]; valor: string[]; onCambio: (v: string[]) => void; disabled: boolean }) {
  const enGema = (r: string) => rutasGema.some((g) => g.toLowerCase() === r.toLowerCase());
  const marcada = (r: string) => valor.some((v) => v.toLowerCase() === r.toLowerCase());
  const alternar = (r: string) => onCambio(marcada(r) ? valor.filter((v) => v.toLowerCase() !== r.toLowerCase()) : [...valor, r]);
  const fuera = valor.filter((v) => !enGema(v));
  const chip = (activa: boolean) =>
    `inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-xs font-medium disabled:opacity-50 ${
      activa ? "border-[#4F46E5] bg-[#EEF2FF] text-[#3730A3]" : "border-[#CBD5E1] bg-white text-gray-600 hover:border-[#94A3B8]"
    }`;
  return (
    <div role="group" aria-labelledby="nov-rutas-titulo">
      <p id="nov-rutas-titulo" className={labelCls}>Rutas afectadas (al menos una, de GEMA)</p>
      {rutasGema.length === 0 && !fuera.length ? (
        <p className="text-xs text-amber-700">No se pudieron leer las rutas de GEMA: mientras tanto se puede guardar sin rutas.</p>
      ) : (
        <div className="flex flex-wrap gap-1.5">
          {rutasGema.map((r) => (
            <button key={r} type="button" aria-pressed={marcada(r)} disabled={disabled} onClick={() => alternar(r)} className={chip(marcada(r))}>
              <Route className="h-3 w-3" />
              {r}
            </button>
          ))}
          {fuera.map((r) => (
            <button key={r} type="button" aria-pressed disabled={disabled} onClick={() => alternar(r)} className="inline-flex items-center gap-1 rounded-full border border-amber-400 bg-amber-50 px-2.5 py-1 text-xs font-medium text-amber-800 disabled:opacity-50" title="Ya no está en GEMA: pulse para quitarla">
              {r} (no está en GEMA) <X className="h-3 w-3" />
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/** Formulario de la novedad (crear o corregir). Al crear lleva también el primer detalle con su hora. */
function FormNovedad({
  hoy,
  rutasGema,
  google,
  inicial,
  conDetalle,
  ocupado,
  onGuardar,
  onCancelar,
}: {
  hoy: string;
  rutasGema: string[];
  google: EstadoGoogle;
  inicial?: { fecha: string; categoria: string; lugar: string | null; rutas: string | null; ciudad: string | null; direccion: DireccionCo | null };
  conDetalle: boolean;
  ocupado: boolean;
  onGuardar: (v: { fecha: string; categoria: string; direccion: DireccionCo; rutas: string; hora: string; detalle: string }) => void;
  onCancelar: () => void;
}) {
  const [fecha, setFecha] = useState(inicial?.fecha ?? hoy);
  const [categoria, setCategoria] = useState(inicial?.categoria ?? "");
  // Una novedad anterior a la dirección por partes trae solo el texto: va a la referencia.
  const [direccion, setDireccion] = useState<DireccionCo>(
    () =>
      inicial?.direccion ??
      (inicial?.lugar ? { ...direccionVacia(inicial.ciudad ?? CIUDAD_POR_DEFECTO), referencia: inicial.lugar } : direccionVacia())
  );
  const [rutas, setRutas] = useState<string[]>(() => separarRutas(inicial?.rutas));
  const [hora, setHora] = useState(horaAhoraBogota());
  const [detalle, setDetalle] = useState("");
  // Comprobar la dirección en Google antes de guardar (17-dic-2026). Al guardar se verifica de todos modos.
  const [enGoogle, setEnGoogle] = useState<DireccionGoogle | null>(null);
  const [comprobando, empezarComprobar] = useTransition();
  const comprobar = () =>
    empezarComprobar(async () => {
      const r = await comprobarDireccion(direccion);
      if (!r.ok) return void toast.error(r.error);
      setEnGoogle(r.google);
    });
  return (
    <form
      className="space-y-3"
      onSubmit={(e) => {
        e.preventDefault();
        onGuardar({ fecha, categoria, direccion, rutas: rutas.join(SEPARADOR_RUTAS), hora, detalle });
      }}
    >
      <div className="grid gap-3 sm:grid-cols-[150px_1fr]">
        <div>
          <label className={labelCls} htmlFor="nov-fecha">Fecha</label>
          <input id="nov-fecha" type="date" max={hoy} value={fecha} onChange={(e) => setFecha(e.target.value)} className={`${inputCls} w-full`} required />
        </div>
        <div>
          <label className={labelCls} htmlFor="nov-categoria">Novedad principal</label>
          <select id="nov-categoria" value={categoria} onChange={(e) => setCategoria(e.target.value)} className={`${inputCls} w-full`} required>
            <option value="" disabled>Elija una…</option>
            {CATEGORIAS_NOVEDAD.map((c) => (
              <option key={c.clave} value={c.clave}>{c.etiqueta}</option>
            ))}
          </select>
        </div>
      </div>
      <CampoDireccionColombia
        titulo="Lugar o vía"
        valor={direccion}
        onCambio={(d) => {
          setDireccion(d);
          setEnGoogle(null);
        }}
        disabled={ocupado}
        obligatoria
      />
      {google === "listo" && (
        <div>
          <button type="button" onClick={comprobar} disabled={ocupado || comprobando} className={btnSecundario} title="Pregunta a Google si conoce esta dirección, antes de guardar">
            <MapPinCheck className="h-4 w-4" /> {comprobando ? "Consultando a Google…" : "Comprobar la dirección en Google"}
          </button>
          {enGoogle ? (
            <DireccionEnGoogle g={enGoogle} />
          ) : (
            <p className="mt-1 text-[11px] text-gray-400">Al guardar, la dirección se comprueba sola con Google. Si Google no la confirma completa (la vía y el número, o el sitio), la novedad no se guarda hasta corregirla.</p>
          )}
        </div>
      )}
      <SelectorRutas rutasGema={rutasGema} valor={rutas} onCambio={setRutas} disabled={ocupado} />
      {conDetalle && (
        <div className="grid gap-3 sm:grid-cols-[150px_1fr]">
          <div>
            <label className={labelCls} htmlFor="nov-hora">Hora del detalle</label>
            <input id="nov-hora" type="time" value={hora} onChange={(e) => setHora(e.target.value)} className={`${inputCls} w-full`} required />
          </div>
          <div>
            <label className={labelCls} htmlFor="nov-detalle">Detalle</label>
            <textarea
              id="nov-detalle"
              value={detalle}
              onChange={(e) => setDetalle(e.target.value)}
              maxLength={MAX_DETALLE}
              rows={2}
              required
              placeholder="Qué pasó, a qué hora y qué se hizo. Ej.: Cierre total por obra; se desvía por la Carrera 10."
              className="w-full rounded-lg border border-[#E2E8F0] bg-white px-2 py-1.5 text-sm text-gray-700 outline-none focus:border-[#4F46E5]"
            />
          </div>
        </div>
      )}
      <div className="flex justify-end gap-2">
        <button type="button" onClick={onCancelar} className={btnSecundario} disabled={ocupado}>Cancelar</button>
        <button type="submit" className={btnPrimario} disabled={ocupado}>{ocupado ? "Guardando…" : conDetalle ? "Guardar novedad" : "Guardar cambios"}</button>
      </div>
    </form>
  );
}

const fechaHora = (iso: string) => new Date(iso).toLocaleString("es-CO", { timeZone: "America/Bogota", dateStyle: "medium", timeStyle: "short" });

/** Resumen del botón «Verificar en la web» para el aviso. */
function avisarVerificacion(r: ResultadoVerificar) {
  if (!r.ok) return void toast.error(r.error);
  if (!r.revisadas) return void toast.info("No hay novedades por verificar en este periodo.");
  const partes = [`${r.verificadas} verificada${r.verificadas === 1 ? "" : "s"}`, `${r.noEncontradas} sin noticias`];
  if (r.errores.length) partes.push(`${r.errores.length} con error`);
  const texto = `Revisadas ${r.revisadas}: ${partes.join(", ")}.${r.quedan ? ` Quedan ${r.quedan}: pulse otra vez.` : ""}`;
  if (r.errores.length) toast.warning(texto, { description: r.errores.slice(0, 3).join(" · ") });
  else toast.success(texto);
}

/** Lo que encontró la búsqueda en la web: las fuentes con su enlace, o por qué no se encontró. */
function BloqueVerificacion({ v }: { v: NonNullable<Novedad["verificacion"]> }) {
  const ok = v.estado === "verificada";
  return (
    <div className={`mt-2 rounded-lg border px-3 py-2 text-xs ${ok ? "border-emerald-200 bg-emerald-50 text-emerald-900" : "border-[#E2E8F0] bg-[#F8FAFC] text-gray-600"}`}>
      {ok && v.fuentes.length > 0 && (
        <ul className="space-y-0.5">
          {v.fuentes.map((f) => (
            <li key={f.url} className="flex items-start gap-1">
              <ExternalLink className="mt-0.5 h-3 w-3 shrink-0" />
              <a href={f.url} target="_blank" rel="noopener noreferrer" className="font-medium underline decoration-emerald-400 underline-offset-2 hover:text-emerald-700">
                {f.titulo}
              </a>
              {(f.medio || f.fecha) && <span className="text-emerald-700">· {[f.medio, f.fecha].filter(Boolean).join(" · ")}</span>}
            </li>
          ))}
        </ul>
      )}
      {v.resumen && <p className={ok ? "mt-1" : ""}>{v.resumen}</p>}
      <p className={`mt-1 text-[11px] ${ok ? "text-emerald-700" : "text-gray-400"}`}>
        Buscado en la web{v.at ? ` el ${fechaHora(v.at)}` : ""}{v.por ? ` por ${v.por}` : ""}.
      </p>
    </div>
  );
}

/** Una novedad: novedad principal, lugar, rutas y sus detalles por hora. */
function TarjetaNovedad({
  n,
  hoy,
  desde,
  hasta,
  puedeEditar,
  rutasGema,
  sinVerificacion,
  google,
}: {
  n: NovedadVista;
  hoy: string;
  desde: string;
  hasta: string;
  puedeEditar: boolean;
  rutasGema: string[];
  sinVerificacion: boolean;
  google: EstadoGoogle;
}) {
  const router = useRouter();
  const [ocupado, empezar] = useTransition();
  const [modo, setModo] = useState<"ver" | "editar" | "anular">("ver");
  const [hora, setHora] = useState(horaAhoraBogota());
  const [detalle, setDetalle] = useState("");
  const [motivo, setMotivo] = useState("");
  const color = colorCategoria(n.categoria);
  const editable = puedeEditar && !n.anulada;
  const verificable = esVerificable(n.categoria) && !sinVerificacion;
  const [buscando, empezarBusqueda] = useTransition();
  const buscar = () =>
    empezarBusqueda(async () => {
      const r = await verificarNovedades({ id: n.id, desde, hasta });
      avisarVerificacion(r);
      router.refresh();
    });

  const [ubicando, empezarUbicar] = useTransition();
  const ubicar = () =>
    empezarUbicar(async () => {
      const r = await verificarDireccionNovedad(n.id);
      if (!r.ok) return void toast.error(r.error);
      const texto = ESTILO_GOOGLE[r.google.estado].texto + (r.google.nota ? `: ${r.google.nota}` : ".");
      if (r.google.estado === "confirmada") toast.success(texto);
      else toast.warning(texto);
      router.refresh();
    });

  const correr = (fn: () => Promise<{ ok: boolean; error?: string }>, exito: string, despues?: () => void) =>
    empezar(async () => {
      const r = await fn();
      if (!r.ok) return void toast.error(r.error ?? "No se pudo guardar.");
      toast.success(exito);
      despues?.();
      router.refresh();
    });

  return (
    <article className={`overflow-hidden rounded-xl border bg-white ${n.anulada ? "border-dashed border-[#CBD5E1] opacity-70" : "border-[#E2E8F0]"}`}>
      <div className="flex">
        <span aria-hidden className="w-1.5 shrink-0" style={colores({ backgroundColor: color })} />
        <div className="min-w-0 flex-1 p-4">
          <div className="flex flex-wrap items-start justify-between gap-2 sm:flex-nowrap">
            <div className="min-w-0 flex-1">
              <span className="inline-flex items-center rounded-full px-2 py-0.5 text-xs font-semibold text-white" style={colores({ backgroundColor: color })}>
                {etiquetaCategoria(n.categoria)}
              </span>
              {n.anulada && <span className="ml-2 rounded-full bg-[#F1F5F9] px-2 py-0.5 text-xs font-medium text-gray-600">Anulada</span>}
              {verificable && n.verificacion?.estado === "verificada" && (
                <span className="ml-2 inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 text-xs font-medium text-emerald-700 ring-1 ring-inset ring-emerald-200">
                  <ShieldCheck className="h-3 w-3" /> Verificada
                </span>
              )}
              {verificable && n.verificacion?.estado === "no_encontrada" && (
                <span className="ml-2 inline-flex items-center gap-1 rounded-full bg-[#F1F5F9] px-2 py-0.5 text-xs font-medium text-gray-600" title="Se buscó en la web y no salió en noticias">
                  <CircleHelp className="h-3 w-3" /> Sin noticias
                </span>
              )}
              <div className="mt-1.5 flex flex-wrap gap-x-4 gap-y-1 text-sm text-gray-700">
                {n.lugar && (
                  <span className="inline-flex items-center gap-1">
                    <MapPin className="h-3.5 w-3.5 text-gray-400" />
                    {n.lugar}
                    {n.ciudad && <>, {n.ciudad}</>}
                    {n.direccionDian && <span className="ml-1 rounded bg-[#F1F5F9] px-1 font-mono text-[11px] text-gray-500" title="Codificación DIAN">{n.direccionDian}</span>}
                  </span>
                )}
                {n.rutas && (
                  <span className="inline-flex items-center gap-1"><Route className="h-3.5 w-3.5 text-gray-400" />Rutas: {n.rutas}</span>
                )}
              </div>
              {n.direccionGoogle && <DireccionEnGoogle g={n.direccionGoogle} />}
            </div>
            {editable && modo === "ver" && (
              <div className="flex shrink-0 gap-1">
                {verificable && (
                  <button
                    type="button"
                    onClick={buscar}
                    disabled={buscando}
                    className="rounded-md p-1.5 text-gray-500 hover:bg-emerald-50 hover:text-emerald-700 disabled:animate-pulse"
                    title={buscando ? "Buscando en la web…" : n.verificacion ? "Volver a buscar en la web" : "Buscar en la web si salió en noticias"}
                    aria-label="Buscar en la web"
                  >
                    <Globe className="h-4 w-4" />
                  </button>
                )}
                {google === "listo" && n.lugar && (
                  <button
                    type="button"
                    onClick={ubicar}
                    disabled={ubicando}
                    className="rounded-md p-1.5 text-gray-500 hover:bg-emerald-50 hover:text-emerald-700 disabled:animate-pulse"
                    title={ubicando ? "Consultando a Google…" : n.direccionGoogle ? "Volver a verificar la dirección en Google" : "Verificar la dirección en Google"}
                    aria-label="Verificar la dirección en Google"
                  >
                    <MapPinCheck className="h-4 w-4" />
                  </button>
                )}
                <button type="button" onClick={() => setModo("editar")} className="rounded-md p-1.5 text-gray-500 hover:bg-[#F1F5F9] hover:text-gray-800" title="Corregir la novedad" aria-label="Corregir la novedad">
                  <Pencil className="h-4 w-4" />
                </button>
                <button type="button" onClick={() => setModo("anular")} className="rounded-md p-1.5 text-gray-500 hover:bg-[#FEF2F2] hover:text-[#B91C1C]" title="Anular la novedad" aria-label="Anular la novedad">
                  <Ban className="h-4 w-4" />
                </button>
              </div>
            )}
          </div>

          {verificable && n.verificacion && modo === "ver" && <BloqueVerificacion v={n.verificacion} />}

          {modo === "editar" && (
            <div className="mt-3 rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] p-3">
              <FormNovedad
                hoy={hoy}
                rutasGema={rutasGema}
                google={google}
                inicial={n}
                conDetalle={false}
                ocupado={ocupado}
                onCancelar={() => setModo("ver")}
                onGuardar={(v) => correr(() => editarNovedad(n.id, v), "Novedad corregida.", () => setModo("ver"))}
              />
            </div>
          )}
          {modo === "anular" && (
            <form
              className="mt-3 flex flex-wrap items-end gap-2 rounded-lg border border-[#FECACA] bg-[#FEF2F2] p-3"
              onSubmit={(e) => {
                e.preventDefault();
                correr(() => anularNovedad(n.id, motivo), "Novedad anulada.", () => setModo("ver"));
              }}
            >
              <div className="min-w-56 flex-1">
                <label className={labelCls} htmlFor={`anular-${n.id}`}>Por qué se anula</label>
                <input id={`anular-${n.id}`} value={motivo} onChange={(e) => setMotivo(e.target.value)} maxLength={300} required placeholder="Ej.: quedó repetida" className={`${inputCls} w-full`} />
              </div>
              <button type="button" onClick={() => setModo("ver")} className={btnSecundario} disabled={ocupado}>Cancelar</button>
              <button type="submit" className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#B91C1C] px-3 text-sm font-medium text-white hover:bg-[#991B1B] disabled:opacity-50" disabled={ocupado}>
                Anular
              </button>
            </form>
          )}

          <ol className="mt-3 space-y-2 border-l-2 border-[#E2E8F0] pl-4">
            {n.detalles.map((d) => (
              <li key={d.id} className="group relative">
                <span aria-hidden className="absolute -left-[21px] top-1.5 h-2.5 w-2.5 rounded-full border-2 border-white" style={colores({ backgroundColor: color })} />
                <div className="flex items-start gap-3">
                  <span className="inline-flex w-24 shrink-0 items-center gap-1 whitespace-nowrap text-sm font-semibold tabular-nums text-gray-900">
                    <Clock className="h-3.5 w-3.5 text-gray-400" />{horaLegible(d.hora)}
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="whitespace-pre-wrap break-words text-sm text-gray-800">{d.detalle}</p>
                    {d.autor && <p className="text-[11px] text-gray-400">{d.autor}</p>}
                  </div>
                  {editable && n.detalles.length > 1 && (
                    <button
                      type="button"
                      onClick={() => correr(() => quitarDetalle(d.id), "Detalle quitado.")}
                      disabled={ocupado}
                      className="rounded-md p-1 text-gray-300 opacity-0 hover:bg-[#FEF2F2] hover:text-[#B91C1C] group-hover:opacity-100 focus:opacity-100"
                      title="Quitar este detalle"
                      aria-label="Quitar este detalle"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              </li>
            ))}
          </ol>

          {editable && modo === "ver" && (
            <form
              className="mt-3 flex flex-wrap items-start gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                correr(() => agregarDetalle(n.id, { hora, detalle }), "Detalle agregado.", () => {
                  setDetalle("");
                  setHora(horaAhoraBogota());
                });
              }}
            >
              <input type="time" value={hora} onChange={(e) => setHora(e.target.value)} required className={`${inputCls} w-32`} aria-label="Hora del detalle" />
              <input
                value={detalle}
                onChange={(e) => setDetalle(e.target.value)}
                maxLength={MAX_DETALLE}
                required
                placeholder="Agregar un detalle (ej.: se reabre la vía)"
                className={`${inputCls} min-w-56 flex-1`}
                aria-label="Detalle adicional"
              />
              <button type="submit" className={btnSecundario} disabled={ocupado}>
                <Plus className="h-4 w-4" /> Agregar detalle
              </button>
            </form>
          )}

          {n.anulada && (
            <p className="mt-3 text-xs text-gray-500">
              Anulada por {n.anulada.por ?? "—"} el {new Date(n.anulada.at).toLocaleString("es-CO", { timeZone: "America/Bogota", dateStyle: "medium", timeStyle: "short" })}
              {n.anulada.motivo ? `: ${n.anulada.motivo}` : "."}
            </p>
          )}
          {!n.anulada && n.autor && <p className="mt-2 text-[11px] text-gray-400">Registrada por {n.autor}</p>}
        </div>
      </div>
    </article>
  );
}

export function NovedadesClient({
  hoy,
  desde,
  hasta,
  incluirAnuladas,
  novedades,
  error,
  aviso,
  puedeEditar,
  rutasGema,
  sinVerificacion,
  google,
}: {
  hoy: string;
  desde: string;
  hasta: string;
  incluirAnuladas: boolean;
  novedades: NovedadVista[];
  error: string | null;
  aviso: string | null;
  puedeEditar: boolean;
  rutasGema: string[];
  sinVerificacion: boolean;
  google: EstadoGoogle;
}) {
  const router = useRouter();
  const [creando, setCreando] = useState(false);
  const [ocupado, empezar] = useTransition();
  const [filtro, setFiltro] = useState<string | null>(null);
  const [q, setQ] = useState("");
  const [rDesde, setRDesde] = useState(desde);
  const [rHasta, setRHasta] = useState(hasta);

  const ir = (p: { desde: string; hasta: string; anuladas?: boolean }) => {
    const s = new URLSearchParams({ desde: p.desde, hasta: p.hasta });
    if (p.anuladas ?? incluirAnuladas) s.set("anuladas", "1");
    router.push(`/operativo/novedades?${s.toString()}`);
  };

  const vigentes = novedades.filter((n) => !n.anulada);
  // Las que el botón va a buscar: verificables y todavía sin verificar (las «sin noticias» se reintentan).
  const porVerificar = vigentes.filter((n) => esVerificable(n.categoria) && n.verificacion?.estado !== "verificada").length;
  const verificadas = vigentes.filter((n) => esVerificable(n.categoria) && n.verificacion?.estado === "verificada").length;
  const [verificando, empezarVerificar] = useTransition();
  const verificarTodas = () =>
    empezarVerificar(async () => {
      avisarVerificacion(await verificarNovedades({ desde, hasta }));
      router.refresh();
    });
  const conteo = conteoPorCategoria(vigentes);
  const visibles = useMemo(() => {
    const t = q.trim().toLowerCase();
    return novedades.filter(
      (n) =>
        (!filtro || n.categoria === filtro) &&
        (!t ||
          (n.lugar ?? "").toLowerCase().includes(t) ||
          (n.ciudad ?? "").toLowerCase().includes(t) ||
          (n.rutas ?? "").toLowerCase().includes(t) ||
          etiquetaCategoria(n.categoria).toLowerCase().includes(t) ||
          n.detalles.some((d) => d.detalle.toLowerCase().includes(t)))
    );
  }, [novedades, filtro, q]);
  const dias = agruparPorDia(visibles) as { fecha: string; novedades: NovedadVista[] }[];

  return (
    <div className="mx-auto max-w-5xl space-y-4 px-4 py-5 sm:px-6">
      <p className="text-sm text-gray-600">
        Lo que afectó el servicio cada día. Cada novedad tiene su novedad principal y sus detalles adicionales, cada uno con la hora en que pasó.
      </p>

      {error && (
        <p className="flex items-start gap-2 rounded-lg border border-[#FECACA] bg-[#FEF2F2] px-3 py-2 text-sm text-[#B91C1C]">
          <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" /> {error}
        </p>
      )}
      {sinVerificacion && puedeEditar && (
        <p className="flex items-start gap-2 rounded-lg border border-[#FDE68A] bg-[#FFFBEB] px-3 py-2 text-xs text-[#92400E]">
          <TriangleAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" /> Falta aplicar la migración 20261204171301 para verificar las novedades en la web.
        </p>
      )}
      {google !== "listo" && puedeEditar && (
        <p className="flex items-start gap-2 rounded-lg border border-[#FDE68A] bg-[#FFFBEB] px-3 py-2 text-xs text-[#92400E]">
          <TriangleAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          {google === "sin_migracion" ? MIGRACION_DIRECCION_GOOGLE : `${SIN_LLAVE_GOOGLE} Mientras tanto las novedades se guardan sin verificar la dirección.`}
        </p>
      )}
      {aviso && (
        <p className="flex items-start gap-2 rounded-lg border border-[#FDE68A] bg-[#FFFBEB] px-3 py-2 text-xs text-[#92400E]">
          <TriangleAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" /> {aviso}
        </p>
      )}

      {/* Periodo, búsqueda y botón de nueva novedad. */}
      <div className="flex flex-wrap items-end gap-2 rounded-xl border border-[#E2E8F0] bg-white p-3">
        <div>
          <label className={labelCls} htmlFor="f-desde">Desde</label>
          <input id="f-desde" type="date" max={hoy} value={rDesde} onChange={(e) => setRDesde(e.target.value)} className={inputCls} />
        </div>
        <div>
          <label className={labelCls} htmlFor="f-hasta">Hasta</label>
          <input id="f-hasta" type="date" max={hoy} value={rHasta} onChange={(e) => setRHasta(e.target.value)} className={inputCls} />
        </div>
        <button type="button" className={btnSecundario} onClick={() => ir({ desde: rDesde, hasta: rHasta })}>Consultar</button>
        <button type="button" className={btnSecundario} onClick={() => ir({ desde: hoy, hasta: hoy })}>Hoy</button>
        <button type="button" className={btnSecundario} onClick={() => ir({ desde: restarDias(hoy, 6), hasta: hoy })}>7 días</button>
        <label className="ml-1 inline-flex h-9 items-center gap-1.5 text-xs text-gray-600">
          <input type="checkbox" checked={incluirAnuladas} onChange={(e) => ir({ desde, hasta, anuladas: e.target.checked })} />
          Incluir anuladas
        </label>
        <div className="relative ml-auto min-w-48 flex-1 sm:flex-none">
          <Search className="pointer-events-none absolute left-2 top-2.5 h-4 w-4 text-gray-400" />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Buscar lugar, ruta o detalle" className={`${inputCls} w-full pl-8`} aria-label="Buscar" />
        </div>
        {puedeEditar && !sinVerificacion && (
          <button
            type="button"
            className={btnSecundario}
            onClick={verificarTodas}
            disabled={!!error || verificando || porVerificar === 0}
            title={
              porVerificar === 0
                ? "No hay novedades por verificar en este periodo"
                : `Busca en la web si salieron en noticias o en cuentas oficiales (${Math.min(porVerificar, MAX_POR_CLIC)} por clic). Las de flota, personal y fallas no se buscan.`
            }
          >
            <Globe className={`h-4 w-4 ${verificando ? "animate-spin" : ""}`} />
            {verificando ? "Buscando en la web…" : `Verificar en la web${porVerificar ? ` (${porVerificar})` : ""}`}
          </button>
        )}
        {puedeEditar && !creando && (
          <button type="button" className={btnPrimario} onClick={() => setCreando(true)} disabled={!!error}>
            <Plus className="h-4 w-4" /> Nueva novedad
          </button>
        )}
      </div>

      {creando && (
        <section className="rounded-xl border border-[#C7D2FE] bg-white p-4">
          <div className="mb-3 flex items-center justify-between">
            <h2 className="text-sm font-semibold text-gray-900">Nueva novedad</h2>
            <button type="button" onClick={() => setCreando(false)} className="rounded-md p-1 text-gray-400 hover:text-gray-700" aria-label="Cerrar"><X className="h-4 w-4" /></button>
          </div>
          <FormNovedad
            hoy={hoy}
            rutasGema={rutasGema}
            google={google}
            conDetalle
            ocupado={ocupado}
            onCancelar={() => setCreando(false)}
            onGuardar={(v) =>
              empezar(async () => {
                const r = await crearNovedad(v);
                if (!r.ok) return void toast.error(r.error);
                toast.success("Novedad guardada.");
                setCreando(false);
                if (v.fecha < desde || v.fecha > hasta) ir({ desde: v.fecha < desde ? v.fecha : desde, hasta: v.fecha > hasta ? v.fecha : hasta });
                else router.refresh();
              })
            }
          />
        </section>
      )}

      {/* Cuántas hay de cada novedad principal en el periodo; clic para filtrar. */}
      <div className="flex flex-wrap gap-1.5">
        {conteo.map((c) => {
          const activo = filtro === c.clave;
          return (
            <button
              key={c.clave}
              type="button"
              onClick={() => setFiltro(activo ? null : c.clave)}
              className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium ${activo ? "text-white" : "bg-white text-gray-700 hover:bg-[#F8FAFC]"} ${c.total === 0 && !activo ? "opacity-50" : ""}`}
              style={activo ? colores({ backgroundColor: c.color, borderColor: c.color }) : colores({ borderColor: "#E2E8F0" })}
              title={activo ? "Quitar el filtro" : `Ver solo ${c.etiqueta.toLowerCase()}`}
            >
              {!activo && <span className="h-2 w-2 rounded-full" style={colores({ backgroundColor: c.color })} />}
              {c.etiqueta}
              <span className={activo ? "text-white/80" : "text-gray-400"}>{c.total}</span>
            </button>
          );
        })}
      </div>

      {verificadas > 0 && (
        <p className="flex items-center gap-1.5 text-xs text-emerald-700">
          <ShieldCheck className="h-3.5 w-3.5" /> {verificadas} {verificadas === 1 ? "novedad verificada" : "novedades verificadas"} en la web en este periodo.
        </p>
      )}

      {dias.length === 0 ? (
        <p className="rounded-xl border border-dashed border-[#CBD5E1] bg-white p-8 text-center text-sm text-gray-500">
          {novedades.length === 0
            ? "No hay novedades anotadas en este periodo."
            : "Ninguna novedad coincide con el filtro o la búsqueda."}
        </p>
      ) : (
        dias.map((d) => (
          <section key={d.fecha} className="space-y-2">
            <h2 className="text-sm font-semibold text-gray-900">
              {fechaLarga(d.fecha)}
              <span className="ml-2 font-normal text-gray-500">
                {d.novedades.length} {d.novedades.length === 1 ? "novedad" : "novedades"}
              </span>
            </h2>
            {d.novedades.map((n) => (
              <TarjetaNovedad key={n.id} n={n} hoy={hoy} desde={desde} hasta={hasta} puedeEditar={puedeEditar} rutasGema={rutasGema} sinVerificacion={sinVerificacion} google={google} />
            ))}
          </section>
        ))
      )}
    </div>
  );
}
