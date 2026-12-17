// Claves de permiso (tabla `permiso`). Qué rol tiene cuál vive en la tabla
// `rol_permiso` (se edita desde la base); acá solo se nombran las funcionalidades.
export const PERMISOS = {
  PRODUCCION_VER: "produccion.ver",
  PIEZAS_MARCAR: "piezas.marcar",
  DOCUMENTACION_VER: "documentacion.ver",
  DOCUMENTACION_ANOTAR: "documentacion.anotar",
  ANOTACIONES_ELIMINAR: "documentacion.anotaciones.eliminar",
  DOCUMENTACION_GESTIONAR: "documentacion.gestionar",
  ORDENES_GESTIONAR: "ordenes.gestionar",
  USUARIOS_GESTIONAR: "usuarios.gestionar",
  PLANILLAS_COMPLETAR: "planillas.completar",
  PLANILLAS_VER: "planillas.ver",
  PLANILLAS_INDICADORES: "planillas.indicadores",
  PLANILLAS_CONFIGURAR: "planillas.configurar",
  /** Completar el parte diario de Fin de línea de Calidad (diseño.md §23). */
  CALIDAD_CONTROLAR: "calidad.controlar",
  /** Completar el parte diario de Armado (diseño.md §24). */
  ARMADO_CONTROLAR: "armado.controlar",
  /** Ver los indicadores de Calidad. */
  CALIDAD_INDICADORES: "calidad.indicadores",
  /** Ver los importes de la partida de un módulo (variantes, precio, total): solo gestión. */
  MODULOS_PRECIOS: "modulos.precios",
  /** Usar el MCP con un token de API (consultas). */
  MCP_USAR: "mcp.usar",
  /** Cargar datos por el MCP (órdenes, documentos, planos, escenas y hojas de corte): solo admin. */
  MCP_CARGAR: "mcp.cargar",
  /** Crear, regenerar, extender, revocar y eliminar tokens de API del MCP: solo admin. */
  TOKENS_GESTIONAR: "tokens.gestionar",
} as const;

export type Permiso = (typeof PERMISOS)[keyof typeof PERMISOS];
