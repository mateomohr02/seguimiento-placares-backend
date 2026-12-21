import { esCerrada } from "./permisos-lectura";
import { ejecutarLectura } from "./conexion-lectura";
import { modelosDelSchema, type ModeloSchema } from "./schema-prisma";
import { AppError } from "../../../utils/AppError";

// Descripción de la base para el modelo: columnas y claves foráneas reales (leídas con el rol de solo lectura) más
// los comentarios del schema.prisma como descripción.

export interface ColumnaEsquema {
  nombre: string;
  tipo: string;
  nulo: boolean;
  descripcion?: string;
}
export interface TablaEsquema {
  tabla: string;
  descripcion: string;
  columnas: ColumnaEsquema[];
  clavesForaneas: { columna: string; referencia: string }[];
}

/** Une lo leído de la base con los comentarios del schema. Pura (se prueba sin base). */
export function armarTablas(
  cols: { tabla: string; columna: string; tipo: string; nulo: string }[],
  fks: { tabla: string; columna: string; tabla_ref: string; columna_ref: string }[],
  modelos: ModeloSchema[],
): TablaEsquema[] {
  const porTabla = new Map(modelos.map((m) => [m.tabla, m]));
  const tablas = new Map<string, TablaEsquema>();
  for (const c of cols) {
    if (esCerrada(c.tabla, c.columna)) continue;
    let t = tablas.get(c.tabla);
    if (!t) {
      t = { tabla: c.tabla, descripcion: porTabla.get(c.tabla)?.descripcion ?? "", columnas: [], clavesForaneas: [] };
      tablas.set(c.tabla, t);
    }
    const desc = porTabla.get(c.tabla)?.campos.find((f) => f.columna === c.columna)?.descripcion;
    t.columnas.push({ nombre: c.columna, tipo: c.tipo, nulo: c.nulo === "YES", ...(desc ? { descripcion: desc } : {}) });
  }
  for (const f of fks) {
    tablas.get(f.tabla)?.clavesForaneas.push({ columna: f.columna, referencia: `${f.tabla_ref}.${f.columna_ref}` });
  }
  return [...tablas.values()];
}

export async function describirEsquema(tabla?: string): Promise<TablaEsquema[]> {
  const cols = (await ejecutarLectura(
    `SELECT table_name AS tabla, column_name AS columna,
            CASE WHEN data_type = 'USER-DEFINED' THEN udt_name ELSE data_type END AS tipo, is_nullable AS nulo
     FROM information_schema.columns WHERE table_schema = 'public' ORDER BY table_name, ordinal_position`,
    10000,
  )).filas as { tabla: string; columna: string; tipo: string; nulo: string }[];
  const fks = (await ejecutarLectura(
    `SELECT cl.relname AS tabla, a.attname AS columna, fcl.relname AS tabla_ref, fa.attname AS columna_ref
     FROM pg_constraint c
     JOIN pg_class cl ON cl.oid = c.conrelid
     JOIN pg_namespace n ON n.oid = cl.relnamespace
     JOIN pg_class fcl ON fcl.oid = c.confrelid
     CROSS JOIN LATERAL unnest(c.conkey, c.confkey) AS k(attnum, fattnum)
     JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = k.attnum
     JOIN pg_attribute fa ON fa.attrelid = c.confrelid AND fa.attnum = k.fattnum
     WHERE c.contype = 'f' AND n.nspname = 'public'`,
    10000,
  )).filas as { tabla: string; columna: string; tabla_ref: string; columna_ref: string }[];
  const todas = armarTablas(cols, fks, modelosDelSchema());
  if (!tabla) return todas;
  const una = todas.find((t) => t.tabla === tabla);
  if (!una) throw new AppError(`No existe la tabla «${tabla}» (o no es legible). Pedí el índice con esquema_base sin tabla.`, 404);
  return [una];
}
