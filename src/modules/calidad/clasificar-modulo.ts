import type { LineaProducto } from "@prisma/client";

// Clasificación de un módulo controlado (diseño.md §23.4): catálogo, modelo, terminación y tipo.

// Acabado del módulo (diseño.md §23.25): base (melamina, termolaminado 3D = PVC, marco de aluminio) y si lleva vidrio.
// VIDRIO es un valor viejo: los controles anteriores se reclasificaron y ya no se genera.
export const TERMINACIONES = ["MELAMINA", "MELAMINA_VIDRIO", "PVC", "PVC_VIDRIO", "ALUMINIO", "ALUMINIO_VIDRIO"] as const;
export type Terminacion = (typeof TERMINACIONES)[number] | "VIDRIO";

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

// Puerta o frente de vidrio en cualquier línea de la partida (no estantes ni herrajes).
const FRENTE_VIDRIO_RE = /\b(PUERTAS?|FRENTES?)\b.*\bVIDRIO\b/;
/** `modelo`: la línea MODELO (o el texto del QR); manda la base y el aluminio. `resto`: las otras líneas, solo para ver si hay una puerta o frente de vidrio.
 *  Sin línea MODELO (placares) el aluminio no cuenta: ahí solo aparece en tiradores, perfiles y guías. */
export function terminacionDe(modelo: string | null, resto = ""): Terminacion {
  const m = modelo ?? "";
  const base = m.includes("ALUMINIO") ? "ALUMINIO" : (m || resto).includes("TERMOLAMINADO") ? "PVC" : "MELAMINA";
  const vidrio = m.includes("VIDRIO") || resto.split("\n").some((l) => FRENTE_VIDRIO_RE.test(l));
  return vidrio ? `${base}_VIDRIO` : base;
}

/** Módulo de la app: clasificación a partir de su línea y su partida (null si no tiene partida). */
export function clasificarDesdePartida(linea: LineaProducto, partida: { capitulo: string | null; descripcion: string } | null): Clasificacion {
  const capitulo = partida?.capitulo?.trim() || null;
  // Todo módulo de la app cuenta como módulo, aunque su capítulo sea ACCESORIOS: solo entra lo que tiene tablero, o sea
  // lo que se fabrica acá (zócalos y cornisas incluidos; diseño.md §23.19). «Accesorio» queda solo como marca manual.
  const base = { catalogo: linea, tipo: capitulo, es_accesorio: false };
  if (!partida) return { ...base, modelo: null, terminacion: null };

  const lineas = partida.descripcion.split(/\r?\n/).map(mayus);
  const lineaModelo = lineas.find((l) => l === "MODELO" || l.startsWith("MODELO "));
  const resto = lineas.filter((l) => l !== lineaModelo).join("\n");
  if (lineaModelo) {
    const original = lineaModelo.slice("MODELO".length).trim();
    let modelo = original;
    for (const suf of SUFIJOS) if (modelo.endsWith(suf)) modelo = modelo.slice(0, -suf.length).trim();
    return { ...base, modelo: modelo || original || null, terminacion: terminacionDe(lineaModelo, resto) };
  }

  let modelo: string | null = null;
  if (capitulo) {
    const cap = mayus(capitulo);
    const pre = PREFIJOS_PLACARES.find((p) => cap.startsWith(p));
    if (pre && cap.length > pre.length) modelo = cap.slice(pre.length);
  }
  return { ...base, modelo, terminacion: terminacionDe(null, resto) };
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
    terminacion: terminacionDe(mayus(descripcion)),  // A CONFIRMAR: el QR de un CIRO+ con vidrio no dice «aluminio» → Melamina con vidrio
  };
}
