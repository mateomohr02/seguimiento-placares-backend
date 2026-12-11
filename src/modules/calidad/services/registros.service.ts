import { prisma } from "../../../config/prisma";
import type { UsuarioAutenticado } from "../../auth/auth.middleware";
import { fechaISO } from "../../planillas/schemas/planilla.schema";
import { estacionesDeRegistros } from "../acceso-calidad";
import { controlDTO, controlInclude } from "../dto";
import { rangoIndicadores } from "./indicadores.service";

// Registros de Calidad (diseño.md §23.17): cada módulo marcado en Fin de línea (también los cancelados), del rango pedido.
// Quien ve todo (calidad.indicadores o planillas.configurar) ve todas las estaciones; el operario, las de Calidad a las que pertenece.
export async function registros(u: UsuarioAutenticado, desdeStr?: string, hastaStr?: string) {
  const { desde, hasta } = rangoIndicadores(desdeStr, hastaStr);
  const propias = estacionesDeRegistros(u);
  const filas = await prisma.calidadControl.findMany({
    where: { parte: { fecha: { gte: desde, lte: hasta }, ...(propias ? { estacion_trabajo_id: { in: propias } } : {}) } },
    include: { ...controlInclude, parte: { select: { fecha: true, estacion: { select: { id: true, nombre: true } } } } },
    orderBy: { controlado_en: "desc" },
  });
  return {
    desde: fechaISO(desde),
    hasta: fechaISO(hasta),
    registros: filas.map((c) => ({ ...controlDTO(c), fecha: fechaISO(c.parte.fecha), estacion: c.parte.estacion })),
  };
}

/** Historial de Escanear (diseño.md §23.20): lo que marcó este usuario en las últimas 24 h, también lo cancelado; lo más reciente primero.
 *  Sale del servidor, así se ve igual en cualquier equipo o dirección. */
export async function misControles24h(u: UsuarioAutenticado, ahora = new Date()) {
  const filas = await prisma.calidadControl.findMany({
    where: { controlado_por: u.id, controlado_en: { gte: new Date(ahora.getTime() - 24 * 60 * 60 * 1000) } },
    include: controlInclude,
    orderBy: { controlado_en: "desc" },
    take: 300,
  });
  return filas.map(controlDTO);
}
