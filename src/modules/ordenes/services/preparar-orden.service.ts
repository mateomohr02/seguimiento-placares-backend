import { prisma } from "../../../config/prisma";
import { AppError } from "../../../utils/AppError";
import {
  fetchModulosDePedido,
  fetchModulosOcultos3D,
  fetchOrdenCabecera,
  fetchOrdenDespiece,
  fetchPartidasDeOrden,
  fetchPedidoInfo,
} from "../../sync/teowin-orden.queries";
import type { TeowinModuloOculto3D, TeowinOrdenCabecera, TeowinPartidaRow, TeowinPedidoInfo } from "../../sync/teowin-orden.types";
import { agruparDespiece, type DespieceGrupo } from "../../sync/agrupar-despiece";
import { lineaDeModulo } from "../../sync/linea-producto";
import { normalizarTexto } from "../../sync/partida";
import { coincide, termoDePartida } from "../../sync/termolaminado";
import { cajonesCoinciden, cajonesPartidaDe } from "../../armado/resolver-cajones";
import type { LineaProducto } from "@prisma/client";

export interface ModuloPreparado {
  pedido: string;
  modulo_id: number;
  descripcion: string;
  linea: LineaProducto;
  grupos: DespieceGrupo[];
  partida: TeowinPartidaRow | undefined;
  /** Piezas físicas con se_termolamina según el despiece. */
  termo_despiece: number;
  /** Piezas termolaminadas que nombra el texto de la partida (× unidades de la partida). */
  termo_partida: number;
  /** Cajones según el despiece: piezas PIC (cocinas) y PCP (placares), una fila = un cajón (diseño.md §24.4). */
  cajones_despiece: number;
  /** Cajones que dice el título de la partida (× unidades); null si no dice ningún número. */
  cajones_partida: number | null;
}

/** Artículos del despiece que son el piso de un cajón. */
export const ARTICULOS_CAJON = ["PIC", "PCP"];

/**
 * Módulo cuya partida nombra piezas termolaminadas pero que no tiene piezas de corte. No se carga como módulo del
 * seguimiento de corte, pero se resuelve igual que el resto (despiece 0 contra partida N) y lo elegido suma al total
 * del pedido (se guarda en modulo_termo_sin_corte).
 */
export interface ModuloSinPiezas {
  pedido: string;
  modulo_id: number;
  descripcion: string;
  /** Siempre 0: el despiece no manda a cortar ninguna pieza de este módulo. */
  termo_despiece: 0;
  termo_partida: number;
}

export interface PedidoPreparado {
  codigo_pedido: string;
  info: TeowinPedidoInfo | null;
  modulos: ModuloPreparado[];
  /** Módulos con termolaminado en la partida y sin piezas de corte: se resuelven como los demás, pero no son módulos de corte. */
  sin_piezas: ModuloSinPiezas[];
}

export interface OrdenPreparada {
  cabecera: TeowinOrdenCabecera;
  pedidos: PedidoPreparado[];
  /** Módulos de la orden que son artículos ocultos en 3D (TeoWin no los despieza). Solo informativo (diseño.md §21.13). */
  ocultos_3d: TeowinModuloOculto3D[];
}

