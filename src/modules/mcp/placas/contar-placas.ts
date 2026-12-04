// Conteo de placas a partir de las hojas de corte de TeoWin (PDF).
// Es un port fiel del script de Python `cuentaplacas.py` del usuario: por cada PÁGINA
// con orden, material, color y grosor se cuenta UNA placa. No se "mejora" la lógica:
// las alternativas y el orden de la lista de colores son los del original.

export interface RegistroPlaca {
  orden: number;
  material: string;
  color: string;
  grosor: number;
}

export interface LecturaHojaCorte {
  placas: RegistroPlaca[];
  paginas: number;
  paginas_sin_datos: number;
}

const REGEX_ORDEN = /Orden\s+(\d+)/;
const REGEX_MATERIAL = /([A-Z]{2,4})\/(\d+)\/\d+\/([A-Z0-9]+)/;
const REGEX_FAMILIA = /Fam[ií]lia\s*\/\s*Art[ií]culo:\s*([A-Z]{2,4})\/(\d+)/;

// Mismo orden que el original. La búsqueda es por substring (ej. "FS" también
// matchea dentro de "FSC"), igual que `c in texto` en Python.
const COLORES_FALLBACK = ["FGG", "FBLA", "FCAM", "FGT", "FMER", "FSC", "FSG", "FT", "FOF", "FS", "FSN", "FV"];

/** Lógica de regex de una página. Devuelve null si falta cualquiera de los 4 datos. */
export function extraerPlacaDePagina(texto: string): RegistroPlaca | null {
  let orden: number | null = null;
  let material: string | null = null;
  let grosor: number | null = null;
  let color: string | null = null;

  const mOrden = REGEX_ORDEN.exec(texto);
  if (mOrden) orden = parseInt(mOrden[1], 10);

  const mMaterial = REGEX_MATERIAL.exec(texto);
  if (mMaterial) {
    material = mMaterial[1];
    grosor = parseInt(mMaterial[2], 10);
    color = mMaterial[3];
  } else {
    const mFamilia = REGEX_FAMILIA.exec(texto);
    if (mFamilia) {
      material = mFamilia[1];
      grosor = parseInt(mFamilia[2], 10);
      for (const c of COLORES_FALLBACK) {
        if (texto.includes(c)) {
          color = c;
          break;
        }
      }
    }
  }

  if (orden === null || material === null || grosor === null || color === null) return null;
  return { orden, material, color, grosor };
}

interface ItemTexto {
  str: string;
  x: number;
  y: number;
}

// Tolerancia vertical (en unidades de PDF) para considerar que dos fragmentos están en la misma línea.
const TOLERANCIA_Y = 3;

/** Arma el texto de una página como pdfplumber: líneas de arriba abajo, fragmentos de izquierda a derecha. */
function textoDePagina(items: ItemTexto[]): string {
  const ordenados = items.filter((i) => i.str.length > 0).sort((a, b) => b.y - a.y || a.x - b.x);
  const lineas: ItemTexto[][] = [];
  for (const it of ordenados) {
    const ultima = lineas[lineas.length - 1];
    if (ultima && Math.abs(ultima[0].y - it.y) <= TOLERANCIA_Y) ultima.push(it);
    else lineas.push([it]);
  }
  return lineas
    .map((l) =>
      l
        .sort((a, b) => a.x - b.x)
        .map((i) => i.str)
        .join(" ")
    )
    .join("\n");
}

/** Lee un PDF de hoja de corte: una entrada por página válida. */
export async function leerPlacasDeHojaCorte(pdf: Buffer | Uint8Array): Promise<LecturaHojaCorte> {
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  // Copia: pdfjs toma posesión del buffer que recibe.
  const datos = new Uint8Array(pdf.byteLength);
  datos.set(pdf);
  const tarea = pdfjs.getDocument({
    data: datos,
    useWorkerFetch: false,
    disableFontFace: true,
    verbosity: 0,
  });
  const doc = await tarea.promise;
  const placas: RegistroPlaca[] = [];
  let sinDatos = 0;
  try {
    for (let n = 1; n <= doc.numPages; n++) {
      const pagina = await doc.getPage(n);
      const contenido = await pagina.getTextContent();
      const items: ItemTexto[] = [];
      for (const it of contenido.items) {
        if (!("str" in it)) continue;
        items.push({ str: it.str, x: it.transform[4], y: it.transform[5] });
      }
      const placa = extraerPlacaDePagina(textoDePagina(items));
      if (placa) placas.push(placa);
      else sinDatos++;
      pagina.cleanup();
    }
    return { placas, paginas: doc.numPages, paginas_sin_datos: sinDatos };
  } finally {
    await tarea.destroy();
  }
}

/** Agrupa y cuenta. Orden estable: orden, material, color, grosor (como `sorted` de tuplas en Python). */
export function agruparPlacas(registros: RegistroPlaca[]): Array<RegistroPlaca & { cantidad: number }> {
  const mapa = new Map<string, RegistroPlaca & { cantidad: number }>();
  for (const r of registros) {
    const clave = JSON.stringify([r.orden, r.material, r.color, r.grosor]);
    const existente = mapa.get(clave);
    if (existente) existente.cantidad++;
    else mapa.set(clave, { ...r, cantidad: 1 });
  }
  const cmp = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
  return [...mapa.values()].sort(
    (a, b) => a.orden - b.orden || cmp(a.material, b.material) || cmp(a.color, b.color) || a.grosor - b.grosor
  );
}
