import { prisma } from "../../../config/prisma";
import { totalTermo } from "../../sync/termolaminado";

// Total de piezas a termolaminar de un pedido: suma de `termo_cantidad` de sus módulos vigentes (no ELIMINADO) más la
// de sus módulos sin piezas de corte vigentes (modulo_termo_sin_corte, eliminado_en IS NULL),
// de pedidos y órdenes vigentes con ese código (sin distinguir mayúsculas). Es el valor que quedó resuelto al
// cargar la orden (ver sync-orden.service.ts). Devuelve null si el pedido no existe vigente o si todos sus
// módulos tienen termo_cantidad NULL (y no hay módulos sin corte) (órdenes cargadas antes de esta función).
export async function totalTermolaminadoDePedido(codigoPedido: string): Promise<number | null> {
  const codigo = codigoPedido.trim();
  if (!codigo) return null;
  const modulos = await prisma.modulo.findMany({
    where: {
      estado: { not: "ELIMINADO" },
      pedido: {
        codigo_pedido: { equals: codigo, mode: "insensitive" },
        estado: { not: "ELIMINADO" },
        orden: { estado: { not: "ELIMINADO" } },
      },
    },
    select: { termo_cantidad: true },
  });
  const sinCorte = await prisma.moduloTermoSinCorte.findMany({
    where: {
      eliminado_en: null,
      pedido: {
        codigo_pedido: { equals: codigo, mode: "insensitive" },
        estado: { not: "ELIMINADO" },
        orden: { estado: { not: "ELIMINADO" } },
      },
    },
    select: { termo_cantidad: true },
  });
  return totalTermo([...modulos, ...sinCorte].map((m) => m.termo_cantidad));
}
