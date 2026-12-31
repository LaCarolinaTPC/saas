import { notFound } from "next/navigation";
import {
  Phone, Mail, MapPin, HeartPulse, Briefcase, User, History,
} from "lucide-react";
import { createAdminClient } from "@/lib/supabase/admin";
import { formatDateBogota } from "@/lib/utils";
import { PageHeader } from "@/components/layout/page-header";
import { getCurrentPermissions, puedeEditarEn } from "@/lib/permissions";
import { getRetirosDe, getVinculacionesAnteriores } from "@/lib/conductores/retiro-data";
import { causaLabel, retiroVigente } from "@/lib/conductores/retiro";
import { FichaRetiro } from "../causa-retiro";
import { PestanasFicha } from "./pestanas-ficha";
import { tieneAccesoDisciplinarios } from "@/lib/disciplinarios/data";
import { ResumenDisciplinarioConductor } from "@/components/disciplinarios/resumen-conductor";
import { Practicas } from "@/components/ruta/practicas";
import { hayPracticasDeConductor } from "@/lib/ruta/practicas-servidor";
import { ResumenModulosConductor } from "@/components/conductores/resumen-modulos";
import { SeccionSimitConductor } from "@/components/conductores/seccion-simit";
import { esPersona } from "@/lib/biometrico/plantilla";
import { antiguedad, edad, estadoVencimiento, type EstadoVencimiento } from "@/lib/conductores/ficha-reglas";
import { colores } from "@/lib/tema-color";

export const dynamic = "force-dynamic";
// «Consultar SIMIT» espera a Croma hasta ~45 s (2-dic-2026).
export const maxDuration = 120;

interface ConductorFicha {
  id: string;
  cedula: string;
  nombre: string;
  codigo: string | null;
  correo: string | null;
  direccion: string | null;
  celular: string | null;
  telefono: string | null;
  tipo_conductor: string | null;
  licencia: string | null;
  venc_licencia: string | null;
  venc_contrato: string | null;
  fecha_ingreso: string | null;
  fecha_retiro: string | null;
  experiencia: string | null;
  fecha_nacimiento: string | null;
  observacion: string | null;
  eps: string | null;
  arl: string | null;
  pension: string | null;
  compensacion: string | null;
  tipo_sangre: string | null;
  nivel_educativo: string | null;
  num_hijos: number | null;
  estado_civil: string | null;
  reubicado: string | null;
  estado: string | null;
}

function getInitials(name: string): string {
  return name
    .split(" ")
    .filter(Boolean)
    .map((n) => n[0])
    .slice(0, 2)
    .join("")
    .toUpperCase();
}

function estadoStyle(estado: string | null): { bg: string; color: string } {
  const e = (estado ?? "").toUpperCase();
  if (e === "ACTIVO") return { bg: "#DCFCE7", color: "#166534" };
  if (e === "RETIRADO") return { bg: "#FEE2E2", color: "#EF4444" };
  return { bg: "#F1F5F9", color: "#64748B" };
}

