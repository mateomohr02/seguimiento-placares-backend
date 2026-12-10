import type { LineaProducto } from "@prisma/client";

// Clasificación de un módulo controlado (diseño.md §23.4): catálogo, modelo, terminación y tipo.

export type Terminacion = "MELAMINA" | "VIDRIO" | "PVC";

export interface Clasificacion {
  catalogo: LineaProducto | null;
  modelo: string | null;
  terminacion: Terminacion | null;
  tipo: string | null;
  es_accesorio: boolean;
}

export const MODELOS_CONOCIDOS = ["URBAN", "PURA", "CIRO", "CIRO+", "LINE", "LONDON", "HERENCIA", "NEO DESIGN", "NEO EXPRESSION"];

const mayus = (s: string) => s.toUpperCase().replace(/\s+/g, " ").trim();
const SUFIJOS = [" TERMOLAMINADO 3D", " VIDRIO MARCO DE ALUMINIO"];
const PREFIJOS_PLACARES = ["PLACARES Y VESTIDORES ", "PLACARES "];

const terminacionDe = (texto: string): Terminacion => (texto.includes("VIDRIO") ? "VIDRIO" : texto.includes("TERMOLAMINADO") ? "PVC" : "MELAMINA");

/** Módulo de la app: clasificación a partir de su línea y su partida (null si no tiene partida). */
export function clasificarDesdePartida(linea: LineaProducto, partida: { capitulo: string | null; descripcion: string } | null): Clasificacion {
  const capitulo = partida?.capitulo?.trim() || null;
  // Todo módulo de la app cuenta como módulo, aunque su capítulo sea ACCESORIOS: solo entra lo que tiene tablero, o sea
  // lo que se fabrica acá (zócalos y cornisas incluidos; diseño.md §23.19). «Accesorio» queda solo como marca manual.
  const base = { catalogo: linea, tipo: capitulo, es_accesorio: false };
  if (!partida) return { ...base, modelo: null, terminacion: null };

  const lineaModelo = partida.descripcion
    .split(/\r?\n/)
    .map(mayus)
    .find((l) => l === "MODELO" || l.startsWith("MODELO "));
  if (lineaModelo) {
    const original = lineaModelo.slice("MODELO".length).trim();
    let modelo = original;
    for (const suf of SUFIJOS) if (modelo.endsWith(suf)) modelo = modelo.slice(0, -suf.length).trim();
    return { ...base, modelo: modelo || original || null, terminacion: terminacionDe(lineaModelo) };
  }

  let modelo: string | null = null;
  if (capitulo) {
    const cap = mayus(capitulo);
    const pre = PREFIJOS_PLACARES.find((p) => cap.startsWith(p));
    if (pre && cap.length > pre.length) modelo = cap.slice(pre.length);
  }
  return { ...base, modelo, terminacion: terminacionDe(mayus(partida.descripcion)) };
}

/** El modelo conocido más largo que aparece en el texto (CIRO+ antes que CIRO), o null. */
export function modeloDeTexto(texto: string): string | null {
  const t = mayus(texto);
  const hallados = MODELOS_CONOCIDOS.filter((m) => {
    for (let i = t.indexOf(m); i !== -1; i = t.indexOf(m, i + 1)) {
      const antes = t[i - 1];
      const despues = t[i + m.length];
      if (!(antes && /[A-Z0-9+]/.test(antes)) && !(despues && /[A-Z0-9+]/.test(despues))) return true;
    }
    return false;
  });
  return hallados.sort((a, b) => b.length - a.length)[0] ?? null;
}

/** Etiqueta de un pedido que no está en la app: modelo y terminación salen de la descripción del QR; el resto, del módulo de referencia (si hay). */
export function clasificarDesdeQR(descripcion: string, referencia: { catalogo: LineaProducto; tipo: string | null; es_accesorio: boolean } | null): Clasificacion {
  return {
    catalogo: referencia?.catalogo ?? null,
    tipo: referencia?.tipo ?? null,
    es_accesorio: referencia?.es_accesorio ?? false,
    modelo: modeloDeTexto(descripcion),
    terminacion: terminacionDe(mayus(descripcion)),
  };
}
