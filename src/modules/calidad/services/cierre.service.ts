import { Prisma } from "@prisma/client";
import { prisma } from "../../../config/prisma";
import { AppError } from "../../../utils/AppError";
import type { UsuarioAutenticado } from "../../auth/auth.middleware";
import { exigirAccesoParte } from "../acceso-calidad";
import { pedidoTerminadoDTO, pedidoTerminadoInclude, reclamoDTO, reclamoInclude } from "../dto";
import { totalModulos, type ReclamoInput } from "../reclamo";
import { validarMotivos } from "./motivos.service";
import { asegurarParte } from "./partes.service";
import { mismoCodigo, pedidoVigente } from "./pedidos";

// Pedidos terminados en Fin de línea y reclamos del parte (diseño.md §23.1).

const yaTerminado = () => new AppError("Este pedido ya figura como terminado.", 409);
const esUnico = (e: unknown) => e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002";

export async function terminarPedido(u: UsuarioAutenticado, estacionId: string, fecha: string, body: { pedido_codigo: string; cliente?: string | null }) {
  const parte = await asegurarParte(u, estacionId, fecha);
  const pedido = await pedidoVigente(body.pedido_codigo);
  const codigo = pedido?.codigo_pedido ?? body.pedido_codigo.trim().toUpperCase();
  if (await prisma.calidadPedidoTerminado.findFirst({ where: { pedido_codigo: mismoCodigo(codigo), anulado_en: null }, select: { id: true } })) throw yaTerminado();
  try {
    const t = await prisma.calidadPedidoTerminado.create({
      data: { parte_id: parte.id, pedido_codigo: codigo, pedido_id: pedido?.id ?? null, cliente: body.cliente ?? pedido?.nombreComercial ?? null, confirmado_por: u.id },
      include: pedidoTerminadoInclude,
    });
    return pedidoTerminadoDTO(t);
  } catch (e) {
    if (esUnico(e)) throw yaTerminado();
    throw e;
  }
}

export async function anularPedidoTerminado(u: UsuarioAutenticado, id: string) {
  const t = await prisma.calidadPedidoTerminado.findUnique({ where: { id }, include: { parte: { select: { estacion_trabajo_id: true } } } });
  if (!t) throw new AppError("Pedido terminado no encontrado.", 404);
  await exigirAccesoParte(u, t.parte, "FIN_DE_LINEA");
  const r = await prisma.calidadPedidoTerminado.updateMany({ where: { id, anulado_en: null }, data: { anulado_en: new Date(), anulado_por: u.id } });
  if (r.count === 0) throw new AppError("Este pedido terminado ya estaba anulado.", 409);
  return pedidoTerminadoDTO(await prisma.calidadPedidoTerminado.findUniqueOrThrow({ where: { id }, include: pedidoTerminadoInclude }));
}

const detalleData = (body: ReclamoInput) =>
  body.modulos.map((m, orden) => ({
    cantidad: m.cantidad, tipo: m.tipo, acabado: m.acabado, modelo: m.modelo ?? null,
    id_escena: m.id_escena ?? null, descripcion: m.descripcion ?? null, capitulo: m.capitulo ?? null, motivo_id: m.motivo_id, orden,
  }));

export async function crearReclamo(u: UsuarioAutenticado, estacionId: string, fecha: string, body: ReclamoInput) {
  const parte = await asegurarParte(u, estacionId, fecha, "RECLAMOS");
  await validarMotivos(body.modulos.map((m) => m.motivo_id));
  const r = await prisma.calidadReclamo.create({
    data: {
      parte_id: parte.id, codigo: body.codigo, pedido_original: body.pedido_recorte ?? null, modulos: totalModulos(body.modulos),
      observaciones: body.observaciones ?? null, creado_por: u.id, detalle: { create: detalleData(body) },
    },
    include: reclamoInclude,
  });
  return reclamoDTO(r);
}

async function reclamoConAcceso(u: UsuarioAutenticado, id: string) {
  const r = await prisma.calidadReclamo.findUnique({ where: { id }, include: { parte: { select: { estacion_trabajo_id: true } } } });
  if (!r || r.eliminado_en) throw new AppError("Reclamo no encontrado.", 404);
  await exigirAccesoParte(u, r.parte, "RECLAMOS");
}

export async function editarReclamo(u: UsuarioAutenticado, id: string, body: ReclamoInput) {
  await reclamoConAcceso(u, id);
  // Se leen antes de borrar el detalle: un motivo dado de baja se acepta si este reclamo ya lo tenía.
  const previos = await prisma.calidadReclamoModulo.findMany({ where: { reclamo_id: id, motivo_id: { not: null } }, select: { motivo_id: true } });
  await validarMotivos(body.modulos.map((m) => m.motivo_id), new Set(previos.map((p) => p.motivo_id!)));
  const [, r] = await prisma.$transaction([
    prisma.calidadReclamoModulo.deleteMany({ where: { reclamo_id: id } }),
    prisma.calidadReclamo.update({
      where: { id },
      data: {
        codigo: body.codigo, pedido_original: body.pedido_recorte ?? null, modulos: totalModulos(body.modulos),
        observaciones: body.observaciones ?? null, detalle: { create: detalleData(body) },
      },
      include: reclamoInclude,
    }),
  ]);
  return reclamoDTO(r);
}

export async function eliminarReclamo(u: UsuarioAutenticado, id: string) {
  await reclamoConAcceso(u, id);
  await prisma.calidadReclamo.update({ where: { id }, data: { eliminado_en: new Date() } });
}
