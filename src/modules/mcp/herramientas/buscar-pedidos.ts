import { z } from "zod";
import type { LineaProducto, Prisma } from "@prisma/client";
import { prisma } from "../../../config/prisma";
import { AppError } from "../../../utils/AppError";
import { PERMISOS } from "../../auth/permisos";
import { lineasDeModulos } from "../../sync/linea-producto";
import { totalTermo } from "../../sync/termolaminado";
import { lunesDe, planificacionesVisibles } from "../../planificacion/planificacion.service";
import { definirHerramienta } from "../herramienta";
import {
  describirRango,
  entradaFechas,
  entradaPaginacion,
  infoPagina,
  lectorDe,
  limitesDeRango,
  rangoFechas,
  resolverPaginacion,
  rutas,
  textoSinResultados,
  tiene,
  url,
  type RangoFechas,
} from "./comun";

// buscar_pedidos: búsqueda flexible sobre lo CARGADO en la app. No define reglas de negocio nuevas: busca por los textos y
// códigos que se le pasan (descripción del módulo, partida de TeoWin, familia/artículo/color de las piezas del despiece).

export const MAX_TEXTOS = 5;
const MAX_AGRUPAR = 5000;

export interface FiltrosPedidos {
  textos: string[];
  codigo?: string;
  familia?: string;
  articulo?: string;
  color?: string;
  linea?: LineaProducto;
  con_termolaminado?: boolean;
  fecha_por: "CARGA" | "PLANIFICACION";
  /** Planificaciones por las que se filtra/agrupa por semana (las que el usuario puede ver). */
  plantillas?: ("TERMOLAMINADO" | "CALIDAD")[];
  /** null = sin filtro de fechas. */
  rango: Pick<RangoFechas, "desde" | "hasta"> | null;
}

const contiene = (v: string): Prisma.StringFilter => ({ contains: v.trim(), mode: "insensitive" });

/** Condición de un texto sobre un módulo: su descripción o su partida de TeoWin (descripción, título o referencia). */
export function condicionTexto(texto: string): Prisma.ModuloWhereInput {
  return {
    OR: [
      { descripcion: contiene(texto) },
      { partida: { is: { OR: [{ descripcion: contiene(texto) }, { titulo: contiene(texto) }, { referencia: contiene(texto) }] } } },
    ],
  };
}

/** Filtros de UN módulo (línea y piezas del despiece), sin los textos. */
export function condicionesDeModulo(f: Pick<FiltrosPedidos, "familia" | "articulo" | "color" | "linea">): Prisma.ModuloWhereInput[] {
  const out: Prisma.ModuloWhereInput[] = [{ estado: { not: "ELIMINADO" } }];
  if (f.linea) out.push({ linea: f.linea });
  const pieza: Prisma.DespieceTipoWhereInput[] = [{ estado: { not: "ELIMINADO" } }];
  if (f.familia?.trim()) pieza.push({ familia: contiene(f.familia) });
  if (f.articulo?.trim()) pieza.push({ articulo: contiene(f.articulo) });
  if (pieza.length > 1) out.push({ despieceTipos: { some: { AND: pieza } } });
  // Color y acabado: como figuran en la partida del módulo (decisión del usuario, 26/11/2026), no el código de color de las piezas.
  if (f.color?.trim()) out.push({ partida: { is: { OR: [{ descripcion: contiene(f.color) }, { titulo: contiene(f.color) }] } } });
  return out;
}

export const hayFiltroDeModulo = (f: Pick<FiltrosPedidos, "textos" | "familia" | "articulo" | "color" | "linea">) =>
  f.textos.length > 0 || !!f.linea || !!f.familia?.trim() || !!f.articulo?.trim() || !!f.color?.trim();

/** Módulos que "coinciden" para mostrarlos: los filtros de módulo y, si hay textos, cualquiera de ellos. */
export function filtroModulosQueCoinciden(f: FiltrosPedidos): Prisma.ModuloWhereInput {
  return { AND: [...condicionesDeModulo(f), ...(f.textos.length ? [{ OR: f.textos.map(condicionTexto) }] : [])] };
}

