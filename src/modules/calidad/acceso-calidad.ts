import { AppError } from "../../utils/AppError";
import { prisma } from "../../config/prisma";
import { PERMISOS } from "../auth/permisos";
import type { UsuarioAutenticado } from "../auth/auth.middleware";
import { parseFecha } from "../planillas/schemas/planilla.schema";

// Acceso a Calidad (diseño.md §23.11 punto 3). Dos planillas por estación, como Termolaminado:
//  - FIN_DE_LINEA (`estacion_trabajo.calidad`): escanear, controlar, cancelar, confirmar terminados, operarios y observaciones.
//  - RECLAMOS (`estacion_trabajo.reclamos`): cargar reclamos.
// Solo cargan los operarios de una estación ACTIVA con esa planilla (`u.estaciones` ya trae solo las activas).
// Admin carga en todas (decisión del usuario, 2026-12-09). Técnica, gerencia y encargado (`calidad.indicadores` o `planillas.configurar`) VEN todo; el encargado además carga en sus estaciones, como fábrica.

export type PlanillaCalidad = "FIN_DE_LINEA" | "RECLAMOS";
export type ModoAcceso = PlanillaCalidad | "VER";

interface EstacionUsuario {
  id: string;
  calidad: boolean;
  reclamos: boolean;
}

export const tienePlanilla = (e: { calidad: boolean; reclamos: boolean }, planilla: PlanillaCalidad) => (planilla === "FIN_DE_LINEA" ? e.calidad : e.reclamos);

export const puedeConfigurar = (u: { permisos: string[] }) => u.permisos.includes(PERMISOS.PLANILLAS_CONFIGURAR);
export const puedeVerTodo = (u: { permisos: string[] }) => puedeConfigurar(u) || u.permisos.includes(PERMISOS.CALIDAD_INDICADORES);

export const esAdmin = (u: { rol?: string }) => u.rol === "admin";

/** Registros (§23.17): null = todas las estaciones (quien ve todo); si no, solo las de Fin de línea a las que pertenece. */
export const estacionesDeRegistros = (u: { permisos: string[]; estaciones: EstacionUsuario[] }): string[] | null =>
  puedeVerTodo(u) ? null : u.estaciones.filter((e) => e.calidad).map((e) => e.id);

/** ¿Es admin, u operario de esa estación (activa) con esa planilla? La estación ya se validó que tenga la planilla. */
export const puedeCargar = (u: { rol?: string; estaciones: EstacionUsuario[] }, estacionId: string, planilla: PlanillaCalidad) =>
  esAdmin(u) || u.estaciones.some((e) => e.id === estacionId && tienePlanilla(e, planilla));

/** Quien carga reclamos (§23.29): admin, o `calidad.controlar` y operario de alguna estación activa con «Reclamos». */
export const puedeCargarReclamos = (u: { rol?: string; permisos: string[]; estaciones: EstacionUsuario[] }) =>
  esAdmin(u) || (u.permisos.includes(PERMISOS.CALIDAD_CONTROLAR) && u.estaciones.some((e) => e.reclamos));

/** Puede ver el parte de la estación: operario de alguna de sus planillas, o rol de supervisión. */
export const puedeVer = (u: { permisos: string[]; estaciones: EstacionUsuario[] }, estacionId: string) =>
  puedeVerTodo(u) || u.estaciones.some((e) => e.id === estacionId && (e.calidad || e.reclamos));

/** Estación con la planilla pedida (o cualquiera de las dos para VER); 404 si no existe o no la tiene, 403 si no tiene acceso. */
export async function exigirEstacionCalidad(u: UsuarioAutenticado, estacionId: string, modo: ModoAcceso) {
  const et = await prisma.estacionTrabajo.findUnique({ where: { id: estacionId }, select: { id: true, nombre: true, activa: true, calidad: true, reclamos: true } });
  const tiene = et && (modo === "VER" ? et.calidad || et.reclamos : tienePlanilla(et, modo));
  if (!et || !tiene) throw new AppError("La estación de trabajo no existe o no tiene esa planilla de Calidad.", 404);
  const ok = modo === "VER" ? puedeVer(u, et.id) : puedeCargar(u, et.id, modo);
  if (!ok) throw new AppError(modo === "VER" ? "No tenés acceso a esta estación de trabajo." : "Solo los operarios asignados a esta estación de trabajo pueden cargar esta planilla.", 403);
  return et;
}

/** Estación del parte de un control/pedido terminado/reclamo ya existente: mismo control de acceso. */
export const exigirAccesoParte = (u: UsuarioAutenticado, parte: { estacion_trabajo_id: string }, modo: ModoAcceso) =>
  exigirEstacionCalidad(u, parte.estacion_trabajo_id, modo);

/** Primer día que acepta un parte de Calidad (evita años mal tipeados, p. ej. 0001). */
export const FECHA_MINIMA_PARTE = "2020-01-01";

/** Fecha de un parte: AAAA-MM-DD válida, desde 2020 y no posterior a mañana (UTC; margen por la zona horaria de Argentina). */
export function fechaDe(raw: string, ahora = new Date()): Date {
  const d = parseFecha(raw);
  const manana = new Date(`${ahora.toISOString().slice(0, 10)}T00:00:00.000Z`);
  manana.setUTCDate(manana.getUTCDate() + 1);
  if (raw < FECHA_MINIMA_PARTE || d > manana) throw new AppError("La fecha del parte tiene que estar entre el 01/01/2020 y hoy.", 400);
  return d;
}
