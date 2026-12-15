/**
 * Fechas escritas a mano con el año mal (15-dic-2026). PURO.
 *
 * El campo de fecha del navegador acepta el año mientras se escribe: «11/12/26»
 * se guardó como el año 0026 y esa persona quedaba fuera del calendario, de los
 * indicadores y de los recordatorios sin que nadie lo notara.
 */

const ETIQUETAS: Record<string, string> = {
  fecha_creacion: "fecha de postulación",
  fecha_citacion: "fecha de citación",
  fecha_prueba_manejo: "fecha de la prueba de manejo",
  fecha_examenes: "fecha de los exámenes",
  fecha_examenes_fase2: "fecha de los exámenes de fase 2",
  fecha_contrato: "fecha de contratación",
};

/** ¿Es una fecha de calendario con un año de este siglo? */
export function fechaCreible(fecha: string): boolean {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(fecha);
  if (!m) return false;
  const [anio, mes, dia] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const d = new Date(Date.UTC(anio, mes - 1, dia));
  return anio >= 2000 && anio < 2100 && d.getUTCMonth() === mes - 1 && d.getUTCDate() === dia;
}

/**
 * Por qué no se puede guardar, o null. Con `antes` solo se miran las que
 * cambian: una vieja mal escrita no impide guardar lo demás.
 */
export function errorFechas(fila: Record<string, unknown>, antes?: Record<string, unknown> | null): string | null {
  for (const [campo, nombre] of Object.entries(ETIQUETAS)) {
    const v = fila[campo];
    if (typeof v !== "string" || !v || (antes && String(antes[campo] ?? "") === v) || fechaCreible(v)) continue;
    const [anio, mes, dia] = v.split("-");
    return `La ${nombre} (${dia}/${mes}/${anio}) no es válida: revise el año y escríbalo con sus cuatro números, por ejemplo ${new Date().getFullYear()}.`;
  }
  return null;
}
