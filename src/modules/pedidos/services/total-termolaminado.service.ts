import { prisma } from "../../../config/prisma";

// Total de piezas a termolaminar de un pedido: suma de `termo_cantidad` de sus módulos vigentes (no ELIMINADO),
// de pedidos y órdenes vigentes con ese código (sin distinguir mayúsculas). Es el valor que quedó resuelto al
// cargar la orden (ver sync-orden.service.ts). Devuelve null si el pedido no existe vigente o si todos sus
// módulos tienen termo_cantidad NULL (órdenes cargadas antes de esta función).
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
  let total: number | null = null;
  for (const m of modulos) if (m.termo_cantidad !== null) total = (total ?? 0) + m.termo_cantidad;
  return total;
}
