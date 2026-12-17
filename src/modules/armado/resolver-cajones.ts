import { cajonesDePartida } from "./cajones-partida";

// Cajones de un módulo al cargar la orden (diseño.md §24.4), como el termolaminado (sync/termolaminado.ts) pero sin bloquear:
// sin resolución vale el despiece.

export const ORIGENES_RESOLUCION_CAJONES = ["DESPIECE", "PARTIDA", "MANUAL"] as const;
export type OrigenCajones = "COINCIDE" | (typeof ORIGENES_RESOLUCION_CAJONES)[number];

export interface ResolucionCajones {
  pedido: string;
  modulo_id: number;
  origen: (typeof ORIGENES_RESOLUCION_CAJONES)[number];
  cantidad?: number | null;
}

/** Número que dice la partida × sus unidades (misma convención que el termolaminado); null si no dice ninguno. */
export function cajonesPartidaDe(descripcion: string | null | undefined, unidades: number | null | undefined): number | null {
  const n = cajonesDePartida(descripcion);
  if (n === null) return null;
  const u = typeof unidades === "number" && Number.isFinite(unidades) && unidades > 0 ? unidades : 1;
  return Math.round(n * u);
}

export const cajonesCoinciden = (despiece: number, partida: number | null) => partida === null || partida === despiece;

export interface CajonesResueltos {
  origen: OrigenCajones;
  cantidad: number;
  /** true si alguien eligió (hay diferencia y vino una resolución): se guardan autor y fecha. */
  resuelto: boolean;
}

/** Lanza Error si la cantidad manual es inválida. */
export function resolverCajones(despiece: number, partida: number | null, r: Pick<ResolucionCajones, "origen" | "cantidad"> | undefined): CajonesResueltos {
  if (r?.origen === "PARTIDA" && partida === null) throw new Error("La partida no dice cuántos cajones lleva: no se puede elegir PARTIDA.");
  if (cajonesCoinciden(despiece, partida)) return { origen: "COINCIDE", cantidad: despiece, resuelto: false };
  if (!r || r.origen === "DESPIECE") return { origen: "DESPIECE", cantidad: despiece, resuelto: !!r };
  if (r.origen === "PARTIDA") return { origen: "PARTIDA", cantidad: partida as number, resuelto: true };
  if (typeof r.cantidad !== "number" || !Number.isInteger(r.cantidad) || r.cantidad < 0) throw new Error("La cantidad manual de cajones debe ser un entero mayor o igual a 0.");
  return { origen: "MANUAL", cantidad: r.cantidad, resuelto: true };
}
