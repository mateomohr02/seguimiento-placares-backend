import { z } from "zod";
import { definirHerramienta } from "../herramienta";
import { ejecutarLectura } from "../sql/conexion-lectura";
import { describirEsquema } from "../sql/esquema";
import { validarSql } from "../sql/validar-sql";

// Lectura libre de la base de Seguimiento Productivo con SQL. Solo lectura garantizada por el rol de Postgres
// (neostone_mcp) y la transacción READ ONLY; ver sql/ y diseño.md §22.

export const esquemaBase = definirHerramienta({
  nombre: "esquema_base",
  titulo: "Esquema de la base",
  descripcion:
    "Describe la base de datos de Seguimiento Productivo de Neostone (PostgreSQL, solo lectura): tablas, columnas con su tipo, claves foráneas y para qué sirve cada una. " +
    "Sin `tabla` devuelve el índice (tabla, descripción, cantidad de columnas); con `tabla` devuelve el detalle. " +
    "Hay columnas cerradas que no se pueden leer: los PIN de los usuarios, los archivos binarios (hojas de corte, documentos, planos, escenas 3D, texturas y fotos; se ven por links de las otras herramientas) y las tablas de tokens y registro del MCP. " +
    "Usala antes de `consultar_sql` para conocer los nombres exactos.",
  permisos: [],
  entrada: { tabla: z.string().max(100).optional().describe("Nombre exacto de la tabla (ej. «pedido»). Sin valor: índice de todas.") },
  async ejecutar({ tabla }) {
    const tablas = await describirEsquema(tabla);
    if (tabla) return { texto: `Tabla ${tabla}: ${tablas[0].columnas.length} columnas.`, datos: tablas[0] };
    const indice = tablas.map((t) => ({ tabla: t.tabla, descripcion: t.descripcion, columnas: t.columnas.length }));
    return { texto: `${indice.length} tablas legibles. Pedí el detalle con \`tabla\`.`, datos: indice };
  },
});

export const consultarSql = definirHerramienta({
  nombre: "consultar_sql",
  titulo: "Consultar la base con SQL",
  descripcion:
    "Ejecuta UNA consulta SELECT (o WITH ... SELECT) de solo lectura sobre la base de Seguimiento Productivo, para cruzar y analizar datos que las otras herramientas no relacionan. " +
    "Es PostgreSQL: identificadores entre comillas dobles (\"tabla\".\"columna\" si tienen mayúsculas), sin `;` en el medio ni comentarios que dependan de ellos. Las fechas están en UTC. " +
    "Mirá `esquema_base` primero para conocer tablas y columnas. Máximo `limite` filas (200 por defecto, hasta 1000): si sale truncado, pedí menos columnas o agregá filtros/agregaciones. " +
    "Ejemplo de cruce orden→pedido→módulo: SELECT o.\"numeroOrdenCustom\", p.codigo_pedido, count(m.id) AS modulos FROM orden o JOIN pedido p ON p.orden_id = o.id JOIN modulo m ON m.pedido_id = p.id GROUP BY 1, 2 (verificá los nombres reales con esquema_base).",
  permisos: [],
  entrada: {
    sql: z.string().min(1).max(20000).describe("Una sola consulta SELECT o WITH, en PostgreSQL."),
    limite: z.number().int().min(1).max(1000).optional().describe("Máximo de filas a devolver (por defecto 200, máximo 1000)."),
  },
  async ejecutar({ sql, limite }) {
    const limpio = validarSql(sql);
    const r = await ejecutarLectura(limpio, limite ?? 200);
    const texto = `${r.filas.length} filas${r.truncado ? "; truncado: pedí menos columnas o agregá filtros" : ""}.`;
    return { texto, datos: { columnas: r.columnas, filas: r.filas, cantidad: r.filas.length, truncado: r.truncado } };
  },
});
