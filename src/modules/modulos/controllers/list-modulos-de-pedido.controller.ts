import { catchAsync } from "../../../utils/catchAsync";
import { sendResponse } from "../../../utils/ApiResponse";
import { parseIdParam } from "../../../utils/parseIdParam";
import { getPedido } from "../../pedidos/services/get-pedido.service";
import { listModulosDePedido } from "../services/list-modulos-de-pedido.service";
import { puedeVerPrecios } from "../puede-ver-precios";
import { armadoDeModulos } from "../../armado/modulos-armado";
import { calidadDeModulos } from "../../calidad/modulos-calidad";
import { toModuloResponseDTO } from "../mappers/to-modulo-response.dto";

export const listModulosDePedidoController = catchAsync(async (req, res) => {
  const pedidoId = parseIdParam(req.params.id);
  const pedido = await getPedido(pedidoId);
  const modulos = await listModulosDePedido(pedidoId);
  const calidad = await calidadDeModulos(pedido.codigo_pedido, modulos.map((m) => m.idEscena));
  const armado = await armadoDeModulos(pedido.codigo_pedido, modulos.map((m) => m.idEscena));
  return sendResponse(res, 200, modulos.map((m) => toModuloResponseDTO(m, puedeVerPrecios(req.usuario), calidad.get(m.idEscena) ?? null, armado.get(m.idEscena) ?? null)));
});
