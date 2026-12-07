// Termolaminado: qué piezas del despiece se termolaminan y cuántas dice cada fuente (despiece y partida).
// Todo acá es PURO (sin base ni TeoWin) para poder probarlo con `npm test`.

// «Regla del tablero»: una pieza de corte es una fila de despiece (catálogo 3 o 4, siEscandallo) que tiene un
// hijo directo del catálogo 2 (materiales) con una de estas familias. FPVC (film) y VID (vidrio) no son tableros.
export const CATALOGO_MATERIALES = 2;
export const FAMILIAS_TABLERO = ["AGL", "MDF", "FBP", "CHAP", "COMPA"] as const;

// Se termolamina el tablero MDF (cualquier espesor). No se excluye por color melamina.
export const FAMILIA_TABLERO_TERMOLAMINA = "MDF";

// Excepción: las patas curvas (padre directo con estas familias Y estos artículos) se cortan en MDF pero no se termolaminan.
export const FAMILIAS_PATA_CURVA = ["PTCPM", "PTCPT"] as const;
export const ARTICULOS_PATA_CURVA = ["P_CURV", "P_CUR_B"] as const;

const norm = (s: string | null | undefined) => (s ?? "").trim().toUpperCase();

export function esPataCurva(padreFamilia: string | null | undefined, padreArticulo: string | null | undefined): boolean {
  return (
    (FAMILIAS_PATA_CURVA as readonly string[]).includes(norm(padreFamilia)) &&
    (ARTICULOS_PATA_CURVA as readonly string[]).includes(norm(padreArticulo))
  );
}

/** true si la pieza se termolamina: su tablero hijo es MDF y no es una pata curva. */
export function seTermolamina(p: {
  tablero_familia: string | null | undefined;
  padre_familia?: string | null;
  padre_articulo?: string | null;
}): boolean {
  if (norm(p.tablero_familia) !== FAMILIA_TABLERO_TERMOLAMINA) return false;
  return !esPataCurva(p.padre_familia, p.padre_articulo);
}

/** Familias de tablero listas para interpolar en un IN (...) de SQL (son constantes del código, no entrada de usuario). */
export const FAMILIAS_TABLERO_SQL = FAMILIAS_TABLERO.map((f) => `'${f}'`).join(", ");

// ---- Conteo por partida --------------------------------------------------------------------------------------

export interface ConteoPartida {
  /** Piezas termolaminadas por unidad del módulo (suma de las líneas que cuentan). */
  porUnidad: number;
  /** Líneas «AJUSTE ...»: se excluyen (el ajuste ya está nombrado como la puerta del mismo módulo). */
  ajuste: number;
  /** Líneas cuyo color final es melamina: se excluyen. */
  melamina: number;
}

/**
 * Cuenta, línea por línea, las piezas termolaminadas que nombra el texto de una partida
 * (tpresupuestoLineas.descripcion). Cuenta las líneas «N <algo> TERMOLAMINADO ...» (con o sin el prefijo
 * «COMPOSICIÓN DEL ARTÍCULO:»), salvo las que empiezan con AJUSTE o cuyo color final (lo que sigue al último « EN »)
 * contiene MELAMINA.
 */
export function contarLineasPartida(descripcion: string | null | undefined): ConteoPartida {
  let porUnidad = 0;
  let ajuste = 0;
  let melamina = 0;
  for (let ln of (descripcion ?? "").split(/\r?\n/)) {
    ln = ln.trim().replace(/^COMPOSICI[OÓ]N DEL ART[IÍ]CULO:\s*/i, "");
    const m = ln.match(/^(\d+)\s+(.+)$/);
    if (!m || !/TERMOLAMINADO/i.test(m[2])) continue;
    const n = parseInt(m[1], 10);
    const color = m[2].split(/ EN /).slice(1).pop();
    if (color && /MELAMINA/i.test(color)) {
      melamina += n;
      continue;
    }
    if (/^AJUSTE/i.test(m[2])) ajuste += n;
    else porUnidad += n;
  }
  return { porUnidad, ajuste, melamina };
}

/** Piezas termolaminadas de un módulo según su partida: las de una unidad × las unidades (cantidad) de la partida. */
export function termoDePartida(descripcion: string | null | undefined, unidades: number | null | undefined): number {
  const uds = typeof unidades === "number" && Number.isFinite(unidades) ? unidades : 1;
  return Math.round(contarLineasPartida(descripcion).porUnidad * uds);
}

// ---- Resolución por módulo -----------------------------------------------------------------------------------

export const ORIGENES_TERMO = ["COINCIDE", "DESPIECE", "PARTIDA", "MANUAL"] as const;
export type OrigenTermo = (typeof ORIGENES_TERMO)[number];
export type OrigenResolucion = Exclude<OrigenTermo, "COINCIDE">;

export interface ModuloTermo {
  pedido: string;
  modulo_id: number;
  termo_despiece: number;
  termo_partida: number;
}

export interface ResolucionTermo {
  pedido: string;
  modulo_id: number;
  origen: OrigenResolucion;
  cantidad?: number | null;
}

export const claveModulo = (pedido: string, moduloId: number) => `${pedido.trim().toUpperCase()}|${moduloId}`;

export const coincide = (m: Pick<ModuloTermo, "termo_despiece" | "termo_partida">) => m.termo_despiece === m.termo_partida;

export interface TermoResuelto {
  origen: OrigenTermo;
  cantidad: number;
  /** true si hubo que decidir (despiece distinto de partida): en ese caso se guarda autor y fecha de resolución. */
  resuelto: boolean;
}

/**
 * Decide el valor final de un módulo. Coincide → COINCIDE. Si no, hace falta una resolución: DESPIECE y PARTIDA
 * usan el valor calculado (ignoran la cantidad enviada); MANUAL exige un entero >= 0. Devuelve null si falta
 * resolución; lanza Error si la resolución manual es inválida.
 */
export function resolverModuloTermo(m: ModuloTermo, r: ResolucionTermo | undefined): TermoResuelto | null {
  if (coincide(m)) return { origen: "COINCIDE", cantidad: m.termo_despiece, resuelto: false };
  if (!r) return null;
  if (r.origen === "DESPIECE") return { origen: "DESPIECE", cantidad: m.termo_despiece, resuelto: true };
  if (r.origen === "PARTIDA") return { origen: "PARTIDA", cantidad: m.termo_partida, resuelto: true };
  const c = r.cantidad;
  if (typeof c !== "number" || !Number.isInteger(c) || c < 0) {
    throw new Error(`La cantidad manual del módulo ${m.modulo_id} del pedido ${m.pedido} debe ser un entero mayor o igual a 0.`);
  }
  return { origen: "MANUAL", cantidad: c, resuelto: true };
}

/**
 * Total termolaminado de un pedido a partir de la cantidad de cada módulo (incluidos los módulos sin piezas de corte,
 * que aportan su cantidad resuelta); null si ninguno tiene valor.
 */
export function totalTermo(cantidades: (number | null | undefined)[]): number | null {
  let total: number | null = null;
  for (const c of cantidades) if (typeof c === "number") total = (total ?? 0) + c;
  return total;
}
