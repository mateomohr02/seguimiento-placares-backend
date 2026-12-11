import { Prisma } from "@prisma/client";
import { prisma } from "../../../config/prisma";
import { AppError } from "../../../utils/AppError";
import { nombreCompleto, type UsuarioAutenticado } from "../../auth/auth.middleware";
import { fechaISO } from "../../planillas/schemas/planilla.schema";
import { versionVigente } from "../../planillas/validar-planilla";
import { exigirEstacionCalidad, fechaDe, puedeCargar, puedeConfigurar, puedeVerTodo, type PlanillaCalidad, esAdmin } from "../acceso-calidad";
import { controlDTO, controlInclude, pedidoTerminadoDTO, pedidoTerminadoInclude, reclamoDTO, reclamoInclude } from "../dto";

// Parte diario de Fin de línea: una por estación de trabajo y día (diseño.md §23.5/§23.6).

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
  const ultima = await prisma.calidadParte.findFirst({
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
const sumarAlUsuario = (u: UsuarioAutenticado, estacionId: string) => puedeCargar(u, estacionId, "FIN_DE_LINEA") && !puedeConfigurar(u);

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

export async function getParte(u: UsuarioAutenticado, estacionId: string, fechaStr: string) {
  const et = await exigirEstacionCalidad(u, estacionId, "VER");
  const fecha = fechaDe(fechaStr);
  const parte = await prisma.calidadParte.findUnique({
    where: { estacion_trabajo_id_fecha: { estacion_trabajo_id: et.id, fecha } },
    include: {
      operarios: { orderBy: { orden: "asc" } },
      controles: { include: controlInclude, orderBy: { controlado_en: "desc" } },
      pedidosTerminados: { include: pedidoTerminadoInclude, orderBy: { confirmado_en: "desc" } },
      reclamos: { where: { eliminado_en: null }, include: reclamoInclude, orderBy: { creado_en: "desc" } },
    },
  });

  const guardados = parte ? parte.operarios.map((o) => ({ usuario_id: o.usuario_id, nombre: o.nombre, bloqueado: o.bloqueado })) : await preseleccion(u, et.id);
  const operarios = await vistaOperarios(u, et.id, guardados);
  const controles = (parte?.controles ?? []).map(controlDTO);
  const vigentes = controles.filter((c) => !c.cancelado_en);
  return {
    id: (parte?.id ?? null) as string | null,
    estacion: { id: et.id, nombre: et.nombre },
    puede_cargar: et.calidad && puedeCargar(u, et.id, "FIN_DE_LINEA"),
    puede_cargar_reclamos: et.reclamos && puedeCargar(u, et.id, "RECLAMOS"),
    fecha: fechaISO(fecha),
    observaciones: parte?.observaciones ?? null,
    version: parte ? parte.actualizado_en.toISOString() : null,
    operarios,
    controles,
    pedidos_terminados: (parte?.pedidosTerminados ?? []).map(pedidoTerminadoDTO),
    reclamos: (parte?.reclamos ?? []).map(reclamoDTO),
    resumen: {
      modulos: vigentes.filter((c) => !c.es_accesorio).length,
      accesorios: vigentes.filter((c) => c.es_accesorio).length,
      no_en_app: vigentes.filter((c) => !c.en_app).length,
      cancelados: controles.length - vigentes.length,
      personas: operarios.filter((o) => o.tildado).length,
    },
  };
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
  const et = await exigirEstacionCalidad(u, estacionId, "FIN_DE_LINEA");
  const fecha = fechaDe(fechaStr);
  const desactualizado = () => new AppError("Este parte cambió en otra pestaña o equipo. Recargá para ver lo último.", 409, { motivo: "PARTE_DESACTUALIZADO" });

  try {
    await prisma.$transaction(async (tx) => {
      const where = { estacion_trabajo_id: et.id, fecha };
      const previa = await tx.calidadParte.findUnique({ where: { estacion_trabajo_id_fecha: where }, select: { id: true } });
      // Dos PUT simultáneos sobre el mismo parte se serializan: se bloquea la fila hasta terminar la transacción.
      if (previa) await tx.$queryRaw`SELECT "id" FROM "calidad_parte" WHERE "id" = ${previa.id}::uuid FOR UPDATE`;
      const existente = await tx.calidadParte.findUnique({ where: { estacion_trabajo_id_fecha: where }, include: { operarios: { orderBy: { orden: "asc" } } } });

      if (!versionVigente(existente?.actualizado_en ?? null, body.version)) throw desactualizado();
      if (!existente && !et.activa) throw new AppError(`La estación de trabajo ${et.nombre} está inactiva: no se pueden crear partes nuevos.`, 409);

      const operarios = await resolverOperarios(tx, u, et.id, existente?.operarios ?? [], body.operarios);
      const observaciones = body.observaciones === undefined ? existente?.observaciones ?? null : body.observaciones;
      const ahora = new Date();
      const parteId = existente
        ? (await tx.calidadParte.update({ where: { id: existente.id }, data: { observaciones, actualizado_en: ahora }, select: { id: true } })).id
        : (await tx.calidadParte.create({ data: { ...where, observaciones, creado_por: u.id, actualizado_en: ahora }, select: { id: true } })).id;

      await tx.calidadParteOperario.deleteMany({ where: { parte_id: parteId } });
      await tx.calidadParteOperario.createMany({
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

/** El parte del día (lo crea si no existe, sin tocar su versión). Usado al escanear y al cargar pedidos terminados o reclamos. */
export async function asegurarParte(u: UsuarioAutenticado, estacionId: string, fechaStr: string, planilla: PlanillaCalidad = "FIN_DE_LINEA") {
  const et = await exigirEstacionCalidad(u, estacionId, planilla);
  const fecha = fechaDe(fechaStr);
  const where = { estacion_trabajo_id_fecha: { estacion_trabajo_id: et.id, fecha } };
  const existente = await prisma.calidadParte.findUnique({ where, select: { id: true } });
  if (existente) return existente;
  if (!et.activa) throw new AppError(`La estación de trabajo ${et.nombre} está inactiva: no se pueden crear partes nuevos.`, 409);
  try {
    return await prisma.calidadParte.create({ data: { estacion_trabajo_id: et.id, fecha, creado_por: u.id }, select: { id: true } });
  } catch (e) {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") return prisma.calidadParte.findUniqueOrThrow({ where, select: { id: true } });
    throw e;
  }
}

/** Estaciones activas con la planilla (Fin de línea o Reclamos) visibles para el usuario: las suyas, o todas con rol de supervisión. */
export async function listarEstaciones(u: UsuarioAutenticado, planilla: PlanillaCalidad = "FIN_DE_LINEA") {
  const campo = planilla === "FIN_DE_LINEA" ? "calidad" : "reclamos";
  const propias = u.estaciones.filter((x) => x[campo]).map((x) => x.id);
  const e = await prisma.estacionTrabajo.findMany({
    where: { activa: true, [campo]: true, ...(puedeVerTodo(u) ? {} : { id: { in: propias } }) },
    select: { id: true, nombre: true },
    orderBy: { nombre: "asc" },
  });
  return e.map((x) => ({ ...x, puede_cargar: esAdmin(u) || propias.includes(x.id) }));
}
