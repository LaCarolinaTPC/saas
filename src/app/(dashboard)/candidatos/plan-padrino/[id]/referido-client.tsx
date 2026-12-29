"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ChevronDown, CircleAlert, CircleCheck, CircleX, FileText, RefreshCw } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { formatDateBogota, formatDateTimeBogota } from "@/lib/utils";
import { PROCESO_ESTADOS } from "@/lib/contratacion/constants";
import {
  ESTADOS_ABIERTOS, ESTADOS_CAMBIO_ESQUEMA, ESTADOS_DECISION, SEMAFORO_LABEL, hitosPorBeneficiario, resumenDecision, resumenValidacion,
  type Requisito,
} from "@/lib/padrino/reglas";
import { SIGNIFICADO, efectoRequisito, explicarRequisito } from "@/lib/padrino/explicacion";
import { totalesEsquema } from "@/lib/padrino/politica";
import { BENEFICIARIO_LABEL } from "@/lib/padrino/hitos";
import {
  anularReferido, aprobarHitosPorExcepcion, cerrarNoContratado, decidirElegibilidad, revalidarReferido, subirCertificado, validarCertificado,
} from "@/lib/padrino/actions";
import type { getReferido } from "@/lib/padrino/datos";
import { EstadoBadge } from "../plan-padrino-client";
import { HitoBadge } from "../hitos/hitos-client";
import { colores } from "@/lib/tema-color";

type Datos = NonNullable<Awaited<ReturnType<typeof getReferido>>>;

const COP = new Intl.NumberFormat("es-CO", { style: "currency", currency: "COP", maximumFractionDigits: 0 });
const areaCls =
  "w-full rounded-lg border border-[#E2E8F0] bg-white px-3 py-2 text-sm text-gray-700 outline-none focus:border-[#4F46E5] focus:ring-2 focus:ring-[#4F46E5]/20";

const ACCIONES: Record<string, string> = {
  registro: "Registró el referido",
  prerregistro: "Prerregistró al candidato antes de la selección",
  enlazado_proceso: "Se enlazó con su proceso de contratación",
  revalidacion: "Revalidó los requisitos",
  certificado_subido: "Adjuntó el certificado de experiencia",
  cambio_esquema: "Cambió el esquema",
  version_ajustada: "Al contratar se aplicó la versión vigente en la fecha de ingreso",
  validacion_contratacion: "Se verificaron los requisitos al contratar",
  elegible: "Aprobó la elegibilidad",
  elegible_por_excepcion: "Aprobó la elegibilidad como excepción",
  no_elegible: "Declaró no elegible",
  contratado: "Pasó a Contratado",
  no_contratado: "Cerró como no contratado",
  anulacion: "Anuló el registro",
  hitos_creados: "Se crearon los hitos de pago",
  hito_por_aprobar: "Un hito se cumplió y quedó por aprobar",
  hito_aviso_aprobacion: "Se avisó por correo que estaba por aprobar",
  hito_aviso_aprobado: "Se avisó por correo que se aprobó, para seguir el pago",
  hito_no_causado: "Un hito no se causó",
  hitos_cancelados: "Se cancelaron los hitos siguientes",
  hito_aprobado: "Aprobó un hito",
  hito_rechazado: "Rechazó un hito",
  hito_pagado: "Marcó un hito como pagado",
  hito_exportado: "Exportó el hito para nómina",
  hito_en_incentivos: "El pago quedó registrado en incentivos",
  completado: "Plan completado: todos los hitos pagados",
  terminado: "Plan terminado sin completar",
};

