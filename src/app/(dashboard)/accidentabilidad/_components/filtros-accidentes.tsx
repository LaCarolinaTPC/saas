"use client";

/**
 * Barra de filtros de segmentación de accidentes. Escribe el estado en la URL
 * (searchParams) para que Consultar y Análisis compartan la misma selección y
 * sea enlazable/recargable. El servidor lee los params con `filtrosDesdeParams`.
 */

import { useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useRef, useState, useTransition } from "react";
import { Loader2, X } from "lucide-react";

type Opcion = { value: string; label: string };

const CLASE_OPC: Opcion[] = [
  { value: "simple", label: "Simple" },
  { value: "lesionado", label: "Con lesionado" },
  { value: "muerto", label: "Con muerto" },
];
const RESP_OPC: Opcion[] = [
  { value: "directo", label: "Conductor" },
  { value: "compartido", label: "Compartida" },
  { value: "tercero", label: "Tercero" },
  { value: "en_estudio", label: "En estudio" },
];
const FACTOR_OPC: Opcion[] = [
  { value: "exceso_velocidad", label: "Exceso de velocidad" },
  { value: "no_guardar_distancia", label: "No guardar distancia" },
  { value: "fatiga_comprobada", label: "Fatiga comprobada" },
  { value: "uso_celular", label: "Uso de celular" },
];
const TENENCIA_OPC: Opcion[] = [
  { value: "empresa", label: "Empresa" },
  { value: "afiliado", label: "Afiliado" },
];
const CASO_OPC: Opcion[] = [
  { value: "abierto", label: "Abierto" },
  { value: "cerrado", label: "Cerrado" },
];
const IPAT_OPC: Opcion[] = [
  { value: "si", label: "Con IPAT" },
  { value: "no", label: "Sin IPAT" },
];

/** Claves de filtro que maneja esta barra (sin contar la paginación/tab). */
const CLAVES = ["desde", "hasta", "clase", "resp", "factor", "ruta", "tenencia", "caso", "aseg", "ipat", "q"] as const;

export default function FiltrosAccidentes({
  basePath,
  rutas,
  aseguradoras,
}: {
  basePath: string;
  rutas: string[];
  aseguradoras: Opcion[];
}) {
  const router = useRouter();
  const params = useSearchParams();

  const [cargando, startTransition] = useTransition();

  // Lo elegido vive en estado local y no solo en la URL: la URL cambia cuando el
  // servidor termina de consultar, y mientras tanto los campos volvían al valor
  // anterior y un segundo filtro se armaba sobre la URL vieja, borrando el
  // primero (parecía que la barra no aceptaba cambios).
  const desdeUrl = useCallback(
    () => Object.fromEntries(CLAVES.map((k) => [k, params.get(k) ?? ""])) as Record<string, string>,
    [params]
  );
  const [valores, setValores] = useState<Record<string, string>>(desdeUrl);
  const valoresRef = useRef(valores);
  const [texto, setTexto] = useState(() => params.get("q") ?? "");

  // Al terminar la navegación (o con atrás/adelante) se toma lo que diga la URL.
  const paramsKey = params.toString();
  useEffect(() => {
    if (cargando) return;
    const v = desdeUrl();
    valoresRef.current = v;
    setValores(v);
    setTexto(v.q);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [paramsKey, cargando]);

  const push = useCallback(
    (cambios: Record<string, string | undefined>) => {
      const v = { ...valoresRef.current };
      for (const [k, val] of Object.entries(cambios)) v[k] = val ?? "";
      valoresRef.current = v;
      setValores(v);
      // Conserva lo que no es de esta barra (estado, origen).
      const next = new URLSearchParams(params.toString());
      for (const k of CLAVES) {
        if (v[k]) next.set(k, v[k]);
        else next.delete(k);
      }
      const qs = next.toString();
      startTransition(() => router.push(qs ? `${basePath}?${qs}` : basePath));
    },
    [params, router, basePath]
  );

  const g = (k: string) => valores[k] ?? "";
  const activos = CLAVES.filter((k) => g(k) !== "").length;
  const buscar = () => {
    const q = texto.trim();
    if (q !== g("q")) push({ q });
  };

  return (
    <div className="mb-4 rounded-xl border border-[#E2E8F0] bg-white p-4">
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
        <Campo label="Desde">
          <input type="date" value={g("desde")} onChange={(e) => push({ desde: e.target.value })} className={inp} />
        </Campo>
        <Campo label="Hasta">
          <input type="date" value={g("hasta")} onChange={(e) => push({ hasta: e.target.value })} className={inp} />
        </Campo>
        <Select label="Gravedad" value={g("clase")} opc={CLASE_OPC} onChange={(v) => push({ clase: v })} />
        <Select label="Responsabilidad" value={g("resp")} opc={RESP_OPC} onChange={(v) => push({ resp: v })} />
        <Select label="Factor" value={g("factor")} opc={FACTOR_OPC} onChange={(v) => push({ factor: v })} />
        <Select
          label="Ruta"
          value={g("ruta")}
          opc={rutas.map((r) => ({ value: r, label: r }))}
          onChange={(v) => push({ ruta: v })}
        />
        <Select label="Tenencia" value={g("tenencia")} opc={TENENCIA_OPC} onChange={(v) => push({ tenencia: v })} />
        <Select label="Caso" value={g("caso")} opc={CASO_OPC} onChange={(v) => push({ caso: v })} />
        <Select label="Aseguradora" value={g("aseg")} opc={aseguradoras} onChange={(v) => push({ aseg: v })} />
        <Select label="IPAT" value={g("ipat")} opc={IPAT_OPC} onChange={(v) => push({ ipat: v })} />
        <Campo label="Buscar (conductor / placa / código)">
          <input
            type="search"
            value={texto}
            onChange={(e) => setTexto(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") buscar();
            }}
            onBlur={buscar}
            placeholder="Cédula, nombre, placa…"
            className={inp}
          />
        </Campo>
      </div>

      {(activos > 0 || cargando) && (
        <div className="mt-3 flex items-center justify-between">
          <p className="inline-flex items-center gap-1.5 text-xs text-gray-500" aria-live="polite">
            {activos > 0 && `${activos} filtro(s) activo(s)`}
            {cargando && (
              <span className="inline-flex items-center gap-1 text-[#4F46E5]">
                <Loader2 className="h-3.5 w-3.5 animate-spin" /> Actualizando…
              </span>
            )}
          </p>
          {activos > 0 && <button
            type="button"
            onClick={() => {
              setTexto("");
              push(Object.fromEntries(CLAVES.map((k) => [k, undefined])));
            }}
            className="inline-flex items-center gap-1 rounded-lg border border-[#E2E8F0] px-3 py-1.5 text-xs font-medium text-gray-600 hover:bg-[#F8FAFC]"
          >
            <X className="h-3.5 w-3.5" /> Limpiar filtros
          </button>}
        </div>
      )}
    </div>
  );
}

const inp = "w-full rounded-lg border border-[#E2E8F0] px-2.5 py-1.5 text-sm text-gray-800 focus:border-[#4F46E5] focus:outline-none";

function Campo({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1 block text-xs font-medium text-gray-500">{label}</span>
      {children}
    </label>
  );
}

function Select({
  label,
  value,
  opc,
  onChange,
}: {
  label: string;
  value: string;
  opc: Opcion[];
  onChange: (v: string) => void;
}) {
  return (
    <Campo label={label}>
      <select value={value} onChange={(e) => onChange(e.target.value)} className={inp}>
        <option value="">Todas</option>
        {opc.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    </Campo>
  );
}
