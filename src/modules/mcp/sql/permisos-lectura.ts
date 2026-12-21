import type { PrismaClient } from "@prisma/client";

// Permisos de lectura del rol `neostone_mcp` (diseño.md §22). Se sincronizan solos al arrancar: cada tabla/columna nueva
// queda legible, salvo lo cerrado acá. Los nombres son los de Postgres (@@map / @map), no los de Prisma.

export const ROL_MCP = "neostone_mcp";

/** Tablas que el rol nunca puede leer (tokens del MCP y control de migraciones). */
export const TABLAS_CERRADAS = ["token_api", "mcp_registro", "_prisma_migrations"];

/** Columnas cerradas: "tabla.columna". El PIN está en texto plano; los `contenido` son archivos binarios (se ven por links). */
export const COLUMNAS_CERRADAS = [
  "usuario.pin",
  "hoja_corte.contenido",
  "documento_pedido.contenido",
  "plano_pedido.contenido",
  "escena_pedido.contenido",
  "textura_3d.contenido",
  "planilla_foto.contenido",
];

/**
 * Columnas cuyo nombre parece sensible pero se revisaron y son inocuas (el test de seguridad las acepta).
 * Agregar acá solo con el motivo.
 */
export const COLUMNAS_REVISADAS_ABIERTAS: Record<string, string> = {
  "permiso.clave": "Código del permiso (p. ej. «mcp.usar»), no un secreto.",
  "rol_permiso.permiso_clave": "Clave foránea al código del permiso.",
  "textura_3d.clave": "Identificador de la textura 3D (nombre de archivo), no un secreto.",
};

export const esCerrada = (tabla: string, columna: string) =>
  TABLAS_CERRADAS.includes(tabla) || COLUMNAS_CERRADAS.includes(`${tabla}.${columna}`);

/** Por tabla, las columnas legibles (omite tablas y columnas cerradas, y tablas que quedan sin columnas). */
export function planDePermisos(columnas: { tabla: string; columna: string }[]): Map<string, string[]> {
  const plan = new Map<string, string[]>();
  for (const { tabla, columna } of columnas) {
    if (esCerrada(tabla, columna)) continue;
    const lista = plan.get(tabla) ?? [];
    lista.push(columna);
    plan.set(tabla, lista);
  }
  return plan;
}

const ident = (s: string) => `"${s.replace(/"/g, '""')}"`;

/** Sincroniza los GRANT del rol. Usa el cliente principal (dueño de las tablas). Nunca tira. */
export async function sincronizarPermisosLectura(prisma: PrismaClient) {
  try {
    const rol = await prisma.$queryRaw<{ n: number }[]>`SELECT 1 AS n FROM pg_roles WHERE rolname = ${ROL_MCP}`;
    if (rol.length === 0) {
      console.log(`[mcp] Rol ${ROL_MCP} inexistente: no se sincronizan permisos de lectura.`);
      return null;
    }
    const cols = await prisma.$queryRaw<{ tabla: string; columna: string }[]>`
      SELECT c.table_name AS tabla, c.column_name AS columna
      FROM information_schema.columns c
      JOIN information_schema.tables t ON t.table_schema = c.table_schema AND t.table_name = c.table_name AND t.table_type = 'BASE TABLE'
      WHERE c.table_schema = 'public'
      ORDER BY c.table_name, c.ordinal_position`;
    const plan = planDePermisos(cols);
    const rolId = ident(ROL_MCP);
    await prisma.$transaction(async (tx) => {
      await tx.$executeRawUnsafe(`REVOKE ALL ON ALL TABLES IN SCHEMA public FROM ${rolId}`);
      for (const [tabla, lista] of plan) {
        await tx.$executeRawUnsafe(`GRANT SELECT (${lista.map(ident).join(", ")}) ON public.${ident(tabla)} TO ${rolId}`);
      }
    });
    const resumen = { tablas: plan.size, columnas: [...plan.values()].reduce((a, l) => a + l.length, 0), cerradas: cols.length - [...plan.values()].reduce((a, l) => a + l.length, 0) };
    console.log(`[mcp] Permisos de lectura sincronizados: ${resumen.tablas} tablas, ${resumen.columnas} columnas, ${resumen.cerradas} cerradas.`);
    return resumen;
  } catch (e) {
    console.error("[mcp] No se pudieron sincronizar los permisos de lectura:", e instanceof Error ? e.message : e);
    return null;
  }
}