const conTermo: Prisma.PedidoWhereInput = {
  OR: [
    { modulos: { some: { estado: { not: "ELIMINADO" }, termo_cantidad: { gt: 0 } } } },
    { modulosTermoSinCorte: { some: { eliminado_en: null, termo_cantidad: { gt: 0 } } } },
  ],
};

/** Filtro Prisma de `buscar_pedidos`: pedidos y órdenes vigentes (las órdenes archivadas SÍ entran: es historia). */
export function armarFiltroPedidos(f: FiltrosPedidos): Prisma.PedidoWhereInput {
  const and: Prisma.PedidoWhereInput[] = [{ estado: { not: "ELIMINADO" } }];
  const ordenAnd: Prisma.OrdenWhereInput[] = [{ estado: { not: "ELIMINADO" } }];
  if (f.codigo?.trim()) and.push({ codigo_pedido: contiene(f.codigo) });
  // Cada texto debe aparecer en algún módulo del pedido (no necesariamente el mismo); el resto de filtros de módulo, en un mismo módulo.
  for (const t of f.textos) and.push({ modulos: { some: { AND: [{ estado: { not: "ELIMINADO" } }, condicionTexto(t)] } } });
  const base = condicionesDeModulo(f);
  if (base.length > 1) and.push({ modulos: { some: { AND: base } } });
  if (f.con_termolaminado === true) and.push(conTermo);
  if (f.con_termolaminado === false) and.push({ NOT: conTermo });
  if (f.rango) {
    if (f.fecha_por === "PLANIFICACION") {
      and.push({
        planificacionItems: {
          some: {
            eliminado_en: null,
            semana_inicio: { gte: new Date(`${lunesDe(new Date(`${f.rango.desde}T00:00:00.000Z`)).toISOString().slice(0, 10)}T00:00:00.000Z`), lte: new Date(`${f.rango.hasta}T00:00:00.000Z`) },
            ...(f.plantillas?.length ? { plantilla: { in: f.plantillas } } : {}),
          },
        },
      });
    } else {
      ordenAnd.push({ creado_en: limitesDeRango(f.rango) });
    }
  }
  return { AND: and, orden: { AND: ordenAnd } };
}

export type Clasificacion = "PLACARES" | "COCINAS" | "MIXTO" | "SIN_MODULOS";

export function clasificarLineas(lineas: LineaProducto[]): Clasificacion {
  const l = new Set(lineas);
  if (l.size === 0) return "SIN_MODULOS";
  if (l.size === 2) return "MIXTO";
  return l.has("PLACARES") ? "PLACARES" : "COCINAS";
}

/** Cuenta pedidos por clasificación de línea. */
export function contarPorLinea(listas: LineaProducto[][]) {
  const c = { placares: 0, cocinas: 0, mixtos: 0, sin_modulos: 0 };
  for (const lineas of listas) {
    const k = clasificarLineas(lineas);
    if (k === "PLACARES") c.placares++;
    else if (k === "COCINAS") c.cocinas++;
    else if (k === "MIXTO") c.mixtos++;
    else c.sin_modulos++;
  }
  return { ...c, total: listas.length };
}