// Todo lo que hace falta para cargar una orden, leído de TeoWin (solo lectura) y calculado, SIN escribir nada.
// Lo usan la previsualización y la carga: validan lo mismo (orden inexistente, ya cargada, sin piezas de corte)
// y el servidor recalcula siempre, así que la carga no depende de lo que el cliente vio en la previsualización.
// `aceptarCargada`: para completar el termolaminado de una orden ya cargada (scripts/termolaminado-completar.ts).
export async function prepararOrden(codigoOrdenFabricacion: number, { aceptarCargada = false } = {}): Promise<OrdenPreparada> {
  const cabecera = await fetchOrdenCabecera(codigoOrdenFabricacion);
  if (!cabecera) {
    throw new AppError(`No se encontró la orden ${codigoOrdenFabricacion} en TeoWin.`, 404);
  }

  const yaCargada = await prisma.orden.findFirst({
    where: { codigoOrdenFabricacion: cabecera.numeroOrden, estado: { not: "ELIMINADO" } },
    select: { id: true },
  });
  if (yaCargada && !aceptarCargada) {
    throw new AppError(`La orden ${codigoOrdenFabricacion} ya está cargada. Para volver a cargarla, eliminala primero.`, 409);
  }

  const despieceRows = await fetchOrdenDespiece(codigoOrdenFabricacion);
  if (despieceRows.length === 0) {
    throw new AppError(
      `La orden ${codigoOrdenFabricacion} no tiene piezas de corte de placares ni cocinas.`,
      422,
    );
  }

  // Las partidas son necesarias para comparar el termolaminado: si TeoWin falla no se puede cargar la orden
  // (cargarla sin partida dejaría todos los módulos como «con diferencia»).
  let partidasRows: TeowinPartidaRow[];
  try {
    partidasRows = await fetchPartidasDeOrden(codigoOrdenFabricacion);
  } catch (err) {
    console.error(`[orden] no se pudieron leer las partidas de la orden ${codigoOrdenFabricacion}:`, err instanceof Error ? err.message : err);
    throw new AppError("No se pudieron leer las partidas de la orden en TeoWin. Probá de nuevo en unos minutos.", 502);
  }
  const partidas = new Map<string, TeowinPartidaRow>();
  for (const r of partidasRows) partidas.set(`${r.pedido}|${r.modulo_id}`, r);

  const codigosPedido = [...new Set(despieceRows.map((r) => r.pedido))];
  const pedidosInfo = await Promise.all(codigosPedido.map((codigo) => fetchPedidoInfo(codigo)));
  const modulosPorPedido = await Promise.all(codigosPedido.map((codigo) => fetchModulosDePedido(codigo)));

  // El aviso de ocultos es informativo: si TeoWin falla acá, la previsualización y la carga siguen sin él.
  let ocultos_3d: TeowinModuloOculto3D[] = [];
  try {
    ocultos_3d = await fetchModulosOcultos3D(codigoOrdenFabricacion);
  } catch (err) {
    console.error(`[orden] no se pudieron leer los módulos ocultos en 3D de la orden ${codigoOrdenFabricacion}:`, err instanceof Error ? err.message : err);
  }

  const pedidos: PedidoPreparado[] = codigosPedido.map((codigoPedido, i) => {
    const modulosInfo = modulosPorPedido[i];
    const rowsDePedido = despieceRows.filter((r) => r.pedido === codigoPedido);
    const moduloIds = [...new Set(rowsDePedido.map((r) => r.modulo_id))];

    const modulos = moduloIds.map((moduloId): ModuloPreparado => {
      const moduloInfo = modulosInfo.find((m) => m.modulo_id === moduloId);
      const descripcion =
        moduloInfo?.descripcion_mueble ??
        `${moduloInfo?.familia_mueble ?? ""} ${moduloInfo?.articulo_mueble ?? ""}`.trim();

      // Una fila de TeoWin no siempre es una pieza física (ver agruparDespiece).
      const rowsDeModulo = rowsDePedido.filter((r) => r.modulo_id === moduloId);
      const grupos = agruparDespiece(rowsDeModulo);

      // Línea del módulo: catálogo de la fila raíz; si no, el dominante de sus piezas (linea-producto.ts).
      const linea = lineaDeModulo(
        moduloInfo?.idCatalogo,
        rowsDeModulo.map((r) => r.idCatalogo),
      );

      const partida = partidas.get(`${codigoPedido}|${moduloId}`);
      const termo_despiece = grupos.reduce((n, g) => n + (g.se_termolamina ? g.idUnicos.length : 0), 0);
      const termo_partida = partida ? termoDePartida(normalizarTexto(partida.descripcion_partida), partida.uds ?? 1) : 0;

      const cajones_despiece = grupos.reduce((n, g) => n + (ARTICULOS_CAJON.includes(g.articulo.trim().toUpperCase()) ? g.idUnicos.length : 0), 0);
      const cajones_partida = partida ? cajonesPartidaDe(normalizarTexto(partida.descripcion_partida), partida.uds ?? 1) : null;

      return {
        pedido: codigoPedido,
        modulo_id: moduloId,
        descripcion: descripcion || `Módulo ${moduloId}`,
        linea,
        grupos,
        partida,
        termo_despiece,
        termo_partida,
        cajones_despiece,
        cajones_partida,
      };
    });

    // Módulos del pedido con termolaminado en la partida pero sin ninguna pieza de corte según la regla del tablero:
    // no entran como módulos (uno sin piezas quedaría PENDIENTE para siempre), pero se resuelven y suman al total del pedido.
    const sin_piezas: ModuloSinPiezas[] = [];
    for (const r of partidasRows) {
      if (r.pedido !== codigoPedido || moduloIds.includes(r.modulo_id)) continue;
      const termo_partida = termoDePartida(normalizarTexto(r.descripcion_partida), r.uds ?? 1);
      if (termo_partida <= 0) continue;
      const info = modulosInfo.find((m) => m.modulo_id === r.modulo_id);
      sin_piezas.push({
        pedido: codigoPedido,
        modulo_id: r.modulo_id,
        descripcion: info?.descripcion_mueble ?? (normalizarTexto(r.titulo_partida) || `Módulo ${r.modulo_id}`),
        termo_despiece: 0,
        termo_partida,
      });
    }

    return { codigo_pedido: codigoPedido, info: pedidosInfo[i], modulos, sin_piezas };
  });

  return { cabecera, pedidos, ocultos_3d };
}