export function ReferidoClient({ datos, alertas = [], puedeRegistrar, puedeAprobar }: { datos: Datos; alertas?: string[]; puedeRegistrar: boolean; puedeAprobar: boolean }) {
  const { referido: r, proceso, eventos, politica } = datos;
  const router = useRouter();
  const [pendiente, start] = useTransition();
  const anulado = Boolean(r.anulado_at);
  const decidiendo = !anulado && ESTADOS_DECISION.includes(r.estado);
  const esquemaEditable = !anulado && ESTADOS_CAMBIO_ESQUEMA.includes(r.estado);
  const abierto = !anulado && (ESTADOS_ABIERTOS.includes(r.estado) || r.estado === "no_elegible");
  const procEstado = PROCESO_ESTADOS.find((e) => e.value === proceso?.estado);
  // Proyección mientras no hay hitos creados: una fila por beneficiario con pago.
  const hitos = politica ? hitosPorBeneficiario(politica.parametros, r.esquema, r.fecha_ingreso) : [];
  const esquemaPol = politica?.parametros.esquemas[r.esquema];
  const totales = totalesEsquema(esquemaPol);

  function correr(fn: () => Promise<{ ok: boolean; error?: string }>, exito: string, despues?: () => void) {
    start(async () => {
      const res = await fn();
      if (res.ok) {
        toast.success(exito);
        despues?.();
        router.refresh();
      } else toast.error(res.error ?? "No se pudo guardar.");
    });
  }

  return (
    <div className="space-y-5 px-4 py-5 sm:px-6">
      {anulado && (
        <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">
          Registro anulado el {formatDateTimeBogota(r.anulado_at)} por {r.anulado_por_email ?? "—"}: {r.motivo_anulacion}
        </p>
      )}

      {/* Lo que identifica el caso, en una franja: no hay que leer tres tarjetas. */}
      <section className="rounded-xl border border-[#E2E8F0] bg-white">
        <div className="grid sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-6">
          <Clave k="Estado">
            <EstadoBadge estado={r.estado} />
          </Clave>
          <Clave k="Referido" nota={`C.C. ${r.cedula_referido}`}>
            {r.nombre_referido ?? "—"}
            {r.candidate_id && (
              <Link href={`/candidatos/${r.candidate_id}`} className="block text-xs font-medium text-[#4F46E5] hover:underline">Ver ficha del candidato</Link>
            )}
          </Clave>
          <Clave k="Padrino" nota={`C.C. ${r.cedula_padrino} · ${r.padrino_tipo === "conductor" ? "Conductor" : "Empleado"}${r.padrino_cargo ? ` · ${r.padrino_cargo}` : ""}`}>
            {r.nombre_padrino ?? "—"}
          </Clave>
          <Clave k="Proceso de selección" nota={proceso?.vacante}>
            {proceso ? (
              procEstado ? (
                <span className="rounded-full px-2 py-0.5 text-xs font-medium" style={colores({ backgroundColor: procEstado.bg, color: procEstado.color })}>{procEstado.label}</span>
              ) : (
                proceso.estado
              )
            ) : (
              <span className="rounded-full bg-[#FEF3C7] px-2 py-0.5 text-xs font-medium text-[#92400E]">Prerregistro · sin proceso todavía</span>
            )}
          </Clave>
          <Clave k="Esquema" nota={totales.referido ? `Padrino ${COP.format(totales.padrino)} · referido ${COP.format(totales.referido)}` : "Todo para el padrino"}>
            {r.esquema} · {esquemaPol?.nombre ?? ""} · {COP.format(totales.total)}
          </Clave>
          <Clave k="Ingreso" nota={r.tipo_ingreso === "reintegro" && r.meses_fuera != null ? `${r.meses_fuera} meses fuera` : null}>
            {[r.tipo_ingreso === "reintegro" ? "Reintegro" : r.tipo_ingreso ? "Nuevo" : null, r.fecha_ingreso ? formatDateBogota(r.fecha_ingreso) : "sin fecha todavía"].filter(Boolean).join(" · ")}
          </Clave>
        </div>
        <p className="border-t border-[#F1F5F9] px-4 py-2 text-xs text-gray-500">
          Registró {r.created_by_email ?? "—"} el {formatDateBogota(r.created_at)} · Política {politica ? `${politica.version}${politica.estado === "borrador" ? " (borrador)" : ""}` : "—"}
        </p>
      </section>

      {!anulado && !r.proceso_id && (
        <p className="rounded-lg bg-[#FFFBEB] px-3 py-2 text-sm text-[#92400E]">
          Prerregistrado el {formatDateBogota(r.created_at)}, antes de que empezara la selección. Cuando Selección cree el proceso de contratación con la cédula {r.cedula_referido}, este registro se enlaza solo, se validan los requisitos y queda listo para decidir la elegibilidad.
        </p>
      )}
      {r.sin_bonificacion_motivo && (
        <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">
          <span className="font-medium">Sin bonificación.</span> {r.sin_bonificacion_motivo} No se crean hitos de pago.
        </p>
      )}
      {r.hitos_bloqueados_motivo && (
        <div className="space-y-2 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">
          <p>
            <span className="font-medium">No se crearon los hitos.</span> {r.hitos_bloqueados_motivo}. Corrija el dato en el proceso y revalide, anule el registro o apruébelos como excepción.
          </p>
          {puedeAprobar && !anulado && r.estado === "contratado" && (
            <HitosPorExcepcion pendiente={pendiente} onAprobar={(obs) => correr(() => aprobarHitosPorExcepcion(r.id, obs), "Hitos creados por excepción")} />
          )}
        </div>
      )}
      {alertas.length > 0 && (
        <div className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-800">
          <p className="font-medium">Alerta antes del próximo hito</p>
          {alertas.map((a) => <p key={a}>{a}</p>)}
        </div>
      )}
      {r.estado === "elegible" && proceso && proceso.estado !== "contratado" && (
        <p className="rounded-lg bg-[#EEF2FF] px-3 py-2 text-sm text-[#3730A3]">
          Elegible. Pasará a Contratado sola cuando el proceso de contratación quede en «Contratado»; la fecha de ingreso será la fecha de contrato del proceso.
        </p>
      )}
      {decidiendo && proceso?.estado === "cierre" && (
        <p className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-800">
          El proceso de contratación se cerró sin contratar{proceso.causa_no_contrato ? ` (${proceso.causa_no_contrato})` : ""}: ciérrelo como no contratado.
        </p>
      )}

      {/* Los requisitos a la izquierda y, a su lado, la decisión: se aprueba viendo lo que se revisa. */}
      <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1fr)_400px] 2xl:grid-cols-[minmax(0,1fr)_440px]">
        <div className="min-w-0 space-y-5">
          <Validacion r={r} decidiendo={decidiendo} puedeRevalidar={puedeRegistrar && decidiendo} pendiente={pendiente} onRevalidar={() => correr(() => revalidarReferido(r.id), "Requisitos revalidados con los datos de hoy")} />
        </div>
        <div className="min-w-0 space-y-5 xl:row-span-2">
          {puedeAprobar && decidiendo && (
            <Decision
              r={r}
              pendiente={pendiente}
              onDecidir={(decision, obs, excepcion) => correr(() => decidirElegibilidad({ id: r.id, decision, observacion: obs, excepcion }), decision === "elegible" ? "Referido elegible" : "Referido no elegible")}
              onNoContratado={(obs) => correr(() => cerrarNoContratado(r.id, obs), "Cerrado como no contratado")}
            />
          )}
          {puedeAprobar && !anulado && r.estado === "elegible" && (
            <CierreElegible pendiente={pendiente} procesoCerrado={proceso?.estado === "cierre"} onCerrar={(obs) => correr(() => cerrarNoContratado(r.id, obs), "Cerrado como no contratado")} />
          )}
          {r.elegibilidad_at && (
            <Tarjeta titulo="Decisión de elegibilidad">
              <p className="text-sm text-gray-700">
                {r.estado === "no_elegible" ? "No elegible" : r.elegibilidad_excepcion ? "Elegible por excepción" : "Elegible"} · {r.elegibilidad_por_email ?? "—"} · {formatDateTimeBogota(r.elegibilidad_at)}
              </p>
              {r.elegibilidad_observacion && <p className="mt-1 whitespace-pre-wrap text-sm text-gray-500">{r.elegibilidad_observacion}</p>}
            </Tarjeta>
          )}
          {r.cierre_observacion && (
            <Tarjeta titulo="Cierre sin contratación"><p className="whitespace-pre-wrap text-sm text-gray-600">{r.cierre_observacion}</p></Tarjeta>
          )}
            <Tarjeta titulo={`Hitos del esquema ${r.esquema}`} accion={datos.hitos.length > 0 && <Link href="/candidatos/plan-padrino/hitos?vista=todos" className="text-xs font-medium text-[#4F46E5] hover:underline">Bandeja de hitos</Link>}>
              {datos.hitos.length > 0 ? (
                <ul className="divide-y divide-[#F1F5F9] text-sm">
                  {datos.hitos.map((h) => (
                    <li key={h.id} className="flex items-start justify-between gap-3 py-2">
                      <span className="min-w-0 text-gray-700">
                        {h.numero}. {h.descripcion}
                        <span className="ml-1 text-xs font-medium text-gray-500">· {BENEFICIARIO_LABEL[h.beneficiario]}{h.nombre_beneficiario ? ` (${h.nombre_beneficiario})` : ""}</span>
                        <span className="block text-xs text-gray-400">Se causa el {formatDateBogota(h.fecha_causacion)}</span>
                        {h.motivo && <span className="block text-xs text-gray-500">{h.motivo}</span>}
                        {h.fecha_pago && <span className="block text-xs text-emerald-700">Pagado {formatDateBogota(h.fecha_pago)}{h.referencia_pago?.trim() ? ` · ${h.referencia_pago}` : ""}</span>}
                      </span>
                      <span className="shrink-0 text-right">
                        <span className="block font-medium tabular-nums text-gray-900">{COP.format(h.valor)}</span>
                        <HitoBadge estado={h.estado} />
                      </span>
                    </li>
                  ))}
                </ul>
              ) : (
              <ul className="divide-y divide-[#F1F5F9] text-sm">
                {hitos.map((h) => (
                  <li key={`${h.numero}-${h.beneficiario}`} className="flex items-center justify-between gap-3 py-2">
                    <span className="text-gray-700">
                      {h.numero}. {h.descripcion}
                      <span className="ml-1 text-xs font-medium text-gray-500">· {BENEFICIARIO_LABEL[h.beneficiario]}</span>
                      {h.requiere_desempeno && <span className="block text-xs text-gray-400">Exige marcar desempeño satisfactorio al aprobar</span>}
                    </span>
                    <span className="text-right">
                      <span className="block font-medium tabular-nums text-gray-900">{COP.format(h.valor)}</span>
                      <span className="block text-xs text-gray-400">{h.fechaCausacion ? `Se causa el ${formatDateBogota(h.fechaCausacion)}` : "Al contratar"}</span>
                    </span>
                  </li>
                ))}
              </ul>
              )}
              <p className="mt-2 text-xs text-gray-400">
                Cada hito se causa solo si a su fecha el referido sigue activo. La parte del padrino exige además que él mantenga contrato vigente: si se retira pierde lo suyo, pero el referido conserva lo propio. Gestivo los evalúa cada día después del sync de GEMA; los cumplidos pasan a la bandeja de aprobación y después a nómina.
              </p>
            </Tarjeta>
            <Certificado
              r={r}
              editable={esquemaEditable}
              puedeSubir={puedeRegistrar}
              puedeValidar={puedeAprobar}
              pendiente={pendiente}
              onSubir={(fd) => correr(() => subirCertificado(fd), "Certificado adjunto: queda pendiente de validar")}
              onValidar={(valido, obs) => correr(() => validarCertificado(r.id, valido, obs), valido ? "Certificado válido: Esquema A" : "Certificado no válido: Esquema B")}
            />
          {puedeAprobar && abierto && <Anular pendiente={pendiente} aprobados={datos.hitos.filter((h) => h.estado === "aprobado").length} onAnular={(m, cancelarAprobados) => correr(() => anularReferido(r.id, m, cancelarAprobados), "Registro anulado")} />}
        </div>
        <div className="min-w-0">
          <Tarjeta titulo="Bitácora">
            <ol className="space-y-2 text-sm">
              {eventos.map((e) => (
                <li key={e.id} className="flex flex-wrap gap-x-3 border-b border-[#F8FAFC] pb-2 last:border-0">
                  <span className="w-36 shrink-0 text-xs text-gray-400">{formatDateTimeBogota(e.created_at)}</span>
                  <span className="text-gray-800">{ACCIONES[e.accion] ?? e.accion}</span>
                  <span className="text-xs text-gray-500">{e.usuario_email ?? "—"}</span>
                  {typeof e.detalle?.observacion === "string" && <span className="w-full text-xs text-gray-500 sm:pl-36">{e.detalle.observacion}</span>}
                  {typeof e.detalle?.motivo === "string" && <span className="w-full text-xs text-gray-500 sm:pl-36">{e.detalle.motivo}</span>}
                </li>
              ))}
            </ol>
          </Tarjeta>
        </div>
      </div>
    </div>
  );
}

