import type { PedidoPreparado } from "./preparar-orden.service";
import { claveModulo, resolverModuloTermo, type ModuloTermo, type ResolucionTermo, type TermoResuelto } from "../../sync/termolaminado";

// Completar el termolaminado de un pedido YA CARGADO sin recargarlo (scripts/termolaminado-completar.ts, diseño.md §21):
// lógica pura, sin base. Se recalcula de TeoWin con la misma regla que la carga y se reparte así:
//  - módulo de TeoWin que ya está cargado (mismo idEscena) → se completan sus columnas termo_*;
//  - módulo de TeoWin que no está cargado (incluye los «sin piezas de corte») → fila en modulo_termo_sin_corte
//    (suma al total sin ser módulo de corte); si su cantidad es 0 no se guarda;
//  - módulo cargado que hoy no está en TeoWin → queda sin dato (no suma), se informa.
// Si algún módulo con diferencia no tiene resolución (ni criterio general), el pedido entero queda pendiente (no se escribe nada de él).

export interface ModuloCargado {
  id: string;
  idEscena: number;
}

export interface ModuloAResolver extends ModuloTermo {
  descripcion: string;
}

export interface PlanTermoPedido {
  modulos: { id: string; termo: ModuloTermo; r: TermoResuelto }[];
  sinCorte: { modulo_id: number; descripcion: string; termo_despiece: number; termo_partida: number; r: TermoResuelto }[];
  pendientes: ModuloAResolver[];
  /** idEscena de módulos cargados que TeoWin ya no devuelve con piezas ni partida con termolaminado. */
  sinDato: number[];
}

export function planificarTermoPedido(
  cargados: ModuloCargado[],
  p: Pick<PedidoPreparado, "modulos" | "sin_piezas">,
  resoluciones: Map<string, ResolucionTermo>,
  /** Criterio para los módulos con diferencia que no están en `resoluciones` (decisión del usuario del 2026-12-07: DESPIECE). */
  criterio?: "DESPIECE" | "PARTIDA",
): PlanTermoPedido {
  const plan: PlanTermoPedido = { modulos: [], sinCorte: [], pendientes: [], sinDato: [] };
  const porEscena = new Map(cargados.map((m) => [m.idEscena, m]));
  const vistos = new Set<number>();
  for (const m of [...p.modulos, ...p.sin_piezas]) {
    vistos.add(m.modulo_id);
    const termo: ModuloTermo = { pedido: m.pedido, modulo_id: m.modulo_id, termo_despiece: m.termo_despiece, termo_partida: m.termo_partida };
    const elegida = resoluciones.get(claveModulo(m.pedido, m.modulo_id)) ?? (criterio ? { pedido: m.pedido, modulo_id: m.modulo_id, origen: criterio } : undefined);
    const r = resolverModuloTermo(termo, elegida);
    if (!r) {
      plan.pendientes.push({ ...termo, descripcion: m.descripcion });
      continue;
    }
    const cargado = porEscena.get(m.modulo_id);
    if (cargado) plan.modulos.push({ id: cargado.id, termo, r });
    else if (r.cantidad > 0) plan.sinCorte.push({ modulo_id: m.modulo_id, descripcion: m.descripcion, termo_despiece: m.termo_despiece, termo_partida: m.termo_partida, r });
  }
  plan.sinDato = cargados.filter((m) => !vistos.has(m.idEscena)).map((m) => m.idEscena);
  return plan;
}
