import { z } from "zod";
import type { Prisma } from "@prisma/client";
import { prisma } from "../../../config/prisma";
import { AppError } from "../../../utils/AppError";
import { PERMISOS } from "../../auth/permisos";
import { planificacionesVisibles } from "../../planificacion/planificacion.service";
import { agruparPlacas, leerPlacasDeHojaCorte, type LecturaHojaCorte, type RegistroPlaca } from "../placas/contar-placas";
import { definirHerramienta } from "../herramienta";
import {
  AVISO_SOLO_CARGADO,
  describirRango,
  entradaFechas,
  entradaPaginacion,
  infoPagina,
  lectorDe,
  rangoFechas,
  resolverOrden,
  resolverPaginacion,
  rutas,
  url,
  type RangoFechas,
} from "./comun";
import { lunesISO } from "./planificacion";

// consumo_placas: placas por orden, material, color y grosor, leídas de las HOJAS DE CORTE cargadas (PDF) con el parser de
// `placas/contar-placas.ts` (una placa por página con orden, material, color y grosor). No consulta TeoWin.

export interface GrupoPlaca {
  material: string;
  color: string;
  grosor: number;
  cantidad: number;
}

/** Agrupa por material, color y grosor (sin separar por número de orden del PDF). Orden: material, color, grosor. */
export function agruparPorMaterial(registros: RegistroPlaca[]): GrupoPlaca[] {
  return agruparPlacas(registros.map((r) => ({ ...r, orden: 0 }))).map(({ material, color, grosor, cantidad }) => ({ material, color, grosor, cantidad }));
}

/** Suma grupos de varias listas (mismo material/color/grosor) y los ordena. */
export function sumarGrupos(listas: GrupoPlaca[][]): GrupoPlaca[] {
  const m = new Map<string, GrupoPlaca>();
  for (const g of listas.flat()) {
    const k = `${g.material}|${g.color}|${g.grosor}`;
    const e = m.get(k);
    if (e) e.cantidad += g.cantidad;
    else m.set(k, { ...g });
  }
  return [...m.values()].sort((a, b) => a.material.localeCompare(b.material) || a.color.localeCompare(b.color) || a.grosor - b.grosor);
}

// Las hojas de corte no se modifican (solo se borran lógicamente), así que lo leído de un PDF se puede recordar.
const CACHE_MAX = 100;
const cache = new Map<string, LecturaHojaCorte>();

async function leerHoja(id: string, tamano: number): Promise<LecturaHojaCorte> {
  const k = `${id}|${tamano}`;
  const c = cache.get(k);
  if (c) return c;
  const fila = await prisma.hojaCorte.findUnique({ where: { id }, select: { contenido: true } });
  if (!fila) throw new AppError("Hoja de corte no encontrada.", 404);
  const lectura = await leerPlacasDeHojaCorte(Buffer.from(fila.contenido));
  if (cache.size >= CACHE_MAX) cache.delete(cache.keys().next().value as string);
  cache.set(k, lectura);
  return lectura;
}

const MAX_ORDENES_REFS = 20;
const LIMITE_ORDENES_DEFECTO = 10;

