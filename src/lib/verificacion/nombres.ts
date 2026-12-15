/**
 * Comparación de nombres de persona entre fuentes (el registro civil, el RUNT,
 * los certificados). PURO: lo usan los proveedores y las reglas de antecedentes.
 */

/** Mayúsculas, sin tildes ni signos, en palabras. */
export function palabrasNombre(n: string): string[] {
  return n
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toUpperCase()
    .replace(/[^A-ZÑ ]+/g, " ")
    .split(/\s+/)
    .filter((p) => p.length > 1);
}

/**
 * Mayúsculas y sin tildes, conservando la Ñ. El RUNT guarda los apellidos así:
 * consultado con «GARCÍA» responde «no aparece» y con «GARCIA» sí (comprobado
 * el 15-dic-2026 con 10 personas de las que se habían cerrado por «no tiene licencia»).
 */
export function sinTildes(t: string): string {
  return t
    .normalize("NFD")
    .toUpperCase()
    .replace(/N\u0303/g, "Ñ")
    .replace(/[\u0300-\u036f]/g, "")
    .normalize("NFC");
}

/** Letras que hay que cambiar, quitar o poner para pasar de una palabra a otra. */
function distancia(a: string, b: string): number {
  let fila = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const nueva = [i];
    for (let j = 1; j <= b.length; j++) nueva[j] = Math.min(fila[j] + 1, nueva[j - 1] + 1, fila[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    fila = nueva;
  }
  return fila[b.length];
}

/**
 * ¿El apellido que dio la persona está en ese nombre completo, aunque lo haya
 * escrito con una falta? («GARSIA» y «GARCIA», «OLANIA» y «POLANIA»). Sirve
 * para saber si la cédula es suya: si no se parece a nada del nombre que trae
 * el registro, lo más probable es que haya un dígito mal escrito.
 */
export function apellidoEnNombre(apellido: string | null | undefined, nombre: string | null | undefined): boolean {
  const PARTICULAS = new Set(["DE", "DEL", "LA", "LAS", "LOS", "SAN", "SANTA", "VAN", "VON"]);
  const buscadas = palabrasNombre(apellido ?? "").filter((p) => !PARTICULAS.has(p));
  const hay = palabrasNombre(nombre ?? "");
  if (!buscadas.length || !hay.length) return false;
  return buscadas.every((b) => hay.some((h) => distancia(b, h) <= (Math.min(b.length, h.length) >= 7 ? 2 : Math.min(b.length, h.length) >= 4 ? 1 : 0)));
}

/**
 * ¿Los dos nombres son de la misma persona? Basta con dos palabras en común
 * (un nombre y un apellido) o, si uno tiene menos de dos palabras, con todas las suyas.
 */
export function nombresCoinciden(a: string | null | undefined, b: string | null | undefined): boolean {
  if (!a || !b) return true;
  const pa = palabrasNombre(a);
  const pb = new Set(palabrasNombre(b));
  const comunes = pa.filter((p) => pb.has(p)).length;
  return comunes >= Math.min(2, pa.length, pb.size);
}

/**
 * Más estricto que nombresCoinciden, para dar por confirmada a la persona con el
 * nombre que un registro oficial trae para su cédula (4-dic-2026): los dos
 * nombres tienen que estar y compartir al menos dos palabras (un nombre y un apellido).
 */
export function nombreConfirmaPersona(registro: string | null | undefined, aspirante: string | null | undefined): boolean {
  if (!registro?.trim() || !aspirante?.trim()) return false;
  const pr = palabrasNombre(registro);
  const pa = new Set(palabrasNombre(aspirante));
  return pr.filter((p) => pa.has(p)).length >= 2;
}
