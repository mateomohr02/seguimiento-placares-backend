import { prisma } from "../../config/prisma";
import { mismoCodigo } from "../calidad/services/pedidos";

export interface ArmadoDeModulo {
  estado: string;
  color: string | null;
}

// Si la estación que armó no tiene estado productivo asignado, se muestra este nombre.
const ESTADO_POR_DEFECTO = "Armado";

/** Estado de Armado de cada módulo de un pedido con armado Normal vigente: el estado productivo de la estación que lo armó (diseño.md §24.8). */
export async function armadoDeModulos(pedidoCodigo: string, idEscenas: number[]): Promise<Map<number, ArmadoDeModulo>> {
  if (idEscenas.length === 0) return new Map();
  const registros = await prisma.armadoRegistro.findMany({
    where: { tipo: "NORMAL", pedido_codigo: mismoCodigo(pedidoCodigo), id_escena: { in: idEscenas }, cancelado_en: null },
    select: { id_escena: true, parte: { select: { estacion: { select: { estado: { select: { nombre: true, color: true } } } } } } },
  });
  return new Map(
    registros.flatMap((r) => {
      if (r.id_escena === null) return [];
      const e = r.parte.estacion.estado;
      return [[r.id_escena, { estado: e?.nombre ?? ESTADO_POR_DEFECTO, color: e?.color ?? null }] as const];
    }),
  );
}
