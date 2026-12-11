// Accesorios iguales agrupados (diseño.md §23.11 punto 6): misma descripción y mismas medidas (L/H/P) → una fila.

export interface AccesorioItem {
  id_escena: number;
  descripcion: string;
  largo: number | null;
  alto: number | null;
  profundidad: number | null;
  controlado: boolean;
}

const norm = (s: string) => s.trim().replace(/\s+/g, " ").toUpperCase();

export function agruparAccesorios(items: AccesorioItem[]) {
  const grupos = new Map<string, { descripcion: string; largo: number | null; alto: number | null; profundidad: number | null; total: number; controlados: number; ids_escena: number[] }>();
  for (const a of items) {
    const clave = [norm(a.descripcion), a.largo, a.alto, a.profundidad].join("|");
    const g = grupos.get(clave) ?? { descripcion: a.descripcion.trim(), largo: a.largo, alto: a.alto, profundidad: a.profundidad, total: 0, controlados: 0, ids_escena: [] };
    g.total++;
    if (a.controlado) g.controlados++;
    g.ids_escena.push(a.id_escena);
    grupos.set(clave, g);
  }
  const num = (n: number | null) => n ?? Infinity;
  return [...grupos.values()]
    .map((g) => ({ ...g, ids_escena: g.ids_escena.sort((x, y) => x - y) }))
    .sort((a, b) => a.descripcion.localeCompare(b.descripcion, "es") || num(a.largo) - num(b.largo) || num(a.alto) - num(b.alto) || num(a.profundidad) - num(b.profundidad));
}
