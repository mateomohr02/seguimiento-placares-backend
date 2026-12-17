import { Prisma } from "@prisma/client";
import { prisma } from "../../../config/prisma";
import { AppError } from "../../../utils/AppError";
import { nombreCompleto, type UsuarioAutenticado } from "../../auth/auth.middleware";
import { fechaISO } from "../../planillas/schemas/planilla.schema";
import { versionVigente } from "../../planillas/validar-planilla";
import { esAdmin, fechaDe, puedeConfigurar, puedeVerTodo } from "../../calidad/acceso-calidad";
import { exigirEstacionArmado, puedeCargar } from "../acceso-armado";
import { registroDTO, registroInclude } from "../dto";
import { resumenDeRegistros } from "../resumen";

// Parte diario de Armado: uno por estación de trabajo y día (diseño.md §24.5). Operarios y guardado: igual que el de Calidad (§23.5).

interface OperarioFila {
  usuario_id: string | null;
  nombre: string;
  bloqueado: boolean;
}

export interface ParteBody {
  observaciones?: string | null;
  operarios: { usuario_id: string | null; nombre: string }[];
  version?: string | null;
}

const MAX_OPERARIOS = 40;

async function miembrosActivos(estacionId: string) {
  const m = await prisma.usuarioEstacionTrabajo.findMany({
    where: { estacion_trabajo_id: estacionId, usuario: { activo: true } },
    select: { usuario: { select: { id: true, nombre: true, apellido: true } } },
  });
  return m.map(({ usuario: x }) => ({ usuario_id: x.id, nombre: nombreCompleto(x) }));
}

/** Parte nuevo: los operarios del último parte de esa estación en el que figuró el usuario (solo los que siguen activos en la estación). */
async function preseleccion(u: UsuarioAutenticado, estacionId: string): Promise<OperarioFila[]> {
  const ultima = await prisma.armadoParte.findFirst({
    where: { estacion_trabajo_id: estacionId, operarios: { some: { usuario_id: u.id } } },
    orderBy: [{ fecha: "desc" }, { actualizado_en: "desc" }],
    select: { operarios: { where: { usuario_id: { not: null } }, orderBy: { orden: "asc" }, select: { usuario_id: true } } },
  });
  if (!ultima) return [];
  const activos = new Map((await miembrosActivos(estacionId)).map((m) => [m.usuario_id, m.nombre]));
  return ultima.operarios.flatMap((o) => {
    const nombre = o.usuario_id ? activos.get(o.usuario_id) : undefined;
    return o.usuario_id && nombre ? [{ usuario_id: o.usuario_id, nombre, bloqueado: false }] : [];
  });
}

// Quien entra al parte (miembro de la estación sin `planillas.configurar`) se suma solo y queda bloqueado.
const sumarAlUsuario = (u: UsuarioAutenticado, estacionId: string) => puedeCargar(u, estacionId) && !puedeConfigurar(u);

async function vistaOperarios(u: UsuarioAutenticado, estacionId: string, guardados: OperarioFila[]) {
  const tildados = guardados.map((o) => ({ ...o }));
  if (sumarAlUsuario(u, estacionId)) {
    const yo = tildados.find((o) => o.usuario_id === u.id);
    if (yo) yo.bloqueado = true;
    else tildados.push({ usuario_id: u.id, nombre: u.nombre_completo, bloqueado: true });
  }
  const filas = new Map<string, { usuario_id: string | null; nombre: string; bloqueado: boolean; tildado: boolean }>();
  for (const m of await miembrosActivos(estacionId)) filas.set(m.usuario_id, { ...m, bloqueado: false, tildado: false });
  const libres: typeof tildados = [];
  for (const o of tildados) {
    if (o.usuario_id) filas.set(o.usuario_id, { ...o, tildado: true });
    else libres.push(o);
  }
  return [...filas.values(), ...libres.map((o) => ({ ...o, tildado: true }))].sort((a, b) => a.nombre.localeCompare(b.nombre, "es"));
}

