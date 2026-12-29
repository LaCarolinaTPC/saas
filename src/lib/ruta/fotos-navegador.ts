/**
 * Gestivo Ruta: reduce una foto en el navegador antes de subirla. Solo
 * navegador (usa canvas).
 *
 * Queda de 1.280 px de lado mayor, en WebP (unos 150 KB). Al volver a
 * codificarla se pierden la ubicación y los demás datos del archivo: no se
 * guardan. La fecha se toma del archivo antes de reducirlo.
 */
export const FOTO_LADO_MAX = 1280;
const CALIDAD = 0.8;
/** Tope de la foto original, para no colgar el navegador. */
export const FOTO_ORIGINAL_MAX_BYTES = 25 * 1024 * 1024;

export interface FotoReducida {
  blob: Blob;
  ancho: number;
  alto: number;
  /** Fecha del archivo original (la del celular al tomarla o copiarla). */
  tomadaAt: string | null;
}

const aBlob = (canvas: HTMLCanvasElement, tipo: string) =>
  new Promise<Blob | null>((resolver) => canvas.toBlob(resolver, tipo, CALIDAD));

export async function reducirFoto(archivo: File): Promise<FotoReducida> {
  if (!archivo.type.startsWith("image/")) throw new Error("El archivo no es una imagen.");
  if (archivo.size > FOTO_ORIGINAL_MAX_BYTES) throw new Error("La foto original pesa más de 25 MB.");
  let imagen: ImageBitmap;
  try {
    // `from-image`: respeta el giro con que el celular guardó la foto.
    imagen = await createImageBitmap(archivo, { imageOrientation: "from-image" });
  } catch {
    throw new Error("No se pudo abrir la foto. Si es HEIC (iPhone), conviértala a JPG.");
  }
  const escala = Math.min(1, FOTO_LADO_MAX / Math.max(imagen.width, imagen.height));
  const ancho = Math.max(1, Math.round(imagen.width * escala));
  const alto = Math.max(1, Math.round(imagen.height * escala));
  const canvas = document.createElement("canvas");
  canvas.width = ancho;
  canvas.height = alto;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("El navegador no pudo preparar la foto.");
  ctx.drawImage(imagen, 0, 0, ancho, alto);
  imagen.close();
  // Safari no escribe WebP y devuelve PNG: ahí se usa JPEG.
  let blob = await aBlob(canvas, "image/webp");
  if (!blob || blob.type !== "image/webp") blob = await aBlob(canvas, "image/jpeg");
  if (!blob) throw new Error("El navegador no pudo reducir la foto.");
  return {
    blob,
    ancho,
    alto,
    tomadaAt: archivo.lastModified ? new Date(archivo.lastModified).toISOString() : null,
  };
}
