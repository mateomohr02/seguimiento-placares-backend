// Tipos de registro de las planillas de Termolaminado y la lógica pura de validación y de tope por pedido.
// Sin acceso a la base: los servicios le pasan los datos ya leídos (así se prueba con `npm test`).

export const TIPOS_NUEVOS = ["PEDIDO", "REPROCESO", "RECLAMO", "MUESTRAS", "CANTOS"] as const;
export const TIPOS_REGISTRO = ["ANTERIOR", ...TIPOS_NUEVOS] as const;
export type TipoRegistro = (typeof TIPOS_REGISTRO)[number];

export const CODIGO_MUESTRA = "MUESTRA";
const RECLAMO_RE = /^HT-\d+$/;

export const MSG_PEDIDO_SIN_TOPE = "Ese pedido no está cargado en la app o no tiene piezas a termolaminar; pedí que carguen la orden.";
export const MSG_PEDIDO_NO_CARGADO = "Ese pedido no está cargado en la app; pedí que carguen la orden.";
export const MSG_RECLAMO = "El código de un reclamo tiene que ser «HT-» seguido de números (por ejemplo HT-1234).";

export const esCodigoReclamo = (codigo: string) => RECLAMO_RE.test(codigo);

/** Código que se guarda según el tipo: MUESTRAS fija «MUESTRA»; el resto, el código tal cual (ya en mayúsculas). */
export function codigoSegunTipo(tipo: TipoRegistro, codigo: string): string {
  return tipo === "MUESTRAS" ? CODIGO_MUESTRA : codigo.trim().toUpperCase();
}

/** Datos ya leídos de la base sobre un código de pedido (en mayúsculas). */
export interface InfoPedido {
  /** El pedido existe vigente (pedido y orden no eliminados). */
  existe: boolean;
  /** Total de piezas a termolaminar resuelto; null si no hay dato. */
  total: number | null;
}

/**
 * Error del código según el tipo, o null si está bien. ANTERIOR, MUESTRAS y CANTOS no se verifican (CANTOS: código libre;
 * que no esté vacío lo exige el cierre de la planilla). `estricto` = false (borrador): no se rechaza un código
 * a medio tipear, solo se aplica el tope a los pedidos que ya resuelven.
 */
export function errorDeCodigo(tipo: TipoRegistro, codigo: string, info: InfoPedido | undefined, estricto: boolean): string | null {
  if (!estricto || !codigo) return null;
  switch (tipo) {
    case "PEDIDO":
      return info?.existe && (info.total ?? 0) > 0 ? null : MSG_PEDIDO_SIN_TOPE;
    case "REPROCESO":
      return info?.existe ? null : MSG_PEDIDO_NO_CARGADO;
    case "RECLAMO":
      return esCodigoReclamo(codigo) ? null : MSG_RECLAMO;
    default:
      return null;
  }
}

export interface Carga {
  codigo: string;
  cantidad: number;
}

/** Suma las cantidades por código (mayúsculas), ignorando códigos vacíos. */
export function sumarPorCodigo(cargas: Carga[]): Map<string, number> {
  const m = new Map<string, number>();
  for (const c of cargas) {
    const k = c.codigo.trim().toUpperCase();
    if (k) m.set(k, (m.get(k) ?? 0) + c.cantidad);
  }
  return m;
}

export interface Exceso {
  codigo: string;
  total: number;
  /** Lo que ya hay cargado en otras planillas de la misma estación. */
  cargado: number;
  restante: number;
  intento: number;
}

export const mensajeExceso = (e: Exceso) => `${e.codigo}: quedan ${e.restante} de ${e.total}, intentaste cargar ${e.intento}`;

/**
 * Pedidos del body que superan el tope. Solo se controlan los códigos con total resuelto > 0.
 * `intentos`: suma por código de los registros PEDIDO del body; `cargados`: lo ya persistido en otras planillas.
 */
export function calcularExcesos(intentos: Map<string, number>, totales: Map<string, number | null>, cargados: Map<string, number>): Exceso[] {
  const out: Exceso[] = [];
  for (const [codigo, intento] of [...intentos.entries()].sort(([a], [b]) => a.localeCompare(b))) {
    const total = totales.get(codigo);
    if (total === null || total === undefined || total <= 0) continue;
    const cargado = cargados.get(codigo) ?? 0;
    const restante = Math.max(0, total - cargado);
    if (intento > restante) out.push({ codigo, total, cargado, restante, intento });
  }
  return out;
}

/** Restante de un pedido para una planilla: total menos lo cargado en las demás, nunca negativo. */
export const restanteDe = (total: number, cargado: number) => Math.max(0, total - cargado);

/**
 * Tipo efectivo de una fila recibida. `tipoPersistido`: el de la fila ya guardada con ese id (undefined si la fila es nueva).
 * - Sin tipo y fila existente: conserva el persistido (compatibilidad con un frontend viejo).
 * - Sin tipo y fila nueva: error.
 * - ANTERIOR solo se admite si la fila ya era ANTERIOR.
 */
export function resolverTipo(enviado: TipoRegistro | undefined, tipoPersistido: TipoRegistro | undefined): TipoRegistro {
  if (enviado === undefined) {
    if (tipoPersistido) return tipoPersistido;
    throw new Error("falta el tipo de registro (pedido, reproceso, reclamo, muestras o cantos)");
  }
  if (enviado === "ANTERIOR" && tipoPersistido !== "ANTERIOR") {
    throw new Error("el tipo «anterior» solo existe en registros viejos; elegí el tipo de registro");
  }
  return enviado;
}
