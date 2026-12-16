"use client";

/**
 * Selección, entrega 3, en la ficha del candidato: exámenes médicos y rutas
 * (pestaña «Citas y profesor»), carpeta y referencias (pestaña «Carpeta») y
 * las condiciones para contratar (Resumen).
 */
import { useCallback, useEffect, useRef, useState, useTransition } from "react";
import { confirmar } from "@/components/ui/confirmar";
import { CheckCircle2, Circle, ExternalLink, FileUp, FolderOpen, Route, Stethoscope, TriangleAlert, UserCheck } from "lucide-react";
import { revalidarCandidatosFicha,
  agregarReferenciaFicha, anularAdjuntoFicha, aprobarContratacionFicha, contratarFicha, decidirNoAptoFicha, marcarItemCarpetaFicha,
  registrarExamenFicha, registrarRutaFicha, rutasDisponibles, validarReferenciaFicha, type DatosEntrega3,
} from "@/app/(dashboard)/candidatos/entrega3-actions";
import type { AdjuntoVista } from "@/lib/seleccion/carpeta-servidor";
import { ETIQUETA_RESULTADO } from "@/lib/seleccion/examenes";
import { CAUSAS_DESISTIMIENTO, CAUSAS_NO_APTO_EXAMEN } from "@/lib/seleccion/estadisticas-examenes";
import { LaboratorioFicha } from "./laboratorio-ficha";
import { CorreoPsicoFicha } from "./correo-psico-ficha";
import { FECHA_CONTRATO_DIAS_ADELANTE, FECHA_CONTRATO_DIAS_ATRAS, type EstadoCarpeta } from "@/lib/seleccion/contratacion";
import { marcarGuardado } from "@/lib/guardado-reciente";
import { leerFicha } from "@/lib/lectura-ficha";

/** Tipo de archivo de los certificados de antecedentes (el de carpeta-servidor › tipoDeItem(«Certificados de antecedentes»)). */
const TIPO_CERTIFICADOS = "carpeta:certificados-de-antecedentes";

