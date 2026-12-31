"use server";

import { revalidatePath } from "next/cache";
import { getCurrentPermissions, mensajeSinPermiso, tienePermiso } from "@/lib/permissions";
import { entregarEquipo, recibirEquipo, type EstadoRecibido } from "@/lib/ruta/prestamos-servidor";
import { cambiarEquipo, cambiarSituacion, vincularEquipo } from "@/lib/ruta/tabletas-servidor";
import type { Situacion } from "@/lib/ruta/tabletas-reglas";

export type Resultado = { ok: true } | { ok: false; error: string };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function exigirTabletas(permiso: "tabletas.editar" | "tabletas.prestar" = "tabletas.editar") {
  const perms = await getCurrentPermissions();
  if (!perms.isAdmin && !tienePermiso(perms, permiso)) throw new Error(mensajeSinPermiso(perms, "No tienes permiso para manejar las tabletas."));
  return perms;
}
async function correr(fn: () => Promise<void>): Promise<Resultado> {
  try {
    await fn();
    revalidatePath("/tabletas");
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}
function datos(numero: number, nombre: string) {
  if (!Number.isInteger(numero) || numero < 1 || numero > 999) throw new Error("El número va de 1 a 999.");
  const n = String(nombre ?? "").replace(/\s+/g, " ").trim();
  if (n.length > 80) throw new Error("El nombre es muy largo.");
  return { numero, nombre: n || `Tableta ${numero}` };
}
const idValido = (id: string) => {
  if (!UUID.test(id ?? "")) throw new Error("Equipo no válido.");
  return id;
};

export async function vincular(codigo: string, numero: number, nombre: string): Promise<Resultado> {
  return correr(async () => {
    const perms = await exigirTabletas();
    const d = datos(numero, nombre);
    await vincularEquipo(codigo, d.numero, d.nombre, perms.userEmail);
  });
}

export async function entregar(id: string, quien: { procesoId: string } | { cedula: string }, ruta: string): Promise<{ ok: true; nombre: string } | { ok: false; error: string }> {
  let nombre = "";
  const r = await correr(async () => {
    const perms = await exigirTabletas("tabletas.prestar");
    const p = "cedula" in quien ? { cedula: String(quien.cedula ?? "").replace(/\D/g, "") } : { procesoId: String(quien.procesoId ?? "") };
    if ("cedula" in p ? !p.cedula : !UUID.test(p.procesoId)) throw new Error("Escoja a quién se le entrega.");
    nombre = await entregarEquipo(idValido(id), p, String(ruta ?? ""), perms.userEmail);
  });
  return r.ok ? { ok: true, nombre } : r;
}

export async function recibir(prestamoId: string, estado: EstadoRecibido, nota: string): Promise<Resultado> {
  return correr(async () => {
    const perms = await exigirTabletas("tabletas.prestar");
    const n = String(nota ?? "").trim().slice(0, 300);
    if (estado !== "bien" && estado !== "con_problema") throw new Error("Diga cómo volvió el equipo.");
    if (estado === "con_problema" && !n) throw new Error("Escriba qué le pasó.");
    await recibirEquipo(idValido(prestamoId), estado, n || null, perms.userEmail);
  });
}

export async function editar(id: string, numero: number, nombre: string): Promise<Resultado> {
  return correr(async () => {
    await exigirTabletas();
    const d = datos(numero, nombre);
    await cambiarEquipo(idValido(id), d.numero, d.nombre);
  });
}

export async function ponerSituacion(id: string, situacion: Situacion): Promise<Resultado> {
  return correr(async () => {
    await exigirTabletas();
    if (!["activa", "con_sistemas", "desautorizada"].includes(situacion)) throw new Error("Situación no válida.");
    await cambiarSituacion(idValido(id), situacion);
  });
}
