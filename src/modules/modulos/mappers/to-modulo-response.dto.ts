import type { Modulo, ModuloPartida } from "@prisma/client";
import type { ArmadoModuloDTO, CalidadModuloDTO, ModuloResponseDTO, PartidaResponseDTO } from "../dtos/modulo-response.dto";

function toPartidaDTO(p: ModuloPartida, verPrecios: boolean): PartidaResponseDTO {
  return {
    unidades: p.unidades,
    referencia: p.referencia,
    titulo: p.titulo,
    descripcion: p.descripcion,
    largo: p.largo,
    alto: p.alto,
    profundidad: p.profundidad,
    capitulo: p.capitulo,
    // Los importes se omiten (no se mandan en null) si el usuario no tiene `modulos.precios`.
    ...(verPrecios ? { variantes: p.variantes, precio: p.precio_unitario, total: p.total } : {}),
  };
}

export function toModuloResponseDTO(
  modulo: Modulo & { despieceTipos: { id: string }[]; partida: ModuloPartida | null },
  verPrecios: boolean,
  calidad?: CalidadModuloDTO | null,
  armado?: ArmadoModuloDTO | null,
): ModuloResponseDTO {
  return {
    id: modulo.id,
    idEscena: modulo.idEscena,
    descripcion: modulo.descripcion,
    linea: modulo.linea,
    estado: modulo.estado,
    despieceTiposCount: modulo.despieceTipos.length,
    termo_cantidad: modulo.termo_cantidad,
    termo_origen: modulo.termo_origen,
    termo_despiece: modulo.termo_despiece,
    termo_partida: modulo.termo_partida,
    termo_resuelto_por: modulo.termo_resuelto_por,
    termo_resuelto_en: modulo.termo_resuelto_en ? modulo.termo_resuelto_en.toISOString() : null,
    partida: modulo.partida ? toPartidaDTO(modulo.partida, verPrecios) : null,
    ...(calidad !== undefined ? { calidad } : {}),
    ...(armado !== undefined ? { armado } : {}),
  };
}
