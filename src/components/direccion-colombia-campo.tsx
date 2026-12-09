"use client";

/**
 * Campo de dirección de Colombia al estilo del generador de la DIAN (3-dic-2026): tipo de vía y
 * número (letra, BIS, cuadrante), «#» la vía que cruza, «-» la placa, ciudad y referencia, con
 * la vista previa del texto y de la codificación DIAN. Reglas en src/lib/direccion-colombia.ts.
 */
import { useId, useState } from "react";
import {
  CIUDADES_FRECUENTES, CUADRANTES, LETRAS, MAX_CIUDAD, MAX_REFERENCIA, TIPOS_VIA, codigoDian, normalizarDireccion, textoDireccion,
  type DireccionCo, type Tramo,
} from "@/lib/direccion-colombia";

const control =
  "h-9 rounded-lg border border-[#E2E8F0] bg-white px-2 text-sm text-gray-700 outline-none focus:border-[#4F46E5] disabled:bg-[#F8FAFC] disabled:text-gray-500";
const etiqueta = "mb-1 block text-xs font-medium text-gray-600";
const OTRA = "__otra";

function CamposTramo({
  id,
  titulo,
  tramo,
  onCambio,
  disabled,
}: {
  id: string;
  titulo: string;
  tramo: Tramo;
  onCambio: (t: Tramo) => void;
  disabled: boolean;
}) {
  return (
    <div className="flex flex-wrap items-end gap-1.5">
      {/* La etiqueta sobresale a la derecha sin ensanchar el número (si no, deja un hueco). */}
      <div className="w-16">
        <label className={`${etiqueta} whitespace-nowrap`} htmlFor={`${id}-numero`}>{titulo}</label>
        <input
          id={`${id}-numero`}
          inputMode="numeric"
          value={tramo.numero}
          onChange={(e) => onCambio({ ...tramo, numero: e.target.value.replace(/\D/g, "").slice(0, 3) })}
          placeholder="N.º"
          className={`${control} w-16`}
          disabled={disabled}
        />
      </div>
      <select aria-label={`${titulo}: letra`} value={tramo.letra} onChange={(e) => onCambio({ ...tramo, letra: e.target.value })} className={`${control} w-20`} disabled={disabled}>
        <option value="">Letra</option>
        {LETRAS.map((l) => (
          <option key={l} value={l}>{l}</option>
        ))}
      </select>
      <label className="flex h-9 items-center gap-1 rounded-lg border border-[#E2E8F0] bg-white px-2 text-xs text-gray-700">
        <input type="checkbox" checked={tramo.bis} onChange={(e) => onCambio({ ...tramo, bis: e.target.checked })} disabled={disabled} />
        BIS
      </label>
      <select aria-label={`${titulo}: cuadrante`} value={tramo.cuadrante} onChange={(e) => onCambio({ ...tramo, cuadrante: e.target.value })} className={`${control} w-28`} disabled={disabled}>
        <option value="">Cuadrante</option>
        {CUADRANTES.map((c) => (
          <option key={c.clave} value={c.clave}>{c.nombre}</option>
        ))}
      </select>
    </div>
  );
}

