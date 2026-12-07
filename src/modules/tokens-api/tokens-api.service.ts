import type { Prisma } from "@prisma/client";
import { prisma } from "../../config/prisma";
import { AppError } from "../../utils/AppError";
import { nombreCompleto } from "../auth/auth.middleware";
import { PERMISOS } from "../auth/permisos";
import { DIAS_TOKEN_POR_DEFECTO, estadoDeToken, generarToken, sumarDias, validarVencimiento, type EstadoToken } from "../mcp/token-formato";

// Gestión de los tokens de API del MCP (diseño.md §22). Solo admin (tokens.gestionar). El secreto se devuelve una sola
// vez, al crear o regenerar; en la base queda solo su hash. Un token eliminado (borrado lógico) no se lista ni autentica.

const tokenSelect = {
  id: true,
  nombre: true,
  prefijo: true,
  creado_en: true,
  creado_por: true,
  vence_en: true,
  ultimo_uso_en: true,
  revocado_en: true,
  usuario: { select: { id: true, nombre: true, apellido: true, rol: { select: { nombre: true } } } },
} satisfies Prisma.TokenApiSelect;
type TokenDB = Prisma.TokenApiGetPayload<{ select: typeof tokenSelect }>;

export interface TokenDTO {
  id: string;
  nombre: string;
  prefijo: string;
  usuario: { id: string; nombre_completo: string; rol: string };
  creado_en: string;
  creado_por_nombre: string | null;
  vence_en: string;
  ultimo_uso_en: string | null;
  revocado_en: string | null;
  estado: EstadoToken;
}

const iso = (d: Date | null) => (d ? d.toISOString() : null);

async function nombresDe(ids: string[]): Promise<Map<string, string>> {
  const us = await prisma.usuario.findMany({ where: { id: { in: [...new Set(ids)] } }, select: { id: true, nombre: true, apellido: true } });
  return new Map(us.map((u) => [u.id, nombreCompleto(u)]));
}

function toDTO(t: TokenDB, nombres: Map<string, string>, ahora = new Date()): TokenDTO {
  return {
    id: t.id,
    nombre: t.nombre,
    prefijo: t.prefijo,
    usuario: { id: t.usuario.id, nombre_completo: nombreCompleto(t.usuario), rol: t.usuario.rol.nombre },
    creado_en: t.creado_en.toISOString(),
    creado_por_nombre: nombres.get(t.creado_por) ?? null,
    vence_en: t.vence_en.toISOString(),
    ultimo_uso_en: iso(t.ultimo_uso_en),
    revocado_en: iso(t.revocado_en),
    estado: estadoDeToken(t, ahora),
  };
}

async function dtoDe(id: string): Promise<TokenDTO> {
  const t = await prisma.tokenApi.findUniqueOrThrow({ where: { id }, select: tokenSelect });
  return toDTO(t, await nombresDe([t.creado_por]));
}

/** Token vigente en la lista (no eliminado) o 404. */
async function getToken(id: string) {
  const t = await prisma.tokenApi.findFirst({ where: { id, eliminado_en: null }, select: { id: true, usuario_id: true, nombre: true, revocado_en: true } });
  if (!t) throw new AppError("El token no existe.", 404);
  return t;
}

/** Orden: activos primero (los que vencen antes, arriba); después vencidos y revocados, los más recientes arriba. */
export async function listarTokens(): Promise<TokenDTO[]> {
  const ahora = new Date();
  const filas = await prisma.tokenApi.findMany({ where: { eliminado_en: null }, select: tokenSelect });
  const nombres = await nombresDe(filas.map((f) => f.creado_por));
  return filas
    .map((f) => toDTO(f, nombres, ahora))
    .sort((a, b) => {
      const aa = a.estado === "ACTIVO";
      const ba = b.estado === "ACTIVO";
      if (aa !== ba) return aa ? -1 : 1;
      return aa ? a.vence_en.localeCompare(b.vence_en) : b.vence_en.localeCompare(a.vence_en);
    });
}

