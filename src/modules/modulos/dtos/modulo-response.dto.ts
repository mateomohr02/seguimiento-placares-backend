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

/** Módulo controlado por Calidad: se muestra como su estado, el de la estación que lo controló (diseño.md §23.12).
 *  La hora y quién quedan solo en el registro (parte del día) y los indicadores. */
export interface CalidadModuloDTO {
  estado: string;
  color: string | null;
}

/** Módulo armado (Armado Normal vigente): el estado de la estación que lo armó; sin estado asignado, «Armado» (diseño.md §24.8). */
export interface ArmadoModuloDTO {
  estado: string;
  color: string | null;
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
  /** Control de calidad vigente (null = sin controlar). Solo está en las respuestas de la API de módulos, no en las del MCP. */
  calidad?: CalidadModuloDTO | null;
  /** Armado vigente (null = sin armar). Igual que `calidad`: solo en la API de módulos. El frontend muestra calidad ?? armado ?? estado de corte. */
  armado?: ArmadoModuloDTO | null;
}
