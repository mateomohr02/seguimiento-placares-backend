import { Prisma } from "@prisma/client";
import { prisma } from "../../../config/prisma";
import { AppError } from "../../../utils/AppError";
import type { UsuarioAutenticado } from "../../auth/auth.middleware";
import { puedeCargarReclamos, puedeConfigurar } from "../acceso-calidad";
import { motivoDTO } from "../dto";
import { motivosInvalidos, normalizarNombreMotivo, ordenarMotivos } from "../motivo-reclamo";

// Motivos de reclamo (diseño.md §23.29).

const esUnico = (e: unknown) => e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002";
const repetido = () => new AppError("Ya hay otro motivo con ese nombre.", 409);

export async function listarMotivos() {
  return ordenarMotivos(await prisma.calidadMotivoReclamo.findMany()).map(motivoDTO);
}

/** Alta: si ya hay uno activo igual (normalizado) devuelve ese; si el igual está dado de baja, 409. `creado` decide 201 o 200. */
export async function crearMotivo(u: UsuarioAutenticado, nombre: string) {
  if (!puedeCargarReclamos(u) && !puedeConfigurar(u)) throw new AppError("No tenés permiso para agregar motivos de reclamo.", 403);
  const nombre_normalizado = normalizarNombreMotivo(nombre);
  const existente = async () => {
    const m = await prisma.calidadMotivoReclamo.findUnique({ where: { nombre_normalizado } });
    if (m && !m.activo) throw new AppError("Ese motivo existe pero está dado de baja. Pedile a técnica que lo reactive.", 409);
    return m;
  };
  const previo = await existente();
  if (previo) return { motivo: motivoDTO(previo), creado: false };
  try {
    const m = await prisma.calidadMotivoReclamo.create({ data: { nombre, nombre_normalizado, creado_por: u.id } });
    return { motivo: motivoDTO(m), creado: true };
  } catch (e) {
    if (!esUnico(e)) throw e;
    // Carrera: otro lo creó entre la búsqueda y el alta; se resuelve como si ya existiera.
    const m = await existente();
    if (!m) throw e;
    return { motivo: motivoDTO(m), creado: false };
  }
}

export async function editarMotivo(id: string, body: { nombre?: string; activo?: boolean }) {
  if (!(await prisma.calidadMotivoReclamo.findUnique({ where: { id }, select: { id: true } }))) throw new AppError("Motivo no encontrado.", 404);
  try {
    const m = await prisma.calidadMotivoReclamo.update({
      where: { id },
      data: { ...(body.nombre !== undefined ? { nombre: body.nombre, nombre_normalizado: normalizarNombreMotivo(body.nombre) } : {}), ...(body.activo !== undefined ? { activo: body.activo } : {}) },
    });
    return motivoDTO(m);
  } catch (e) {
    if (esUnico(e)) throw repetido();
    throw e;
  }
}

/** 400 si algún motivo no existe o está dado de baja (salvo los que el reclamo ya tenía, al editar). */
export async function validarMotivos(ids: string[], yaTenia?: ReadonlySet<string>) {
  const unicos = [...new Set(ids)];
  const m = new Map((await prisma.calidadMotivoReclamo.findMany({ where: { id: { in: unicos } }, select: { id: true, activo: true } })).map((x) => [x.id, x]));
  if (motivosInvalidos(unicos, m, yaTenia).length) throw new AppError("modulos: el motivo elegido no existe o está dado de baja; elegí otro de la lista.", 400);
}
