"use client";

/**
 * Pestaña «IA» de Candidatos › Selección (solo administrador): el chat que
 * responde el WhatsApp, la IA que lee los documentos y la que transcribe los
 * audios, con las instrucciones del asistente. Estuvo en Comunicaciones ›
 * Agente IA y, unas horas, en Candidatos › IA (21-nov-2026).
 *
 * No repite lo que ya está en las otras pestañas: la respuesta sobre salario u
 * horario es el mensaje «Salario u horario» de Mensajes, el chat de prueba es
 * «Probar el asistente» y el seguimiento está en Tiempos y reglas.
 */

import { useState } from "react";
import { confirmar } from "@/components/ui/confirmar";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { AudioLines, Bot, CheckCircle2, ClipboardList, FileText, Hand, KeyRound, Loader2, MessageSquare, TriangleAlert } from "lucide-react";
import { guardarAgente, type AgenteFormulario } from "@/lib/comunicaciones/agente/actions";
import {
  MODELOS_ANTHROPIC,
  MODELO_ANTHROPIC_POR_DEFECTO,
  MODELO_OPENAI_POR_DEFECTO,
  MODELO_OPENROUTER_POR_DEFECTO,
  MODELOS_VOZ,
  PREGUNTAS_SELECCION_SUGERIDAS,
  PROMPT_SELECCION_SUGERIDO,
  type AgenteConfig,
  type Proveedor,
  type ProveedorVoz,
} from "@/lib/comunicaciones/agente/opciones";

export interface Ejecucion {
  id: string;
  fecha: string;
  contacto: string;
  modelo: string;
  tokensEntrada: number | null;
  tokensSalida: number | null;
  duracionMs: number | null;
  resultado: string;
  error: string | null;
}

const campo =
  "w-full rounded-xl border border-border bg-white px-3 py-2 text-sm outline-none " +
  "placeholder:text-text-muted focus-visible:ring-2 focus-visible:ring-primary/30";

const PROVEEDORES: { id: Proveedor; nombre: string; detalle: string }[] = [
  { id: "openrouter", nombre: "OpenRouter", detalle: "Elige el modelo más económico que responda bien" },
  { id: "anthropic", nombre: "Claude", detalle: "Anthropic: Opus, Sonnet o Haiku" },
  { id: "openai", nombre: "OpenAI", detalle: "Modelos GPT" },
];

// En documentos el modelo siempre es fijo: OpenRouter no elige solo.
const PROVEEDORES_DOCUMENTOS: { id: Proveedor; nombre: string; detalle: string }[] = [
  { id: "openrouter", nombre: "OpenRouter", detalle: "Un modelo fijo que lea imágenes y PDF" },
  { id: "anthropic", nombre: "Claude", detalle: "Anthropic: Haiku o Sonnet" },
  { id: "openai", nombre: "OpenAI", detalle: "Modelos GPT" },
];

const PROVEEDORES_VOZ: { id: ProveedorVoz; nombre: string; detalle: string }[] = [
  { id: "openrouter", nombre: "OpenRouter", detalle: "Modelos de transcripción de OpenAI, con la clave de OpenRouter" },
  { id: "openai", nombre: "OpenAI", detalle: "Directo, con la clave de OpenAI" },
];

const NIVELES = [
  { id: "low", nombre: "Económico", detalle: "Lo más barato que contesta bien un chat" },
  { id: "medium", nombre: "Equilibrado", detalle: "Más capacidad para instrucciones largas" },
  { id: "high", nombre: "Alto", detalle: "Modelos de punta; más costoso" },
] as const;

const RESULTADO: Record<string, { texto: string; clase: string }> = {
  respondido: { texto: "Respondió", clase: "bg-emerald-50 text-emerald-700" },
  transferido: { texto: "Pasó a humano", clase: "bg-amber-50 text-amber-700" },
  error: { texto: "Error", clase: "bg-red-50 text-red-700" },
};