function Tarjeta({ titulo, children, accion }: { titulo: string; children: React.ReactNode; accion?: React.ReactNode }) {
  return (
    <section className="rounded-xl border border-[#E2E8F0] bg-white p-4">
      <div className="mb-3 flex items-center justify-between gap-2">
        <h2 className="text-sm font-semibold text-gray-900">{titulo}</h2>
        {accion}
      </div>
      {children}
    </section>
  );
}

function Clave({ k, nota, children }: { k: string; nota?: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className="min-w-0 px-4 py-3">
      <p className="text-xs font-medium uppercase tracking-wide text-gray-400">{k}</p>
      <div className="mt-0.5 text-sm font-medium text-gray-900">{children}</div>
      {nota && <p className="mt-0.5 text-xs text-gray-500">{nota}</p>}
    </div>
  );
}

const ICONO = {
  cumple: <CircleCheck className="h-4 w-4 text-emerald-600" />,
  revisar: <CircleAlert className="h-4 w-4 text-amber-600" />,
  no_cumple: <CircleX className="h-4 w-4 text-red-600" />,
};

/** Qué significa cada color, con cuántos requisitos hay en cada uno. */
function Leyenda({ cuenta }: { cuenta: Record<Requisito["estado"], number> }) {
  const fondo = { cumple: "border-emerald-200 bg-emerald-50", revisar: "border-amber-200 bg-amber-50", no_cumple: "border-red-200 bg-red-50" };
  return (
    <ul className="mb-3 grid gap-2 md:grid-cols-3" aria-label="Qué significa cada color">
      {(["cumple", "revisar", "no_cumple"] as const).map((e) => (
        <li key={e} className={`flex gap-2 rounded-lg border px-3 py-2 ${cuenta[e] ? fondo[e] : "border-[#E2E8F0] bg-white"}`}>
          <span className="mt-0.5 shrink-0">{ICONO[e]}</span>
          <div className="min-w-0">
            <p className="text-sm font-medium text-gray-900">{SEMAFORO_LABEL[e]} · {cuenta[e]}</p>
            <p className="text-xs text-gray-600">{SIGNIFICADO[e]}</p>
          </div>
        </li>
      ))}
    </ul>
  );
}

