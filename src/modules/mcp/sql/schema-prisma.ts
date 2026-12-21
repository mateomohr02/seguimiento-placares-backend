import fs from "node:fs";
import path from "node:path";

// Lee prisma/schema.prisma (solo texto): modelos, tablas (@@map), columnas (@map) y comentarios. Lo usan el índice de
// esquema del MCP y el test de columnas sensibles.
// Supuesto: __dirname = <backend>/src/modules/mcp/sql (o <backend>/dist/...), o sea cuatro niveles bajo la carpeta del backend.

export interface CampoSchema {
  nombre: string;
  columna: string;
  descripcion: string;
}
export interface ModeloSchema {
  modelo: string;
  tabla: string;
  descripcion: string;
  campos: CampoSchema[];
}

const limpiarComentario = (l: string) => l.trim().replace(/^\/\/\/?\s?/, "").trim();

export function parsearSchema(texto: string): ModeloSchema[] {
  const lineas = texto.split(/\r?\n/);
  const nombresModelos = new Set(lineas.map((l) => /^model\s+(\w+)/.exec(l)?.[1]).filter(Boolean) as string[]);
  const modelos: ModeloSchema[] = [];
  let actual: ModeloSchema | null = null;
  let comentarios: string[] = []; // bloque de `//` inmediatamente anterior
  for (const linea of lineas) {
    const t = linea.trim();
    if (!actual) {
      if (t.startsWith("//")) comentarios.push(limpiarComentario(t));
      else {
        const m = /^model\s+(\w+)\s*\{/.exec(t);
        if (m) actual = { modelo: m[1], tabla: m[1], descripcion: comentarios.join(" ").trim(), campos: [] };
        comentarios = [];
      }
      continue;
    }
    if (t.startsWith("}")) {
      modelos.push(actual);
      actual = null;
      comentarios = [];
    } else if (t.startsWith("//")) {
      comentarios.push(limpiarComentario(t));
    } else if (t.startsWith("@@map")) {
      actual.tabla = /@@map\("([^"]+)"\)/.exec(t)?.[1] ?? actual.tabla;
      comentarios = [];
    } else if (t.startsWith("@@") || t === "") {
      if (t === "") comentarios = [];
    } else {
      const m = /^(\w+)\s+(\w+)(\[\])?(\?)?/.exec(t);
      if (m && !nombresModelos.has(m[2]) && !/@relation\(/.test(t)) {
        const [codigo, ...resto] = t.split(/\s\/\/\/?\s?/);
        const final = resto.join(" ");
        actual.campos.push({
          nombre: m[1],
          columna: /@map\("([^"]+)"\)/.exec(codigo)?.[1] ?? m[1],
          descripcion: [comentarios.join(" "), final].join(" ").trim(),
        });
      }
      comentarios = [];
    }
  }
  return modelos;
}

let cache: ModeloSchema[] | null = null;

/** Parseo del schema real del backend, en memoria tras la primera lectura. */
export function modelosDelSchema(): ModeloSchema[] {
  cache ??= parsearSchema(fs.readFileSync(path.resolve(__dirname, "../../../../prisma/schema.prisma"), "utf8"));
  return cache;
}
