import type { LineaProducto, TipoArmado } from "@prisma/client";

// Columna del parte de Armado y subtipo de un módulo (diseño.md §24.3). Lógica pura sobre la primera línea de la partida y su capítulo.

export const TIPOS_ARMADO = ["ALACENA", "BAJO", "COLUMNA", "ESPECIAL", "CAJONERA", "CAJONERA_PLACARD", "OTRO"] as const satisfies readonly TipoArmado[];

const norm = (s: string | null | undefined) => (s ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toUpperCase().replace(/\s+/g, " ").trim();

function cocina(d: string, cap: string): TipoArmado {
  if (d.startsWith("ESPECIAL") || d.startsWith("MODULO PARA FABRICACI")) return "ESPECIAL";
  if (d.startsWith("BAJO CAJONER")) return "BAJO"; // el bajo cajonero de cocina es un bajo: las cajoneras son solo de placares (decisión del usuario, 2026-12-17)
  if (d.startsWith("ALACENA")) return "ALACENA"; // también la alacena para campana, que está en MÓDULOS BAJOS
  if (cap.includes("ALTOS")) return "ALACENA";
  if (cap.includes("BAJOS")) return "BAJO";
  if (cap.includes("COLUMNA")) return "COLUMNA";
  return "OTRO"; // PLACAS TERMINALES, ACCESORIOS, etc.
}

function placar(d: string): TipoArmado {
  if (d.startsWith("CAJONERA")) return "CAJONERA_PLACARD"; // «AJUSTE CAJONERA…» no empieza así
  if (d.startsWith("MODULO ESPECIAL")) return "ESPECIAL";
  return "OTRO";
}

/** Primeras palabras de la descripción (hasta 3, sin pasar del primer número) para desglosar el parte. */
export function subtipoDe(descripcion: string): string | null {
  const palabras: string[] = [];
  for (const p of norm(descripcion).split(" ")) {
    if (!p || /\d/.test(p) || palabras.length === 3) break;
    palabras.push(p);
  }
  return palabras.length ? palabras.join(" ") : null;
}

/** `linea` null (pedido que no está en la app y sin módulo de referencia): se prueban las reglas de cocinas y después las de placares. */
export function clasificarArmado(linea: LineaProducto | null, capitulo: string | null, descripcion: string): { tipo_armado: TipoArmado; subtipo: string | null } {
  const primera = descripcion.split(/\r?\n/).find((l) => l.trim()) ?? "";
  const d = norm(primera);
  const cap = norm(capitulo);
  const tipo_armado = linea === "PLACARES" ? placar(d) : linea === "COCINAS" ? cocina(d, cap) : ((t) => (t !== "OTRO" ? t : placar(d)))(cocina(d, cap));
  return { tipo_armado, subtipo: subtipoDe(primera) };
}
