import { z } from "zod";
import type { DocumentoPedidoTipo, LineaProducto } from "@prisma/client";
import { prisma } from "../../../config/prisma";
import { AppError } from "../../../utils/AppError";
import { PERMISOS } from "../../auth/permisos";
import { ETIQUETA_TIPO, TIPOS_DOCUMENTO } from "../../documentos-pedido/schemas/documento-pedido.schema";
import { lineasDeModulos } from "../../sync/linea-producto";
import { definirHerramienta } from "../herramienta";
import {
  AVISO_SOLO_CARGADO,
  entradaPaginacion,
  infoPagina,
  resolverOrden,
  resolverPaginacion,
  resolverPedidosPorCodigo,
  rutas,
  url,
  type PedidoResuelto,
} from "./comun";

// faltantes_documentacion: informa qué documentos de cada pedido están cargados y cuáles no, según la línea del pedido.
// No interpreta qué es obligatorio más allá de eso: los dos primeros tipos aplican a todo pedido; los de placares solo
// si el pedido tiene módulos de placares; los de cocinas solo si tiene módulos de cocinas.

const TIPOS_SIEMPRE: DocumentoPedidoTipo[] = ["NOTA_PEDIDO", "DETALLE_REMISION"];
const TIPOS_PLACARES: DocumentoPedidoTipo[] = ["ESCANDALLO_PLACARES", "HERRAJES_PLACARES", "ACCESORIOS_PLACARES"];
const TIPOS_COCINAS: DocumentoPedidoTipo[] = ["HERRAJES_COCINAS", "ACCESORIOS_COCINAS"];

/** Tipos de documento que aplican a un pedido según sus líneas (en el orden del enum). */
export function tiposAplicables(lineas: LineaProducto[]): DocumentoPedidoTipo[] {
  const aplican = new Set<DocumentoPedidoTipo>(TIPOS_SIEMPRE);
  if (lineas.includes("PLACARES")) for (const t of TIPOS_PLACARES) aplican.add(t);
  if (lineas.includes("COCINAS")) for (const t of TIPOS_COCINAS) aplican.add(t);
  return TIPOS_DOCUMENTO.filter((t) => aplican.has(t));
}

/** Presentes (con cantidad) y faltantes (solo entre los que aplican) de un pedido. */
export function calcularFaltantes(lineas: LineaProducto[], cantidadPorTipo: Map<string, number>) {
  const aplicables = tiposAplicables(lineas);
  const presentes = TIPOS_DOCUMENTO.filter((t) => (cantidadPorTipo.get(t) ?? 0) > 0).map((t) => ({ tipo: t, etiqueta: ETIQUETA_TIPO[t], cantidad: cantidadPorTipo.get(t) ?? 0, aplica: aplicables.includes(t) }));
  const faltan = aplicables.filter((t) => (cantidadPorTipo.get(t) ?? 0) === 0).map((t) => ({ tipo: t, etiqueta: ETIQUETA_TIPO[t] }));
  return { aplicables, presentes, faltan };
}

const MAX_REFS = 50;

