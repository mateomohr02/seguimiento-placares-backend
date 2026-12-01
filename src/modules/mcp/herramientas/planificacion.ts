import { z } from "zod";
import { prisma } from "../../../config/prisma";
import { AppError } from "../../../utils/AppError";
import { PERMISOS } from "../../auth/permisos";
import { PLANIFICACIONES } from "../../planificacion/planificacion.catalogo";
import { lunesDe, planificacionesVisibles } from "../../planificacion/planificacion.service";
import { parseFecha } from "../../planillas/schemas/planilla.schema";
import { definirHerramienta } from "../herramienta";
import {
  entradaPaginacion,
  hoyISO,
  infoPagina,
  lectorDe,
  rangoFechas,
  resolverPaginacion,
  rutas,
  textoSinResultados,
  url,
} from "./comun";

// planificacion: las filas de las planificaciones semanales (Termolaminado: una lista por semana; Calidad: una lista por
// día, de lunes a sábado). Misma visibilidad que la pantalla (planificacionesVisibles).

export interface VentanaPlanificacion {
  /** Lunes de la primera y de la última semana (AAAA-MM-DD). */
  semanaDesde: string;
  semanaHasta: string;
  /** Días pedidos (solo tienen efecto en Calidad, que planifica por día). */
  diaDesde?: string;
  diaHasta?: string;
  descripcion: string;
}

export const lunesISO = (iso: string) => lunesDe(new Date(`${iso}T00:00:00.000Z`)).toISOString().slice(0, 10);

/**
 * Ventana de la consulta. Se usa UNA sola forma: `dia`, `semana` o `desde`/`hasta` (rango de hasta 400 días).
 * Sin nada, la semana actual (como la pantalla).
 */
export function resolverVentana(a: { semana?: string; dia?: string; desde?: string; hasta?: string }, hoy: string): VentanaPlanificacion {
  const formas = [a.dia ? "dia" : null, a.semana ? "semana" : null, a.desde || a.hasta ? "desde/hasta" : null].filter(Boolean);
  if (formas.length > 1) throw new AppError(`Usá una sola forma de indicar el período (recibí: ${formas.join(", ")}): dia, semana o desde/hasta.`, 400);
  if (a.dia) {
    parseFecha(a.dia, "El día");
    return { semanaDesde: lunesISO(a.dia), semanaHasta: lunesISO(a.dia), diaDesde: a.dia, diaHasta: a.dia, descripcion: `el día ${a.dia}` };
  }
  if (a.semana) {
    parseFecha(a.semana, "La semana");
    const l = lunesISO(a.semana);
    return { semanaDesde: l, semanaHasta: l, descripcion: `la semana del ${l}` };
  }
  if (a.desde || a.hasta) {
    const r = rangoFechas(a.desde, a.hasta);
    return { semanaDesde: lunesISO(r.desde), semanaHasta: lunesISO(r.hasta), diaDesde: r.desde, diaHasta: r.hasta, descripcion: `del ${r.desde} al ${r.hasta}` };
  }
  const l = lunesISO(hoy);
  return { semanaDesde: l, semanaHasta: l, descripcion: `la semana actual (${l})` };
}

const fecha = (iso: string) => new Date(`${iso}T00:00:00.000Z`);
const dia = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : null);

