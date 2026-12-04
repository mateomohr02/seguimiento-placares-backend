import type { LineaProducto } from "@prisma/client";

/** Partida de TeoWin del módulo (detalle del presupuesto). */
export interface PartidaResponseDTO {
  unidades: number;
  referencia: string;
  titulo: string | null;
  /** Texto multilínea con \n, sin saltos finales. */
  descripcion: string;
  largo: number | null;
  alto: number | null;
  profundidad: number | null;
  capitulo: string | null;
  /** Importes: solo si el usuario tiene el permiso `modulos.precios`; si no, las claves no existen. */
  variantes?: number | null;
  precio?: number | null;
  total?: number | null;
}

export interface ModuloResponseDTO {
  id: string;
  idEscena: number;
  descripcion: string;
  /** Línea de producto del módulo: PLACARES (catálogo 4) o COCINAS (catálogo 3). */
  linea: LineaProducto;
  estado: string;
  despieceTiposCount: number;
  /** Piezas a termolaminar resueltas al cargar la orden; null en órdenes cargadas antes de esta función. */
  termo_cantidad: number | null;
  /** Cómo se resolvió: COINCIDE | DESPIECE | PARTIDA | MANUAL (null si no hay dato). */
  termo_origen: string | null;
  /** Lo que daba el despiece y lo que daba la partida (para mostrar la diferencia). */
  termo_despiece: number | null;
  termo_partida: number | null;
  /** Quién y cuándo resolvió una diferencia (null si coincidían o no hay dato). */
  termo_resuelto_por: string | null;
  termo_resuelto_en: string | null;
  /** null si el módulo no tiene partida cargada. */
  partida: PartidaResponseDTO | null;
}