export function CampoDireccionColombia({
  valor,
  onCambio,
  disabled = false,
  titulo = "Dirección",
  obligatoria = false,
}: {
  valor: DireccionCo;
  onCambio: (d: DireccionCo) => void;
  disabled?: boolean;
  titulo?: string;
  /** Las novedades la exigen (4-dic-2026): el título deja de decir «opcional». */
  obligatoria?: boolean;
}) {
  const id = useId();
  const frecuente = CIUDADES_FRECUENTES.find((c) => c.toLowerCase() === valor.ciudad.trim().toLowerCase());
  const [eligioOtra, setEligioOtra] = useState(false);
  // «Otra…»: una ciudad que no está en la lista, o recién elegida y todavía sin escribir. Si el
  // formulario se limpia (vuelve a «Barranquilla»), la lista se ve sola.
  const otraCiudad = !frecuente || (eligioOtra && valor.ciudad.trim() === "");
  const d = normalizarDireccion(valor);
  const texto = textoDireccion(d);
  const dian = codigoDian(d);
  const set = (p: Partial<DireccionCo>) => onCambio({ ...valor, ...p });

  return (
    <fieldset className="space-y-2 rounded-lg border border-[#E2E8F0] p-3" disabled={disabled}>
      <legend className="px-1 text-xs font-medium text-gray-600">{titulo} ({obligatoria ? "obligatoria" : "opcional"}, como la DIAN)</legend>
      <div className="flex flex-wrap items-end gap-x-3 gap-y-2">
        <div>
          <label className={etiqueta} htmlFor={`${id}-via`}>Tipo de vía</label>
          <select id={`${id}-via`} value={valor.via} onChange={(e) => set({ via: e.target.value })} className={`${control} w-44`}>
            <option value="">Elija…</option>
            {TIPOS_VIA.map((t) => (
              <option key={t.clave} value={t.clave}>{t.nombre}</option>
            ))}
          </select>
        </div>
        <CamposTramo id={`${id}-p`} titulo="Número" tramo={valor.principal} onCambio={(principal) => set({ principal })} disabled={disabled} />
      </div>
      <div className="flex flex-wrap items-end gap-x-3 gap-y-2">
        <CamposTramo id={`${id}-c`} titulo="# Vía que cruza" tramo={valor.cruce} onCambio={(cruce) => set({ cruce })} disabled={disabled} />
        <div>
          <label className={etiqueta} htmlFor={`${id}-placa`}>- Placa</label>
          <input id={`${id}-placa`} value={valor.placa} onChange={(e) => set({ placa: e.target.value.toUpperCase().slice(0, 4) })} placeholder="Ej.: 47" className={`${control} w-20`} />
        </div>
      </div>
      <div className="grid gap-2 sm:grid-cols-[200px_1fr]">
        <div>
          <label className={etiqueta} htmlFor={`${id}-ciudad`}>Ciudad</label>
          {/* Lista y no sugerencias (datalist): con «Barranquilla» ya escrita, el navegador solo
              sugería lo que coincide con ella y Soledad no aparecía (4-dic-2026). */}
          <select
            id={`${id}-ciudad`}
            value={otraCiudad ? OTRA : (frecuente ?? OTRA)}
            onChange={(e) => {
              if (e.target.value === OTRA) {
                setEligioOtra(true);
                set({ ciudad: "" });
              } else {
                setEligioOtra(false);
                set({ ciudad: e.target.value });
              }
            }}
            className={`${control} w-full`}
          >
            {CIUDADES_FRECUENTES.map((c) => (
              <option key={c} value={c}>{c}</option>
            ))}
            <option value={OTRA}>Otra…</option>
          </select>
          {otraCiudad && (
            <input
              aria-label="Otra ciudad"
              value={valor.ciudad}
              onChange={(e) => set({ ciudad: e.target.value })}
              maxLength={MAX_CIUDAD}
              placeholder="Escriba la ciudad"
              autoFocus
              className={`${control} mt-1 w-full`}
            />
          )}
        </div>
        <div>
          <label className={etiqueta} htmlFor={`${id}-ref`}>Referencia (barrio, sentido, sitio conocido…)</label>
          <input id={`${id}-ref`} value={valor.referencia} onChange={(e) => set({ referencia: e.target.value })} maxLength={MAX_REFERENCIA} placeholder="Ej.: sentido norte, frente al Éxito de la 30" className={`${control} w-full`} />
        </div>
      </div>
      {(texto || valor.referencia.trim()) && (
        <p className="text-xs text-gray-600">
          <span className="font-medium text-gray-800">{[texto, valor.referencia.trim()].filter(Boolean).join(" · ")}</span>
          {d.ciudad && <>, {d.ciudad}</>}
          {dian && <span className="ml-2 rounded bg-[#F1F5F9] px-1.5 py-0.5 font-mono text-[11px] text-gray-600" title="Codificación DIAN">DIAN: {dian}</span>}
        </p>
      )}
    </fieldset>
  );
}
