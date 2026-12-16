"use client";

import { useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Loader2, Play, Square } from "lucide-react";
import { confirmar } from "@/components/ui/confirmar";
import { copiarPaso } from "@/lib/copia-dev/actions";
import { MAX_DIAS, problemaDelRango, type Cursor, type Rango, type TipoCopia } from "@/lib/copia-dev/plan";
import type { Copiables, TablaCopiable } from "@/lib/copia-dev/servidor";

const co = (n: number) => n.toLocaleString("es-CO");

function peso(bytes: number): string {
  if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toLocaleString("es-CO", { maximumFractionDigits: 1 })} GB`;
  if (bytes >= 1024 ** 2) return `${co(Math.round(bytes / 1024 ** 2))} MB`;
  return `${co(Math.round(bytes / 1024))} KB`;
}

const cuando = (t: string) =>
  new Date(t).toLocaleString("es-CO", { timeZone: "America/Bogota", dateStyle: "short", timeStyle: "short" });

interface Marcha {
  estado: "en fila" | "copiando" | "lista" | "error" | "detenida";
  filas: number;
  rechazadas: number;
  avance: number | null;
  detalle: string | null;
  /** Por dónde iba, para seguir sin volver a empezar. */
  cursor: Cursor | null;
}

const CLASE: Record<string, string> = {
  lista: "bg-emerald-50 text-emerald-700",
  copiando: "bg-blue-50 text-blue-700",
  "en fila": "bg-gray-100 text-gray-600",
  error: "bg-red-50 text-red-700",
  detenida: "bg-amber-50 text-amber-700",
  "a medias": "bg-amber-50 text-amber-700",
  nunca: "bg-gray-100 text-gray-500",
};

const GRUPOS: { tipo: TipoCopia; titulo: string; texto: string }[] = [
  {
    tipo: "rango",
    titulo: "Operación: solo el rango de fechas",
    texto: "GEMA, GPS, biométrico, MGX y registros. En desarrollo se borra lo que tengan y queda solo el rango.",
  },
  { tipo: "completa", titulo: "El resto: completas", texto: "Pesan poco, así que pasan con todo su historial." },
];

/**
 * Copia de producción a desarrollo, tabla por tabla. Cada paso dura hasta un
 * minuto y esta pantalla pide el siguiente; detener o cerrar la pestaña no
 * daña lo copiado, pero la tabla que iba a medias queda incompleta.
 */
export function CopiaCliente({
  tablas,
  protegidas,
  soloDesarrollo,
  faltan,
  bytes,
  rangoInicial,
  hoy,
  correoSaleATodos,
}: {
  tablas: TablaCopiable[];
  protegidas: string[];
  soloDesarrollo: string[];
  faltan: Copiables["faltan"];
  bytes: number;
  rangoInicial: Rango;
  hoy: string;
  correoSaleATodos: boolean;
}) {
  const router = useRouter();
  const [rango, setRango] = useState(rangoInicial);
  const [reemplazar, setReemplazar] = useState(false);
  const [elegidas, setElegidas] = useState<Set<string>>(() => new Set(tablas.filter((t) => !t.revisar).map((t) => t.tabla)));
  const [marcha, setMarcha] = useState<Record<string, Marcha>>({});
  const [corriendo, setCorriendo] = useState(false);
  const [deteniendo, setDeteniendo] = useState(false);
  const [buscar, setBuscar] = useState("");
  const [cierre, setCierre] = useState<string | null>(null);
  const detener = useRef(false);

  const problema = problemaDelRango(rango);
  const lista = tablas.filter((t) => elegidas.has(t.tabla));
  const sinClasificar = tablas.filter((t) => t.revisar);
  const porRango = lista.filter((t) => t.tipo === "rango").length;
  const visibles = useMemo(() => {
    const b = buscar.trim().toLowerCase();
    return b ? tablas.filter((t) => t.tabla.includes(b)) : tablas;
  }, [tablas, buscar]);

  const anotar = (tabla: string, m: Marcha) => setMarcha((x) => ({ ...x, [tabla]: m }));

  function marcar(nombres: string[], si: boolean) {
    setElegidas((s) => {
      const n = new Set(s);
      for (const t of nombres) if (si) n.add(t); else n.delete(t);
      return n;
    });
  }

  async function copiar(cola: TablaCopiable[], seguir: boolean) {
    const vacias = cola.filter((t) => t.tipo === "rango").length;
    if (!seguir) {
      const si = await confirmar(
        `Se van a copiar ${cola.length} tablas de producción a esta base de desarrollo. ` +
          (vacias ? `De ${vacias} tablas de operación se borra lo que hay aquí y queda solo del ${rango.desde} al ${rango.hasta}. ` : "") +
          (reemplazar
            ? "En las demás también se borra lo que solo existe en desarrollo, para que queden iguales a producción."
            : "En las demás se actualiza lo que cambió y se conserva lo que solo existe en desarrollo.") +
          " Producción no se modifica.",
        { titulo: "Actualizar la base de desarrollo", aceptar: "Copiar", peligro: true }
      );
      if (!si) return;
    }
    detener.current = false;
    setDeteniendo(false);
    setCierre(null);
    setCorriendo(true);
    const previas = marcha;
    const inicio = (t: string): Marcha => ({ estado: "en fila", filas: 0, rechazadas: 0, avance: null, detalle: null, cursor: seguir ? previas[t]?.cursor ?? null : null });
    setMarcha((x) => ({ ...(seguir ? x : {}), ...Object.fromEntries(cola.map((t) => [t.tabla, inicio(t.tabla)])) }));

    let listas = 0;
    let errores = 0;
    for (const { tabla } of cola) {
      let cursor = inicio(tabla).cursor;
      let m: Marcha = { ...inicio(tabla), estado: "copiando", filas: cursor?.filas ?? 0, rechazadas: cursor?.rechazadas ?? 0 };
      while (true) {
        if (detener.current) {
          anotar(tabla, { ...m, estado: cursor ? "detenida" : "en fila" });
          break;
        }
        anotar(tabla, m);
        let r;
        try {
          r = await copiarPaso({ tabla, rango, reemplazar, cursor });
        } catch (e) {
          r = { ok: false as const, error: e instanceof Error ? e.message : String(e) };
        }
        if (!r.ok) {
          errores++;
          anotar(tabla, { ...m, estado: "error", detalle: r.error });
          break;
        }
        cursor = r.cursor;
        m = { estado: r.terminada ? "lista" : "copiando", filas: cursor.filas, rechazadas: cursor.rechazadas, avance: r.avance, detalle: cursor.motivo, cursor: r.terminada ? null : cursor };
        if (r.terminada) {
          listas++;
          anotar(tabla, m);
          break;
        }
      }
      if (detener.current) break;
    }
    setCierre(
      detener.current
        ? `Detenida: ${listas} de ${cola.length} tablas listas.`
        : `${listas} de ${cola.length} tablas listas${errores ? ` y ${errores} con error` : ""}.`
    );
    setCorriendo(false);
    router.refresh();
  }

  const pendientes = tablas.filter((t) => marcha[t.tabla] && marcha[t.tabla].estado !== "lista");
  const total = Object.keys(marcha).length;
  const hechas = Object.values(marcha).filter((m) => m.estado === "lista").length;
  const filas = Object.values(marcha).reduce((s, m) => s + m.filas, 0);

  return (
    <div className="space-y-6">
      <section className="rounded-xl border border-[#E2E8F0] bg-white p-6">
        <p className="text-sm text-gray-600">
          Trae los datos de producción a esta base de desarrollo, tabla por tabla. Producción solo se lee. La base de
          desarrollo pesa hoy <strong>{peso(bytes)}</strong>.
        </p>

        <div className="mt-4 flex flex-wrap items-end gap-4">
          {(["desde", "hasta"] as const).map((k) => (
            <label key={k} className="text-xs font-medium text-gray-600">
              {k === "desde" ? "Operación desde" : "Hasta"}
              <input
                type="date"
                value={rango[k]}
                max={hoy}
                disabled={corriendo}
                onChange={(e) => setRango((r) => ({ ...r, [k]: e.target.value }))}
                className="mt-1 block rounded-lg border border-[#E2E8F0] px-3 py-2 text-sm font-normal outline-none focus:border-[#4F46E5]"
              />
            </label>
          ))}
          {corriendo ? (
            <button
              onClick={() => {
                detener.current = true;
                setDeteniendo(true);
              }}
              disabled={deteniendo}
              className="inline-flex items-center gap-2 rounded-lg border border-[#E2E8F0] px-4 py-2 text-sm font-medium text-gray-700 disabled:opacity-50"
            >
              <Square className="h-4 w-4" /> Detener
            </button>
          ) : (
            <>
              <button
                onClick={() => copiar(lista, false)}
                disabled={!lista.length || !!problema}
                className="inline-flex items-center gap-2 rounded-lg bg-[#4F46E5] px-4 py-2 text-sm font-medium text-white disabled:opacity-40"
              >
                <Play className="h-4 w-4" /> Copiar {lista.length} {lista.length === 1 ? "tabla" : "tablas"}
              </button>
              {pendientes.length > 0 && (
                <button
                  onClick={() => copiar(pendientes, true)}
                  disabled={!!problema}
                  className="rounded-lg border border-[#E2E8F0] px-4 py-2 text-sm font-medium text-gray-700 disabled:opacity-40"
                >
                  Seguir con las {pendientes.length} que faltan
                </button>
              )}
            </>
          )}
        </div>
        {problema ? (
          <p className="mt-2 text-sm text-red-600">{problema}</p>
        ) : (
          <p className="mt-2 text-xs text-gray-500">
            El rango se aplica a las {porRango} tablas de operación escogidas. Máximo {MAX_DIAS} días.
          </p>
        )}

        <label className="mt-4 flex items-start gap-2 text-sm text-gray-700">
          <input
            type="checkbox"
            checked={reemplazar}
            disabled={corriendo}
            onChange={(e) => setReemplazar(e.target.checked)}
            className="mt-0.5"
          />
          <span>
            Dejar las tablas completas iguales a producción
            <span className="block text-xs text-gray-500">
              Borra lo que el equipo haya creado solo en desarrollo. Sin marcar, esos datos se conservan.
            </span>
          </span>
        </label>

        {correoSaleATodos && (
          <p className="mt-4 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">
            En este computador el correo de desarrollo sale a todos (CORREO_ENVIAR_TODO_DESARROLLO). Los datos copiados traen
            correos de personas reales: póngalo en «no» en el .env.local y reinicie antes de probar con ellos.
          </p>
        )}

        {(corriendo || cierre) && (
          <div className="mt-4 rounded-lg border border-blue-200 bg-blue-50 p-3 text-sm text-blue-800">
            <div className="flex items-center gap-2">
              {corriendo && <Loader2 className="h-4 w-4 animate-spin" />}
              {corriendo ? `${hechas} de ${total} tablas` : cierre} · {co(filas)} filas copiadas
              {corriendo && deteniendo && " · se detiene al terminar este paso (hasta un minuto)"}
            </div>
            {corriendo && (
              <>
                <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-blue-100">
                  <div className="h-full bg-blue-500 transition-all" style={{ width: `${Math.round((hechas / Math.max(1, total)) * 100)}%` }} />
                </div>
                <p className="mt-2 text-xs">Deje esta pestaña abierta hasta que termine.</p>
              </>
            )}
          </div>
        )}
      </section>

      {(faltan.tablas.length > 0 || faltan.columnas.length > 0) && (
        <section className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
          <h2 className="font-semibold">A desarrollo le falta algo que producción ya tiene</h2>
          <p className="mt-1">
            Esos datos no se copian. Casi siempre es una migración sin aplicar: córrala en el Studio de desarrollo y recargue
            esta página.
          </p>
          <ul className="mt-2 list-disc space-y-1 break-words pl-4 text-xs">
            {faltan.tablas.length > 0 && <li>Tablas o vistas: {faltan.tablas.join(", ")}</li>}
            {faltan.columnas.map((c) => (
              <li key={c.tabla}>
                Columnas de {c.tabla}: {c.columnas.join(", ")}
              </li>
            ))}
          </ul>
        </section>
      )}

      {sinClasificar.length > 0 && (
        <section className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
          <h2 className="font-semibold">
            {sinClasificar.length === 1 ? "Hay 1 tabla nueva" : `Hay ${sinClasificar.length} tablas nuevas`} sin clasificar
          </h2>
          <p className="mt-1">
            No van escogidas. Revíselas antes de copiarlas; para dejarlas fijas, pida que se agreguen en{" "}
            <code className="text-xs">src/lib/copia-dev/plan.ts</code>.
          </p>
          <ul className="mt-2 list-disc space-y-1 break-words pl-4 text-xs">
            {sinClasificar.map((t) => (
              <li key={t.tabla}>
                <strong>{t.tabla}</strong>: {t.revisar!.motivo}
              </li>
            ))}
          </ul>
        </section>
      )}

      <input
        value={buscar}
        onChange={(e) => setBuscar(e.target.value)}
        placeholder="Buscar una tabla"
        aria-label="Buscar una tabla"
        className="w-full rounded-lg border border-[#E2E8F0] bg-white px-3 py-2 text-sm outline-none focus:border-[#4F46E5]"
      />

      {GRUPOS.map((g) => {
        const suyas = visibles.filter((t) => t.tipo === g.tipo);
        if (!suyas.length) return null;
        // «Escoger todas» no incluye las que falta clasificar: esas se marcan una por una.
        const normales = suyas.filter((t) => !t.revisar);
        const todas = normales.every((t) => elegidas.has(t.tabla));
        return (
          <section key={g.tipo} className="rounded-xl border border-[#E2E8F0] bg-white">
            <div className="flex items-start justify-between gap-4 p-4">
              <div>
                <h2 className="text-sm font-semibold text-gray-900">
                  {g.titulo} ({suyas.length})
                </h2>
                <p className="mt-0.5 text-xs text-gray-500">{g.texto}</p>
              </div>
              <button
                disabled={corriendo}
                onClick={() => marcar((todas ? suyas : normales).map((t) => t.tabla), !todas)}
                className="shrink-0 text-xs font-medium text-[#4F46E5] disabled:opacity-40"
              >
                {todas ? "Quitar todas" : "Escoger todas"}
              </button>
            </div>
            <div className="max-h-[28rem] overflow-auto border-t border-[#E2E8F0]">
              <table className="w-full text-sm">
                <thead className="sticky top-0 bg-gray-50 text-left text-xs text-gray-500">
                  <tr>
                    <th className="px-4 py-2 font-medium">Tabla</th>
                    <th className="px-4 py-2 text-right font-medium">Pesa hoy</th>
                    <th className="px-4 py-2 font-medium">Estado</th>
                    <th className="px-4 py-2 font-medium">Copiada</th>
                  </tr>
                </thead>
                <tbody>
                  {suyas.map((t) => (
                    <Fila
                      key={t.tabla}
                      t={t}
                      m={marcha[t.tabla]}
                      elegida={elegidas.has(t.tabla)}
                      bloqueada={corriendo}
                      onElegir={(si) => marcar([t.tabla], si)}
                    />
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        );
      })}

      <section className="rounded-xl border border-[#E2E8F0] bg-white p-4 text-xs text-gray-600">
        <h2 className="text-sm font-semibold text-gray-900">Lo que no se copia</h2>
        <ul className="mt-2 list-disc space-y-1 pl-4">
          <li>
            Usuarios, roles, permisos, sesiones, llaves y el canal de WhatsApp: cada quien sigue entrando a desarrollo como
            siempre. Quien sea nuevo en producción se crea aquí a mano.
            <span className="block text-gray-400">{protegidas.join(", ")}</span>
          </li>
          <li>Los archivos adjuntos: llega el registro del documento, pero no el archivo.</li>
          {soloDesarrollo.length > 0 && <li>Tablas que producción todavía no tiene: {soloDesarrollo.join(", ")}.</li>}
        </ul>
      </section>
    </div>
  );
}

function Fila({
  t,
  m,
  elegida,
  bloqueada,
  onElegir,
}: {
  t: TablaCopiable;
  m: Marcha | undefined;
  elegida: boolean;
  bloqueada: boolean;
  onElegir: (si: boolean) => void;
}) {
  const antes = t.copia;
  const estado = m?.estado ?? (antes ? (antes.estado === "copiando" ? "a medias" : antes.estado) : "nunca");
  const rechazadas = m ? m.rechazadas : antes?.rechazadas ?? 0;
  const detalle = m ? m.detalle : antes?.detalle;
  return (
    <tr className="border-t border-[#F1F5F9] align-top">
      <td className="px-4 py-2">
        <label className="flex items-center gap-2">
          <input type="checkbox" checked={elegida} disabled={bloqueada} onChange={(e) => onElegir(e.target.checked)} />
          <span className="break-all">{t.tabla}</span>
          {t.revisar && <span className="shrink-0 rounded bg-amber-50 px-1.5 py-0.5 text-xs text-amber-700">sin clasificar</span>}
        </label>
      </td>
      <td className="whitespace-nowrap px-4 py-2 text-right tabular-nums text-gray-500">{peso(t.bytes)}</td>
      <td className="px-4 py-2">
        <span className={`rounded px-1.5 py-0.5 text-xs ${CLASE[estado] ?? CLASE.nunca}`}>{estado}</span>
        {m?.estado === "copiando" && m.avance !== null && (
          <span className="ml-2 text-xs text-gray-500">{Math.round(m.avance * 100)} %</span>
        )}
        {rechazadas > 0 && (
          <p className="mt-1 text-xs text-amber-700">
            {co(rechazadas)} filas no entraron porque chocan con datos propios de desarrollo.
          </p>
        )}
        {detalle && <p className="mt-1 max-w-md break-words text-xs text-gray-500">{detalle}</p>}
      </td>
      <td className="px-4 py-2 text-xs text-gray-500">
        {m
          ? m.filas > 0 && `${co(m.filas)} filas`
          : antes && (
              <>
                {co(antes.filas)} filas · {cuando(antes.actualizada_at)}
                {antes.desde && <span className="block">del {antes.desde} al {antes.hasta}</span>}
              </>
            )}
      </td>
    </tr>
  );
}