// ---- Previsualización -----------------------------------------------------------------------------------------

export interface ModuloPreviewDTO {
  pedido: string;
  modulo_id: number;
  descripcion: string;
  termo_despiece: number;
  termo_partida: number;
  coincide: boolean;
  /** Cajones del despiece, número que dice la partida (null si no dice) y si coinciden (true si la partida no dice número). Diseño.md §24.4. */
  cajones_despiece: number;
  cajones_partida: number | null;
  cajones_coincide: boolean;
  /** Descripción completa de la partida (puede aclarar los cajones en una observación). */
  partida_texto: string | null;
  /** Artículo oculto en 3D en TeoWin: no se despieza ni se corta. */
  oculto_3d: boolean;
}

export interface ModuloSinPiezasDTO extends ModuloSinPiezas {
  oculto_3d: boolean;
  /** Siempre false: despiece 0 contra una partida > 0, así que siempre hay que resolverlo. */
  coincide: false;
}

// Contrato de los totales del pedido (el frontend calcula el total en vivo como
// termo_despiece + Σ(elegido − despiece) sobre los módulos a resolver):
//  - modulos[]: TODOS los módulos del pedido con piezas de corte (coincidan o no); `coincide` dice cuáles hay que resolver.
//  - modulos_sin_piezas[]: los módulos sin piezas de corte (todos hay que resolverlos). No están en modulos[].
//  - termo_despiece = Σ despiece de modulos[] (los sin piezas aportan 0).
//  - termo_partida  = Σ partida de modulos[] + Σ partida de modulos_sin_piezas[].
//  - coincide = todos los de modulos[] coinciden Y no hay modulos_sin_piezas.
export interface PedidoPreviewDTO {
  codigo_pedido: string;
  referencia: string;
  nombreComercial: string;
  termo_despiece: number;
  termo_partida: number;
  coincide: boolean;
  modulos: ModuloPreviewDTO[];
  modulos_sin_piezas: ModuloSinPiezasDTO[];
}

export interface ModuloOculto3DDTO {
  pedido: string;
  modulo_id: number;
  descripcion: string;
  /** FAMILIA/ARTICULO. */
  articulo: string;
}

