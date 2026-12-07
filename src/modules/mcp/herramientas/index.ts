import type { HerramientaMcp } from "../herramienta";
import { buscarOrdenes, detalleModulo, detalleOrden, detallePedido } from "./ordenes";
import { buscarPedidos } from "./buscar-pedidos";
import { faltantesDocumentacion } from "./documentacion";
import { avanceTermolaminado, indicadoresPlanillas, registrosPlanilla } from "./planillas";
import { planificacion } from "./planificacion";
import { consumoPlacas } from "./placas";
import { cargarOrden, prepararSubida, previsualizarOrdenHerramienta } from "./carga";
import { identificarAluminio } from "./aluminio";

// Catálogo de herramientas del MCP (diseño.md §22). El servidor registra, por cada request, solo las que el usuario
// del token puede usar (ver herramienta.ts). Agregar acá cada herramienta nueva.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const HERRAMIENTAS: HerramientaMcp<any>[] = [
  buscarOrdenes,
  detalleOrden,
  detallePedido,
  detalleModulo,
  buscarPedidos,
  identificarAluminio,
  faltantesDocumentacion,
  avanceTermolaminado,
  registrosPlanilla,
  indicadoresPlanillas,
  planificacion,
  consumoPlacas,
  previsualizarOrdenHerramienta,
  cargarOrden,
  prepararSubida,
];