export const planificacion = definirHerramienta({
  nombre: "planificacion",
  titulo: "Planificación semanal (Termolaminado / Calidad)",
  descripcion:
    "Devuelve las filas cargadas de una planificación semanal: Termolaminado (una lista por semana, lunes a viernes) o Calidad (una lista por día, lunes a sábado). " +
    "Cada fila trae N° de pedido (TW), N° de orden, cliente, modelo, color, módulos, fecha de compromiso, observaciones de técnica, los estados de producción que marcó la fábrica y las observaciones de los usuarios, con el link a la pantalla. " +
    "Período: una `semana` (cualquier fecha de esa semana), un `dia` (Calidad; en Termolaminado devuelve su semana) o un rango `desde`/`hasta` (máx. 400 días); sin nada, la semana actual. Usá solo UNA de esas formas. " +
    "Ves las mismas planificaciones que en pantalla (si no pasás `plantilla`, la primera que tu usuario ve). Solo sabe lo que técnica cargó: una semana vacía significa que no se cargó nada. " +
    "Ejemplos: «qué hay planificado en Calidad el jueves», «pedidos de Termolaminado de la semana que viene», «dónde está planificado el pedido 12345» (n_tw=12345 con un rango amplio).",
  permisos: [PERMISOS.DOCUMENTACION_VER],
  escribe: false,
  entrada: {
    plantilla: z.enum(["TERMOLAMINADO", "CALIDAD"]).optional().describe("Planificación: TERMOLAMINADO o CALIDAD. Por defecto, la primera que tu usuario ve."),
    semana: z.string().optional().describe("Cualquier fecha AAAA-MM-DD de la semana a ver (se usa su lunes)."),
    dia: z.string().optional().describe("Un día AAAA-MM-DD. En Calidad filtra ese día; en Termolaminado (que es por semana) devuelve toda su semana."),
    desde: z.string().optional().describe("Inicio de un rango AAAA-MM-DD (usar con `hasta`). Máximo 400 días."),
    hasta: z.string().optional().describe("Fin del rango AAAA-MM-DD."),
    n_tw: z.string().optional().describe("Filtra por N° de pedido (TW) o parte de él, para ubicar un pedido en la planificación."),
    ...entradaPaginacion,
  },
  async ejecutar(a, ctx) {
    const pag = resolverPaginacion(a.limite, a.pagina);
    const lector = lectorDe(ctx.usuario);
    const visibles = await planificacionesVisibles(lector);
    if (visibles.length === 0) throw new AppError("No hay planificación disponible para tus estaciones de trabajo.", 404);
    let clave = visibles[0].clave;
    if (a.plantilla) {
      if (!visibles.some((v) => v.clave === a.plantilla)) throw new AppError("No tenés acceso a esa planificación.", 403);
      clave = a.plantilla;
    }
    const nombre = PLANIFICACIONES.find((p) => p.clave === clave)!.nombre;
    const v = resolverVentana(a, hoyISO());
    const where = {
      plantilla: clave,
      eliminado_en: null,
      semana_inicio: { gte: fecha(v.semanaDesde), lte: fecha(v.semanaHasta) },
      // Calidad planifica por día: se filtra por día cuando se pidió un día o un rango.
      ...(clave === "CALIDAD" && v.diaDesde && v.diaHasta ? { dia: { gte: fecha(v.diaDesde), lte: fecha(v.diaHasta) } } : {}),
      ...(a.n_tw?.trim() ? { n_tw: { contains: a.n_tw.trim(), mode: "insensitive" as const } } : {}),
    };
    const [total, items] = await Promise.all([
      prisma.planificacionItem.count({ where }),
      prisma.planificacionItem.findMany({
        where,
        orderBy: [{ semana_inicio: "asc" }, { dia: "asc" }, { orden: "asc" }, { creado_en: "asc" }],
        skip: pag.skip,
        take: pag.limite,
        select: {
          id: true,
          plantilla: true,
          semana_inicio: true,
          dia: true,
          orden: true,
          pedido_id: true,
          pedido: { select: { id: true, orden: { select: { id: true, numeroOrdenCustom: true } } } },
          n_tw: true,
          n_orden: true,
          cliente: true,
          modelo: true,
          color: true,
          modulos: true,
          compromiso: true,
          observaciones: true,
          marcas: { select: { marcado_por: true, marcado_en: true, estado: { select: { nombre: true } } }, orderBy: { marcado_en: "asc" } },
          comentarios: { where: { eliminado_en: null }, select: { autor: true, texto: true, creado_en: true }, orderBy: { creado_en: "asc" } },
        },
      }),
    ]);
    const aviso = clave === "TERMOLAMINADO" && a.dia ? " Termolaminado se planifica por semana: se devolvió la semana completa del día pedido." : "";
    const filtros = { planificacion: nombre, periodo: v.descripcion, n_tw: a.n_tw };
    return {
      texto: total === 0 ? textoSinResultados("ninguna fila de planificación", filtros) : `${total} fila(s) de la planificación de ${nombre} para ${v.descripcion}.${aviso}`,
      datos: {
        filtros,
        link: url(ctx, rutas.planificacion(clave, v.semanaDesde)),
        paginacion: infoPagina(total, pag),
        filas: items.map((i) => ({
          id: i.id,
          semana_inicio: dia(i.semana_inicio),
          dia: dia(i.dia),
          posicion: i.orden,
          n_tw: i.n_tw,
          n_orden: i.pedido ? i.pedido.orden.numeroOrdenCustom : i.n_orden,
          sin_pedido_en_la_app: i.pedido_id === null,
          cliente: i.cliente,
          modelo: i.modelo,
          color: i.color,
          modulos: i.modulos,
          compromiso: dia(i.compromiso),
          observaciones: i.observaciones,
          estados_marcados: i.marcas.map((m) => ({ estado: m.estado.nombre, marcado_por: m.marcado_por, marcado_el: m.marcado_en.toISOString() })),
          observaciones_de_usuarios: i.comentarios.map((c) => ({ autor: c.autor, texto: c.texto, creado_el: c.creado_en.toISOString() })),
          link_pedido: i.pedido ? url(ctx, rutas.pedido(i.pedido.id)) : null,
          link: url(ctx, rutas.planificacion(clave, dia(i.semana_inicio)!, i.id)),
        })),
      },
    };
  },
});