/** Botón «¿Por qué?» de un requisito que no está en verde: motivo, qué hacer y si frena la aprobación. */
function PorQue({ q, decidiendo }: { q: Requisito; decidiendo: boolean }) {
  const [abierto, setAbierto] = useState(false);
  const e = explicarRequisito(q);
  if (!e) return null;
  // Con la elegibilidad ya decidida no hay nada que frenar ni que hacer: solo el motivo.
  const efecto = decidiendo ? efectoRequisito(q) : null;
  return (
    <div className="mt-1">
      <button type="button" onClick={() => setAbierto((a) => !a)} aria-expanded={abierto} aria-label={`¿Por qué? ${q.codigo} ${q.titulo}`} className="inline-flex items-center gap-1 text-xs font-medium text-[#4F46E5] hover:underline">
        ¿Por qué? <ChevronDown className={`h-3.5 w-3.5 transition-transform ${abierto ? "rotate-180" : ""}`} />
      </button>
      {abierto && (
        <div className="mt-1 space-y-1.5 rounded-lg bg-[#F8FAFC] px-3 py-2 text-xs text-gray-700">
          <p><span className="font-semibold text-gray-900">Por qué está así:</span> {e.porque}</p>
          {decidiendo && <p><span className="font-semibold text-gray-900">Qué hacer:</span> {e.hacer}</p>}
          {efecto && <p className={`font-medium ${efecto.frena ? "text-red-700" : "text-emerald-700"}`}>{efecto.texto}</p>}
        </div>
      )}
    </div>
  );
}