export const faltantesDocumentacion = definirHerramienta({
  nombre: "faltantes_documentacion",
  titulo: "Documentación faltante de pedidos",
  descripcion:
    "Para una o varias órdenes, o para pedidos puntuales, informa qué documentos de pedido hay CARGADOS en la app y cuáles faltan, y si cada pedido tiene escena 3D y planos y si su orden tiene hojas de corte. " +
    "Los tipos de documento son 7: Nota de Pedido y Detalle de Remisión (todo pedido), Escandallo/Herrajes/Accesorios de placares (solo si el pedido tiene módulos de placares) y Herrajes/Accesorios de cocinas (solo si tiene cocinas). " +
    "No interpreta qué es obligatorio más allá de eso: informa presentes y ausentes (planos y escenas se informan pero no se marcan como faltantes). Nunca devuelve archivos, solo cantidades y links. " +
    "Solo sabe lo cargado en la app. Pasá `ordenes` y/o `pedidos`. Ejemplos: «¿qué le falta cargar a la orden 264703?», «¿el pedido 12345 tiene escena 3D y plano?».",
  permisos: [PERMISOS.PRODUCCION_VER, PERMISOS.DOCUMENTACION_VER],
  escribe: false,
  entrada: {
    ordenes: z.array(z.string()).max(MAX_REFS).optional().describe(`Números de orden (fabricación o custom) o ids. Se revisan todos sus pedidos. Máximo ${MAX_REFS}.`),
    pedidos: z.array(z.string()).max(MAX_REFS).optional().describe(`Códigos o ids de pedido. Máximo ${MAX_REFS}.`),
    solo_con_faltantes: z.boolean().optional().describe("true: devuelve solo los pedidos a los que les falta algún documento."),
    ...entradaPaginacion,
  },
  async ejecutar(a, ctx) {
    const refsOrdenes = a.ordenes ?? [];
    const refsPedidos = a.pedidos ?? [];
    if (refsOrdenes.length === 0 && refsPedidos.length === 0) throw new AppError("Indicá al menos una orden (`ordenes`) o un pedido (`pedidos`).", 400);
    const pag = resolverPaginacion(a.limite, a.pagina);

    const noEncontrados: string[] = [];
    const pedidos = new Map<string, PedidoResuelto>();
    for (const ref of refsOrdenes) {
      let orden;
      try {
        orden = await resolverOrden(ref);
      } catch (e) {
        if (e instanceof AppError && e.statusCode === 404) {
          noEncontrados.push(ref);
          continue;
        }
        throw e;
      }
      const ps = await prisma.pedido.findMany({
        where: { orden_id: orden.id, estado: { not: "ELIMINADO" } },
        orderBy: { codigo_pedido: "asc" },
        select: { id: true, codigo_pedido: true, referencia: true, nombreComercial: true, estado: true, orden_id: true, orden: { select: { id: true, codigoOrdenFabricacion: true, numeroOrdenCustom: true, descripcion: true } } },
      });
      for (const p of ps) pedidos.set(p.id, p);
    }
    if (refsPedidos.length > 0) {
      const r = await resolverPedidosPorCodigo(refsPedidos);
      noEncontrados.push(...r.noEncontrados);
      for (const p of r.pedidos) pedidos.set(p.id, p);
    }
    const todos = [...pedidos.values()];
    if (todos.length === 0) {
      return {
        texto: `No se encontró ningún pedido (no encontrados: ${noEncontrados.join(", ") || "-"}). ${AVISO_SOLO_CARGADO}`,
        datos: { no_encontrados: noEncontrados, pedidos: [] },
      };
    }

    // Una sola vuelta por tabla para todos los pedidos (los contadores se piden con groupBy, sin traer archivos).
    const ids = todos.map((p) => p.id);
    const ordenIds = [...new Set(todos.map((p) => p.orden_id))];
    const [modulos, docs, planos, escenas, hojas] = await Promise.all([
      prisma.modulo.findMany({ where: { pedido_id: { in: ids }, estado: { not: "ELIMINADO" } }, select: { pedido_id: true, linea: true } }),
      prisma.documentoPedido.groupBy({ by: ["pedido_id", "tipo"], where: { pedido_id: { in: ids }, eliminado_en: null }, _count: { _all: true } }),
      prisma.planoPedido.groupBy({ by: ["pedido_id"], where: { pedido_id: { in: ids }, eliminado_en: null }, _count: { _all: true } }),
      prisma.escenaPedido.groupBy({ by: ["pedido_id"], where: { pedido_id: { in: ids }, eliminado_en: null }, _count: { _all: true } }),
      prisma.hojaCorte.groupBy({ by: ["orden_id"], where: { orden_id: { in: ordenIds }, eliminado_en: null }, _count: { _all: true } }),
    ]);
    const lineasPorPedido = new Map<string, LineaProducto[]>();
    for (const m of modulos) lineasPorPedido.set(m.pedido_id, [...(lineasPorPedido.get(m.pedido_id) ?? []), m.linea]);
    const docsPorPedido = new Map<string, Map<string, number>>();
    for (const d of docs) {
      const m = docsPorPedido.get(d.pedido_id) ?? new Map<string, number>();
      m.set(d.tipo, d._count._all);
      docsPorPedido.set(d.pedido_id, m);
    }
    const nPlanos = new Map(planos.map((p) => [p.pedido_id, p._count._all]));
    const nEscenas = new Map(escenas.map((p) => [p.pedido_id, p._count._all]));
    const nHojas = new Map(hojas.map((h) => [h.orden_id, h._count._all]));

    const filas = todos.map((p) => {
      const lineas = lineasDeModulos((lineasPorPedido.get(p.id) ?? []).map((linea) => ({ linea })));
      const f = calcularFaltantes(lineas, docsPorPedido.get(p.id) ?? new Map());
      return {
        pedido_id: p.id,
        codigo_pedido: p.codigo_pedido,
        orden: { id: p.orden.id, numero_fabricacion: p.orden.codigoOrdenFabricacion, numero_custom: p.orden.numeroOrdenCustom },
        lineas,
        documentos_presentes: f.presentes,
        documentos_faltantes: f.faltan,
        planos: nPlanos.get(p.id) ?? 0,
        escenas_3d: nEscenas.get(p.id) ?? 0,
        tiene_escena_3d: (nEscenas.get(p.id) ?? 0) > 0,
        tiene_planos: (nPlanos.get(p.id) ?? 0) > 0,
        hojas_corte_de_la_orden: nHojas.get(p.orden_id) ?? 0,
        link: url(ctx, rutas.pedido(p.id)),
      };
    });
    const elegidas = a.solo_con_faltantes ? filas.filter((f) => f.documentos_faltantes.length > 0) : filas;
    const hojasPorOrden = ordenIds.map((id) => {
      const p = todos.find((x) => x.orden_id === id)!;
      return { orden_id: id, numero_fabricacion: p.orden.codigoOrdenFabricacion, numero_custom: p.orden.numeroOrdenCustom, hojas_corte: nHojas.get(id) ?? 0, link: url(ctx, rutas.hojasCorte(id)) };
    });
    const pagina = elegidas.slice(pag.skip, pag.skip + pag.limite);
    const conFaltantes = filas.filter((f) => f.documentos_faltantes.length > 0).length;
    return {
      texto: `${filas.length} pedido(s) revisados: ${conFaltantes} con documentos faltantes. ${AVISO_SOLO_CARGADO}`,
      datos: {
        resumen: { pedidos: filas.length, con_documentos_faltantes: conFaltantes, ordenes_sin_hojas_de_corte: hojasPorOrden.filter((h) => h.hojas_corte === 0).map((h) => h.numero_custom) },
        no_encontrados: noEncontrados,
        hojas_de_corte_por_orden: hojasPorOrden,
        paginacion: infoPagina(elegidas.length, pag),
        pedidos: pagina,
      },
    };
  },
});
