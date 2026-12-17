import { catchAsync } from "../../../utils/catchAsync";
import { sendResponse } from "../../../utils/ApiResponse";
import { parseIdParam } from "../../../utils/parseIdParam";
import { getModulo } from "../services/get-modulo.service";
import { puedeVerPrecios } from "../puede-ver-precios";
import { armadoDeModulos } from "../../armado/modulos-armado";
import { calidadDeModulos } from "../../calidad/modulos-calidad";
import { toModuloResponseDTO } from "../mappers/to-modulo-response.dto";

export const getModuloController = catchAsync(async (req, res) => {
  const modulo = await getModulo(parseIdParam(req.params.id));
  const calidad = (await calidadDeModulos(modulo.pedido.codigo_pedido, [modulo.idEscena])).get(modulo.idEscena) ?? null;
  const armado = (await armadoDeModulos(modulo.pedido.codigo_pedido, [modulo.idEscena])).get(modulo.idEscena) ?? null;
  return sendResponse(res, 200, {
    ...toModuloResponseDTO(modulo, puedeVerPrecios(req.usuario), calidad, armado),
    pedido: {
      id: modulo.pedido.id,
      codigo_pedido: modulo.pedido.codigo_pedido,
      nombreComercial: modulo.pedido.nombreComercial,
    },
    orden: {
      id: modulo.pedido.orden.id,
      numeroOrdenCustom: modulo.pedido.orden.numeroOrdenCustom,
    },
  });
});