function TablaRequisitos({ titulo, items, decidiendo = false }: { titulo: string; items: Requisito[]; decidiendo?: boolean }) {
  return (
    <div>
      <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-gray-500">{titulo}</p>
      <ul className="divide-y divide-[#F1F5F9]">
        {items.map((q) => (
          <li key={q.codigo} className="flex gap-3 py-2">
            <span className="mt-0.5" title={SEMAFORO_LABEL[q.estado]}>{ICONO[q.estado]}</span>
            <div className="min-w-0">
              <p className="text-sm text-gray-800">
                <span className="font-medium">{q.codigo}</span> · {q.titulo}
                {q.momento === "contratacion" && <span className="ml-1 rounded bg-[#F1F5F9] px-1.5 py-0.5 text-[10px] font-medium text-gray-500">se verifica al contratar</span>}
                {q.bloquea === false && q.estado !== "cumple" && <span className="ml-1 rounded bg-[#F1F5F9] px-1.5 py-0.5 text-[10px] font-medium text-gray-500">no bloquea</span>}
              </p>
              <p className="text-xs text-gray-500">{q.dato}</p>
              <PorQue q={q} decidiendo={decidiendo} />
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}

function Validacion({ r, decidiendo, puedeRevalidar, pendiente, onRevalidar }: { r: Datos["referido"]; decidiendo: boolean; puedeRevalidar: boolean; pendiente: boolean; onRevalidar: () => void }) {
  const res = resumenValidacion(r.validacion);
  const dec = resumenDecision(r.validacion);
  return (
    <Tarjeta
      titulo="Requisitos"
      accion={
        puedeRevalidar && (
          <Button variant="outline" size="sm" onClick={onRevalidar} disabled={pendiente}>
            <RefreshCw className="h-3.5 w-3.5" /> Revalidar con datos de hoy
          </Button>
        )
      }
    >
      <p className="mb-3 text-xs text-gray-500">
        Evaluados el {r.validacion?.evaluadoEl ? formatDateBogota(r.validacion.evaluadoEl) : "—"}.
        {decidiendo && (
          <span className={`ml-1 font-medium ${dec.bloqueantes ? "text-red-700" : "text-emerald-700"}`}>
            {dec.bloqueantes
              ? `${dec.bloqueantes === 1 ? "1 requisito frena" : `${dec.bloqueantes} requisitos frenan`} la aprobación: solo se aprueba como excepción documentada.`
              : `Ningún requisito frena la aprobación${dec.observar ? "; al aprobar, escriba en la observación qué se confirmó" : ""}.`}
          </span>
        )}
      </p>
      <Leyenda cuenta={{ cumple: res.cumple, revisar: res.revisar, no_cumple: res.noCumple }} />
      <div className="grid gap-x-8 gap-y-4 lg:grid-cols-2 xl:grid-cols-1 2xl:grid-cols-2">
        <TablaRequisitos titulo="Padrino" items={r.validacion?.padrino ?? []} decidiendo={decidiendo} />
        <TablaRequisitos titulo="Referido" items={r.validacion?.referido ?? []} decidiendo={decidiendo} />
      </div>
      {r.validacion_contratacion && (
        <div className="mt-4 border-t border-[#F1F5F9] pt-3">
          <p className="mb-2 text-xs text-gray-500">
            Verificados al contratar el {formatDateBogota(r.validacion_contratacion.evaluadoEl)}
            {r.validacion_contratacion.politica ? ` con la política ${r.validacion_contratacion.politica}` : ""}:
          </p>
          <TablaRequisitos titulo="Al contratar" items={(r.validacion_contratacion.referido ?? []).filter((q) => q.momento === "contratacion")} />
        </div>
      )}
    </Tarjeta>
  );
}

function Certificado({
  r, editable, puedeSubir, puedeValidar, pendiente, onSubir, onValidar,
}: {
  r: Datos["referido"];
  editable: boolean;
  puedeSubir: boolean;
  puedeValidar: boolean;
  pendiente: boolean;
  onSubir: (fd: FormData) => void;
  onValidar: (valido: boolean, obs: string) => void;
}) {
  const [obs, setObs] = useState("");
  const porValidar = r.certificado_ruta && !r.certificado_validado_at;
  return (
    <Tarjeta titulo="Certificado de experiencia y esquema">
      <p className="mb-3 text-xs text-gray-500">
        Esquema A si la coordinadora valida un certificado de experiencia en transporte público urbano de Barranquilla; si no, Esquema B. Desde la política v3 un reintegro va por el Esquema C (nunca por el A). El esquema solo cambia antes del primer hito.
      </p>
      {r.certificado_ruta ? (
        <div className="mb-3 flex items-center justify-between gap-3 rounded-lg border border-[#E2E8F0] px-3 py-2">
          <a href={`/api/candidatos/plan-padrino/certificado/${r.id}`} target="_blank" rel="noreferrer" className="inline-flex min-w-0 items-center gap-2 text-sm text-[#4F46E5] hover:underline">
            <FileText className="h-4 w-4 shrink-0" /> <span className="truncate">{r.certificado_nombre ?? "Certificado"}</span>
          </a>
          <span className="shrink-0 text-xs text-gray-500">
            {r.certificado_validado_at
              ? `${r.experiencia_certificada ? "Válido" : "No válido"} · ${r.certificado_validado_por_email ?? ""}`
              : "Por validar"}
          </span>
        </div>
      ) : (
        <p className="mb-3 text-sm text-gray-500">Sin certificado adjunto.</p>
      )}

      {editable && puedeSubir && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            const fd = new FormData(e.currentTarget);
            fd.set("id", r.id);
            onSubir(fd);
            e.currentTarget.reset();
          }}
          className="mb-3 flex flex-wrap items-center gap-2"
        >
          <input type="file" name="archivo" accept="application/pdf,image/jpeg,image/png" required className="text-xs" />
          <Button type="submit" variant="outline" size="sm" disabled={pendiente}>{r.certificado_ruta ? "Reemplazar" : "Adjuntar"}</Button>
        </form>
      )}

      {editable && puedeValidar && porValidar && (
        <div className="space-y-2 border-t border-[#F1F5F9] pt-3">
          <textarea value={obs} onChange={(e) => setObs(e.target.value)} rows={2} className={areaCls} placeholder="Observación (obligatoria si no es válido)" />
          <div className="flex gap-2">
            <Button size="sm" disabled={pendiente} onClick={() => onValidar(true, obs)} className="bg-emerald-600 text-white hover:bg-emerald-700">Válido · Esquema A</Button>
            <Button size="sm" variant="outline" disabled={pendiente || !obs.trim()} onClick={() => onValidar(false, obs)}>No válido · Esquema B</Button>
          </div>
        </div>
      )}
    </Tarjeta>
  );
}

function Decision({
  r, pendiente, onDecidir, onNoContratado,
}: {
  r: Datos["referido"];
  pendiente: boolean;
  onDecidir: (d: "elegible" | "no_elegible", obs: string, excepcion: boolean) => void;
  onNoContratado: (obs: string) => void;
}) {
  // Lo mismo que exige el servidor (validarDecision): no cuentan los que se
  // verifican al contratar, y un «no cumple» que no bloquea solo pide observación.
  const res = resumenDecision(r.validacion);
  const [obs, setObs] = useState("");
  const [excepcion, setExcepcion] = useState(false);
  const bloqueado = res.bloqueantes > 0 && !excepcion;
  const pideObs = res.bloqueantes > 0 || res.observar > 0;
  return (
    <Tarjeta titulo="Decisión de elegibilidad">
      <textarea
        value={obs}
        onChange={(e) => setObs(e.target.value)}
        rows={3}
        maxLength={2000}
        className={areaCls}
        placeholder={pideObs ? "Observación obligatoria: qué se confirmó de los puntos en naranja o por qué se aprueba como excepción" : "Observación (opcional al aprobar, obligatoria al rechazar)"}
      />
      {res.bloqueantes > 0 && (
        <label className="mt-2 flex items-start gap-2 text-sm text-gray-700">
          <input type="checkbox" checked={excepcion} onChange={(e) => setExcepcion(e.target.checked)} className="mt-0.5 h-4 w-4 accent-[#4F46E5]" />
          Aprobar como excepción documentada ({res.bloqueantes} requisito(s) no se cumplen)
        </label>
      )}
      <div className="mt-3 flex flex-wrap gap-2">
        <Button disabled={pendiente || bloqueado || (pideObs && !obs.trim())} onClick={() => onDecidir("elegible", obs, excepcion)} className="bg-[#4F46E5] text-white hover:bg-[#4338CA]">
          Aprobar elegibilidad
        </Button>
        <Button variant="outline" disabled={pendiente || !obs.trim()} onClick={() => onDecidir("no_elegible", obs, false)}>
          No elegible
        </Button>
        <Button variant="ghost" disabled={pendiente || !obs.trim()} onClick={() => onNoContratado(obs)} className="text-gray-600">
          Cerrar como no contratado
        </Button>
      </div>
      {!obs.trim() && (
        <p className="mt-2 text-xs text-gray-500">
          {pideObs ? "Escriba la observación para activar los botones." : "Puede aprobar sin observación. Para marcarlo no elegible o cerrarlo, escríbala primero."}
        </p>
      )}
    </Tarjeta>
  );
}

function CierreElegible({ pendiente, procesoCerrado, onCerrar }: { pendiente: boolean; procesoCerrado: boolean; onCerrar: (obs: string) => void }) {
  const [obs, setObs] = useState("");
  return (
    <Tarjeta titulo="Cerrar sin contratación">
      <p className="mb-2 text-xs text-gray-500">
        {procesoCerrado
          ? "El proceso de contratación se cerró sin contratar: cierre el referido sin bonificación."
          : "Si el referido no llegó a contratarse, ciérrelo sin bonificación."}
      </p>
      <textarea value={obs} onChange={(e) => setObs(e.target.value)} rows={2} className={areaCls} placeholder="Observación del cierre" />
      <div className="mt-2 flex justify-end">
        <Button size="sm" variant="outline" disabled={pendiente || !obs.trim()} onClick={() => onCerrar(obs)}>Cerrar como no contratado</Button>
      </div>
    </Tarjeta>
  );
}

function Anular({ pendiente, aprobados, onAnular }: { pendiente: boolean; aprobados: number; onAnular: (motivo: string, cancelarAprobados: boolean) => void }) {
  const [abierto, setAbierto] = useState(false);
  const [motivo, setMotivo] = useState("");
  const [confirmaAprobados, setConfirmaAprobados] = useState(false);
  if (!abierto) {
    return (
      <div className="text-right">
        <button onClick={() => setAbierto(true)} className="text-xs font-medium text-red-600 hover:underline">Anular registro…</button>
      </div>
    );
  }
  return (
    <Tarjeta titulo="Anular registro">
      <p className="mb-2 text-xs text-gray-500">El registro no se borra: queda anulado con su motivo y la cédula del referido se libera para un registro nuevo.</p>
      {aprobados > 0 && (
        <label className="mb-2 flex items-start gap-2 rounded-md border border-amber-300 bg-amber-50 p-2 text-xs text-amber-800">
          <input type="checkbox" checked={confirmaAprobados} onChange={(e) => setConfirmaAprobados(e.target.checked)} className="mt-0.5" />
          <span>
            Este referido tiene <strong>{aprobados} hito(s) aprobado(s)</strong>, posiblemente ya exportados a nómina. Al anular se cancelan y salen de la bandeja de pago: confírmelo con nómina antes de seguir.
          </span>
        </label>
      )}
      <textarea value={motivo} onChange={(e) => setMotivo(e.target.value)} rows={2} className={areaCls} placeholder="Motivo de la anulación" />
      <div className="mt-2 flex justify-end gap-2">
        <Button variant="outline" size="sm" onClick={() => setAbierto(false)}>Cancelar</Button>
        <Button size="sm" disabled={pendiente || !motivo.trim() || (aprobados > 0 && !confirmaAprobados)} onClick={() => onAnular(motivo, aprobados > 0)} className="bg-red-600 text-white hover:bg-red-700">Anular</Button>
      </div>
    </Tarjeta>
  );
}

/**
 * Hitos bloqueados al contratar (27-nov-2026): Gestión Humana los aprueba como
 * excepción documentada, con la observación obligatoria; queda en la bitácora.
 */
function HitosPorExcepcion({ pendiente, onAprobar }: { pendiente: boolean; onAprobar: (observacion: string) => void }) {
  const [excepcion, setExcepcion] = useState(false);
  const [obs, setObs] = useState("");
  return (
    <div className="space-y-2 rounded-md border border-red-200 bg-white p-2 text-gray-700">
      <label className="flex items-start gap-2 text-sm">
        <input type="checkbox" checked={excepcion} onChange={(e) => setExcepcion(e.target.checked)} className="mt-0.5 h-4 w-4 accent-[#4F46E5]" />
        Aprobar los hitos como excepción documentada
      </label>
      {excepcion && (
        <>
          <textarea
            value={obs}
            onChange={(e) => setObs(e.target.value)}
            rows={3}
            maxLength={2000}
            placeholder="Observación obligatoria: qué se revisó y por qué se aprueba aunque no se cumpla el requisito (por ejemplo, el padrino sí estaba en la hoja de vida desde el comienzo)."
            className="w-full rounded-md border border-gray-200 px-2 py-1.5 text-sm"
          />
          <Button disabled={pendiente || !obs.trim()} onClick={() => onAprobar(obs)} className="bg-[#4F46E5] text-white hover:bg-[#4338CA]">
            Aprobar y crear los hitos
          </Button>
        </>
      )}
    </div>
  );
}