/** Operarios que quedan al guardar: nuevos = miembros activos; los bloqueados solo los quita `planillas.configurar`; el usuario se suma solo. */
async function resolverOperarios(
  tx: Prisma.TransactionClient,
  u: UsuarioAutenticado,
  estacionId: string,
  previos: OperarioFila[],
  body: ParteBody["operarios"],
): Promise<OperarioFila[]> {
  const puedeCambiar = puedeConfigurar(u);
  const ids = [...new Set(body.flatMap((o) => (o.usuario_id ? [o.usuario_id] : [])))];
  const previosPorId = new Map(previos.filter((p) => p.usuario_id).map((p) => [p.usuario_id as string, p]));

  const nuevosIds = ids.filter((id) => !previosPorId.has(id));
  const personas = nuevosIds.length
    ? await tx.usuario.findMany({
        where: { id: { in: nuevosIds } },
        select: { id: true, nombre: true, apellido: true, activo: true, estaciones: { where: { estacion_trabajo_id: estacionId }, select: { usuario_id: true } } },
      })
    : [];
  const nuevos: OperarioFila[] = nuevosIds.map((id) => {
    const p = personas.find((x) => x.id === id);
    if (!p) throw new AppError("Un operario elegido no existe.", 400);
    if (!p.activo || p.estaciones.length === 0) throw new AppError(`${nombreCompleto(p)} no es un miembro activo de esta estación de trabajo.`, 400);
    return { usuario_id: id, nombre: nombreCompleto(p), bloqueado: false };
  });

  const libres = new Map<string, OperarioFila>();
  for (const o of body) {
    const nombre = o.nombre.trim();
    if (!o.usuario_id && nombre) libres.set(nombre.toLowerCase(), { usuario_id: null, nombre, bloqueado: false });
  }

  const resultado: OperarioFila[] = [
    ...libres.values(),
    ...previos.filter((p) => p.usuario_id && (ids.includes(p.usuario_id) || (p.bloqueado && !puedeCambiar))),
    ...nuevos,
  ];
  if (sumarAlUsuario(u, estacionId)) {
    const yo = resultado.find((o) => o.usuario_id === u.id);
    if (yo) yo.bloqueado = true;
    else resultado.push({ usuario_id: u.id, nombre: u.nombre_completo, bloqueado: true });
  }
  if (resultado.length > MAX_OPERARIOS) throw new AppError(`Demasiados operarios en el parte (máximo ${MAX_OPERARIOS}).`, 400);
  return resultado;
}

export async function guardarParte(u: UsuarioAutenticado, estacionId: string, fechaStr: string, body: ParteBody) {
  const et = await exigirEstacionArmado(u, estacionId, "CARGAR");
  const fecha = fechaDe(fechaStr);
  const desactualizado = () => new AppError("Este parte cambió en otra pestaña o equipo. Recargá para ver lo último.", 409, { motivo: "PARTE_DESACTUALIZADO" });

  try {
    await prisma.$transaction(async (tx) => {
      const where = { estacion_trabajo_id: et.id, fecha };
      const previa = await tx.armadoParte.findUnique({ where: { estacion_trabajo_id_fecha: where }, select: { id: true } });
      // Dos PUT simultáneos sobre el mismo parte se serializan: se bloquea la fila hasta terminar la transacción.
      if (previa) await tx.$queryRaw`SELECT "id" FROM "armado_parte" WHERE "id" = ${previa.id}::uuid FOR UPDATE`;
      const existente = await tx.armadoParte.findUnique({ where: { estacion_trabajo_id_fecha: where }, include: { operarios: { orderBy: { orden: "asc" } } } });

      if (!versionVigente(existente?.actualizado_en ?? null, body.version)) throw desactualizado();
      if (!existente && !et.activa) throw new AppError(`La estación de trabajo ${et.nombre} está inactiva: no se pueden crear partes nuevos.`, 409);

      const operarios = await resolverOperarios(tx, u, et.id, existente?.operarios ?? [], body.operarios);
      const observaciones = body.observaciones === undefined ? existente?.observaciones ?? null : body.observaciones;
      const ahora = new Date();
      const parteId = existente
        ? (await tx.armadoParte.update({ where: { id: existente.id }, data: { observaciones, actualizado_en: ahora }, select: { id: true } })).id
        : (await tx.armadoParte.create({ data: { ...where, observaciones, creado_por: u.id, actualizado_en: ahora }, select: { id: true } })).id;

      await tx.armadoParteOperario.deleteMany({ where: { parte_id: parteId } });
      await tx.armadoParteOperario.createMany({
        data: operarios.map((o, orden) => ({ parte_id: parteId, usuario_id: o.usuario_id, nombre: o.nombre, bloqueado: o.bloqueado, orden })),
      });
    });
  } catch (e) {
    // Otro equipo creó el mismo parte justo antes.
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") throw desactualizado();
    throw e;
  }
  return getParte(u, estacionId, fechaStr);
}

