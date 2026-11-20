import type { LineaProducto } from "@prisma/client";

export interface PedidoResponseDTO {
  id: string;
  codigo_pedido: string;
  referencia: string;
  nombreComercial: string;
  estado: string;
  modulosCount: number;
  /** Total de piezas a termolaminar del pedido (suma de sus módulos); null si no hay dato (órdenes cargadas antes de esta función). */
  termo_total: number | null;
  /** Líneas de producto del pedido (derivadas de sus módulos), en orden PLACARES, COCINAS. */
  lineas: LineaProducto[];
}
