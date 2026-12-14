export interface TeowinOrdenCabecera {
  numeroOrden: number;
  numeroOrdenCustom: string;
  descripcion: string;
}

export interface TeowinDespieceRow {
  orden_fabricacion: number;
  pedido: string;
  modulo_id: number;
  pieza_tipo_id: number;
  familia: string;
  articulo: string;
  color: string;
  idCatalogo: number;
  /** Medidas de CORTE: las del tablero hijo directo de la pieza (regla del tablero). */
  medida1: number;
  medida2: number;
  unidades: number;
  idunico: number | null;
  pieza_descripcion: string | null;
  /** Familia del tablero hijo (AGL, MDF, FBP, CHAP, COMPA). */
  tablero_familia: string;
  /** Familia/artículo del padre directo de la pieza (para detectar patas curvas). */
  padre_familia: string | null;
  padre_articulo: string | null;
  /** Calculado en TS (termolaminado.ts): el tablero es MDF y no es una pata curva. */
  se_termolamina: boolean;
}

export interface TeowinPedidoInfo {
  codigo_pedido: string;
  referencia: string;
  nombreComercial: string | null;
}

export interface TeowinModuloInfo {
  modulo_id: number;
  familia_mueble: string;
  articulo_mueble: string;
  descripcion_mueble: string | null;
  L: number | null;
  H: number | null;
  P: number | null;
  /** Catálogo de la fila raíz del módulo (3 = Cocinas, 4 = Placares): define Modulo.linea. */
  idCatalogo: number | null;
}

/** Partida de TeoWin (fila de tpresupuestoLineas) de la raíz de un módulo, tal como sale de la consulta. */
export interface TeowinPartidaRow {
  orden_fabricacion: number;
  pedido: string;
  modulo_id: number;
  partida_linea: number;
  uds: number | null;
  referencia: string;
  descripcion_partida: string | null;
  titulo_partida: string | null;
  L: number | null;
  H: number | null;
  P: number | null;
  variantes: number | null;
  precio_unitario: number | null;
  total: number | null;
  capitulo: string | null;
}

/** Módulo raíz de una orden cuyo artículo está oculto en 3D en TeoWin (tarticulo.invisible3D = 1): TeoWin no lo despieza. */
export interface TeowinModuloOculto3D {
  pedido: string;
  modulo_id: number;
  familia: string;
  articulo: string;
  descripcion: string | null;
}