/** Hoy (AAAA-MM-DD) en Bogotá, y `n` días antes o después. */
const hoyBogota = () => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Bogota" }).format(new Date());
const enDiasDesdeHoy = (n: number) => {
  const d = new Date(`${hoyBogota()}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
/** «2026-12-03» → «3 dic 2026». */
const fechaLegible = (f: string) =>
  /^\d{4}-\d{2}-\d{2}$/.test(f) ? new Intl.DateTimeFormat("es-CO", { dateStyle: "medium", timeZone: "UTC" }).format(new Date(`${f}T12:00:00Z`)) : f;

export const fechaHora = (iso: string | null) =>
  iso ? new Intl.DateTimeFormat("es-CO", { dateStyle: "medium", timeStyle: "short", timeZone: "America/Bogota" }).format(new Date(iso)) : "—";
export const campo = "w-full rounded-md border border-[#E2E8F0] bg-white px-3 py-1.5 text-sm outline-none focus:border-[#4F46E5]";
export const botonSec = "rounded-md border border-[#E2E8F0] px-3 py-1.5 text-sm font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-50";
export const botonPri = "rounded-md bg-[#4F46E5] px-3 py-1.5 text-sm font-medium text-white hover:bg-[#4338CA] disabled:opacity-50";

const ANOTADO = "Resultado anotado. El proceso sigue como estaba y no se le escribió a nadie.";
const SIN_MIGRACION = "Falta aplicar la migración de la entrega 3 de selección (20261120195812).";

/** Lee los datos de la entrega 3 y los vuelve a leer al cambiar `version` o al guardar algo aquí. */
export function useEntrega3(procesoId: string, version: number) {
  const [datos, setDatos] = useState<DatosEntrega3 | null>(null);
  const [propia, setPropia] = useState(0);
  useEffect(() => {
    let vivo = true;
    leerFicha("datosEntrega3", procesoId)
      .then((d) => vivo && setDatos(d))
      .catch(() => undefined);
    return () => {
      vivo = false;
    };
  }, [procesoId, version, propia]);
  const recargar = useCallback(() => setPropia((n) => n + 1), []);
  return { datos, recargar };
}

/**
 * Corre una acción, muestra el resultado y refresca. Las acciones del servidor ya
 * revalidan /candidatos (Next trae la página nueva con la respuesta): volver a
 * pedirla con router.refresh() la cargaba dos veces (27-nov-2026, «estaba lenta»).
 * Solo la subida de archivos, que va por una ruta, pide `refrescarPagina` (revalida Candidatos;
 * en el chat real o en el de prueba no recarga nada).
 */
export function useAccion(recargar: () => void) {
  const [mensaje, setMensaje] = useState<string | null>(null);
  const [ocupado, enTransicion] = useTransition();
  const correr = <T extends { ok: boolean; error?: string }>(accion: () => Promise<T>, exito: string | ((r: T) => string), despues?: () => void, opciones: { refrescarPagina?: boolean } = {}) => {
    setMensaje(null);
    enTransicion(async () => {
      const r = await accion();
      setMensaje(r.ok ? (typeof exito === "string" ? exito : exito(r)) : (r.error ?? "No se pudo completar."));
      if (r.ok) {
        marcarGuardado();
        despues?.();
        recargar();
        if (opciones.refrescarPagina) await revalidarCandidatosFicha().catch(() => undefined);
      }
    });
  };
  return { mensaje, ocupado, correr };
}

async function subirArchivo(procesoId: string, tipo: string, archivo: File, confirmar = false): Promise<{ ok: boolean; error?: string; confirmar?: boolean }> {
  const form = new FormData();
  form.set("proceso_id", procesoId);
  form.set("tipo", tipo);
  form.set("archivo", archivo);
  if (confirmar) form.set("confirmar", "1");
  try {
    const r = await fetch("/api/seleccion/adjuntos", { method: "POST", body: form });
    return (await r.json()) as { ok: boolean; error?: string; confirmar?: boolean };
  } catch {
    return { ok: false, error: "No hay conexión con el servidor." };
  }
}

export function BotonSubir({ procesoId, tipo, onSubido, texto = "Subir archivo" }: { procesoId: string; tipo: string; onSubido: (r: { ok: boolean; error?: string }) => void; texto?: string }) {
  const [subiendo, setSubiendo] = useState(false);
  // 27-nov-2026: el PDF parece de otra persona: se pregunta antes de guardarlo.
  const [dudoso, setDudoso] = useState<{ archivo: File; motivo: string } | null>(null);
  const subir = async (f: File, confirmar = false) => {
    setSubiendo(true);
    const r = await subirArchivo(procesoId, tipo, f, confirmar);
    setSubiendo(false);
    if (r.confirmar) {
      setDudoso({ archivo: f, motivo: r.error ?? "El archivo parece de otra persona." });
      return;
    }
    setDudoso(null);
    onSubido(r);
  };
  return (
    <span className="inline-flex flex-col gap-1.5">
      <label className={`${botonSec} inline-flex cursor-pointer items-center gap-1.5 ${subiendo ? "pointer-events-none opacity-50" : ""}`}>
        <FileUp className="h-4 w-4" /> {subiendo ? "Subiendo…" : texto}
        <input
          type="file"
          accept=".pdf,image/jpeg,image/png,image/webp"
          className="sr-only"
          onChange={async (e) => {
            const f = e.target.files?.[0];
            e.target.value = "";
            if (f) await subir(f);
          }}
        />
      </label>
      {dudoso && (
        <span className="rounded-lg border border-amber-200 bg-amber-50 px-2.5 py-2 text-xs text-amber-900">
          {dudoso.motivo}
          <span className="mt-1.5 flex flex-wrap gap-2">
            <button type="button" disabled={subiendo} className="rounded-md bg-amber-600 px-2 py-1 font-medium text-white disabled:opacity-50" onClick={() => subir(dudoso.archivo, true)}>
              Es suyo: subirlo
            </button>
            <button type="button" disabled={subiendo} className="rounded-md border border-amber-300 bg-white px-2 py-1" onClick={() => setDudoso(null)}>
              Cancelar
            </button>
          </span>
        </span>
      )}
    </span>
  );
}

export function ListaArchivos({ archivos, puedeEditar, onAnular }: { archivos: AdjuntoVista[]; puedeEditar: boolean; onAnular: (id: string, motivo: string) => void }) {
  if (!archivos.length) return null;
  return (
    <ul className="mt-1.5 space-y-1 text-xs">
      {archivos.map((a) => (
        <li key={a.id} className="flex flex-wrap items-center gap-2 text-gray-600">
          {a.url ? (
            <a href={a.url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-[#4F46E5] hover:underline">
              {a.nombre} <ExternalLink className="h-3 w-3" />
            </a>
          ) : (
            <span>{a.nombre}</span>
          )}
          <span className="text-gray-400">{fechaHora(a.createdAt)}</span>
          {puedeEditar && (
            <button
              type="button"
              className="text-gray-400 underline hover:text-gray-600"
              onClick={() => {
                const motivo = prompt("¿Por qué anula este archivo?");
                if (motivo) onAnular(a.id, motivo);
              }}
            >
              anular
            </button>
          )}
        </li>
      ))}
    </ul>
  );
}

// ── Exámenes y rutas ───────────────────────────────────────────────────────

export function SeccionExamenesRutas({ procesoId, abierto, version }: { procesoId: string; abierto: boolean; version: number }) {
  const { datos, recargar } = useEntrega3(procesoId, version);
  const { mensaje, ocupado, correr } = useAccion(recargar);
  const [fase, setFase] = useState<1 | 2 | null>(null);
  const [observacion, setObservacion] = useState("");
  // 27-nov-2026: por qué no fue apto o desistió (estadísticas de exámenes).
  const [causaExamen, setCausaExamen] = useState("");
  const limpiarExamen = () => {
    setObservacion("");
    setCausaExamen("");
  };
  const [rutas, setRutas] = useState<string[] | null>(null);
  const [ruta, setRuta] = useState("");
  const [obsRuta, setObsRuta] = useState("");
  const [decision, setDecision] = useState("");
  // Cerrado desde aquí («No sigue»): la ficha abierta no se entera hasta recargar el proceso.
  const [cerradoAqui, setCerradoAqui] = useState(false);

  if (!datos) return null;
  if (!datos.examenes) return <p className="text-sm text-gray-500">{SIN_MIGRACION}</p>;
  const ex = (f: 1 | 2) => datos.examenes!.find((e) => e.fase === f);
  const noApto = datos.examenes.find((e) => e.resultado === "no_apto");
  const aplazado = datos.examenes.find((e) => e.resultado === "aplazado");
  const sigueAbierto = abierto && !cerradoAqui;
  const editar = datos.puede.editar && sigueAbierto;
  // Ya terminó, pero el examen se hizo y nadie registró el resultado: se puede anotar para el reporte (16-dic-2026).
  const sinResultado = (f: 1 | 2) => !ex(f) || ex(f)!.resultado === "pendiente" || ex(f)!.resultado === "aplazado";
  const anotar = datos.puede.editar && !sigueAbierto && (sinResultado(1) || (ex(1)?.resultado === "apto" && sinResultado(2)));
  const sugerida: 1 | 2 = ex(1)?.resultado === "apto" ? 2 : 1;
  // Con la fase 1 apta se propone la 2 (antes se quedaba en «Fase 1» y se podía registrar dos veces).
  const faseForm: 1 | 2 = sugerida === 2 ? (anotar ? 2 : fase ?? 2) : 1;
  const rutasCond = datos.condiciones.condiciones.find((c) => c.id === "rutas");
  const otros = datos.carpeta?.otros ?? [];

  return (
    <div className="space-y-5">
      <section>
        <h4 className="mb-2 flex items-center gap-1.5 text-sm font-semibold text-gray-900">
          <Stethoscope className="h-4 w-4" /> Exámenes médicos
        </h4>
        <div className="grid gap-2 sm:grid-cols-2">
          {([1, 2] as const).map((f) => {
            const e = ex(f);
            return (
              <div key={f} className="rounded-lg border border-[#F1F5F9] p-3 text-sm">
                <p className="font-medium text-gray-900">Fase {f}</p>
                <p className={e?.resultado === "apto" ? "text-emerald-700" : e?.resultado === "no_apto" ? "text-red-700" : e?.resultado === "aplazado" ? "text-amber-700" : "text-gray-500"}>
                  {ETIQUETA_RESULTADO[e?.resultado ?? "pendiente"]}
                </p>
                {e?.observacion && <p className="mt-1 text-xs text-gray-600">{e.observacion}</p>}
                {e?.fecha && <p className="mt-1 text-xs text-gray-600">Examen del {fechaLegible(e.fecha)}</p>}
                {e?.confirmadoPor && <p className="mt-1 text-xs text-gray-400">Lo registró {e.confirmadoPor} · {fechaHora(e.confirmadoAt)}</p>}
                <ListaArchivos archivos={otros.filter((a) => a.tipo === `examen_f${f}`)} puedeEditar={datos.puede.editar} onAnular={(id, m) => correr(() => anularAdjuntoFicha(id, m), "Archivo anulado.")} />
                {datos.puede.editar && (
                  <div className="mt-2">
                    <BotonSubir procesoId={procesoId} tipo={`examen_f${f}`} texto="Subir resultado" onSubido={(r) => correr(async () => r, "Archivo subido.", undefined, { refrescarPagina: true })} />
                  </div>
                )}
              </div>
            );
          })}
        </div>

        <LaboratorioFicha procesoId={procesoId} puedeEditar={datos.puede.editar && sigueAbierto} version={version} />

        {/* Correo para la prueba psicotécnica: se pide al entrar a la fase 1. */}
        <div className="mt-3">
          <CorreoPsicoFicha procesoId={procesoId} />
        </div>

        {/* 24-nov-2026: el no apto se revisa a mano (queda marcado en el tablero) y se decide si sigue. */}
        {noApto && sigueAbierto && (
          <div className="mt-3 space-y-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2">
            <p className="flex items-center gap-2 text-sm font-medium text-red-700">
              <TriangleAlert className="h-4 w-4 shrink-0" /> Fase {noApto.fase} no apta: revise por qué y decida si sigue.
            </p>
            {noApto.observacion && <p className="text-xs text-red-800">Laboratorio: {noApto.observacion}</p>}
            <p className="text-xs text-gray-600">Mientras se decide, sigue en el reconocimiento de ruta.</p>
            {editar && (
              <>
                <textarea
                  className={`${campo} min-h-[60px] bg-white`}
                  placeholder="¿Qué se decidió y por qué? (obligatorio; queda en el historial)"
                  value={decision}
                  onChange={(e) => setDecision(e.target.value)}
                />
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    disabled={ocupado || decision.trim().length < 5}
                    onClick={() =>
                      correr(
                        () => decidirNoAptoFicha(procesoId, true, decision),
                        noApto.fase === 1 ? "Sigue: queda citado a la fase 2 y se le envió el mensaje." : "Sigue: pasa a reconocimiento de ruta.",
                        () => setDecision("")
                      )
                    }
                    className="rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-700 disabled:opacity-50"
                  >
                    {noApto.fase === 1 ? "Sigue: pasar a la fase 2 y avisarle" : "Sigue: pasar a reconocimiento de ruta"}
                  </button>
                  <button
                    type="button"
                    disabled={ocupado || decision.trim().length < 5}
                    onClick={async () =>
                      await confirmar("¿Cerrar el proceso por exámenes médicos? Ya no se le enviarán más mensajes.") &&
                      correr(() => decidirNoAptoFicha(procesoId, false, decision), "Proceso cerrado por exámenes médicos.", () => {
                        setDecision("");
                        setCerradoAqui(true);
                      })
                    }
                    className="rounded-lg bg-red-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-red-700 disabled:opacity-50"
                  >
                    No sigue: cerrar el proceso
                  </button>
                </div>
              </>
            )}
          </div>
        )}

        {aplazado && sigueAbierto && (
          <div className="mt-3 flex items-center gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800">
            <TriangleAlert className="h-4 w-4 shrink-0" /> Fase {aplazado.fase} aplazada: {aplazado.observacion ?? "sin motivo"}. Cuando el laboratorio dé el concepto definitivo, regístrelo abajo.
          </div>
        )}

        {(anotar || editar) && !(ex(1)?.resultado === "apto" && ex(2)?.resultado === "apto") && (
          <div className="mt-3 space-y-2 rounded-lg border border-[#E2E8F0] p-3">
            <div className="flex flex-wrap items-center gap-2 text-sm">
              <span className="font-medium text-gray-900">Registrar resultado:</span>
              <select className={`${campo} w-auto`} value={faseForm} onChange={(e) => setFase(Number(e.target.value) as 1 | 2)} disabled={sugerida === 1 || anotar}>
                {!(anotar && sugerida === 2) && <option value={1}>Fase 1</option>}
                {sugerida === 2 && <option value={2}>Fase 2</option>}
              </select>
            </div>
            <p className="text-xs text-gray-500">
              {anotar
                ? "El proceso ya terminó: si hizo el examen y falta el resultado, anótelo aquí para que el reporte quede completo. No cambia la etapa ni se le escribe a la persona. Cuenta el día que está en las fechas de la ficha."
                : "El día del examen es el que está en las fechas de la ficha, no el de hoy. Si registra uno atrasado, escriba primero allá las dos fechas: así no se le vuelve a citar a la fase 2."}
            </p>
            <input className={campo} placeholder="Observación (obligatoria si es no apto o aplazado; p. ej. «apto con restricciones», «aplazado por hemograma»)" value={observacion} onChange={(e) => setObservacion(e.target.value)} />
            <input
              className={campo}
              list="causas-examen"
              placeholder="Causa, si no fue apto o desistió (p. ej. «Columna», «Sin explicación», «Mejor oferta laboral»)"
              value={causaExamen}
              onChange={(e) => setCausaExamen(e.target.value)}
            />
            <datalist id="causas-examen">
              {[...CAUSAS_DESISTIMIENTO, ...CAUSAS_NO_APTO_EXAMEN.filter((c) => c !== "Otra")].map((c) => (
                <option key={c} value={c} />
              ))}
            </datalist>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                disabled={ocupado}
                className="rounded-md bg-emerald-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-emerald-700 disabled:opacity-50"
                onClick={() => correr(() => registrarExamenFicha(procesoId, faseForm, "apto", observacion), anotar ? ANOTADO : faseForm === 1 ? (r) => (r.fase2YaHecha ? "Fase 1 apta. La fase 2 ya estaba hecha: no se le citó ni se le escribió; registre su resultado." : "Fase 1 apta: queda citado a la fase 2.") : "Fase 2 apta: pasa a reconocimiento de ruta (lo cita la encargada del reconocimiento).", () => setObservacion(""))}
              >
                Apto
              </button>
              <button
                type="button"
                disabled={ocupado}
                className="rounded-md bg-red-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-red-700 disabled:opacity-50"
                onClick={() => correr(() => registrarExamenFicha(procesoId, faseForm, "no_apto", observacion, causaExamen), anotar ? ANOTADO : "Registrado como no apto.", limpiarExamen)}
              >
                No apto
              </button>
              <button
                type="button"
                disabled={ocupado}
                className="rounded-md bg-amber-500 px-3 py-1.5 text-sm font-medium text-white hover:bg-amber-600 disabled:opacity-50"
                onClick={() => correr(() => registrarExamenFicha(procesoId, faseForm, "aplazado", observacion), anotar ? ANOTADO : "Registrado como aplazado: queda en espera del concepto definitivo.", () => setObservacion(""))}
              >
                Aplazado
              </button>
              <button
                type="button"
                disabled={ocupado || !causaExamen.trim()}
                title={causaExamen.trim() ? (anotar ? "Se anota la causa; el proceso ya está cerrado" : "Cierra el proceso con «Desistimiento»") : "Escriba o elija la causa (o «Sin explicación»)"}
                className="rounded-md border border-red-300 bg-white px-3 py-1.5 text-sm font-medium text-red-700 hover:bg-red-50 disabled:opacity-50"
                onClick={() =>
                  correr(
                    () => registrarExamenFicha(procesoId, faseForm, "desistio", observacion, causaExamen),
                    anotar ? ANOTADO : `Desistió en la fase ${faseForm}: el proceso quedó cerrado por desistimiento.`,
                    () => {
                      limpiarExamen();
                      setCerradoAqui(true);
                    },
                    { refrescarPagina: true }
                  )
                }
              >
                Desistió
              </button>
            </div>
            <p className="text-[11px] text-gray-500">«Desistió»: no fue al laboratorio, dejó la fase a medias o dijo que no sigue. Pide la causa{anotar ? "" : " y cierra el proceso"}.</p>
          </div>
        )}
      </section>

      <section>
        <h4 className="mb-2 flex items-center gap-1.5 text-sm font-semibold text-gray-900">
          <Route className="h-4 w-4" /> Reconocimiento de ruta
        </h4>
        <p className={`text-sm ${rutasCond?.cumple ? "text-emerald-700" : "text-gray-700"}`}>Rutas aprendidas: {rutasCond?.detalle ?? "—"}</p>
        {editar && (
          <div className="mt-2 space-y-2 rounded-lg border border-[#E2E8F0] p-3">
            {rutas == null ? (
              <button type="button" className={botonSec} onClick={() => rutasDisponibles().then(setRutas).catch(() => setRutas([]))}>
                Registrar una salida de ruta
              </button>
            ) : (
              <>
                {rutas.length ? (
                  <select className={campo} value={ruta} onChange={(e) => setRuta(e.target.value)}>
                    <option value="">Elija la ruta</option>
                    {rutas.map((r) => (
                      <option key={r} value={r}>
                        {r}
                      </option>
                    ))}
                  </select>
                ) : (
                  <input className={campo} placeholder="Ruta" value={ruta} onChange={(e) => setRuta(e.target.value)} />
                )}
                <input className={campo} placeholder="Observación (obligatoria si no continúa)" value={obsRuta} onChange={(e) => setObsRuta(e.target.value)} />
                <div className="flex flex-wrap gap-2">
                  {(["aprendida", "repetir", "no_continua"] as const).map((res) => (
                    <button
                      key={res}
                      type="button"
                      disabled={ocupado || !ruta}
                      className={res === "no_continua" ? "rounded-md bg-red-600 px-3 py-1.5 text-sm font-medium text-white disabled:opacity-50" : res === "aprendida" ? botonPri : botonSec}
                      onClick={() => correr(() => registrarRutaFicha(procesoId, ruta, res, obsRuta), "Salida registrada.", () => { setRuta(""); setObsRuta(""); })}
                    >
                      {res === "aprendida" ? "La aprendió" : res === "repetir" ? "Debe repetirla" : "No continúa"}
                    </button>
                  ))}
                </div>
              </>
            )}
          </div>
        )}
      </section>
      {mensaje && <p className="text-sm text-gray-700">{mensaje}</p>}
    </div>
  );
}

// ── Carpeta y referencias ──────────────────────────────────────────────────

const ESTADO_CARPETA: Record<EstadoCarpeta, { texto: string; clase: string }> = {
  pendiente: { texto: "Pendiente", clase: "bg-gray-100 text-gray-600" },
  recibido: { texto: "Recibido", clase: "bg-amber-50 text-amber-800" },
  validado: { texto: "Validado", clase: "bg-emerald-50 text-emerald-700" },
};

export function SeccionCarpeta({ procesoId, version, onCambio }: { procesoId: string; version: number; /** Se guardó algo (el asistente «Inscribir a mano» vuelve a leer las condiciones). */ onCambio?: () => void }) {
  const { datos, recargar } = useEntrega3(procesoId, version);
  const { mensaje, ocupado, correr } = useAccion(() => {
    recargar();
    onCambio?.();
  });
  const [ref, setRef] = useState({ tipo: "laboral" as "laboral" | "personal", nombre: "", telefono: "", empresa: "", origen: "" });
  const [validando, setValidando] = useState<string | null>(null);
  const [val, setVal] = useState({ habloCon: "", resultado: "" });

  if (!datos) return null;
  if (!datos.carpeta) return <p className="text-sm text-gray-500">{SIN_MIGRACION}</p>;
  const c = datos.carpeta;
  const editar = datos.puede.editar;
  const completos = c.items.filter((i) => i.estado === "validado").length;

  return (
    <div className="space-y-5">
      <section>
        <h4 className="mb-1 flex items-center gap-1.5 text-sm font-semibold text-gray-900">
          <FolderOpen className="h-4 w-4" /> Carpeta · {completos} de {c.items.length} validados
        </h4>
        <p className="mb-2 text-xs text-gray-500">La lista se define en Selección › Tiempos y reglas › «Documentos de la carpeta». Para contratar deben estar todos validados.</p>
        <ul className="divide-y divide-[#F1F5F9] rounded-lg border border-[#F1F5F9]">
          {c.items.map((i) => (
            <li key={i.item} className="p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="flex items-center gap-2 text-sm font-medium text-gray-900">
                  {i.estado === "validado" ? <CheckCircle2 className="h-4 w-4 text-emerald-600" /> : <Circle className="h-4 w-4 text-gray-300" />}
                  {i.item}
                  <span className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${ESTADO_CARPETA[i.estado].clase}`}>{ESTADO_CARPETA[i.estado].texto}</span>
                </span>
                {editar && (
                  <span className="flex flex-wrap gap-1.5">
                    <BotonSubir procesoId={procesoId} tipo={i.tipo} texto="Subir" onSubido={(r) => correr(async () => r, "Archivo subido.", undefined, { refrescarPagina: true })} />
                    {i.estado !== "validado" && (
                      <button type="button" disabled={ocupado} className={botonPri} onClick={() => correr(() => marcarItemCarpetaFicha(procesoId, i.item, "validado", null), `${i.item}: validado.`)}>
                        Validar
                      </button>
                    )}
                    {i.estado === "pendiente" && (
                      <button type="button" disabled={ocupado} className={botonSec} onClick={() => correr(() => marcarItemCarpetaFicha(procesoId, i.item, "recibido", null), `${i.item}: recibido.`)}>
                        Recibido en físico
                      </button>
                    )}
                    {i.estado !== "pendiente" && (
                      <button type="button" disabled={ocupado} className="px-2 text-xs text-gray-500 underline" onClick={() => correr(() => marcarItemCarpetaFicha(procesoId, i.item, "pendiente", null), `${i.item}: pendiente.`)}>
                        Volver a pendiente
                      </button>
                    )}
                  </span>
                )}
              </div>
              {i.validadoPor && <p className="mt-0.5 text-xs text-gray-400">Validado por {i.validadoPor} · {fechaHora(i.validadoAt)}</p>}
              <ListaArchivos archivos={i.archivos} puedeEditar={editar} onAnular={(id, m) => correr(() => anularAdjuntoFicha(id, m), "Archivo anulado.")} />
            </li>
          ))}
        </ul>
      </section>

      <section>
        <h4 className="mb-2 flex items-center gap-1.5 text-sm font-semibold text-gray-900">
          <UserCheck className="h-4 w-4" /> Referencias
        </h4>
        {c.referencias.length === 0 && <p className="text-sm text-gray-500">Sin referencias registradas.</p>}
        <ul className="space-y-2">
          {c.referencias.map((r) => (
            <li key={r.id} className="rounded-lg border border-[#F1F5F9] p-3 text-sm">
              <p className="font-medium text-gray-900">
                {r.nombre} <span className="font-normal text-gray-500">· {r.tipo === "laboral" ? "laboral" : "personal"}{r.empresa ? ` · ${r.empresa}` : ""}</span>
              </p>
              <p className="text-xs text-gray-500">
                {r.telefono ?? "Sin teléfono"}
                {r.origen ? ` · ${r.origen}` : ""}
              </p>
              {r.validadaAt ? (
                <p className="mt-1 text-xs text-emerald-700">
                  Validada por {r.validadaPor} · {fechaHora(r.validadaAt)} · habló con {r.habloCon}: {r.resultado}
                </p>
              ) : validando === r.id ? (
                <div className="mt-2 space-y-1.5">
                  <input className={campo} placeholder="¿Con quién habló?" value={val.habloCon} onChange={(e) => setVal({ ...val, habloCon: e.target.value })} />
                  <input className={campo} placeholder="¿Qué le dijeron?" value={val.resultado} onChange={(e) => setVal({ ...val, resultado: e.target.value })} />
                  <div className="flex gap-2">
                    <button type="button" className={botonPri} disabled={ocupado} onClick={() => correr(() => validarReferenciaFicha(r.id, val), "Referencia validada.", () => { setValidando(null); setVal({ habloCon: "", resultado: "" }); })}>
                      Guardar
                    </button>
                    <button type="button" className={botonSec} onClick={() => setValidando(null)}>
                      Cancelar
                    </button>
                  </div>
                </div>
              ) : (
                editar && (
                  <button type="button" className="mt-1 text-xs text-[#4F46E5] underline" onClick={() => setValidando(r.id)}>
                    Registrar la llamada
                  </button>
                )
              )}
            </li>
          ))}
        </ul>
        {editar && (
          <div className="mt-3 grid gap-2 rounded-lg border border-[#E2E8F0] p-3 sm:grid-cols-2">
            <select className={campo} value={ref.tipo} onChange={(e) => setRef({ ...ref, tipo: e.target.value as "laboral" | "personal" })}>
              <option value="laboral">Laboral</option>
              <option value="personal">Personal</option>
            </select>
            <input className={campo} placeholder="Nombre" value={ref.nombre} onChange={(e) => setRef({ ...ref, nombre: e.target.value })} />
            <input className={campo} placeholder="Teléfono" value={ref.telefono} onChange={(e) => setRef({ ...ref, telefono: e.target.value })} />
            <input className={campo} placeholder="Empresa (si es laboral)" value={ref.empresa} onChange={(e) => setRef({ ...ref, empresa: e.target.value })} />
            <input className={`${campo} sm:col-span-2`} placeholder="De dónde salió (hoja de vida, carta laboral…)" value={ref.origen} onChange={(e) => setRef({ ...ref, origen: e.target.value })} />
            <div className="sm:col-span-2">
              <button
                type="button"
                className={botonPri}
                disabled={ocupado || ref.nombre.trim().length < 3}
                onClick={() => correr(() => agregarReferenciaFicha(procesoId, ref), "Referencia agregada.", () => setRef({ tipo: ref.tipo, nombre: "", telefono: "", empresa: "", origen: "" }))}
              >
                Agregar referencia
              </button>
            </div>
          </div>
        )}
      </section>

      {/* 25-nov-2026: los certificados que se suben en «Lo revisé a mano» (antecedentes). Si «Certificados de antecedentes» está en la lista de la carpeta, salen arriba, en su documento. */}
      {c.otros.filter((a) => a.tipo === TIPO_CERTIFICADOS).length > 0 && (
        <section>
          <h4 className="mb-1 text-sm font-semibold text-gray-900">Certificados de antecedentes</h4>
          <ListaArchivos archivos={c.otros.filter((a) => a.tipo === TIPO_CERTIFICADOS)} puedeEditar={editar} onAnular={(id, m) => correr(() => anularAdjuntoFicha(id, m), "Archivo anulado.")} />
        </section>
      )}
      {c.otros.filter((a) => a.tipo === "otro").length > 0 && (
        <section>
          <h4 className="mb-1 text-sm font-semibold text-gray-900">Otros archivos</h4>
          <ListaArchivos archivos={c.otros.filter((a) => a.tipo === "otro")} puedeEditar={editar} onAnular={(id, m) => correr(() => anularAdjuntoFicha(id, m), "Archivo anulado.")} />
        </section>
      )}
      {editar && <BotonSubir procesoId={procesoId} tipo="otro" texto="Subir otro archivo" onSubido={(r) => correr(async () => r, "Archivo subido.", undefined, { refrescarPagina: true })} />}
      {mensaje && <p className="text-sm text-gray-700">{mensaje}</p>}
    </div>
  );
}

