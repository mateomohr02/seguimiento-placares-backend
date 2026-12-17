import { AppError } from "../../utils/AppError";
import { prisma } from "../../config/prisma";
import type { UsuarioAutenticado } from "../auth/auth.middleware";
import { esAdmin, puedeVerTodo } from "../calidad/acceso-calidad";

// Acceso a Armado (diseño.md §24.8). Carga: operarios de una estación ACTIVA con `armado` (`u.estaciones` ya trae solo las activas);
// admin carga en todas. Ver: lo mismo, más `planillas.configurar` o `calidad.indicadores`.

interface EstacionUsuario {
  id: string;
  armado: boolean;
}

export type ModoAcceso = "CARGAR" | "VER";

export const puedeCargar = (u: { rol?: string; estaciones: EstacionUsuario[] }, estacionId: string) =>
  esAdmin(u) || u.estaciones.some((e) => e.id === estacionId && e.armado);

export const puedeVer = (u: { permisos: string[]; estaciones: EstacionUsuario[] }, estacionId: string) =>
  puedeVerTodo(u) || u.estaciones.some((e) => e.id === estacionId && e.armado);

/** Registros: null = todas las estaciones (quien ve todo); si no, solo las de Armado a las que pertenece. */
export const estacionesDeRegistros = (u: { permisos: string[]; estaciones: EstacionUsuario[] }): string[] | null =>
  puedeVerTodo(u) ? null : u.estaciones.filter((e) => e.armado).map((e) => e.id);

/** Estación con Armado; 404 si no existe o no lo tiene, 403 si no tiene acceso. */
export async function exigirEstacionArmado(u: UsuarioAutenticado, estacionId: string, modo: ModoAcceso) {
  const et = await prisma.estacionTrabajo.findUnique({ where: { id: estacionId }, select: { id: true, nombre: true, activa: true, armado: true } });
  if (!et || !et.armado) throw new AppError("La estación de trabajo no existe o no tiene la planilla de Armado.", 404);
  const ok = modo === "VER" ? puedeVer(u, et.id) : puedeCargar(u, et.id);
  if (!ok) throw new AppError(modo === "VER" ? "No tenés acceso a esta estación de trabajo." : "Solo los operarios asignados a esta estación de trabajo pueden cargar esta planilla.", 403);
  return et;
}
