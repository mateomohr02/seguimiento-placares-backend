import type { Prisma, TipoArmado } from "@prisma/client";
import { nombreCompleto } from "../auth/auth.middleware";

// DTOs de Armado (diseño.md §24.8). El PartidaDTO es el de Calidad.
export type { PartidaDTO } from "../calidad/dto";

const personaSelect = { select: { nombre: true, apellido: true } } as const;

export const registroInclude = {
  creador: personaSelect,
  cancelador: personaSelect,
  piezas: { orderBy: [{ articulo: "asc" }, { medida1: "asc" }] },
  modulos: { orderBy: { orden: "asc" } },
  parte: { select: { fecha: true, estacion: { select: { id: true, nombre: true } } } },
} satisfies Prisma.ArmadoRegistroInclude;
export type RegistroDB = Prisma.ArmadoRegistroGetPayload<{ include: typeof registroInclude }>;

export const registroDTO = (r: RegistroDB) => ({
  id: r.id,
  fecha: r.parte.fecha.toISOString().slice(0, 10),
  estacion: r.parte.estacion,
  tipo: r.tipo,
  pedido_codigo: r.pedido_codigo,
  id_escena: r.id_escena,
  pedido_id: r.pedido_id,
  modulo_id: r.modulo_id,
  en_app: r.en_app,
  cliente: r.cliente,
  descripcion: r.descripcion,
  catalogo: r.catalogo,
  modelo: r.modelo,
  terminacion: r.terminacion,
  tipo_armado: r.tipo_armado as TipoArmado | null,
  subtipo: r.subtipo,
  cajones: r.cajones,
  codigo_reclamo: r.codigo_reclamo,
  pedido_recorte: r.pedido_recorte,
  hora_inicio: r.hora_inicio ? r.hora_inicio.toISOString() : null,
  hora_fin: r.hora_fin ? r.hora_fin.toISOString() : null,
  observaciones: r.observaciones,
  piezas: r.piezas.map((p) => ({ despiece_tipo_id: p.despiece_tipo_id, cantidad: p.cantidad, descripcion: p.descripcion, articulo: p.articulo, medida1: Number(p.medida1), medida2: Number(p.medida2) })),
  modulos: r.modulos.map((m) => ({ cantidad: m.cantidad, tipo_armado: m.tipo_armado, id_escena: m.id_escena, descripcion: m.descripcion, cajones: m.cajones })),
  creado_en: r.creado_en.toISOString(),
  creado_por: nombreCompleto(r.creador),
  cancelado_en: r.cancelado_en ? r.cancelado_en.toISOString() : null,
  cancelado_por: r.cancelador ? nombreCompleto(r.cancelador) : null,
  motivo_cancelacion: r.motivo_cancelacion,
});
export type RegistroDTO = ReturnType<typeof registroDTO>;
