/**
 * ¿Contratar con `fechaContrato` es volver después de un retiro? (3-dic-2026)
 *
 * Sí si no hay fecha de retiro (no se sabe: se reactiva, como antes) o si el retiro fue
 * antes de esa fecha. Si se retiró ese mismo día o después, es el mismo periodo ya
 * terminado: el proceso se está regularizando tarde (caso Freddy Zorro: entró el 18-nov,
 * se retiró el 24-nov y GH lo pasó a «Contratado» en diciembre con fecha 18-nov) y el
 * alta automática no debe reactivarlo.
 */
export function esReingreso(fechaRetiro: string | null | undefined, fechaContrato: string): boolean {
  const retiro = String(fechaRetiro ?? "").slice(0, 10);
  return !retiro || retiro < fechaContrato;
}