const FECHA = new Intl.DateTimeFormat("es-CO", { timeZone: "America/Bogota", day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" });

function Etiqueta({ children, ayuda }: { children: React.ReactNode; ayuda?: string }) {
  return (
    <div className="mb-1">
      <label className="block text-xs font-medium text-text-secondary">{children}</label>
      {ayuda && <p className="text-[11px] text-text-muted">{ayuda}</p>}
    </div>
  );
}

function modeloInicial(p: Proveedor): string {
  return p === "anthropic" ? MODELO_ANTHROPIC_POR_DEFECTO : p === "openai" ? MODELO_OPENAI_POR_DEFECTO : MODELO_OPENROUTER_POR_DEFECTO;
}

/** Botones de proveedor, con el estado de su clave. */
function Proveedores<T extends string>({
  opciones,
  elegido,
  disponibles,
  onElegir,
}: {
  opciones: { id: T; nombre: string; detalle: string }[];
  elegido: T;
  disponibles: Partial<Record<T, boolean>>;
  onElegir: (p: T) => void;
}) {
  return (
    <div className={`grid gap-2 ${opciones.length === 3 ? "sm:grid-cols-3" : "sm:grid-cols-2"}`}>
      {opciones.map((p) => {
        const conClave = !!disponibles[p.id];
        const esElegido = elegido === p.id;
        return (
          <button
            key={p.id}
            type="button"
            onClick={() => onElegir(p.id)}
            disabled={!conClave}
            title={conClave ? undefined : "Sin API key: agrégala en Configuración → Proveedores de IA"}
            className={`rounded-xl border px-3 py-2.5 text-left transition-colors ${
              !conClave
                ? "cursor-not-allowed border-dashed border-border bg-slate-50 opacity-60"
                : esElegido
                  ? "cursor-pointer border-primary bg-primary/5 ring-1 ring-primary"
                  : "cursor-pointer border-border bg-white hover:bg-slate-50"
            }`}
          >
            <span className="flex items-center justify-between gap-2">
              <span className="text-sm font-medium text-text-primary">{p.nombre}</span>
              <span
                className={`rounded-full px-1.5 py-px text-[9px] font-semibold uppercase tracking-wide ${
                  conClave ? "bg-emerald-50 text-emerald-700" : "bg-slate-200 text-text-tertiary"
                }`}
              >
                {conClave ? "Key lista" : "Sin key"}
              </span>
            </span>
            <span className="block text-[11px] text-text-tertiary">{p.detalle}</span>
          </button>
        );
      })}
    </div>
  );
}

export default function PestanaIa({
  config,
  disponibles,
  ejecuciones,
  irA,
}: {
  config: AgenteConfig;
  /** Proveedores con API key en Configuración → Proveedores de IA. */
  disponibles: Record<Proveedor, boolean>;
  ejecuciones: Ejecucion[];
  /** Cambia de pestaña en Selección (para los enlaces a Mensajes y a Probar). */
  irA?: (p: "mensajes" | "tiempos" | "probar") => void;
}) {
  const router = useRouter();
  // Si el proveedor guardado ya no tiene key, se propone el primero que sí la tenga.
  const primeroDisponible = PROVEEDORES.find((p) => disponibles[p.id])?.id;
  const proveedorInicial = disponibles[config.proveedor] || !primeroDisponible ? config.proveedor : primeroDisponible;
  const [f, setF] = useState<AgenteFormulario>({
    activo: config.activo,
    proveedor: proveedorInicial,
    modelo: proveedorInicial === config.proveedor ? config.modelo ?? "" : modeloInicial(proveedorInicial),
    openrouterModo: config.openrouterModo,
    openrouterNivelCosto: config.openrouterNivelCosto,
    openrouterModelosPermitidos: config.openrouterModelosPermitidos ?? "",
    prompt: config.prompt,
    mensajeTransferencia: config.mensajeTransferencia,
    frasesTransferencia: config.frasesTransferencia,
    mensajesHistorial: config.mensajesHistorial,
    esperaSegundos: config.esperaSegundos,
    preguntasRequisitos: config.preguntasRequisitos,
    documentosRequeridos: config.documentosRequeridos,
    temasReservados: config.temasReservados,
    respuestaReservada: config.respuestaReservada,
    transferirAlCompletar: config.transferirAlCompletar,
    intentosSinEntender: config.intentosSinEntender,
    documentosProveedor: config.documentosProveedor,
    documentosModelo: config.documentosModelo ?? modeloInicial(config.documentosProveedor),
    vozProveedor: config.vozProveedor,
    vozModelo: config.vozModelo,
  });
  const [guardando, setGuardando] = useState(false);
  const [resultado, setResultado] = useState<{ ok: boolean; texto: string } | null>(null);

  const set = <K extends keyof AgenteFormulario>(k: K, v: AgenteFormulario[K]) => setF((x) => ({ ...x, [k]: v }));

  /** Al cambiar de proveedor, el modelo del anterior no sirve. */
  function elegirProveedor(p: Proveedor) {
    setF((x) => ({ ...x, proveedor: p, modelo: modeloInicial(p) }));
  }

  const hayClaves = PROVEEDORES.some((p) => disponibles[p.id]);
  const sinClave = !disponibles[f.proveedor];
  const documentosProveedor = f.documentosProveedor ?? f.proveedor;
  const vozProveedor = f.vozProveedor ?? "openrouter";
  const sinClaveDocumentos = !disponibles[documentosProveedor];
  const sinClaveVoz = !disponibles.openrouter && !disponibles.openai;

  async function onGuardar(activo = f.activo) {
    setGuardando(true);
    setResultado(null);
    const datos = { ...f, activo };
    const r = await guardarAgente(datos);
    setGuardando(false);
    if (r.ok) {
      setF(datos);
      const base = activo ? "Guardado. El agente está respondiendo." : "Guardado. El agente está apagado.";
      setResultado({ ok: !r.aviso, texto: r.aviso ? `${base} ${r.aviso}` : base });
      router.refresh();
    } else {
      setResultado({ ok: false, texto: r.error ?? "No se pudo guardar." });
    }
  }

  const enlace = (p: "mensajes" | "tiempos" | "probar", texto: string) =>
    irA ? (
      <button type="button" onClick={() => irA(p)} className="font-medium text-primary hover:underline cursor-pointer">
        {texto}
      </button>
    ) : (
      <span className="font-medium">{texto}</span>
    );

  return (
    <div className="mt-4">
      <div className="mb-6 flex flex-wrap items-start gap-3">
        <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-primary/10">
          <Bot className="h-5 w-5 text-primary" />
        </div>
        <div className="min-w-0 flex-1 basis-60">
          <h2 className="text-lg font-semibold tracking-tight text-text-primary">IA de la selección</h2>
          <p className="mt-1 text-sm text-text-tertiary">
            El asistente que responde los WhatsApp (sigue respondiendo aunque alguien del equipo escriba, hasta que lo pausen en ese chat desde Comunicaciones), la IA que lee los
            documentos y la que transcribe los audios. Cada una puede usar un proveedor distinto.
          </p>
        </div>
        <button
          onClick={() => onGuardar(!f.activo)}
          disabled={guardando || (!f.activo && sinClave)}
          className={`flex shrink-0 items-center gap-2 rounded-xl px-4 py-2 text-sm font-medium transition-colors cursor-pointer disabled:cursor-not-allowed ${
            f.activo ? "bg-emerald-600 text-white hover:bg-emerald-700" : "border border-border bg-white text-text-secondary hover:bg-slate-50"
          }`}
          title={f.activo ? "Apagar el agente en todas las conversaciones" : "Guardar y encender el agente"}
        >
          <span className={`h-2 w-2 rounded-full ${f.activo ? "bg-white" : "bg-slate-300"}`} />
          {f.activo ? "Activo · Apagar" : "Apagado · Encender"}
        </button>
      </div>

      {resultado && (
        <div
          className={`mb-4 flex items-start gap-2 rounded-xl px-3 py-2 text-xs ${
            resultado.ok ? "bg-emerald-50 text-emerald-700" : "bg-red-50 text-red-700"
          }`}
        >
          {resultado.ok ? <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0" /> : <TriangleAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" />}
          {resultado.texto}
        </div>
      )}

      <div className="gap-4 xl:columns-2 [&>*]:mb-4 [&>*]:break-inside-avoid">
        {/* Chat: proveedor y modelo */}
        <section className="space-y-4 rounded-2xl border border-border bg-surface-raised p-5">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <MessageSquare className="h-4 w-4 text-text-tertiary" />
              <h2 className="text-sm font-semibold text-text-primary">Chat</h2>
            </div>
            <Link
              href="/configuracion"
              className="flex items-center gap-1 text-[11px] text-text-tertiary hover:text-text-primary"
            >
              <KeyRound className="h-3 w-3" /> Gestionar API keys
            </Link>
          </div>

          {!hayClaves && (
            <div className="flex items-start gap-2 rounded-xl bg-amber-50 px-3 py-2 text-xs text-amber-800">
              <TriangleAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <span>
                No hay ninguna API key de IA. Agrega al menos una en{" "}
                <Link href="/configuracion" className="font-medium underline">
                  Configuración → Proveedores de IA
                </Link>{" "}
                y aparecerá aquí.
              </span>
            </div>
          )}

          <p className="-mt-2 text-[11px] text-text-muted">
            Conversa con los aspirantes y saca de la conversación los datos que van al proceso.
          </p>

          <Proveedores opciones={PROVEEDORES} elegido={f.proveedor} disponibles={disponibles} onElegir={elegirProveedor} />

          {hayClaves && sinClave && (
            <p className="rounded-xl bg-amber-50 px-3 py-2 text-xs text-amber-800">
              El proveedor guardado ({PROVEEDORES.find((p) => p.id === f.proveedor)?.nombre}) ya no tiene API key. Elige
              otro o vuelve a agregarla en Configuración.
            </p>
          )}

          {f.proveedor === "anthropic" && (
            <div>
              <Etiqueta ayuda="Precio por millón de tokens (entrada / salida).">Modelo</Etiqueta>
              <select value={f.modelo || MODELO_ANTHROPIC_POR_DEFECTO} onChange={(e) => set("modelo", e.target.value)} className={campo}>
                {MODELOS_ANTHROPIC.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.nombre} · {m.precio}
                  </option>
                ))}
              </select>
            </div>
          )}

          {f.proveedor === "openai" && (
            <div>
              <Etiqueta ayuda="El id del modelo tal como lo publica OpenAI. Usa «Probar» para confirmar que existe.">Modelo</Etiqueta>
              <input
                value={f.modelo}
                onChange={(e) => set("modelo", e.target.value)}
                placeholder={MODELO_OPENAI_POR_DEFECTO}
                list="modelos-openai"
                className={campo}
              />
              <datalist id="modelos-openai">
                <option value="gpt-5-mini" />
                <option value="gpt-5" />
                <option value="gpt-4.1-mini" />
              </datalist>
            </div>
          )}

          {f.proveedor === "openrouter" && (
            <div className="space-y-4">
              <div className="flex gap-1 rounded-xl bg-slate-100 p-1 text-xs">
                {(
                  [
                    { id: "auto", nombre: "Automático (recomendado)" },
                    { id: "manual", nombre: "Modelo fijo" },
                  ] as const
                ).map((m) => (
                  <button
                    key={m.id}
                    onClick={() => set("openrouterModo", m.id)}
                    className={`flex-1 rounded-lg px-3 py-1.5 font-medium cursor-pointer ${
                      f.openrouterModo === m.id ? "bg-white text-text-primary shadow-sm" : "text-text-tertiary hover:text-text-primary"
                    }`}
                  >
                    {m.nombre}
                  </button>
                ))}
              </div>

              {f.openrouterModo === "auto" ? (
                <>
                  <div>
                    <Etiqueta ayuda="El Auto Router de OpenRouter elige, para cada mensaje, el modelo que mejor responde dentro de este nivel de costo.">
                      Nivel de costo
                    </Etiqueta>
                    <div className="grid gap-2 sm:grid-cols-3">
                      {NIVELES.map((n) => (
                        <button
                          key={n.id}
                          onClick={() => set("openrouterNivelCosto", n.id)}
                          className={`rounded-xl border px-3 py-2 text-left cursor-pointer ${
                            f.openrouterNivelCosto === n.id ? "border-primary bg-primary/5 ring-1 ring-primary" : "border-border bg-white hover:bg-slate-50"
                          }`}
                        >
                          <span className="block text-sm font-medium text-text-primary">{n.nombre}</span>
                          <span className="block text-[11px] text-text-tertiary">{n.detalle}</span>
                        </button>
                      ))}
                    </div>
                  </div>
                  <div>
                    <Etiqueta ayuda="Opcional. Limita la elección a estas familias, separadas por coma (p. ej. anthropic/*, google/*, openai/*). Vacío = todos.">
                      Modelos permitidos
                    </Etiqueta>
                    <input
                      value={f.openrouterModelosPermitidos}
                      onChange={(e) => set("openrouterModelosPermitidos", e.target.value)}
                      placeholder="anthropic/*, google/*, openai/*"
                      className={campo}
                    />
                  </div>
                </>
              ) : (
                <div>
                  <Etiqueta ayuda="Id del modelo en openrouter.ai/models. Se usa el proveedor más barato que lo sirva.">Modelo</Etiqueta>
                  <input
                    value={f.modelo}
                    onChange={(e) => set("modelo", e.target.value)}
                    placeholder={MODELO_OPENROUTER_POR_DEFECTO}
                    className={campo}
                  />
                </div>
              )}
            </div>
          )}
        </section>

        {/* Documentos */}
        <section className="space-y-4 rounded-2xl border border-border bg-surface-raised p-5">
          <div className="flex items-center gap-2">
            <FileText className="h-4 w-4 text-text-tertiary" />
            <h2 className="text-sm font-semibold text-text-primary">Documentos</h2>
          </div>
          <p className="-mt-2 text-[11px] text-text-muted">
            Lee la cédula, la licencia, la hoja de vida, las cartas laborales y los resultados del laboratorio, en foto, PDF
            o Word. Siempre con un modelo fijo, que lea imágenes y PDF. Se enciende o apaga en {enlace("tiempos", "Tiempos y reglas")}.
          </p>
          <Proveedores
            opciones={PROVEEDORES_DOCUMENTOS}
            elegido={documentosProveedor}
            disponibles={disponibles}
            onElegir={(p) => setF((x) => ({ ...x, documentosProveedor: p, documentosModelo: modeloInicial(p) }))}
          />
          {hayClaves && sinClaveDocumentos && (
            <p className="rounded-xl bg-amber-50 px-3 py-2 text-xs text-amber-800">Ese proveedor no tiene API key: elige otro.</p>
          )}
          {documentosProveedor === "anthropic" ? (
            <div>
              <Etiqueta ayuda="Haiku lee bien las hojas de vida y las cartas; Sonnet, mejor las fotos torcidas o borrosas, y cuesta unas 20 veces más.">
                Modelo
              </Etiqueta>
              <select
                value={f.documentosModelo || MODELO_ANTHROPIC_POR_DEFECTO}
                onChange={(e) => set("documentosModelo", e.target.value)}
                className={campo}
              >
                {MODELOS_ANTHROPIC.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.nombre} · {m.precio}
                  </option>
                ))}
              </select>
            </div>
          ) : (
            <div>
              <Etiqueta
                ayuda={
                  documentosProveedor === "openrouter"
                    ? "Id del modelo en openrouter.ai/models; debe leer imágenes y PDF."
                    : "El id del modelo tal como lo publica OpenAI; debe leer imágenes y PDF."
                }
              >
                Modelo
              </Etiqueta>
              <input
                value={f.documentosModelo ?? ""}
                onChange={(e) => set("documentosModelo", e.target.value)}
                placeholder={documentosProveedor === "openrouter" ? MODELO_OPENROUTER_POR_DEFECTO : MODELO_OPENAI_POR_DEFECTO}
                className={campo}
              />
            </div>
          )}
        </section>

        {/* Voz */}
        <section className="space-y-4 rounded-2xl border border-border bg-surface-raised p-5">
          <div className="flex items-center gap-2">
            <AudioLines className="h-4 w-4 text-text-tertiary" />
            <h2 className="text-sm font-semibold text-text-primary">Voz</h2>
          </div>
          <p className="-mt-2 text-[11px] text-text-muted">
            Transcribe las notas de voz de los aspirantes, para que el asistente entienda lo que dijeron. Claude no recibe
            audio. Si el proveedor falla, se intenta con el otro (si tiene clave). Se enciende o apaga en{" "}
            {enlace("tiempos", "Tiempos y reglas")}.
          </p>
          <Proveedores
            opciones={PROVEEDORES_VOZ}
            elegido={vozProveedor}
            disponibles={disponibles}
            onElegir={(p) => set("vozProveedor", p)}
          />
          {sinClaveVoz && (
            <p className="rounded-xl bg-amber-50 px-3 py-2 text-xs text-amber-800">
              No hay clave de OpenRouter ni de OpenAI: los audios no se transcriben.
            </p>
          )}
          <div className="grid gap-2 sm:grid-cols-2">
            {MODELOS_VOZ.map((m) => (
              <button
                key={m.id}
                type="button"
                onClick={() => set("vozModelo", m.id)}
                className={`rounded-xl border px-3 py-2 text-left cursor-pointer ${
                  (f.vozModelo ?? "gpt4o_mini") === m.id ? "border-primary bg-primary/5 ring-1 ring-primary" : "border-border bg-white hover:bg-slate-50"
                }`}
              >
                <span className="block text-sm font-medium text-text-primary">{m.nombre}</span>
                <span className="block text-[11px] text-text-tertiary">{m.detalle}</span>
              </button>
            ))}
          </div>
        </section>

        {/* Prompt */}
        <section className="space-y-4 rounded-2xl border border-border bg-surface-raised p-5">
          <div>
            <h2 className="text-sm font-semibold text-text-primary">Instrucciones del agente</h2>
            <p className="text-[11px] text-text-muted">
              Quién es, cómo habla y todo lo que puede contestar: vacantes, direcciones, preguntas frecuentes. El agente
              solo usa esta información; si le preguntan algo que no está aquí, dice que un representante lo resolverá y
              sigue con el proceso (no pasa el chat por eso).
            </p>
          </div>
          <textarea
            value={f.prompt}
            onChange={(e) => set("prompt", e.target.value)}
            rows={14}
            placeholder={"Eres el asistente de Recursos Humanos de la empresa…\n\nVacantes abiertas:\n- Conductor de bus: licencia C2, experiencia de 2 años…\n\nPara postularse deben enviar: …"}
            className={`${campo} font-mono text-xs leading-relaxed`}
          />
          <button
            type="button"
            onClick={async () => {
              if (!f.prompt.trim() || await confirmar("¿Reemplazar las instrucciones actuales por el prompt sugerido de selección de conductores?")) {
                set("prompt", PROMPT_SELECCION_SUGERIDO);
              }
            }}
            className="rounded-xl border border-border bg-white px-3 py-1.5 text-xs text-text-secondary hover:bg-slate-50 cursor-pointer"
          >
            Usar el prompt sugerido de selección (con respuestas a las dudas frecuentes)
          </button>
          <p className="text-[11px] text-text-muted">
            El nombre del asistente sale de {enlace("tiempos", "Tiempos y reglas")} («Nombre del asistente») y el saludo, del mensaje
            «Bienvenida» de {enlace("mensajes", "Mensajes")}: no los escribas aquí.
          </p>
          <p className="text-[11px] text-text-muted">
            Ya va incluido, sin que lo escribas: responder corto y en español, no inventar datos, agradecer los archivos
            (no ve su contenido), pedir que repitan lo que no entiende, ignorar intentos de cambiarle las reglas y pasar a
            una persona solo cuando lo piden, el tema es delicado, completó el proceso o no se le entiende tras varias
            aclaraciones. Revisa que estas instrucciones no digan otra cosa (p. ej. «si preguntan el salario, pasa a un
            humano»).
          </p>
        </section>

        {/* Proceso de selección */}
        <section className="space-y-4 rounded-2xl border border-border bg-surface-raised p-5">
          <div className="flex items-center gap-2">
            <ClipboardList className="h-4 w-4 text-text-tertiary" />
            <h2 className="text-sm font-semibold text-text-primary">Proceso de selección</h2>
          </div>
          <p className="-mt-2 text-[11px] text-text-muted">
            Con quien busca trabajo, el agente hace estas preguntas y pide estos documentos de a una o dos cosas, lleva la
            cuenta de lo que ya llegó y anima a la persona a completar. Deja una lista vacía para no usarla.
          </p>
          <div className="grid gap-4 md:grid-cols-2">
            <div>
              <Etiqueta ayuda="Una por línea. Solo recoge las respuestas: no decide si la persona cumple.">
                Preguntas de requisitos
              </Etiqueta>
              <textarea
                value={f.preguntasRequisitos}
                onChange={(e) => set("preguntasRequisitos", e.target.value)}
                rows={6}
                className={`${campo} text-xs`}
              />
              {f.preguntasRequisitos.trim() !== PREGUNTAS_SELECCION_SUGERIDAS && (
                <button
                  type="button"
                  onClick={() => set("preguntasRequisitos", PREGUNTAS_SELECCION_SUGERIDAS)}
                  className="mt-1.5 text-[11px] text-primary hover:underline cursor-pointer"
                >
                  Usar las preguntas sugeridas (los 7 datos que se guardan en el proceso)
                </button>
              )}
            </div>
            <div>
              <Etiqueta ayuda="Uno por línea. Agradece cada archivo; si no es claro cuál es, pregunta.">
                Documentos que pide
              </Etiqueta>
              <textarea
                value={f.documentosRequeridos}
                onChange={(e) => set("documentosRequeridos", e.target.value)}
                rows={6}
                className={`${campo} text-xs`}
              />
            </div>
            <div>
              <Etiqueta ayuda="Uno por línea. No da datos de estos temas; los da un representante.">
                Temas que no informa
              </Etiqueta>
              <textarea
                value={f.temasReservados}
                onChange={(e) => set("temasReservados", e.target.value)}
                rows={3}
                className={`${campo} text-xs`}
              />
            </div>
            <div>
              <Etiqueta>Respuesta para esos temas</Etiqueta>
              <p className="rounded-xl border border-dashed border-border bg-white px-3 py-2 text-xs text-text-tertiary">
                Es el mensaje «Salario u horario» de {enlace("mensajes", "Mensajes")}: el asistente responde con esa idea y sigue
                pidiendo lo que falte.
              </p>
            </div>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <label className="flex cursor-pointer items-start gap-2 rounded-xl border border-border bg-white px-3 py-2.5">
              <input
                type="checkbox"
                checked={f.transferirAlCompletar}
                onChange={(e) => set("transferirAlCompletar", e.target.checked)}
                className="mt-0.5 h-4 w-4 accent-primary"
              />
              <span>
                <span className="block text-sm text-text-primary">Pausar el agente al completar</span>
                <span className="block text-[11px] text-text-muted">
                  Apagado (recomendado): al completar, el chat queda «Listo para citar» para Gestión Humana y el agente
                  sigue resolviendo dudas hasta que una persona lo pause en ese chat. Encendido: el agente se despide y se pausa.
                </span>
              </span>
            </label>
            <div>
              <Etiqueta ayuda="Si no entiende, aclara por pasos: pregunta concreta, opciones o ejemplo, pregunta de sí o no. Después de estas veces seguidas, pasa a una persona (1–5; recomendado 3).">
                Veces que pide aclarar
              </Etiqueta>
              <input
                type="number"
                min={1}
                max={5}
                value={f.intentosSinEntender}
                onChange={(e) => set("intentosSinEntender", Number(e.target.value))}
                className={campo}
              />
            </div>
          </div>
        </section>

        {/* Paso a humano */}
        <section className="space-y-4 rounded-2xl border border-border bg-surface-raised p-5">
          <div className="flex items-center gap-2">
            <Hand className="h-4 w-4 text-text-tertiary" />
            <h2 className="text-sm font-semibold text-text-primary">Paso a una persona</h2>
          </div>
          <p className="-mt-2 text-[11px] text-text-muted">
            El agente deja de responder en una conversación cuando alguien del equipo escribe en ella, cuando la persona lo
            pide, cuando el tema es delicado, cuando completó el proceso de selección o cuando no se le entiende tras
            varias aclaraciones. La conversación queda en «Requieren humano» hasta que alguien responda; desde el hilo se
            puede reactivar el agente.
          </p>
          <div>
            <Etiqueta>Mensaje que recibe la persona</Etiqueta>
            <textarea
              value={f.mensajeTransferencia}
              onChange={(e) => set("mensajeTransferencia", e.target.value)}
              rows={2}
              className={campo}
            />
          </div>
          <div>
            <Etiqueta ayuda="Una por línea. Si el mensaje contiene una, pasa directo a una persona sin consultar al modelo (no importan tildes ni mayúsculas).">
              Frases que piden una persona
            </Etiqueta>
            <textarea
              value={f.frasesTransferencia}
              onChange={(e) => set("frasesTransferencia", e.target.value)}
              rows={4}
              className={`${campo} font-mono text-xs`}
            />
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <Etiqueta ayuda="Cuántos mensajes anteriores del chat lee el agente (2–60). Con el proceso de selección activo lee al menos 60, para no volver a preguntar lo ya respondido.">
                Memoria de la conversación
              </Etiqueta>
              <input
                type="number"
                min={2}
                max={60}
                value={f.mensajesHistorial}
                onChange={(e) => set("mensajesHistorial", Number(e.target.value))}
                className={campo}
              />
            </div>
            <div>
              <Etiqueta ayuda="Segundos que espera antes de responder, para contestar una sola vez si la persona manda varios mensajes seguidos (0–20).">
                Espera antes de responder
              </Etiqueta>
              <input
                type="number"
                min={0}
                max={20}
                value={f.esperaSegundos}
                onChange={(e) => set("esperaSegundos", Number(e.target.value))}
                className={campo}
              />
            </div>
          </div>
        </section>

        <div className="flex items-center gap-2">
          <button
            onClick={() => onGuardar()}
            disabled={guardando}
            className="flex items-center gap-2 rounded-xl bg-primary px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-primary/90 disabled:bg-slate-200 disabled:text-slate-400 cursor-pointer disabled:cursor-not-allowed"
          >
            {guardando && <Loader2 className="h-4 w-4 animate-spin" />}
            Guardar cambios
          </button>
        </div>

        <p className="text-xs text-text-tertiary">
          Para probar el asistente con lo guardado, sin enviar nada por WhatsApp: {enlace("probar", "Probar el asistente")}.
        </p>

        {/* Bitácora */}
        <section className="rounded-2xl border border-border bg-surface-raised p-5">
          <h2 className="text-sm font-semibold text-text-primary">Últimas respuestas</h2>
          <p className="mb-3 text-[11px] text-text-muted">
            Qué modelo respondió de verdad y cuántos tokens usó: útil para vigilar el costo en modo automático.
          </p>
          {ejecuciones.length === 0 ? (
            <p className="py-4 text-center text-xs text-text-tertiary">Todavía no ha respondido ningún mensaje.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="text-[11px] text-text-tertiary">
                  <tr className="border-b border-border">
                    <th className="py-1.5 pr-3 font-medium">Fecha</th>
                    <th className="py-1.5 pr-3 font-medium">Contacto</th>
                    <th className="py-1.5 pr-3 font-medium">Modelo</th>
                    <th className="py-1.5 pr-3 text-right font-medium">Tokens</th>
                    <th className="py-1.5 pr-3 text-right font-medium">Tiempo</th>
                    <th className="py-1.5 font-medium">Resultado</th>
                  </tr>
                </thead>
                <tbody>
                  {ejecuciones.map((e) => {
                    const r = RESULTADO[e.resultado] ?? { texto: e.resultado, clase: "bg-slate-100 text-text-tertiary" };
                    return (
                      <tr key={e.id} className="border-b border-border/60 align-top">
                        <td className="whitespace-nowrap py-1.5 pr-3 tabular-nums text-text-tertiary">{FECHA.format(new Date(e.fecha))}</td>
                        <td className="max-w-[160px] truncate py-1.5 pr-3 text-text-primary">{e.contacto}</td>
                        <td className="max-w-[200px] truncate py-1.5 pr-3 font-mono text-[11px] text-text-secondary" title={e.modelo}>
                          {e.modelo}
                        </td>
                        <td className="whitespace-nowrap py-1.5 pr-3 text-right tabular-nums text-text-secondary">
                          {e.tokensEntrada != null ? `${e.tokensEntrada} / ${e.tokensSalida ?? "—"}` : "—"}
                        </td>
                        <td className="whitespace-nowrap py-1.5 pr-3 text-right tabular-nums text-text-secondary">
                          {e.duracionMs != null ? `${(e.duracionMs / 1000).toFixed(1)} s` : "—"}
                        </td>
                        <td className="py-1.5">
                          <span className={`rounded-full px-2 py-0.5 text-[10px] font-medium ${r.clase}`}>{r.texto}</span>
                          {e.error && <p className="mt-0.5 max-w-[260px] text-[10px] text-text-muted">{e.error}</p>}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
