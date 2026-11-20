import type { LineaProducto } from "@prisma/client";

export interface ModuloSinCorteDTO {
  id: string;
  /** idEscena de TeoWin. */
  modulo_id: number;
  descripcion: string;
  termo_despiece: number;
  termo_partida: number;
  /** Cantidad resuelta que suma al total del pedido. */
  termo_cantidad: number;
  termo_origen: string;
  termo_resuelto_por: string;
  termo_resuelto_en: string;
}

export interface PedidoResponseDTO {
  id: string;
  codigo_pedido: string;
  referencia: string;
  nombreComercial: string;
  estado: string;
  modulosCount: number;
  /** Total de piezas a termolaminar del pedido (suma de sus módulos); null si no hay dato (órdenes cargadas antes de esta función). */
  termo_total: number | null;
  /**
   * Módulos con termolaminado en la partida y sin piezas de corte (no son módulos de corte: no cuentan en modulosCount
   * ni en los estados). Su `termo_cantidad` ya está sumada en `termo_total`.
   */
  modulos_sin_corte: ModuloSinCorteDTO[];
  /** Líneas de producto del pedido (derivadas de sus módulos), en orden PLACARES, COCINAS. */
  lineas: LineaProducto[];
}
