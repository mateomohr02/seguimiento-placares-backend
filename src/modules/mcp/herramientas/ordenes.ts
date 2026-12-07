import { z } from "zod";
import type { Prisma } from "@prisma/client";
import { prisma } from "../../../config/prisma";
import { AppError } from "../../../utils/AppError";
import { PERMISOS } from "../../auth/permisos";
import { lineasDeModulos } from "../../sync/linea-producto";
import { listPedidosDeOrden } from "../../pedidos/services/list-pedidos-de-orden.service";
import { getPedido } from "../../pedidos/services/get-pedido.service";
import { toPedidoResponseDTO } from "../../pedidos/mappers/to-pedido-response.dto";
import { listModulosDePedido } from "../../modulos/services/list-modulos-de-pedido.service";
import { getModulo } from "../../modulos/services/get-modulo.service";
import { toModuloResponseDTO } from "../../modulos/mappers/to-modulo-response.dto";
import { puedeVerPrecios } from "../../modulos/puede-ver-precios";
import { listPiezasDeModulo } from "../../piezas/services/list-piezas-de-modulo.service";
import { listHojasDeOrden } from "../../hojas-corte/services/hojas-corte.service";
import { listDocumentosDePedido } from "../../documentos-pedido/services/documentos-pedido.service";
import { listPlanosDePedido } from "../../planos-pedido/services/planos-pedido.service";
import { listEscenasDePedido } from "../../escenas-pedido/services/escenas-pedido.service";
import { ETIQUETA_TIPO } from "../../documentos-pedido/schemas/documento-pedido.schema";
import { definirHerramienta } from "../herramienta";
import {
  AVISO_SOLO_CARGADO,
  describirRango,
  entradaFechas,
  entradaPaginacion,
  esUuid,
  infoPagina,
  limitesDeRango,
  puedeVerDocumentacion,
  rangoFechas,
  resolverOrden,
  resolverPaginacion,
  resolverPedido,
  rutas,
  textoSinResultados,
  url,
  type RangoFechas,
} from "./comun";

// ───────────────────────── buscar_ordenes ─────────────────────────

export interface FiltrosOrdenes {
  numero?: string;
  texto?: string;
  estado?: "PENDIENTE" | "EN_PROCESO" | "LISTA";
  linea?: "PLACARES" | "COCINAS";
  incluir_archivadas?: boolean;
  /** null = sin filtro de fecha de carga. */
  rango: Pick<RangoFechas, "desde" | "hasta"> | null;
}

/** Filtro Prisma de `buscar_ordenes` (solo órdenes vigentes; las archivadas solo si se piden). */
export function armarFiltroOrdenes(f: FiltrosOrdenes): Prisma.OrdenWhereInput {
  const and: Prisma.OrdenWhereInput[] = [{ estado: { not: "ELIMINADO" } }];
  if (f.estado) and.push({ estado: f.estado });
  if (!f.incluir_archivadas) and.push({ archivada_en: null });
  const numero = f.numero?.trim();
  if (numero) {
    const n = /^\d+$/.test(numero) ? Number(numero) : NaN;
    and.push({
      OR: [...(Number.isSafeInteger(n) && n <= 2_147_483_647 ? [{ codigoOrdenFabricacion: n }] : []), { numeroOrdenCustom: { contains: numero, mode: "insensitive" } }],
    });
  }
  const texto = f.texto?.trim();
  if (texto) {
    and.push({
      OR: [
        { descripcion: { contains: texto, mode: "insensitive" } },
        { numeroOrdenCustom: { contains: texto, mode: "insensitive" } },
        {
          pedidos: {
            some: {
              estado: { not: "ELIMINADO" },
              OR: [
                { codigo_pedido: { contains: texto, mode: "insensitive" } },
                { referencia: { contains: texto, mode: "insensitive" } },
                { nombreComercial: { contains: texto, mode: "insensitive" } },
              ],
            },
          },
        },
      ],
    });
  }
  if (f.linea) and.push({ pedidos: { some: { estado: { not: "ELIMINADO" }, modulos: { some: { estado: { not: "ELIMINADO" }, linea: f.linea } } } } });
  if (f.rango) and.push({ creado_en: limitesDeRango(f.rango) });
  return { AND: and };
}

