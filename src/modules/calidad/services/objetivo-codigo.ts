import type { CalidadOrigen, Modulo, ModuloPartida } from "@prisma/client";
import { prisma } from "../../../config/prisma";
import { AppError } from "../../../utils/AppError";
import { clasificarDesdePartida, clasificarDesdeQR, type Clasificacion } from "../clasificar-modulo";
import { parsearCodigo } from "../parsear-codigo";
import { moduloVigente, pedidoVigente } from "./pedidos";

// Qué módulo señala un código escaneado (QR de despacho, etiqueta de pieza o código manual): lo usan Calidad y Armado.

export type ModuloConPartida = Modulo & { partida: ModuloPartida | null };

export interface Objetivo {
  pedido_codigo: string;
  id_escena: number;
  origen: CalidadOrigen;
  pedido: { id: string; nombreComercial: string } | null;
  modulo: ModuloConPartida | null;
  cliente: string | null;
  descripcionQR: string | null;
}

/** Módulo de referencia de un pedido que no está en la app: el más reciente cuya partida tiene esa primera línea (diseño.md §23.4). */
async function moduloDeReferencia(descripcion: string) {
  const m = await prisma.modulo.findFirst({
    where: {
      estado: { not: "ELIMINADO" },
      partida: { OR: [{ descripcion: { equals: descripcion, mode: "insensitive" } }, { descripcion: { startsWith: `${descripcion}\n`, mode: "insensitive" } }, { descripcion: { startsWith: `${descripcion}\r\n`, mode: "insensitive" } }] },
    },
    orderBy: { creado_en: "desc" },
    include: { partida: true },
  });
  return m?.partida ? { catalogo: m.linea, tipo: m.partida.capitulo?.trim() || null, es_accesorio: false } : null;
}

export async function clasificar(o: Objetivo): Promise<Clasificacion> {
  if (o.modulo) return clasificarDesdePartida(o.modulo.linea, o.modulo.partida);
  const desc = o.descripcionQR ?? "";
  return clasificarDesdeQR(desc, desc ? await moduloDeReferencia(desc) : null);
}

export async function objetivoDeCodigo(codigo: string): Promise<Objetivo> {
  const leido = parsearCodigo(codigo);
  if (!leido) throw new AppError("No se pudo leer el código. Escaneá de nuevo la etiqueta del módulo o de una pieza.", 422, { motivo: "CODIGO_INVALIDO" });

  if (leido.tipo === "PIEZA") {
    // «Vigente primero»: igual que marcar-pieza-cortada.service.ts, pero acá NO se toca la pieza.
    const include = { despieceTipo: { include: { modulo: { include: { partida: true, pedido: { select: { id: true, codigo_pedido: true, nombreComercial: true } } } } } } } as const;
    const pieza =
      (await prisma.piezaFisica.findFirst({ where: { idUnico: leido.idUnico, estado: { not: "ELIMINADA" } }, include })) ??
      (await prisma.piezaFisica.findFirst({ where: { idUnico: leido.idUnico, estado: "ELIMINADA" }, orderBy: { creado_en: "desc" }, include }));
    if (!pieza) throw new AppError("No se encontró ninguna pieza con ese código.", 404);
    if (pieza.estado === "ELIMINADA") throw new AppError("Esta pieza pertenece a una orden descartada: la etiqueta ya no es válida.", 404);
    const { modulo } = pieza.despieceTipo;
    if (modulo.estado === "ELIMINADO") throw new AppError("El módulo de esta pieza fue eliminado.", 404);
    return { pedido_codigo: modulo.pedido.codigo_pedido, id_escena: modulo.idEscena, origen: "PIEZA", pedido: modulo.pedido, modulo, cliente: modulo.pedido.nombreComercial, descripcionQR: null };
  }

  const pedido = await pedidoVigente(leido.pedido_codigo);
  const modulo = pedido ? await moduloVigente(pedido.id, leido.id_escena) : null;
  // Solo tiene etiqueta lo que está en la modulación del pedido (diseño.md §23.11 punto 1).
  if (pedido && !modulo) {
    throw new AppError(`El módulo ${leido.id_escena} no está en la modulación del pedido ${pedido.codigo_pedido}.`, 404, { motivo: "MODULO_NO_EN_PEDIDO" });
  }
  return {
    pedido_codigo: pedido?.codigo_pedido ?? leido.pedido_codigo,
    id_escena: leido.id_escena,
    origen: leido.tipo === "QR" ? "QR" : "MANUAL",
    pedido,
    modulo,
    cliente: (leido.tipo === "QR" ? leido.cliente : null) ?? pedido?.nombreComercial ?? null,
    descripcionQR: leido.tipo === "QR" ? leido.descripcion : null,
  };
}
