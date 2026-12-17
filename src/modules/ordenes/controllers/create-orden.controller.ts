import { catchAsync } from "../../../utils/catchAsync";
import { sendResponse } from "../../../utils/ApiResponse";
import { syncOrdenFromTeowin } from "../services/sync-orden.service";
import { previsualizarOrden } from "../services/preparar-orden.service";
import { toOrdenResponseDTO } from "../mappers/to-orden-response.dto";
import type { CargarOrdenSchemaType, CreateOrdenSchemaType } from "../schemas/create-orden.schema";

// POST /ordenes/previsualizar: lee TeoWin y devuelve lo que se cargaría (con el termolaminado por módulo); no escribe nada.
export const previsualizarOrdenController = catchAsync(async (req, res) => {
  const { codigoOrdenFabricacion } = req.body as CreateOrdenSchemaType;
  return sendResponse(res, 200, await previsualizarOrden(codigoOrdenFabricacion));
});

// POST /ordenes: carga la orden. Si algún módulo con diferencia no trae resolución, 422 y no se escribe nada.
export const createOrdenController = catchAsync(async (req, res) => {
  const { codigoOrdenFabricacion, resoluciones, resoluciones_cajones } = req.body as CargarOrdenSchemaType;
  const orden = await syncOrdenFromTeowin(codigoOrdenFabricacion, resoluciones, req.usuario?.nombre_completo ?? "", resoluciones_cajones);
  return sendResponse(res, 201, toOrdenResponseDTO(orden));
});
