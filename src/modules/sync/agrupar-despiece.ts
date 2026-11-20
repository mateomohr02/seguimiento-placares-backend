import type { TeowinDespieceRow } from "./teowin-orden.types";

// Cada fila de despiece de TeoWin (tdespieceLineaPresupuesto, ya filtrada por la regla del tablero) es una pieza
// física ENTERA, aunque `unidades` sea fraccionario (0,5 / 0,25): esos valores describen cómo se parte el tablero
// al cortarlo, no media pieza.
// - Con etiquetas (filas en tdespieceLineaPresupuestoUnico): una pieza por cada idUnico de la fila (N etiquetas = N piezas).
// - Sin etiquetas: `unidades` entero > 1 = esa cantidad de piezas; fraccionario (<= 1) = 1 pieza.
// Filas distintas NUNCA se agrupan entre sí (un tipo de pieza por fila de despiece).
// Las piezas sin etiqueta quedan con idUnico null: no se escanean, se dan por cortadas con el botón manual
// (diseño.md §6, mismo caso que los fondos).
export interface DespieceGrupo {
  /** Fila de despiece de TeoWin (tdespieceLineaPresupuesto.codigo) de la que sale el grupo. */
  pieza_tipo_id: number;
  pedido: string;
  modulo_id: number;
  familia: string;
  articulo: string;
  color: string;
  idCatalogo: number;
  medida1: number;
  medida2: number;
  pieza_descripcion: string | null;
  se_termolamina: boolean;
  /** Un elemento por pieza física; null = sin etiqueta. */
  idUnicos: (number | null)[];
}

const EPSILON = 1e-6;

/** Piezas físicas de una fila sin etiquetas, según su `unidades` (un fraccionario cuenta como una pieza entera). */
export function piezasSinEtiqueta(unidades: number | null | undefined): number {
  const u = Number(unidades);
  if (!Number.isFinite(u) || u <= 1 + EPSILON) return 1;
  return Math.ceil(u - EPSILON);
}

export function agruparDespiece(rows: TeowinDespieceRow[]): DespieceGrupo[] {
  const grupos = new Map<number, DespieceGrupo & { unidades: number }>();

  for (const r of rows) {
    let g = grupos.get(r.pieza_tipo_id);
    if (!g) {
      g = {
        pieza_tipo_id: r.pieza_tipo_id,
        pedido: r.pedido,
        modulo_id: r.modulo_id,
        familia: r.familia,
        articulo: r.articulo,
        color: r.color,
        idCatalogo: r.idCatalogo,
        medida1: r.medida1,
        medida2: r.medida2,
        pieza_descripcion: r.pieza_descripcion,
        se_termolamina: r.se_termolamina,
        idUnicos: [],
        unidades: Number(r.unidades),
      };
      grupos.set(r.pieza_tipo_id, g);
    }
    // Una fila con N etiquetas llega como N filas del LEFT JOIN (una por idUnico); sin etiquetas, como una sola con idunico null.
    if (r.idunico !== null && !g.idUnicos.includes(r.idunico)) g.idUnicos.push(r.idunico);
  }

  return [...grupos.values()].map(({ unidades, ...g }) => {
    if (g.idUnicos.length === 0) g.idUnicos = Array.from({ length: piezasSinEtiqueta(unidades) }, () => null);
    return g;
  });
}