export const buscarOrdenes = definirHerramienta({
  nombre: "buscar_ordenes",
  titulo: "Buscar órdenes de fabricación",
  descripcion:
    "Busca órdenes de fabricación CARGADAS en la app por número, texto libre (descripción, número, código/referencia/cliente de sus pedidos), estado, línea (placares o cocinas) y fecha de carga. " +
    "Devuelve por orden: número de fabricación y número custom, descripción, estado, líneas, códigos de pedido y el link a la pantalla. " +
    "Sin `numero`, la fecha de carga se limita por defecto a los últimos 90 días (máx. 400); con `numero` no se aplica ventana salvo que pases desde/hasta. Las archivadas solo con `incluir_archivadas`. " +
    "NO conoce órdenes que no se cargaron en la app ni consulta TeoWin: si no aparece, se avisa. " +
    "Ejemplos: «la orden 264703», «órdenes de cocinas en proceso», «órdenes con el cliente Pérez». Para ver los pedidos de una orden usá detalle_orden.",
  permisos: [PERMISOS.PRODUCCION_VER],
  escribe: false,
  entrada: {
    numero: z.string().optional().describe("Número de orden: el de fabricación (9 dígitos, ej. 264700003) o el custom (ej. 264703); también sirve un fragmento del custom."),
    texto: z.string().optional().describe("Texto libre: se busca en la descripción de la orden, su número y en el código, referencia o nombre comercial de sus pedidos."),
    estado: z.enum(["PENDIENTE", "EN_PROCESO", "LISTA"]).optional().describe("Estado de la orden (derivado de sus piezas)."),
    linea: z.enum(["PLACARES", "COCINAS"]).optional().describe("Solo órdenes con al menos un módulo de esa línea (una orden mixta aparece en ambas)."),
    incluir_archivadas: z.boolean().optional().describe("true para incluir también las órdenes archivadas (por defecto no)."),
    ...entradaFechas,
    ...entradaPaginacion,
  },
  async ejecutar(a, ctx) {
    const pag = resolverPaginacion(a.limite, a.pagina);
    const explicitas = !!(a.desde || a.hasta);
    // Con un número de orden concreto no se aplica la ventana por defecto (sería ocultar órdenes viejas).
    const rango = a.numero && !explicitas ? null : rangoFechas(a.desde, a.hasta);
    const where = armarFiltroOrdenes({ ...a, rango });
    const [total, ordenes] = await Promise.all([
      prisma.orden.count({ where }),
      prisma.orden.findMany({
        where,
        orderBy: [{ creado_en: "desc" }, { codigoOrdenFabricacion: "desc" }],
        skip: pag.skip,
        take: pag.limite,
        select: {
          id: true,
          codigoOrdenFabricacion: true,
          numeroOrdenCustom: true,
          descripcion: true,
          estado: true,
          creado_en: true,
          archivada_en: true,
          pedidos: { where: { estado: { not: "ELIMINADO" } }, orderBy: { codigo_pedido: "asc" }, select: { codigo_pedido: true, modulos: { where: { estado: { not: "ELIMINADO" } }, select: { linea: true } } } },
        },
      }),
    ]);
    const filtros = { numero: a.numero, texto: a.texto, estado: a.estado, linea: a.linea, incluir_archivadas: a.incluir_archivadas, fechas: rango ? describirRango({ ...rango, por_defecto: !explicitas }) : "sin ventana de fechas" };
    const datos = {
      filtros,
      paginacion: infoPagina(total, pag),
      ordenes: ordenes.map((o) => ({
        id: o.id,
        numero_fabricacion: o.codigoOrdenFabricacion,
        numero_custom: o.numeroOrdenCustom,
        descripcion: o.descripcion,
        estado: o.estado,
        lineas: lineasDeModulos(o.pedidos.flatMap((p) => p.modulos)),
        cargada_el: o.creado_en.toISOString(),
        archivada: o.archivada_en !== null,
        pedidos_count: o.pedidos.length,
        pedidos: o.pedidos.map((p) => p.codigo_pedido),
        link: url(ctx, rutas.orden(o.id)),
      })),
    };
    return {
      texto: total === 0 ? textoSinResultados("ninguna orden", filtros) : `${total} orden(es) encontradas (página ${pag.pagina}).`,
      datos,
    };
  },
});

// ───────────────────────── detalle_orden ─────────────────────────