export const consumoPlacas = definirHerramienta({
  nombre: "consumo_placas",
  titulo: "Consumo de placas por orden",
  descripcion:
    "Cuenta las placas (una por página de la hoja de corte) por orden, material, color y grosor, leyendo las HOJAS DE CORTE (PDF) que están cargadas en la app. " +
    "Se puede pedir por órdenes puntuales (`ordenes`) o por las órdenes de los pedidos planificados en un rango de fechas (`desde`/`hasta`, mirando Termolaminado/Calidad). " +
    "Informa las órdenes SIN hojas de corte cargadas (de esas no se puede decir nada) y las páginas del PDF de las que no se pudo leer el dato. No lee TeoWin: lo que no está cargado como hoja de corte no existe para esta herramienta. " +
    "Procesa pocas órdenes por vez (10 por defecto, máx. 20; usá `pagina`). Ejemplos: «cuántas placas de MDF blanco lleva la orden 264703», «placas de las órdenes planificadas esta semana» (desde/hasta de la semana).",
  permisos: [PERMISOS.PRODUCCION_VER, PERMISOS.DOCUMENTACION_VER],
  escribe: false,
  entrada: {
    ordenes: z.array(z.string()).max(MAX_ORDENES_REFS).optional().describe(`Números de orden (fabricación o custom) o ids. Máximo ${MAX_ORDENES_REFS}.`),
    ...entradaFechas,
    plantilla: z.enum(["TERMOLAMINADO", "CALIDAD"]).optional().describe("Con desde/hasta: planificación a mirar (por defecto, las que tu usuario ve)."),
    ...entradaPaginacion,
  },
  async ejecutar(a, ctx) {
    const refs = (a.ordenes ?? []).map((r) => r.trim()).filter(Boolean);
    const porRango = !a.ordenes?.length && !!(a.desde || a.hasta);
    if (!refs.length && !porRango) throw new AppError("Indicá `ordenes` o un rango `desde`/`hasta` de planificación.", 400);
    const pag = resolverPaginacion(a.limite, a.pagina, LIMITE_ORDENES_DEFECTO, MAX_ORDENES_REFS);

    // 1) Qué órdenes.
    let ordenes: { id: string; codigoOrdenFabricacion: number; numeroOrdenCustom: string; descripcion: string }[] = [];
    const noEncontradas: string[] = [];
    let origen: string;
    let rango: RangoFechas | null = null;
    if (refs.length) {
      origen = `órdenes pedidas: ${refs.join(", ")}`;
      for (const ref of refs) {
        try {
          const o = await resolverOrden(ref);
          if (!ordenes.some((x) => x.id === o.id)) ordenes.push(o);
        } catch (e) {
          if (e instanceof AppError && e.statusCode === 404) noEncontradas.push(ref);
          else throw e;
        }
      }
    } else {
      rango = rangoFechas(a.desde, a.hasta);
      const visibles = (await planificacionesVisibles(lectorDe(ctx.usuario))).map((p) => p.clave);
      if (a.plantilla && !visibles.includes(a.plantilla)) throw new AppError("No tenés acceso a esa planificación.", 403);
      const plantillas = a.plantilla ? [a.plantilla] : visibles;
      if (plantillas.length === 0) throw new AppError("No hay ninguna planificación disponible para tu usuario.", 404);
      const f = (iso: string) => new Date(`${iso}T00:00:00.000Z`);
      const clausulas: Prisma.PlanificacionItemWhereInput[] = plantillas.map((p) =>
        p === "CALIDAD"
          ? { plantilla: p, dia: { gte: f(rango!.desde), lte: f(rango!.hasta) } }
          : { plantilla: p, semana_inicio: { gte: f(lunesISO(rango!.desde)), lte: f(rango!.hasta) } },
      );
      const items = await prisma.planificacionItem.findMany({
        where: { eliminado_en: null, pedido_id: { not: null }, pedido: { estado: { not: "ELIMINADO" }, orden: { estado: { not: "ELIMINADO" } } }, OR: clausulas },
        select: { pedido: { select: { orden: { select: { id: true, codigoOrdenFabricacion: true, numeroOrdenCustom: true, descripcion: true } } } } },
      });
      const m = new Map<string, (typeof ordenes)[number]>();
      for (const i of items) if (i.pedido) m.set(i.pedido.orden.id, i.pedido.orden);
      ordenes = [...m.values()];
      origen = `órdenes de los pedidos planificados ${describirRango(rango)}${a.plantilla ? ` en ${a.plantilla}` : ""}`;
    }
    ordenes.sort((x, y) => y.codigoOrdenFabricacion - x.codigoOrdenFabricacion);
    if (ordenes.length === 0) {
      return {
        texto: `No se encontró ninguna orden (${origen}). ${AVISO_SOLO_CARGADO}`,
        datos: { origen, ordenes_no_encontradas: noEncontradas, ordenes: [] },
      };
    }
    const pagina = ordenes.slice(pag.skip, pag.skip + pag.limite);

    // 2) Hojas de corte de la página y lectura de sus PDF.
    const hojas = await prisma.hojaCorte.findMany({
      where: { orden_id: { in: pagina.map((o) => o.id) }, eliminado_en: null },
      orderBy: [{ nombre: "asc" }, { creado_en: "asc" }],
      select: { id: true, orden_id: true, nombre: true, nombre_archivo: true, tamano: true },
    });
    const porOrden = new Map<string, typeof hojas>();
    for (const h of hojas) porOrden.set(h.orden_id, [...(porOrden.get(h.orden_id) ?? []), h]);

    const salida = [];
    const sinHojas: string[] = [];
    for (const o of pagina) {
      const hs = porOrden.get(o.id) ?? [];
      if (hs.length === 0) sinHojas.push(o.numeroOrdenCustom);
      const registros: RegistroPlaca[] = [];
      const detalleHojas = [];
      for (const h of hs) {
        try {
          const l = await leerHoja(h.id, h.tamano);
          registros.push(...l.placas);
          detalleHojas.push({ nombre: h.nombre, archivo: h.nombre_archivo, paginas: l.paginas, paginas_sin_datos: l.paginas_sin_datos, placas: l.placas.length, link: url(ctx, rutas.hojaCorte(o.id, h.id)) });
        } catch (e) {
          if (e instanceof AppError && e.statusCode !== 404) throw e;
          detalleHojas.push({ nombre: h.nombre, archivo: h.nombre_archivo, error: "No se pudo leer el PDF de esta hoja de corte.", link: url(ctx, rutas.hojaCorte(o.id, h.id)) });
        }
      }
      const numerosEnPdf = [...new Set(registros.map((r) => r.orden))].sort((x, y) => x - y);
      const coincide = numerosEnPdf.every((n) => n === o.codigoOrdenFabricacion || String(n) === o.numeroOrdenCustom);
      salida.push({
        orden_id: o.id,
        numero_fabricacion: o.codigoOrdenFabricacion,
        numero_custom: o.numeroOrdenCustom,
        descripcion: o.descripcion,
        hojas_de_corte: hs.length,
        placas_total: registros.length,
        placas: agruparPorMaterial(registros),
        hojas: detalleHojas,
        ...(hs.length === 0 ? { aviso: "Esta orden no tiene hojas de corte cargadas en la app: no se puede informar su consumo de placas." } : {}),
        ...(hs.length > 0 && !coincide ? { aviso: `El número de orden que figura en el PDF (${numerosEnPdf.join(", ")}) no coincide con el de la orden cargada.` } : {}),
        link: url(ctx, rutas.orden(o.id)),
      });
    }
    const totalGeneral = sumarGrupos(salida.map((s) => s.placas));
    return {
      texto: `Consumo de placas de ${salida.length} orden(es) (${origen}): ${salida.reduce((n, s) => n + s.placas_total, 0)} placa(s).${sinHojas.length ? ` Sin hojas de corte cargadas: ${sinHojas.join(", ")}.` : ""} ${AVISO_SOLO_CARGADO}`,
      datos: {
        origen,
        paginacion: infoPagina(ordenes.length, pag),
        ordenes_no_encontradas: noEncontradas,
        ordenes_sin_hojas_de_corte: sinHojas,
        total_por_material: totalGeneral,
        placas_total: salida.reduce((n, s) => n + s.placas_total, 0),
        ordenes: salida,
      },
    };
  },
});
