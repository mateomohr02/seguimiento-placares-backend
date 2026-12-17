// Cajones que nombra el texto de una partida (diseño.md §24.4). Puro. Se mira solo la primera línea (el título del módulo):
// las demás nombran frentes, guías u observaciones («2 FREN DE CAJON…») y contarían de más.

const norm = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toUpperCase();

/** «N CAJONES / N CAJÓN / N CAJ.» se suman (también «N CAJONES INTERNOS» = N); «CON CAJÓN INTERNO» suma 1. null si no dice ningún número. */
export function cajonesDePartida(texto: string | null | undefined): number | null {
  const linea = norm((texto ?? "").split(/\r?\n/).find((l) => l.trim()) ?? "");
  let total = 0;
  let hay = false;
  for (const m of linea.matchAll(/(?<![\d.,/])(\d{1,2})\s*(?:CAJONES|CAJON|CAJ)(?![A-Z])/g)) {
    total += Number(m[1]);
    hay = true;
  }
  if (!hay) return null;
  if (/\bCON\s+CAJON\s+INTERNO\b/.test(linea)) total += 1;
  return total;
}
