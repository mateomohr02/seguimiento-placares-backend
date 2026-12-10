import { prisma } from "../../config/prisma";
import { mismoCodigo } from "./services/pedidos";

export interface CalidadDeModulo {
  estado: string;
  color: string | null;
}

// Si la estación que controló no tiene estado productivo asignado, se muestra este nombre.
const ESTADO_POR_DEFECTO = "Control de Calidad";

/** Estado de Calidad de cada módulo de un pedido con control vigente: el estado productivo de la estación que lo controló (diseño.md §23.12). */
export async function calidadDeModulos(pedidoCodigo: string, idEscenas: number[]): Promise<Map<number, CalidadDeModulo>> {
  if (idEscenas.length === 0) return new Map();
  const controles = await prisma.calidadControl.findMany({
    where: { pedido_codigo: mismoCodigo(pedidoCodigo), id_escena: { in: idEscenas }, cancelado_en: null },
    select: { id_escena: true, parte: { select: { estacion: { select: { estado: { select: { nombre: true, color: true } } } } } } },
  });
  return new Map(
    controles.map((c) => {
      const e = c.parte.estacion.estado;
      return [c.id_escena, { estado: e?.nombre ?? ESTADO_POR_DEFECTO, color: e?.color ?? null }];
    }),
  );
}
