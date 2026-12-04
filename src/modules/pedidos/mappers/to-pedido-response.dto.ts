import type { LineaProducto, ModuloTermoSinCorte, Pedido } from "@prisma/client";
import type { PedidoResponseDTO } from "../dtos/pedido-response.dto";
import { lineasDeModulos } from "../../sync/linea-producto";
import { totalTermo } from "../../sync/termolaminado";

export function toPedidoResponseDTO(
  pedido: Pedido & {
    modulos: { id: string; linea: LineaProducto; estado?: string; termo_cantidad: number | null }[];
    /** Solo los vigentes (eliminado_en null). */
    modulosTermoSinCorte: ModuloTermoSinCorte[];
  },
): PedidoResponseDTO {
  return {
    id: pedido.id,
    codigo_pedido: pedido.codigo_pedido,
    referencia: pedido.referencia,
    nombreComercial: pedido.nombreComercial,
    estado: pedido.estado,
    modulosCount: pedido.modulos.length,
    termo_total: totalTermo([
      ...pedido.modulos.filter((m) => m.estado !== "ELIMINADO").map((m) => m.termo_cantidad),
      ...pedido.modulosTermoSinCorte.map((m) => m.termo_cantidad),
    ]),
    modulos_sin_corte: pedido.modulosTermoSinCorte.map((m) => ({
      id: m.id,
      modulo_id: m.idEscena,
      descripcion: m.descripcion,
      termo_despiece: m.termo_despiece,
      termo_partida: m.termo_partida,
      termo_cantidad: m.termo_cantidad,
      termo_origen: m.termo_origen,
      termo_resuelto_por: m.termo_resuelto_por,
      termo_resuelto_en: m.termo_resuelto_en.toISOString(),
    })),
    lineas: lineasDeModulos(pedido.modulos),
  };
}