export async function getParte(u: UsuarioAutenticado, estacionId: string, fechaStr: string) {
  const et = await exigirEstacionArmado(u, estacionId, "VER");
  const fecha = fechaDe(fechaStr);
  const parte = await prisma.armadoParte.findUnique({
    where: { estacion_trabajo_id_fecha: { estacion_trabajo_id: et.id, fecha } },
    include: { operarios: { orderBy: { orden: "asc" } }, registros: { include: registroInclude, orderBy: { creado_en: "desc" } } },
  });

  const guardados = parte ? parte.operarios.map((o) => ({ usuario_id: o.usuario_id, nombre: o.nombre, bloqueado: o.bloqueado })) : await preseleccion(u, et.id);
  const operarios = await vistaOperarios(u, et.id, guardados);
  const registros = parte?.registros ?? [];
  return {
    id: (parte?.id ?? null) as string | null,
    estacion: { id: et.id, nombre: et.nombre },
    fecha: fechaISO(fecha),
    observaciones: parte?.observaciones ?? null,
    version: parte ? parte.actualizado_en.toISOString() : null,
    puede_cargar: puedeCargar(u, et.id),
    operarios,
    registros: registros.map(registroDTO),
    resumen: resumenDeRegistros(registros, operarios.filter((o) => o.tildado).length),
  };
}

/** El parte del día (lo crea si no existe, sin tocar su versión). Usado al registrar cualquier cosa. */
export async function asegurarParte(u: UsuarioAutenticado, estacionId: string, fechaStr: string) {
  const et = await exigirEstacionArmado(u, estacionId, "CARGAR");
  const fecha = fechaDe(fechaStr);
  const where = { estacion_trabajo_id_fecha: { estacion_trabajo_id: et.id, fecha } };
  const existente = await prisma.armadoParte.findUnique({ where, select: { id: true } });
  if (existente) return existente;
  if (!et.activa) throw new AppError(`La estación de trabajo ${et.nombre} está inactiva: no se pueden crear partes nuevos.`, 409);
  try {
    return await prisma.armadoParte.create({ data: { estacion_trabajo_id: et.id, fecha, creado_por: u.id }, select: { id: true } });
  } catch (e) {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") return prisma.armadoParte.findUniqueOrThrow({ where, select: { id: true } });
    throw e;
  }
}

/** Estaciones activas con Armado visibles para el usuario: las suyas, o todas con rol de supervisión. */
export async function listarEstaciones(u: UsuarioAutenticado) {
  const propias = u.estaciones.filter((x) => x.armado).map((x) => x.id);
  const e = await prisma.estacionTrabajo.findMany({
    where: { activa: true, armado: true, ...(puedeVerTodo(u) ? {} : { id: { in: propias } }) },
    select: { id: true, nombre: true },
    orderBy: { nombre: "asc" },
  });
  return e.map((x) => ({ ...x, puede_cargar: esAdmin(u) || propias.includes(x.id) }));
}