// ── Contratación ───────────────────────────────────────────────────────────

/**
 * Estados en los que NO se muestran las condiciones para contratar. Antes solo se mostraban en las
 * últimas etapas, pero GH registra a mano exámenes, rutas y carpeta sin mover la etapa (3-dic-2026,
 * caso Freddy Zorro: en «Citado» no había dónde dar el visto bueno ni contratar con excepción, y el
 * mensaje de error mandaba justo ahí).
 */
const ETAPAS_SIN_CONDICIONES = new Set(["contratado", "cierre"]);

export function SeccionContratacion({
  procesoId,
  estado,
  version,
  onCambio,
  sinLista = false,
}: {
  procesoId: string;
  estado: string;
  version: number;
  /** `contratado`: se pasó a «Contratado» (la ficha se cierra); con el visto bueno sigue abierta. */
  onCambio: (contratado: boolean) => void;
  /** Sin la lista de condiciones (el asistente «Inscribir a mano» ya la muestra con cómo completar cada una). */
  sinLista?: boolean;
}) {
  const { datos, recargar } = useEntrega3(procesoId, version);
  // 25-nov-2026: dar el visto bueno cerraba la ficha y había que abrirla otra vez para contratar.
  const contratando = useRef(false);
  const { mensaje, ocupado, correr } = useAccion(() => {
    recargar();
    onCambio(contratando.current);
    contratando.current = false;
  });
  // 1-dic-2026 (GH): la fecha de contratación puede no ser hoy; por defecto, hoy.
  const [fechaContrato, setFechaContrato] = useState(() => hoyBogota());
  // 11-dic-2026 (caso Aldair Dorado): arranca con la que ya tiene el proceso o la de ingreso en
  // GEMA; antes era siempre hoy y pisaba la fecha guardada. Si la persona la cambia, manda la suya.
  const fechaTocada = useRef(false);
  const sugerida = datos?.fechaContrato ?? null;
  useEffect(() => {
    if (sugerida?.fecha && !fechaTocada.current) setFechaContrato(sugerida.fecha);
  }, [sugerida?.fecha]);
  const contratar = (justificacion?: string) => {
    contratando.current = true;
    return contratarFicha(procesoId, justificacion, fechaContrato).then((r) => {
      if (!r.ok) contratando.current = false;
      return r;
    });
  };
  const [excepcion, setExcepcion] = useState(false);
  const [justificacion, setJustificacion] = useState("");

  if (!datos || ETAPAS_SIN_CONDICIONES.has(estado)) return null;
  const c = datos.condiciones;
  if (!c.exigir) return null;

  return (
    <section className="rounded-lg border border-[#E2E8F0] p-3">
      <h4 className="mb-2 text-sm font-semibold text-gray-900">{sinLista ? "Visto bueno y contratación" : "Condiciones para contratar"}</h4>
      {estado === "listo_contratar" && (
        <p className="mb-2 rounded-md bg-lime-50 px-2.5 py-1.5 text-sm text-lime-900">
          Listo para contratar: cumple todo. {c.aprobadaAt ? "Ya tiene el visto bueno: puede contratarlo." : "Revíselo, dé el visto bueno y contrátelo."}
        </p>
      )}
      <ul className={`space-y-1 text-sm ${sinLista ? "hidden" : ""}`}>
        {c.condiciones.map((x) => (
          <li key={x.id} className="flex items-start gap-2">
            {x.cumple ? <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" /> : <Circle className="mt-0.5 h-4 w-4 shrink-0 text-gray-300" />}
            <span>
              <span className={x.cumple ? "text-gray-900" : "text-gray-700"}>{x.nombre}</span>
              <span className="block text-xs text-gray-500">{x.detalle}</span>
            </span>
          </li>
        ))}
      </ul>
      {c.aprobadaPor && <p className="mt-2 text-xs text-gray-400">Visto bueno de {c.aprobadaPor} · {fechaHora(c.aprobadaAt)}</p>}
      {datos.puede.editar && (c.ok || datos.puede.excepcion) && (
        <label className="mt-3 flex flex-wrap items-center gap-2 text-sm text-gray-700">
          Fecha de contratación
          <input
            type="date"
            className="rounded-md border border-[#E2E8F0] px-2 py-1 text-sm"
            value={fechaContrato}
            min={enDiasDesdeHoy(-FECHA_CONTRATO_DIAS_ATRAS)}
            max={enDiasDesdeHoy(FECHA_CONTRATO_DIAS_ADELANTE)}
            onChange={(e) => {
              fechaTocada.current = true;
              setFechaContrato(e.target.value);
            }}
          />
          {sugerida && fechaContrato === sugerida.fecha ? (
            <span className="text-xs text-gray-500">{sugerida.origen === "gema" ? "(la de ingreso en GEMA)" : "(la que ya tenía el proceso)"}</span>
          ) : (
            fechaContrato !== hoyBogota() && <span className="text-xs text-gray-500">(no es hoy)</span>
          )}
        </label>
      )}
      <div className="mt-3 flex flex-wrap gap-2">
        {datos.puede.aprobar && (
          <button type="button" disabled={ocupado} className={c.aprobadaAt ? botonSec : botonPri} onClick={() => correr(() => aprobarContratacionFicha(procesoId, !c.aprobadaAt), c.aprobadaAt ? "Visto bueno retirado." : "Visto bueno registrado.")}>
            {c.aprobadaAt ? "Quitar el visto bueno" : "Dar el visto bueno para contratar"}
          </button>
        )}
        {datos.puede.editar && c.ok && (
          <button
            type="button"
            className="rounded-md bg-emerald-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-emerald-700 disabled:opacity-50"
            disabled={ocupado || !fechaContrato}
            onClick={async () =>
              (await confirmar(`¿Pasar el proceso a «Contratado» con fecha de contratación ${fechaLegible(fechaContrato)}? Se crea el conductor (o el empleado, si la vacante no es de conductor) en Gestivo con esa fecha de ingreso.`)) &&
              correr(() => contratar(), "Contratado.")
            }
          >
            Contratar
          </button>
        )}
        {datos.puede.editar && !c.ok && datos.puede.excepcion && !excepcion && (
          <button type="button" className={botonSec} onClick={() => setExcepcion(true)}>
            Contratar con excepción
          </button>
        )}
      </div>
      {/* 2-dic-2026: decir por qué no aparecen los botones, en vez de que falten sin explicación. */}
      {datos.puede.editar && !c.ok && !datos.puede.excepcion && (
        <p className="mt-2 text-xs text-gray-500">
          No tienes el permiso «contratar con excepción»: podrás contratarlo cuando cumpla todo. Si hay que contratarlo antes, pídeselo a quien tenga ese permiso.
        </p>
      )}
      {!c.aprobadaAt && !datos.puede.aprobar && (
        <p className="mt-1 text-xs text-gray-500">El visto bueno lo da quien tenga el permiso «dar el visto bueno para contratar».</p>
      )}
      {excepcion && (
        <div className="mt-3 space-y-2 rounded-lg border border-amber-200 bg-amber-50 p-3">
          <p className="text-sm text-amber-900">Falta: {c.faltan.join("; ")}. La justificación queda en el historial.</p>
          <textarea className={campo} rows={2} value={justificacion} onChange={(e) => setJustificacion(e.target.value)} placeholder="Por qué se contrata sin cumplir todo" />
          <div className="flex gap-2">
            <button type="button" className={botonPri} disabled={ocupado || !fechaContrato || justificacion.trim().length < 15} onClick={() => correr(() => contratar(justificacion), "Contratado con excepción.", () => setExcepcion(false))}>
              Contratar con excepción
            </button>
            <button type="button" className={botonSec} onClick={() => setExcepcion(false)}>
              Cancelar
            </button>
          </div>
        </div>
      )}
      {mensaje && <p className="mt-2 text-sm text-gray-700">{mensaje}</p>}
    </section>
  );
}