/** Usuarios activos cuyo rol tiene `mcp.usar`: el selector del alta. */
export async function listarUsuariosElegibles() {
  const us = await prisma.usuario.findMany({
    where: { activo: true, rol: { permisos: { some: { permiso_clave: PERMISOS.MCP_USAR } } } },
    orderBy: [{ nombre: "asc" }, { apellido: "asc" }],
    select: { id: true, nombre: true, apellido: true, rol: { select: { nombre: true } } },
  });
  return us.map((u) => ({ id: u.id, nombre_completo: nombreCompleto(u), rol: u.rol.nombre }));
}

async function assertUsuarioElegible(usuarioId: string) {
  const u = await prisma.usuario.findUnique({
    where: { id: usuarioId },
    select: { activo: true, rol: { select: { permisos: { where: { permiso_clave: PERMISOS.MCP_USAR }, select: { permiso_clave: true } } } } },
  });
  if (!u) throw new AppError("El usuario no existe.", 400);
  if (!u.activo) throw new AppError("El usuario está inactivo.", 400);
  if (u.rol.permisos.length === 0) throw new AppError("El rol de ese usuario no puede usar el MCP.", 400);
}

async function crearFila(tx: Prisma.TransactionClient, d: { usuarioId: string; nombre: string; dias: number; actorId: string }) {
  const g = generarToken();
  const fila = await tx.tokenApi.create({
    data: {
      usuario_id: d.usuarioId,
      nombre: d.nombre,
      prefijo: g.prefijo,
      hash: g.hash,
      creado_por: d.actorId,
      vence_en: sumarDias(new Date(), d.dias),
    },
    select: { id: true },
  });
  return { id: fila.id, secreto: g.secreto };
}

export async function crearToken(input: { usuario_id: string; nombre: string; dias?: number }, actorId: string) {
  await assertUsuarioElegible(input.usuario_id);
  const { id, secreto } = await prisma.$transaction((tx) =>
    crearFila(tx, { usuarioId: input.usuario_id, nombre: input.nombre, dias: input.dias ?? DIAS_TOKEN_POR_DEFECTO, actorId }),
  );
  return { token: await dtoDe(id), secreto };
}

/** Revoca el token anterior (si seguía activo) y crea uno nuevo para el mismo usuario y con el mismo nombre. */
export async function regenerarToken(id: string, input: { dias?: number }, actorId: string) {
  const anterior = await getToken(id);
  await assertUsuarioElegible(anterior.usuario_id);
  const { id: nuevoId, secreto } = await prisma.$transaction(async (tx) => {
    if (!anterior.revocado_en) await tx.tokenApi.update({ where: { id }, data: { revocado_en: new Date(), revocado_por: actorId } });
    return crearFila(tx, { usuarioId: anterior.usuario_id, nombre: anterior.nombre, dias: input.dias ?? DIAS_TOKEN_POR_DEFECTO, actorId });
  });
  return { token: await dtoDe(nuevoId), secreto };
}

/** Cambia el vencimiento (extender o acortar). 409 si el token está revocado. */
export async function extenderToken(id: string, venceEn: string) {
  const t = await getToken(id);
  if (t.revocado_en) throw new AppError("El token está revocado: regeneralo para tener uno nuevo.", 409);
  const vence = new Date(venceEn);
  const problema = validarVencimiento(vence);
  if (problema) throw new AppError(problema, 400);
  await prisma.tokenApi.update({ where: { id }, data: { vence_en: vence } });
  return dtoDe(id);
}

/** Idempotente: si ya estaba revocado no cambia nada. */
export async function revocarToken(id: string, actorId: string) {
  const t = await getToken(id);
  if (!t.revocado_en) await prisma.tokenApi.update({ where: { id }, data: { revocado_en: new Date(), revocado_por: actorId } });
  return dtoDe(id);
}

/** Borrado lógico; si estaba activo, además lo revoca. */
export async function eliminarToken(id: string, actorId: string) {
  const t = await getToken(id);
  const ahora = new Date();
  await prisma.tokenApi.update({
    where: { id },
    data: { eliminado_en: ahora, ...(t.revocado_en ? {} : { revocado_en: ahora, revocado_por: actorId }) },
  });
}
