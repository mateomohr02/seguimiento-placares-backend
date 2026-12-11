import { prisma } from "../../../config/prisma";

// Búsquedas compartidas: el pedido vigente de la app por código (el más reciente, sin mayúsculas/minúsculas) y su módulo por ID.
export const pedidoVigente = (codigo: string) =>
  prisma.pedido.findFirst({
    where: { codigo_pedido: { equals: codigo, mode: "insensitive" }, estado: { not: "ELIMINADO" }, orden: { estado: { not: "ELIMINADO" } } },
    orderBy: { creado_en: "desc" },
    select: { id: true, codigo_pedido: true, nombreComercial: true },
  });

export const moduloVigente = (pedidoId: string, idEscena: number) =>
  prisma.modulo.findFirst({ where: { pedido_id: pedidoId, idEscena, estado: { not: "ELIMINADO" } }, include: { partida: true } });

export const primeraLinea = (texto: string | null | undefined) => (texto ?? "").split(/\r?\n/)[0].trim();

export const mismoCodigo = (codigo: string) => ({ equals: codigo, mode: "insensitive" as const });