export const detalleOrden = definirHerramienta({
  nombre: "detalle_orden",
  titulo: "Detalle de una orden",
  descripcion:
    "Muestra una orden cargada: sus pedidos con estado, línea (placares, cocinas o mixto), cantidad de módulos y total de piezas a termolaminar, más las hojas de corte cargadas (solo nombres, nunca el archivo) y los links a la pantalla. " +
    "Recibe el número de fabricación (9 dígitos), el número custom o el id. NO sabe nada de órdenes que no estén cargadas en la app. Ejemplo: «¿qué pedidos tiene la orden 264703 y cuánto termolaminado suma?».",
  permisos: [PERMISOS.PRODUCCION_VER],
  escribe: false,
  entrada: {
    orden: z.string().describe("Número de orden de fabricación (ej. 264700003), número custom (ej. 264703) o id de la orden."),
  },
  async ejecutar(a, ctx) {
    const orden = await resolverOrden(a.orden);
    const pedidos = await listPedidosDeOrden(orden.id);
    const dtos = pedidos.map((p) => ({ dto: toPedidoResponseDTO(p), modulos: p.modulos }));
    const termoTotal = dtos.reduce((n, p) => n + (p.dto.termo_total ?? 0), 0);
    const hojas = puedeVerDocumentacion(ctx.usuario) ? await listHojasDeOrden(orden.id) : null;
    return {
      datos: {
        orden: {
          id: orden.id,
          numero_fabricacion: orden.codigoOrdenFabricacion,
          numero_custom: orden.numeroOrdenCustom,
          descripcion: orden.descripcion,
          estado: orden.estado,
          lineas: lineasDeModulos(pedidos.flatMap((p) => p.modulos)),
          cargada_el: orden.creado_en.toISOString(),
          archivada: orden.archivada_en !== null,
          termo_total: termoTotal,
          link: url(ctx, rutas.orden(orden.id)),
        },
        pedidos: dtos.map(({ dto }) => ({
          id: dto.id,
          codigo_pedido: dto.codigo_pedido,
          referencia: dto.referencia,
          nombre_comercial: dto.nombreComercial,
          estado: dto.estado,
          lineas: dto.lineas,
          linea: dto.lineas.length === 2 ? "MIXTO" : (dto.lineas[0] ?? null),
          modulos: dto.modulosCount,
          termo_total: dto.termo_total,
          modulos_termo_sin_corte: dto.modulos_sin_corte.length,
          link: url(ctx, rutas.pedido(dto.id)),
        })),
        hojas_corte: hojas
          ? { cantidad: hojas.length, hojas: hojas.map((h) => ({ id: h.id, nombre: h.nombre, archivo: h.nombre_archivo, tamano: h.tamano, link: url(ctx, rutas.hojaCorte(orden.id, h.id)) })), link: url(ctx, rutas.hojasCorte(orden.id)) }
          : "Tu usuario no tiene permiso para ver documentación.",
      },
      texto: `Orden ${orden.codigoOrdenFabricacion} (${orden.numeroOrdenCustom}): ${pedidos.length} pedido(s), ${termoTotal} pieza(s) a termolaminar en total.`,
    };
  },
});

// ───────────────────────── detalle_pedido ─────────────────────────

