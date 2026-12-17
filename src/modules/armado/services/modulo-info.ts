import type { LineaProducto, TipoArmado } from "@prisma/client";
import { prisma } from "../../../config/prisma";
import { partidaDTO } from "../../calidad/dto";
import { clasificar, type Objetivo } from "../../calidad/services/objetivo-codigo";
import { primeraLinea } from "../../calidad/services/pedidos";
import { clasificarArmado } from "../clasificar-armado";
import { cajonesPartidaDe } from "../resolver-cajones";

// Foto de un módulo al escanearlo (ArmadoModuloDTO, diseño.md §24.8): clasificación de Calidad + columna del parte + cajones.

export const ARTICULOS_CAJON = ["PIC", "PCP"];

/** Cajones del despiece de cada módulo (PIC/PCP, contando `unidades`). */
export async function cajonesDeDespiece(moduloIds: string[]): Promise<Map<string, number>> {
  if (moduloIds.length === 0) return new Map();
  const g = await prisma.despieceTipo.groupBy({
    by: ["modulo_id"],
    where: { modulo_id: { in: moduloIds }, articulo: { in: ARTICULOS_CAJON }, estado: { not: "ELIMINADO" } },
    _sum: { unidades: true },
  });
  return new Map(g.map((x) => [x.modulo_id, x._sum.unidades ?? 0]));
}

interface ModuloCajones {
  id: string;
  cajones_cantidad: number | null;
}
/** Cajones de un módulo de la app: lo resuelto al cargar la orden; en órdenes viejas, el despiece. */
export const cajonesDe = (m: ModuloCajones, deDespiece: Map<string, number>) => m.cajones_cantidad ?? deDespiece.get(m.id) ?? 0;

export async function infoModulo(o: Objetivo) {
  const clase = await clasificar(o);
  const descripcion = o.descripcionQR ?? (primeraLinea(o.modulo?.partida?.descripcion) || o.modulo?.descripcion) ?? "";
  const { tipo_armado, subtipo } = clasificarArmado(clase.catalogo, clase.tipo, o.modulo?.partida?.descripcion || descripcion);
  const m = o.modulo;
  const cajones = m ? cajonesDe(m, await cajonesDeDespiece([m.id])) : null;
  const cajones_partida = m ? m.cajones_partida ?? cajonesPartidaDe(m.partida?.descripcion, m.partida?.unidades) : null;
  return {
    pedido_codigo: o.pedido_codigo,
    id_escena: o.id_escena,
    pedido_id: o.pedido?.id ?? null,
    modulo_id: m?.id ?? null,
    en_app: !!o.pedido,
    cliente: o.cliente,
    descripcion,
    catalogo: clase.catalogo as LineaProducto | null,
    modelo: clase.modelo,
    terminacion: clase.terminacion as string | null,
    tipo_armado: tipo_armado as TipoArmado,
    subtipo,
    cajones,
    cajones_partida,
    partida: m?.partida ? partidaDTO(m.partida) : null,
  };
}
export type ArmadoModuloDTO = Awaited<ReturnType<typeof infoModulo>>;