/** Fecha con el aviso de vencido / por vencer al lado. */
function ConVencimiento({ fecha, estado }: { fecha: string; estado: EstadoVencimiento }) {
  if (!estado || estado.clave === "vigente") return <>{fecha}</>;
  const vencido = estado.clave === "vencido";
  return (
    <span className="inline-flex flex-wrap items-center gap-1.5">
      {fecha}
      <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${vencido ? "bg-[#FEE2E2] text-[#991B1B]" : "bg-[#FEF3C7] text-[#92400E]"}`}>{estado.texto}</span>
    </span>
  );
}

function Field({ label, value, ancho }: { label: string; value: React.ReactNode; ancho?: boolean }) {
  return (
    <div className={`min-w-0 ${ancho ? "col-span-full" : ""}`}>
      <p className="text-xs font-medium uppercase tracking-wide text-gray-400">{label}</p>
      <p className="mt-0.5 break-words text-sm text-gray-800">{value ?? "—"}</p>
    </div>
  );
}

/** Dato clave del encabezado: lo que más se consulta, sin bajar por la ficha. */
function Clave({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="min-w-0 px-4 py-3">
      <p className="text-xs font-medium uppercase tracking-wide text-gray-400">{label}</p>
      <div className="mt-0.5 text-sm font-medium text-gray-900">{children}</div>
    </div>
  );
}

function Section({
  icon: Icon, title, children,
}: {
  icon: React.ComponentType<{ className?: string }>;
  title: string;
  children: React.ReactNode;
}) {
  return (
    <section className="rounded-xl border border-[#E2E8F0] bg-white p-5">
      <div className="mb-4 flex items-center gap-2">
        <Icon className="h-5 w-5 text-[#4F46E5]" />
        <h2 className="text-base font-semibold text-gray-900">{title}</h2>
      </div>
      <div className="grid grid-cols-2 gap-x-5 gap-y-4 md:grid-cols-3">
        {children}
      </div>
    </section>
  );
}

export default async function ConductorFichaPage({
  params,
}: {
  params: Promise<{ cedula: string }>;
}) {
  const { cedula } = await params;
  const supabase = createAdminClient();

  const { data: c } = await supabase
    .from("conductores")
    .select("*")
    .eq("cedula", cedula)
    .maybeSingle<ConductorFicha>();

  if (!c) notFound();

  const retirado = (c.estado ?? "").toUpperCase() === "RETIRADO";
  const [perms, retiros, anteriores, verDisciplinarios, hayPracticas] = await Promise.all([
    getCurrentPermissions(),
    getRetirosDe(c.cedula),
    getVinculacionesAnteriores(c.cedula, c.fecha_retiro),
    tieneAccesoDisciplinarios().catch(() => false),
    hayPracticasDeConductor(c.cedula).catch(() => false),
  ]);
  const st = estadoStyle(c.estado);
  const fmt = (d: string | null) => (d ? formatDateBogota(d) : "—");
  const hoy = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Bogota" }).format(new Date());
  const anios = edad(c.fecha_nacimiento, hoy);
  const tiempo = retirado ? null : antiguedad(c.fecha_ingreso, hoy);
  // Los avisos de vencimiento solo importan mientras está activo.
  const vLicencia = retirado ? null : estadoVencimiento(c.venc_licencia, hoy);
  const vContrato = retirado ? null : estadoVencimiento(c.venc_contrato, hoy);

  return (
    <div className="min-h-screen shrink-0 bg-[#F8FAFC]">
      <PageHeader volver={{ href: "/conductores", label: "Conductores" }} />

      <div className="mx-auto max-w-[1600px] space-y-5 px-6 py-6">
        {/* Encabezado */}
        <div className="rounded-xl border border-[#E2E8F0] bg-white">
        <div className="flex flex-wrap items-center gap-4 p-5">
          <div className="flex h-14 w-14 shrink-0 items-center justify-center rounded-full bg-[#4F46E5]/10 text-lg font-semibold text-[#4F46E5]">
            {getInitials(c.nombre)}
          </div>
          <div className="min-w-0 flex-1">
            <h1 className="truncate text-xl font-semibold text-gray-900">{c.nombre}</h1>
            <p className="text-sm text-gray-500">
              C.C. {c.cedula}
              {c.codigo ? ` · Cód. ${c.codigo}` : ""}
              {c.tipo_conductor ? ` · ${c.tipo_conductor}` : ""}
              {anios != null ? ` · ${anios} años` : ""}
              {tiempo ? ` · ${tiempo} en la empresa` : ""}
            </p>
          </div>
          <span
            className="inline-flex items-center rounded-full px-3 py-1 text-xs font-medium"
            style={colores({ backgroundColor: st.bg, color: st.color })}
          >
            {c.estado ?? "—"}
          </span>
        </div>
          <div className="grid grid-cols-2 divide-x divide-y divide-[#E2E8F0] border-t border-[#E2E8F0] md:grid-cols-3 xl:grid-cols-6 xl:divide-y-0">
            <Clave label="Celular">{c.celular ?? "—"}</Clave>
            <Clave label="Fecha de ingreso">{fmt(c.fecha_ingreso)}</Clave>
            {retirado ? <Clave label="Fecha de retiro">{fmt(c.fecha_retiro)}</Clave> : <Clave label="Antigüedad">{tiempo ?? "—"}</Clave>}
            <Clave label="Vencimiento contrato">{c.venc_contrato ? <ConVencimiento fecha={fmt(c.venc_contrato)} estado={vContrato && { ...vContrato, texto: vContrato.texto.replace("Vencida", "Vencido") }} /> : "—"}</Clave>
            <Clave label="Vencimiento licencia">{c.venc_licencia ? <ConVencimiento fecha={fmt(c.venc_licencia)} estado={vLicencia} /> : "—"}</Clave>
            <Clave label="Vinculaciones anteriores">{anteriores.length ? `${anteriores.length} · último retiro ${fmt(anteriores[0].fechaRetiro)}` : "Ninguna registrada"}</Clave>
          </div>
        </div>

        <PestanasFicha
          pestanas={[
            {
              id: "resumen",
              texto: "Resumen",
              contenido: (
                // Tarjetas de alto distinto: en columnas que se llenan de arriba abajo no quedan huecos entre ellas.
                <div className="columns-1 gap-5 lg:columns-2 2xl:columns-3 [&_section]:mb-5 [&_section]:break-inside-avoid">
                  {/* Lo que saben los demás módulos (cada tarjeta, solo con su permiso). */}
                  <ResumenModulosConductor cedula={c.cedula} hoy={hoy} className="contents" />
        <Section icon={Phone} title="Contacto">
          <Field label="Teléfono" value={c.telefono} />
          <Field
            ancho
            label="Correo"
            value={
              c.correo ? (
                <span className="inline-flex min-w-0 items-center gap-1 break-all">
                  <Mail className="h-3.5 w-3.5 shrink-0 text-gray-400" /> {c.correo}
                </span>
              ) : null
            }
          />
          <Field
            ancho
            label="Dirección"
            value={
              c.direccion ? (
                <span className="inline-flex items-center gap-1">
                  <MapPin className="h-3.5 w-3.5 shrink-0 text-gray-400" /> {c.direccion}
                </span>
              ) : null
            }
          />
        </Section>
        <Section icon={Briefcase} title="Información laboral">
          <Field label="Cargo" value={c.tipo_conductor} />
          <Field label="Fecha de retiro" value={fmt(c.fecha_retiro)} />
          <Field label="Experiencia" value={c.experiencia} />
          <Field label="Reubicado" value={c.reubicado} />
          <Field label="Licencia" value={c.licencia} />
        </Section>
        {c.observacion && (
          <section className="rounded-xl border border-[#E2E8F0] bg-white p-5">
            <h2 className="mb-2 text-base font-semibold text-gray-900">Observaciones</h2>
            <p className="whitespace-pre-wrap text-sm text-gray-700">{c.observacion}</p>
          </section>
        )}
                </div>
              ),
            },
            {
              id: "vinculacion",
              texto: "Vinculación y retiros",
              cuenta: anteriores.length,
              contenido: (
                <>
                  <Section icon={Briefcase} title="Vinculación de hoy">
                    <Field label="Fecha de ingreso" value={fmt(c.fecha_ingreso)} />
                    <Field label="Antigüedad" value={tiempo ?? "—"} />
                    <Field label="Fecha de retiro" value={fmt(c.fecha_retiro)} />
                    <Field label="Cargo" value={c.tipo_conductor} />
                    <Field label="Vencimiento contrato" value={c.venc_contrato ? <ConVencimiento fecha={fmt(c.venc_contrato)} estado={vContrato && { ...vContrato, texto: vContrato.texto.replace("Vencida", "Vencido") }} /> : "—"} />
                  </Section>
        {(retirado || retiros.registros.length > 0) && (
          <FichaRetiro
            conductor={{ cedula: c.cedula, nombre: c.nombre, fechaRetiro: c.fecha_retiro }}
            actual={retiroVigente(retiros.registros, c.fecha_retiro)}
            puedeEditar={retirado && (puedeEditarEn(perms, "conductores"))}
            disponible={retiros.disponible}
          />
        )}
                  {anteriores.length > 0 ? (
          <section className="rounded-xl border border-[#E2E8F0] bg-white p-6">
            <div className="mb-1 flex items-center gap-2">
              <History className="h-5 w-5 text-[#4F46E5]" />
              <h2 className="text-base font-semibold text-gray-900">Vinculaciones anteriores</h2>
            </div>
            <p className="mb-4 text-sm text-gray-500">
              Veces que ya trabajó en la empresa y se retiró. GEMA solo muestra la vinculación de hoy; Gestivo guarda las anteriores.
            </p>
            <ul className="divide-y divide-[#E2E8F0] text-sm">
              {anteriores.map((v) => {
                const causa = retiros.registros.find((r) => r.fechaRetiro === v.fechaRetiro);
                return (
                  <li key={v.fechaRetiro} className="flex flex-wrap items-baseline gap-x-3 gap-y-1 py-2.5">
                    <span className="font-medium text-gray-900">
                      {v.fechaIngreso ? `Del ${fmt(v.fechaIngreso)} al ${fmt(v.fechaRetiro)}` : `Se retiró el ${fmt(v.fechaRetiro)}`}
                    </span>
                    {v.tipoConductor && <span className="text-gray-500">{v.tipoConductor}</span>}
                    <span className="text-gray-500">Causa: {causa ? causaLabel(causa.causa) : "sin registrar"}</span>
                    {v.origen === "estimado" && (
                      <span className="rounded-full bg-[#FEF3C7] px-2 py-0.5 text-xs font-medium text-[#92400E]">
                        Fecha aproximada: último día con cierre diario
                      </span>
                    )}
                  </li>
                );
              })}
            </ul>
          </section>
                  ) : (
                    <section className="rounded-xl border border-[#E2E8F0] bg-white p-5">
                      <div className="mb-1 flex items-center gap-2">
                        <History className="h-5 w-5 text-[#4F46E5]" />
                        <h2 className="text-base font-semibold text-gray-900">Vinculaciones anteriores</h2>
                      </div>
                      <p className="text-sm text-gray-500">
                        No hay retiros anteriores guardados para este conductor. Gestivo los conserva desde diciembre de 2026 y recuperó los que pudo de antes; si trabajó aquí hace años, puede no aparecer.
                      </p>
                    </section>
                  )}
                </>
              ),
            },
            {
              id: "datos",
              texto: "Datos personales",
              contenido: (
                <div className="grid items-start gap-5 xl:grid-cols-2">
        <Section icon={User} title="Datos personales">
          <Field label="Fecha de nacimiento" value={c.fecha_nacimiento ? `${fmt(c.fecha_nacimiento)}${anios != null ? ` (${anios} años)` : ""}` : "—"} />
          <Field label="Estado civil" value={c.estado_civil} />
          <Field label="Hijos" value={c.num_hijos ?? "—"} />
          <Field label="Tipo de sangre" value={c.tipo_sangre} />
          <Field label="Nivel educativo" value={c.nivel_educativo} />
        </Section>
        <Section icon={HeartPulse} title="Seguridad social">
          <Field label="EPS" value={c.eps} />
          <Field label="ARL" value={c.arl} />
          <Field label="Pensión" value={c.pension} />
          <Field label="Caja de compensación" value={c.compensacion} />
        </Section>
                </div>
              ),
            },
            // Las fichas comodín de GEMA (99999999, 999999991) no son personas: sin SIMIT.
            ...(esPersona(c.cedula)
              ? [{ id: "simit", texto: "SIMIT", contenido: <SeccionSimitConductor cedula={c.cedula} puedeConsultar={puedeEditarEn(perms, "conductores")} /> }]
              : []),
            // Lo que practicó con la tableta (Gestivo Ruta): solo si hay algo.
            ...(hayPracticas
              ? [{ id: "practicas", texto: "Prácticas de ruta", contenido: <section className="rounded-xl border border-[#E2E8F0] bg-white p-5"><Practicas de={{ cedula: c.cedula }} vacio="No hay prácticas." /></section> }]
              : []),
            // Llamados de atención y descargos: solo con el módulo `disciplinarios`.
            ...(verDisciplinarios
              ? [{ id: "disciplinarios", texto: "Disciplinarios", contenido: <ResumenDisciplinarioConductor cedula={c.cedula} /> }]
              : []),
          ]}
        />
      </div>
    </div>
  );
}
