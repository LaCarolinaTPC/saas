// PDF de la bandeja de hitos del Plan Padrino (se arma en el navegador).
// Mismas filas y columnas de pago que el Excel (excel.ts), en carta
// horizontal, con totales por beneficiario y una fila final de total.

import { descargarPdfTabla, type CeldaPdf, type ColumnaPdf } from "@/lib/exportar/pdf-tabla";
import { formatDateBogota } from "@/lib/utils";
import { BENEFICIARIO_LABEL, estadoHito, VISTAS_HITOS, type FiltrosHitos, type HitoFila } from "./hitos";

const COP = new Intl.NumberFormat("es-CO", { style: "currency", currency: "COP", maximumFractionDigits: 0 });

const COLUMNAS: ColumnaPdf[] = [
  { titulo: "Causación", ancho: 23 },
  { titulo: "Se paga a", ancho: 15 },
  { titulo: "Beneficiario (cédula)", ancho: 38 },
  { titulo: "Padrino (cédula)", ancho: 38 },
  { titulo: "Referido (cédula)", ancho: 38 },
  { titulo: "Hito" },
  { titulo: "Valor bruto", ancho: 22, alinear: "right" },
  { titulo: "Estado", ancho: 20 },
  { titulo: "Aprobación / pago", ancho: 40 },
];

const persona = (nombre: string | null | undefined, cedula: string | null | undefined) =>
  `${nombre ?? "—"}${cedula ? `\n${cedula}` : ""}`;

export async function descargarPdfHitos(hitos: HitoFila[], filtros: FiltrosHitos): Promise<void> {
  const vista = VISTAS_HITOS.find((v) => v.value === filtros.vista)?.label ?? filtros.vista;
  const total = hitos.reduce((s, h) => s + h.valor, 0);
  const totalReferido = hitos.filter((h) => h.beneficiario === "referido").reduce((s, h) => s + h.valor, 0);

  const contexto = [`Vista: ${vista}`];
  if (filtros.desde || filtros.hasta) {
    contexto.push(`Causación: ${filtros.desde ? formatDateBogota(filtros.desde) : "…"} a ${filtros.hasta ? formatDateBogota(filtros.hasta) : "…"}`);
  }
  if (filtros.q) contexto.push(`Búsqueda: ${filtros.q}`);
  contexto.push("Valores brutos, antes de deducciones de nómina.");

  const filas: CeldaPdf[][] = hitos.map((h) => {
    const alReferido = h.beneficiario === "referido";
    const e = estadoHito(h.estado);
    const detalle = [
      h.aprobado_at ? `${h.estado === "rechazado" ? "Rechazó" : "Aprobó"} ${h.aprobado_por_email ?? ""} · ${formatDateBogota(h.aprobado_at)}` : null,
      h.fecha_pago ? `Pagado ${formatDateBogota(h.fecha_pago)}${h.referencia_pago?.trim() ? ` · ${h.referencia_pago}` : ""}` : null,
      !h.aprobado_at && !h.fecha_pago ? h.motivo : null,
    ].filter(Boolean).join("\n");
    return [
      formatDateBogota(h.fecha_causacion),
      BENEFICIARIO_LABEL[h.beneficiario ?? "padrino"],
      persona(
        h.nombre_beneficiario ?? (alReferido ? h.referido.nombre_referido : h.referido.nombre_padrino),
        h.cedula_beneficiario ?? (alReferido ? h.referido.cedula_referido : h.referido.cedula_padrino),
      ),
      persona(h.referido.nombre_padrino, h.referido.cedula_padrino),
      persona(h.referido.nombre_referido, h.referido.cedula_referido),
      `${h.referido.esquema}${h.numero} · ${h.descripcion}`,
      COP.format(h.valor),
      e ? { texto: e.label, fondo: e.bg, color: e.color } : h.estado,
      detalle,
    ];
  });
  if (filas.length > 0) {
    filas.push([
      { texto: "Total", negrita: true }, "", "", "", "", "",
      { texto: COP.format(total), negrita: true }, "", "",
    ]);
  }

  const resumen = [`${hitos.length} hito(s)`, `Total ${COP.format(total)}`];
  if (totalReferido > 0) resumen.push(`Padrinos ${COP.format(total - totalReferido)}`, `Referidos ${COP.format(totalReferido)}`);

  await descargarPdfTabla({
    archivo: `plan-padrino-hitos-${filtros.vista}`,
    modulo: "Candidatos · Plan Padrino",
    titulo: "Hitos del Plan Padrino",
    contexto,
    resumen,
    columnas: COLUMNAS,
    filas,
    orientacion: "landscape",
    vacio: "No hay hitos para los filtros elegidos.",
  });
}