export const detallePedido = definirHerramienta({
  nombre: "detalle_pedido",
  titulo: "Detalle de un pedido",
  descripcion:
    "Muestra un pedido cargado: datos, su orden, sus módulos (descripción, línea, estado, termolaminado resuelto y su origen) y la documentación cargada por tipo (documentos, planos y escenas 3D: solo metadatos y links, nunca los archivos). " +
    "Recibe el código de pedido (ej. el N° TW) o su id; si el mismo código está en varias órdenes, pasá también `orden`. NO sabe lo que no esté cargado en la app. " +
    "Para importes y piezas de un módulo usá detalle_modulo. Ejemplo: «mostrame el pedido 12345 con sus módulos y qué documentos tiene».",
  permisos: [PERMISOS.PRODUCCION_VER],
  escribe: false,
  entrada: {
    pedido: z.string().describe("Código del pedido (ej. el N° TW) o id del pedido."),
    orden: z.string().optional().describe("Número o id de la orden, solo para desambiguar si el código está repetido en más de una orden."),
  },
  async ejecutar(a, ctx) {
    const r = await resolverPedido(a.pedido, a.orden);
    const pedido = await getPedido(r.id);
    const dto = toPedidoResponseDTO(pedido);
    const modulos = await listModulosDePedido(pedido.id);
    const verDocs = puedeVerDocumentacion(ctx.usuario);
    let documentacion: unknown = "Tu usuario no tiene permiso para ver documentación.";
    if (verDocs) {
      const [docs, planos, escenas] = await Promise.all([listDocumentosDePedido(pedido.id), listPlanosDePedido(pedido.id), listEscenasDePedido(pedido.id)]);
      const porTipo = new Map<string, typeof docs>();
      for (const d of docs) porTipo.set(d.tipo, [...(porTipo.get(d.tipo) ?? []), d]);
      documentacion = {
        link: url(ctx, rutas.pedido(pedido.id)),
        documentos_por_tipo: [...porTipo.entries()].map(([tipo, lista]) => ({
          tipo,
          etiqueta: ETIQUETA_TIPO[tipo as keyof typeof ETIQUETA_TIPO] ?? tipo,
          cantidad: lista.length,
          archivos: lista.map((d) => ({ id: d.id, nombre: d.nombre, archivo: d.nombre_archivo, tamano: d.tamano, cargado_el: d.creado_en, link: url(ctx, rutas.documento(pedido.id, d.id)) })),
        })),
        planos: planos.map((p) => ({ id: p.id, nombre: p.nombre, archivo: p.nombre_archivo, tipo_archivo: p.mime, modulo: p.modulo ? { id_escena: p.modulo.idEscena, descripcion: p.modulo.descripcion } : null, link: url(ctx, rutas.plano(pedido.id, p.id)) })),
        escenas_3d: escenas.map((e) => ({ id: e.id, nombre: e.nombre, archivo: e.nombre_archivo, link: url(ctx, rutas.escena(pedido.id, e.id)) })),
      };
    }
    return {
      datos: {
        pedido: {
          id: pedido.id,
          codigo_pedido: pedido.codigo_pedido,
          referencia: pedido.referencia,
          nombre_comercial: pedido.nombreComercial,
          estado: pedido.estado,
          lineas: dto.lineas,
          linea: dto.lineas.length === 2 ? "MIXTO" : (dto.lineas[0] ?? null),
          termo_total: dto.termo_total,
          link: url(ctx, rutas.pedido(pedido.id)),
          orden: { id: pedido.orden.id, numero_fabricacion: pedido.orden.codigoOrdenFabricacion, numero_custom: pedido.orden.numeroOrdenCustom, descripcion: pedido.orden.descripcion, link: url(ctx, rutas.orden(pedido.orden.id)) },
        },
        modulos: modulos.map((m) => ({
          id: m.id,
          id_escena: m.idEscena,
          descripcion: m.descripcion,
          linea: m.linea,
          estado: m.estado,
          termo_cantidad: m.termo_cantidad,
          termo_origen: m.termo_origen,
          link: url(ctx, rutas.modulo(m.id)),
        })),
        modulos_termo_sin_corte: dto.modulos_sin_corte.map((m) => ({ id_escena: m.modulo_id, descripcion: m.descripcion, termo_cantidad: m.termo_cantidad, termo_origen: m.termo_origen })),
        documentacion,
      },
      texto: `Pedido ${pedido.codigo_pedido} (orden ${pedido.orden.numeroOrdenCustom}): ${modulos.length} módulo(s), ${dto.termo_total ?? "sin dato de"} pieza(s) a termolaminar.`,
    };
  },
});

// ───────────────────────── detalle_modulo ─────────────────────────

interface PiezaAgrupable {
  estado: string;
  despiece_tipo_id: string;
  despieceTipo: { familia: string; articulo: string; color: string; descripcion: string | null; medida1: { toString(): string }; medida2: { toString(): string }; se_termolamina: boolean };
}

/** Agrupa las piezas físicas de un módulo por tipo de pieza (familia/artículo/color/medidas), contando cortadas y pendientes. */
export function agruparPiezasPorTipo(piezas: PiezaAgrupable[]) {
  const mapa = new Map<string, { familia: string; articulo: string; color: string; descripcion: string | null; medida1: string; medida2: string; termolamina: boolean; total: number; cortadas: number; pendientes: number }>();
  for (const p of piezas) {
    const t = p.despieceTipo;
    let g = mapa.get(p.despiece_tipo_id);
    if (!g) {
      g = { familia: t.familia, articulo: t.articulo, color: t.color, descripcion: t.descripcion, medida1: t.medida1.toString(), medida2: t.medida2.toString(), termolamina: t.se_termolamina, total: 0, cortadas: 0, pendientes: 0 };
      mapa.set(p.despiece_tipo_id, g);
    }
    g.total++;
    if (p.estado === "CORTADA") g.cortadas++;
    else g.pendientes++;
  }
  return [...mapa.values()].sort((a, b) => a.familia.localeCompare(b.familia) || a.articulo.localeCompare(b.articulo) || a.color.localeCompare(b.color) || Number(a.medida1) - Number(b.medida1));
}

