import { teowinQuery } from "../../config/teowin";
import { AppError } from "../../utils/AppError";
import { lineaDeCatalogo } from "../sync/linea-producto";
import { SQL_MODULOS, type FilaPedidoTeowin } from "../calidad/pedido-teowin";
import { clasificarArmado } from "./clasificar-armado";
import { cajonesDePartida } from "./cajones-partida";

// Módulos de un pedido de recorte de TeoWin para precargar el reclamo de Armado (diseño.md §24.8). Solo SELECT.

export function mapearModuloArmado(r: FilaPedidoTeowin) {
  const desc = (r.descripcion_partida ?? "").replace(/\r/g, "");
  const titulo = (r.titulo_partida ?? "").split("\n")[0].trim() || desc.split("\n").find((l) => l.trim())?.trim() || "";
  const capitulo = r.capitulo?.trim() || null;
  return {
    id_escena: r.id_escena,
    descripcion: titulo,
    capitulo,
    tipo_armado: clasificarArmado(lineaDeCatalogo(r.id_catalogo), capitulo, desc || titulo).tipo_armado,
    cajones: cajonesDePartida(desc), // por módulo; sin número en el texto no se sabe (no se consulta el despiece del pedido de recorte)
  };
}

export async function modulosDePedidoTeowinArmado(codigo: string) {
  let filas: FilaPedidoTeowin[];
  try {
    filas = await teowinQuery<FilaPedidoTeowin>(SQL_MODULOS, { codigo });
  } catch (e) {
    console.error("[armado] TeoWin falló al traer el pedido de recorte:", e instanceof Error ? e.message : e);
    throw new AppError("No se pudo consultar TeoWin. Probá de nuevo en un rato.", 502);
  }
  if (filas.length === 0) throw new AppError(`El pedido ${codigo} no está en TeoWin o no tiene módulos.`, 404);
  return filas.map(mapearModuloArmado);
}