export const buscarPedidos = definirHerramienta({
  nombre: "buscar_pedidos",
  titulo: "Buscar pedidos por características",
  descripcion:
    "Búsqueda flexible de pedidos CARGADOS en la app. Filtros combinables: `texto`/`textos` (se buscan en la descripción del módulo y en su partida: ej. «CIRO»), " +
    "`familia` y `articulo` de las piezas del despiece, `color` (color o acabado tal como figura en la PARTIDA del módulo, ej. «REED GREEN», «GRIS GRAFITO», «TERMOLAMINADO 3D»; coincidencia parcial, sin distinguir mayúsculas), `linea` (PLACARES/COCINAS), `con_termolaminado`, `codigo` de pedido y rango de fechas " +
    "(por fecha de carga de la orden o por semana de planificación). Con `agrupar_por` devuelve conteos (por línea: placares, cocinas y mixtos; por orden; o por semana de planificación). " +
    "NO define reglas de negocio: busca literalmente por los textos y códigos recibidos (si el texto real usa otra palabra o abreviatura, probá sinónimos y mirá `modulos_que_coinciden`). " +
    "Sin `codigo`, la ventana de fechas por defecto son los últimos 90 días (máx. 400); incluye órdenes archivadas. Si no hay resultados, se avisa que la app solo conoce lo cargado. " +
    "Para modulación de aluminio (vidriada o Bajo Aluminio) NO uses esta herramienta: usá identificar_aluminio. " +
    "Ejemplos: «pedidos en Reed Green» → color=REED GREEN; «cuántos pedidos de cocinas, placares y mixtos este mes» → agrupar_por=LINEA con desde/hasta. " +
    "Las MESADAS no están soportadas: la app no tiene un criterio para saber si un pedido lleva mesada; si te lo piden, decilo en vez de buscar por texto.",
  permisos: [PERMISOS.PRODUCCION_VER],
  escribe: false,
  entrada: {
    texto: z.string().optional().describe("Texto a buscar en la descripción o la partida de los módulos (ej. «CIRO»)."),
    textos: z.array(z.string()).max(MAX_TEXTOS).optional().describe(`Varios textos: el pedido debe tener TODOS (cada uno en algún módulo). Máximo ${MAX_TEXTOS}.`),
    codigo: z.string().optional().describe("Código de pedido (o parte). Si se pasa, no se aplica la ventana de 90 días salvo que pases desde/hasta."),
    familia: z.string().optional().describe("Familia de pieza del despiece (código de TeoWin, ej. PZD, MDF)."),
    articulo: z.string().optional().describe("Artículo de pieza del despiece (código de TeoWin)."),
    color: z.string().optional().describe("Color o acabado tal como figura en el texto de la partida del módulo (ej. «REED GREEN», «GRIS GRAFITO MELAMINA», «TERMOLAMINADO 3D»)."),
    linea: z.enum(["PLACARES", "COCINAS"]).optional().describe("Solo pedidos con algún módulo de esa línea (un pedido mixto aparece en ambas)."),
    con_termolaminado: z.boolean().optional().describe("true: solo pedidos con piezas a termolaminar (> 0); false: solo los que no tienen."),
    fecha_por: z.enum(["CARGA", "PLANIFICACION"]).optional().describe("Qué fecha filtra desde/hasta: CARGA (cuándo se cargó la orden, por defecto) o PLANIFICACION (semana de planificación en la que figura el pedido; requiere ver planificaciones)."),
    plantilla: z.enum(["TERMOLAMINADO", "CALIDAD"]).optional().describe("Con fecha_por=PLANIFICACION o agrupar_por=SEMANA: limita a esa planificación (por defecto, las que tu usuario ve)."),
    agrupar_por: z.enum(["LINEA", "ORDEN", "SEMANA"]).optional().describe("Devuelve conteos en vez de la lista: LINEA (placares/cocinas/mixtos), ORDEN (pedidos por orden) o SEMANA (pedidos por semana de planificación)."),
    ...entradaFechas,
    ...entradaPaginacion,
  },
  async ejecutar(a, ctx) {
    const pag = resolverPaginacion(a.limite, a.pagina);
    const textos = [...(a.texto?.trim() ? [a.texto.trim()] : []), ...(a.textos ?? []).map((t) => t.trim()).filter(Boolean)].slice(0, MAX_TEXTOS);
    const fechaPor = a.fecha_por ?? "CARGA";
    const explicitas = !!(a.desde || a.hasta);
    const rango = a.codigo && !explicitas ? null : rangoFechas(a.desde, a.hasta);

    // Planificación: solo las que el usuario ve (misma visibilidad que la pantalla).
    let plantillas: ("TERMOLAMINADO" | "CALIDAD")[] | undefined;
    if (fechaPor === "PLANIFICACION" || a.agrupar_por === "SEMANA") {
      if (!tiene(ctx.usuario, PERMISOS.DOCUMENTACION_VER)) throw new AppError("Tu usuario no puede ver las planificaciones.", 403);
      const visibles = (await planificacionesVisibles(lectorDe(ctx.usuario))).map((p) => p.clave);
      if (a.plantilla && !visibles.includes(a.plantilla)) throw new AppError("No tenés acceso a esa planificación.", 403);
      plantillas = a.plantilla ? [a.plantilla] : visibles;
      if (plantillas.length === 0) throw new AppError("No hay ninguna planificación disponible para tu usuario.", 404);
    }

    const filtros: FiltrosPedidos = { textos, codigo: a.codigo, familia: a.familia, articulo: a.articulo, color: a.color, linea: a.linea, con_termolaminado: a.con_termolaminado, fecha_por: fechaPor, plantillas, rango };
    const where = armarFiltroPedidos(filtros);
    const descripcionFiltros = {
      textos,
      codigo: a.codigo,
      familia: a.familia,
      articulo: a.articulo,
      color: a.color,
      linea: a.linea,
      con_termolaminado: a.con_termolaminado,
      fechas: rango ? `${describirRango({ ...rango, por_defecto: !explicitas })} por ${fechaPor === "CARGA" ? "fecha de carga de la orden" : "semana de planificación"}` : "sin ventana de fechas",
    };

    // ── Conteos agrupados ──
    if (a.agrupar_por) {
      const pedidos = await prisma.pedido.findMany({
        where,
        take: MAX_AGRUPAR + 1,
        orderBy: { creado_en: "desc" },
        select: { id: true, orden: { select: { id: true, codigoOrdenFabricacion: true, numeroOrdenCustom: true } }, modulos: { where: { estado: { not: "ELIMINADO" } }, select: { linea: true } } },
      });
      const truncado = pedidos.length > MAX_AGRUPAR;
      const lista = pedidos.slice(0, MAX_AGRUPAR);
      let grupos: unknown;
      if (a.agrupar_por === "LINEA") {
        grupos = contarPorLinea(lista.map((p) => lineasDeModulos(p.modulos)));
      } else if (a.agrupar_por === "ORDEN") {
        const m = new Map<string, { orden_id: string; numero_fabricacion: number; numero_custom: string; pedidos: number }>();
        for (const p of lista) {
          const g = m.get(p.orden.id) ?? { orden_id: p.orden.id, numero_fabricacion: p.orden.codigoOrdenFabricacion, numero_custom: p.orden.numeroOrdenCustom, pedidos: 0 };
          g.pedidos++;
          m.set(p.orden.id, g);
        }
        grupos = { total_ordenes: m.size, ordenes: [...m.values()].sort((x, y) => y.numero_fabricacion - x.numero_fabricacion).map((g) => ({ ...g, link: url(ctx, rutas.orden(g.orden_id)) })) };
      } else {
        const semanas = await prisma.planificacionItem.findMany({
          where: {
            eliminado_en: null,
            pedido_id: { in: lista.map((p) => p.id) },
            plantilla: { in: plantillas },
            ...(fechaPor === "PLANIFICACION" && rango ? { semana_inicio: { gte: new Date(`${lunesDe(new Date(`${rango.desde}T00:00:00.000Z`)).toISOString().slice(0, 10)}T00:00:00.000Z`), lte: new Date(`${rango.hasta}T00:00:00.000Z`) } } : {}),
          },
          select: { semana_inicio: true, plantilla: true, pedido_id: true },
        });
        const m = new Map<string, Set<string>>();
        for (const s of semanas) {
          const k = `${s.plantilla}|${s.semana_inicio.toISOString().slice(0, 10)}`;
          const set = m.get(k) ?? new Set<string>();
          set.add(s.pedido_id!);
          m.set(k, set);
        }
        const planificados = new Set(semanas.map((s) => s.pedido_id));
        grupos = {
          semanas: [...m.entries()].sort(([x], [y]) => x.localeCompare(y)).map(([k, ids]) => {
            const [plantilla, semana] = k.split("|");
            return { plantilla, semana_inicio: semana, pedidos: ids.size, link: url(ctx, rutas.planificacion(plantilla, semana)) };
          }),
          pedidos_sin_planificar: lista.filter((p) => !planificados.has(p.id)).length,
        };
      }
      return {
        texto:
          lista.length === 0
            ? textoSinResultados("ningún pedido", descripcionFiltros)
            : `${lista.length} pedido(s) cumplen los filtros${truncado ? " (se contaron solo los primeros 5000: acotá el filtro)" : ""}.`,
        datos: { filtros: descripcionFiltros, agrupado_por: a.agrupar_por, pedidos_total: lista.length, truncado, grupos },
      };
    }

    // ── Lista paginada ──
    const [total, pedidos] = await Promise.all([
      prisma.pedido.count({ where }),
      prisma.pedido.findMany({
        where,
        orderBy: [{ orden: { creado_en: "desc" } }, { codigo_pedido: "asc" }],
        skip: pag.skip,
        take: pag.limite,
        select: {
          id: true,
          codigo_pedido: true,
          referencia: true,
          nombreComercial: true,
          estado: true,
          orden: { select: { id: true, codigoOrdenFabricacion: true, numeroOrdenCustom: true, creado_en: true, archivada_en: true } },
          modulos: { where: { estado: { not: "ELIMINADO" } }, select: { linea: true, termo_cantidad: true } },
          modulosTermoSinCorte: { where: { eliminado_en: null }, select: { termo_cantidad: true } },
        },
      }),
    ]);
    const coinciden = new Map<string, { cantidad: number; ejemplos: { id: string; id_escena: number; descripcion: string }[] }>();
    if (hayFiltroDeModulo(filtros) && pedidos.length > 0) {
      const mods = await prisma.modulo.findMany({
        where: { AND: [{ pedido_id: { in: pedidos.map((p) => p.id) } }, filtroModulosQueCoinciden(filtros)] },
        orderBy: { idEscena: "asc" },
        select: { id: true, pedido_id: true, idEscena: true, descripcion: true },
      });
      for (const m of mods) {
        const g = coinciden.get(m.pedido_id) ?? { cantidad: 0, ejemplos: [] };
        g.cantidad++;
        if (g.ejemplos.length < 5) g.ejemplos.push({ id: m.id, id_escena: m.idEscena, descripcion: m.descripcion });
        coinciden.set(m.pedido_id, g);
      }
    }
    const datos = {
      filtros: descripcionFiltros,
      paginacion: infoPagina(total, pag),
      pedidos: pedidos.map((p) => {
        const lineas = lineasDeModulos(p.modulos);
        const c = coinciden.get(p.id);
        return {
          id: p.id,
          codigo_pedido: p.codigo_pedido,
          referencia: p.referencia,
          nombre_comercial: p.nombreComercial,
          estado: p.estado,
          linea: clasificarLineas(lineas),
          termo_total: totalTermo([...p.modulos.map((m) => m.termo_cantidad), ...p.modulosTermoSinCorte.map((m) => m.termo_cantidad)]),
          orden: { id: p.orden.id, numero_fabricacion: p.orden.codigoOrdenFabricacion, numero_custom: p.orden.numeroOrdenCustom, cargada_el: p.orden.creado_en.toISOString(), archivada: p.orden.archivada_en !== null },
          ...(c ? { modulos_que_coinciden: c } : {}),
          link: url(ctx, rutas.pedido(p.id)),
        };
      }),
    };
    return { texto: total === 0 ? textoSinResultados("ningún pedido", descripcionFiltros) : `${total} pedido(s) encontrados (página ${pag.pagina}).`, datos };
  },
});
