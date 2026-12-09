/**
 * Explicar un permiso que falta (4-dic-2026, GH): cuando algo no se puede hacer, decir por qué y cómo
 * conseguirlo, en vez de esconder el botón o dejarlo apagado sin más. PURO (lo usan cliente y servidor).
 */
import { PERMISO_POR_CLAVE } from "./catalogo";

/** El nombre del permiso como sale en Configuración › Usuarios y roles. */
export function nombrePermiso(clave: string): string {
  return PERMISO_POR_CLAVE.get(clave)?.etiqueta ?? clave;
}

/** «Para dar el visto bueno hace falta el permiso «…». Pídaselo a quien administra los usuarios…». */
export function faltaPermiso(paraQue: string, clave: string): string {
  return `Para ${paraQue} hace falta el permiso «${nombrePermiso(clave)}». Pídaselo a quien administra los usuarios (Configuración › Usuarios y roles).`;
}
