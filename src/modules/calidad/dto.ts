import type { Prisma } from "@prisma/client";
import { nombreCompleto } from "../auth/auth.middleware";

// DTOs de Calidad (diseño.md §23.7).

const personaSelect = { select: { nombre: true, apellido: true } } as const;

export const controlInclude = { controlador: personaSelect, cancelador: personaSelect } satisfies Prisma.CalidadControlInclude;
export type ControlDB = Prisma.CalidadControlGetPayload<{ include: typeof controlInclude }>;

export const pedidoTerminadoInclude = { confirmador: personaSelect } satisfies Prisma.CalidadPedidoTerminadoInclude;
export type PedidoTerminadoDB = Prisma.CalidadPedidoTerminadoGetPayload<{ include: typeof pedidoTerminadoInclude }>;

export const reclamoInclude = { creador: personaSelect, detalle: { orderBy: { orden: "asc" }, include: { motivo: { select: { nombre: true } } } } } satisfies Prisma.CalidadReclamoInclude;
export type ReclamoDB = Prisma.CalidadReclamoGetPayload<{ include: typeof reclamoInclude }>;

export const controlDTO = (c: ControlDB) => ({
  id: c.id,
  pedido_codigo: c.pedido_codigo,
  id_escena: c.id_escena,
  pedido_id: c.pedido_id,
  modulo_id: c.modulo_id,
  en_app: c.en_app,
  origen: c.origen,
  cliente: c.cliente,
  descripcion: c.descripcion,
  catalogo: c.catalogo,
  modelo: c.modelo,
  terminacion: c.terminacion,
  tipo: c.tipo,
  es_accesorio: c.es_accesorio,
  controlado_en: c.controlado_en.toISOString(),
  controlado_por: nombreCompleto(c.controlador),
  cancelado_en: c.cancelado_en ? c.cancelado_en.toISOString() : null,
  cancelado_por: c.cancelador ? nombreCompleto(c.cancelador) : null,
  motivo_cancelacion: c.motivo_cancelacion,
});
export type ControlDTO = ReturnType<typeof controlDTO>;

export const pedidoTerminadoDTO = (t: PedidoTerminadoDB) => ({
  id: t.id,
  pedido_codigo: t.pedido_codigo,
  pedido_id: t.pedido_id,
  cliente: t.cliente,
  confirmado_en: t.confirmado_en.toISOString(),
  confirmado_por: nombreCompleto(t.confirmador),
  anulado_en: t.anulado_en ? t.anulado_en.toISOString() : null,
});

export const motivoDTO = (m: { id: string; nombre: string; activo: boolean }) => ({ id: m.id, nombre: m.nombre, activo: m.activo });

export const reclamoDTO = (r: ReclamoDB) => ({
  id: r.id,
  codigo: r.codigo,
  pedido_recorte: r.pedido_original,
  modulos: r.modulos,
  detalle: r.detalle.map((d) => ({ id: d.id, cantidad: d.cantidad, tipo: d.tipo, acabado: d.acabado, modelo: d.modelo, id_escena: d.id_escena, descripcion: d.descripcion, capitulo: d.capitulo, motivo_id: d.motivo_id, motivo: d.motivo?.nombre ?? null })),
  observaciones: r.observaciones,
  creado_en: r.creado_en.toISOString(),
  creado_por: nombreCompleto(r.creador),
});

/** Partida SIN importes (la ve cualquiera que controle). */
export const partidaDTO = (p: {
  titulo: string | null; descripcion: string; referencia: string; capitulo: string | null; unidades: number;
  largo: number | null; alto: number | null; profundidad: number | null;
}) => ({
  titulo: p.titulo,
  descripcion: p.descripcion,
  referencia: p.referencia,
  capitulo: p.capitulo,
  unidades: p.unidades,
  largo: p.largo,
  alto: p.alto,
  profundidad: p.profundidad,
});
export type PartidaDTO = ReturnType<typeof partidaDTO>;
