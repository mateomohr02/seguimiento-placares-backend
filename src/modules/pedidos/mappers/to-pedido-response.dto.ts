import type { LineaProducto, Pedido } from "@prisma/client";
import type { PedidoResponseDTO } from "../dtos/pedido-response.dto";
import { lineasDeModulos } from "../../sync/linea-producto";
import { totalTermo } from "../../sync/termolaminado";

export function toPedidoResponseDTO(
  pedido: Pedido & { modulos: { id: string; linea: LineaProducto; estado?: string; termo_cantidad: number | null }[] },
): PedidoResponseDTO {
  return {
    id: pedido.id,
    codigo_pedido: pedido.codigo_pedido,
    referencia: pedido.referencia,
    nombreComercial: pedido.nombreComercial,
    estado: pedido.estado,
    modulosCount: pedido.modulos.length,
    termo_total: totalTermo(pedido.modulos.filter((m) => m.estado !== "ELIMINADO").map((m) => m.termo_cantidad)),
    lineas: lineasDeModulos(pedido.modulos),
  };
}
