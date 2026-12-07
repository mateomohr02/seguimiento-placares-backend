// Cálculo puro de los indicadores de Termolaminado (sin base de datos, se prueba con `npm test`).
import { restanteDe } from "./tipo-registro";

export interface EstacionPedido<E extends string = string> {
  estacion: E;
  /** Registros de ese código en la estación (de cualquier tipo). */
  registros: number;
  /** Lo cargado como PEDIDO en la estación (el contador del tope). */
  cargado: number;
}

/**
 * Estado de un pedido según su total de termolaminado. `estaciones` va en orden de recorrido.
 * Completo = hay total y ninguna estación tiene faltante. Siguiente = la primera con faltante; si no hay total,
 * la primera sin registros.
 */
export function estadoPedido<E extends string>(total: number | null, estaciones: EstacionPedido<E>[]) {
  const faltan = new Map<E, number | null>(estaciones.map((e) => [e.estacion, total === null ? null : restanteDe(total, e.cargado)]));
  const completo = total !== null && estaciones.length > 0 && estaciones.every((e) => faltan.get(e.estacion) === 0);
  const siguiente = completo
    ? null
    : (estaciones.find((e) => (total === null ? e.registros === 0 : (faltan.get(e.estacion) ?? 0) > 0))?.estacion ?? null);
  return { faltan, completo, siguiente };
}

const redondear = (n: number) => Math.round(n * 10) / 10;

/** Cantidad por hora, o null si no hay minutos. */
export const porHora = (cantidad: number, minutos: number) => (minutos > 0 ? redondear(cantidad / (minutos / 60)) : null);