export interface OrdenPreviewDTO {
  codigoOrdenFabricacion: number;
  numeroOrdenCustom: string;
  descripcion: string;
  /** true si algún módulo tiene diferencia entre despiece y partida (hay que resolverlo para cargar la orden). */
  hayDiferencias: boolean;
  /** true si algún módulo tiene diferencia de cajones entre despiece y partida (aviso; no bloquea la carga). */
  hay_diferencias_cajones: boolean;
  pedidos: PedidoPreviewDTO[];
  /** Módulos ocultos en 3D de toda la orden (también de pedidos sin piezas de corte), ordenados por pedido y módulo. */
  modulos_ocultos_3d: ModuloOculto3DDTO[];
}

export function toOrdenPreviewDTO(o: OrdenPreparada): OrdenPreviewDTO {
  const clave = (pedido: string, modulo_id: number) => `${pedido.trim()}|${modulo_id}`;
  const ocultos = new Set(o.ocultos_3d.map((m) => clave(m.pedido, m.modulo_id)));
  const modulos_ocultos_3d = o.ocultos_3d
    .map((m): ModuloOculto3DDTO => ({
      pedido: m.pedido.trim(),
      modulo_id: m.modulo_id,
      descripcion: m.descripcion?.trim() || `Módulo ${m.modulo_id}`,
      articulo: `${m.familia.trim()}/${m.articulo.trim()}`,
    }))
    .sort((a, b) => a.pedido.localeCompare(b.pedido) || a.modulo_id - b.modulo_id);
  const pedidos = o.pedidos.map((p): PedidoPreviewDTO => {
    const modulos = p.modulos.map(
      (m): ModuloPreviewDTO => ({
        pedido: m.pedido,
        modulo_id: m.modulo_id,
        descripcion: m.descripcion,
        termo_despiece: m.termo_despiece,
        termo_partida: m.termo_partida,
        coincide: coincide(m),
        cajones_despiece: m.cajones_despiece,
        cajones_partida: m.cajones_partida,
        cajones_coincide: cajonesCoinciden(m.cajones_despiece, m.cajones_partida),
        partida_texto: m.partida ? normalizarTexto(m.partida.descripcion_partida) || null : null,
        oculto_3d: ocultos.has(clave(m.pedido, m.modulo_id)),
      }),
    );
    const termo_despiece = modulos.reduce((n, m) => n + m.termo_despiece, 0);
    const modulos_sin_piezas = p.sin_piezas.map((s): ModuloSinPiezasDTO => ({ ...s, coincide: false, oculto_3d: ocultos.has(clave(s.pedido, s.modulo_id)) }));
    const termo_partida =
      modulos.reduce((n, m) => n + m.termo_partida, 0) + modulos_sin_piezas.reduce((n, m) => n + m.termo_partida, 0);
    return {
      codigo_pedido: p.codigo_pedido,
      referencia: p.info?.referencia ?? "",
      nombreComercial: p.info?.nombreComercial ?? "",
      termo_despiece,
      termo_partida,
      coincide: modulos.every((m) => m.coincide) && modulos_sin_piezas.length === 0,
      modulos,
      modulos_sin_piezas,
    };
  });
  return {
    codigoOrdenFabricacion: o.cabecera.numeroOrden,
    numeroOrdenCustom: o.cabecera.numeroOrdenCustom,
    descripcion: o.cabecera.descripcion,
    hayDiferencias: pedidos.some((p) => !p.coincide),
    hay_diferencias_cajones: pedidos.some((p) => p.modulos.some((m) => !m.cajones_coincide)),
    pedidos,
    modulos_ocultos_3d,
  };
}

// POST /ordenes/previsualizar: consulta TeoWin y devuelve lo que se cargaría, sin escribir nada.
export async function previsualizarOrden(codigoOrdenFabricacion: number): Promise<OrdenPreviewDTO> {
  return toOrdenPreviewDTO(await prepararOrden(codigoOrdenFabricacion));
}
