import { teowinQuery } from "../../config/teowin";
import { AppError } from "../../utils/AppError";
import { CATALOGOS_SINCRONIZADOS } from "../sync/linea-producto";
import { clasificarDesdePartida } from "./clasificar-modulo";
import { ACABADOS_RECLAMO, TIPOS_MODULO_RECLAMO } from "./reclamo";

// Módulos de un pedido de recorte de TeoWin para precargar el reclamo. Solo SELECT.

type Tipo = (typeof TIPOS_MODULO_RECLAMO)[number];
type Acabado = (typeof ACABADOS_RECLAMO)[number];

const sinAcentos = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toUpperCase();

export function tipoDesdeCapitulo(capitulo: string | null): Tipo {
  if (!capitulo) return "OTRO";
  const c = sinAcentos(capitulo).trim();
  if (c.includes("ALTOS")) return "ALACENA";
  if (c.includes("BAJOS")) return "BAJO";
  if (c.includes("COLUMNA")) return "COLUMNA";
  if (c.includes("PLACAR")) return "PLACARD";
  if (c.includes("PLACA")) return "PLACA";
  return "OTRO";
}

export interface FilaPedidoTeowin {
  id_escena: number;
  descripcion_partida: string | null;
  titulo_partida: string | null;
  cantidad: number | null;
  capitulo: string | null;
  /** Catálogo de la fila raíz (3 cocinas, 4 placares): lo usa Armado para clasificar. */
  id_catalogo?: number | null;
}

export function mapearModulo(r: FilaPedidoTeowin) {
  const desc = (r.descripcion_partida ?? "").replace(/\r/g, "");
  const clase = clasificarDesdePartida("PLACARES", { capitulo: r.capitulo, descripcion: desc });
  const titulo = (r.titulo_partida ?? "").split("\n")[0].trim() || desc.split("\n").find((l) => l.trim())?.trim() || "";
  return {
    id_escena: r.id_escena,
    descripcion: titulo,
    cantidad: r.cantidad && r.cantidad > 0 ? Math.round(r.cantidad) : 1,
    tipo: tipoDesdeCapitulo(r.capitulo),
    // Misma regla que los controles (diseño.md §23.25); el valor viejo VIDRIO ya no se genera.
    acabado: (clase.terminacion ?? "MELAMINA") as Acabado,
    modelo: clase.modelo,
    capitulo: r.capitulo?.trim() || null,
  };
}

// Misma lógica de partida y capítulo que sync/teowin-orden.queries.ts (fetchPartidasDeOrden), filtrando por presupuesto.
export const SQL_MODULOS = `SELECT
    d.idEscena AS id_escena,
    d.idCatalogo AS id_catalogo,
    l.cantidad AS cantidad,
    CAST(l.descripcion AS varchar(max))   AS descripcion_partida,
    CAST(l.descripcion3D AS varchar(200)) AS titulo_partida,
    CAST(COALESCE(cap.descripcion, cap0.descripcion) AS varchar(255)) AS capitulo
 FROM tdespieceLineaPresupuesto d
 JOIN tpresupuestoLineas l
     ON l.codigoPresupuesto = d.presupuesto AND l.codigo = d.lineaPresupuesto
 OUTER APPLY (
     SELECT TOP 1 f.codigo
     FROM tArticuloCapituloPatron a
     JOIN tFamiliaCapituloPatron f ON f.id = a.idFamiliaCapituloPatron
     WHERE a.familia = d.familia AND a.articulo = d.articulo AND a.idCatalogo = d.idCatalogo
 ) pa
 OUTER APPLY (
     SELECT TOP 1 f.codigo
     FROM tFamiliaCapituloPatron f
     WHERE f.familia = d.familia AND f.idCatalogo = d.idCatalogo
     ORDER BY f.orden, f.id
 ) pf
 LEFT JOIN tCapitulos cap
     ON cap.codPresupuesto = d.presupuesto AND cap.capituloPatron = COALESCE(pa.codigo, pf.codigo)
 LEFT JOIN tCapitulos cap0
     ON cap0.codPresupuesto = d.presupuesto AND cap0.codigo = 0
 WHERE d.presupuesto = @codigo AND d.codigoPadre = -1
   AND d.idCatalogo IN (${CATALOGOS_SINCRONIZADOS.join(", ")})
 ORDER BY d.idEscena`;

export async function modulosDePedidoTeowin(codigo: string) {
  let filas: FilaPedidoTeowin[];
  try {
    filas = await teowinQuery<FilaPedidoTeowin>(SQL_MODULOS, { codigo });
  } catch (e) {
    console.error("[calidad] TeoWin falló al traer el pedido de recorte:", e instanceof Error ? e.message : e);
    throw new AppError("No se pudo consultar TeoWin. Probá de nuevo en un rato.", 502);
  }
  if (filas.length === 0) throw new AppError(`El pedido ${codigo} no está en TeoWin o no tiene módulos.`, 404);

  // El cliente es un dato accesorio: si no se puede traer, el pedido se devuelve igual.
  let cliente: string | null = null;
  try {
    const c = await teowinQuery<{ nombreComercial: string | null }>(
      `SELECT c.nombreComercial FROM tpedido p LEFT JOIN tcliente c ON c.codigo = p.codigo_cliente WHERE p.codigo_pedido = @codigo`,
      { codigo },
    );
    cliente = c[0]?.nombreComercial?.trim() || null;
  } catch {
    cliente = null;
  }
  return { pedido_codigo: codigo, cliente, modulos: filas.map(mapearModulo) };
}