export const detalleModulo = definirHerramienta({
  nombre: "detalle_modulo",
  titulo: "Detalle de un módulo",
  descripcion:
    "Muestra un módulo (mueble) de un pedido: descripción, línea, estado, termolaminado, la partida de TeoWin cargada (unidades, referencia, descripción, medidas; los importes SOLO si tu usuario tiene permiso de precios) y sus piezas agrupadas por tipo (familia/artículo/color/medidas, cuántas están cortadas y cuántas pendientes). " +
    "Recibe el id del módulo, o el `id_escena` junto con el `pedido`. NO sabe nada que no esté cargado en la app. Ejemplo: «¿qué piezas lleva el módulo 12 del pedido 12345 y cuántas faltan cortar?».",
  permisos: [PERMISOS.PRODUCCION_VER],
  escribe: false,
  entrada: {
    modulo: z.string().describe("Id del módulo (uuid) o, si pasás `pedido`, el idEscena del módulo dentro del pedido (número, ej. 12)."),
    pedido: z.string().optional().describe("Código o id del pedido. Obligatorio si `modulo` es un idEscena."),
    orden: z.string().optional().describe("Número o id de la orden, solo para desambiguar un código de pedido repetido."),
  },
  async ejecutar(a, ctx) {
    let moduloId: string;
    if (esUuid(a.modulo)) {
      moduloId = a.modulo.trim().toLowerCase();
    } else {
      if (!a.pedido) throw new AppError("Si `modulo` es un idEscena, indicá también el `pedido`.", 400);
      const idEscena = Number(a.modulo.trim());
      if (!Number.isInteger(idEscena)) throw new AppError("`modulo` debe ser el id del módulo (uuid) o su idEscena numérico.", 400);
      const p = await resolverPedido(a.pedido, a.orden);
      const m = await prisma.modulo.findFirst({ where: { pedido_id: p.id, idEscena, estado: { not: "ELIMINADO" } }, select: { id: true } });
      if (!m) throw new AppError(`El pedido ${p.codigo_pedido} no tiene el módulo ${idEscena} cargado en la app. ${AVISO_SOLO_CARGADO}`, 404);
      moduloId = m.id;
    }
    const modulo = await getModulo(moduloId);
    const dto = toModuloResponseDTO(modulo, puedeVerPrecios(ctx.usuario));
    const piezas = await listPiezasDeModulo(modulo.id);
    const tipos = agruparPiezasPorTipo(piezas);
    const cortadas = piezas.filter((p) => p.estado === "CORTADA").length;
    return {
      datos: {
        modulo: {
          id: dto.id,
          id_escena: dto.idEscena,
          descripcion: dto.descripcion,
          linea: dto.linea,
          estado: dto.estado,
          termolaminado: { cantidad: dto.termo_cantidad, origen: dto.termo_origen, segun_despiece: dto.termo_despiece, segun_partida: dto.termo_partida, resuelto_por: dto.termo_resuelto_por, resuelto_el: dto.termo_resuelto_en },
          link: url(ctx, rutas.modulo(modulo.id)),
        },
        pedido: { id: modulo.pedido.id, codigo_pedido: modulo.pedido.codigo_pedido, nombre_comercial: modulo.pedido.nombreComercial, link: url(ctx, rutas.pedido(modulo.pedido.id)) },
        orden: { id: modulo.pedido.orden.id, numero_custom: modulo.pedido.orden.numeroOrdenCustom, link: url(ctx, rutas.orden(modulo.pedido.orden.id)) },
        partida: dto.partida ?? "Este módulo no tiene partida cargada.",
        importes_visibles: puedeVerPrecios(ctx.usuario),
        piezas: { total: piezas.length, cortadas, pendientes: piezas.length - cortadas, por_tipo: tipos },
      },
      texto: `Módulo ${dto.idEscena} «${dto.descripcion}»: ${piezas.length} pieza(s), ${cortadas} cortada(s).`,
    };
  },
});

export const herramientasOrdenes = [buscarOrdenes, detalleOrden, detallePedido, detalleModulo];
