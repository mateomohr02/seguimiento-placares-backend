import type { Prisma } from "@prisma/client";
import { prisma } from "../../config/prisma";

// Registro de las llamadas al MCP (tabla mcp_registro, diseño.md §22). Nunca rompe la llamada: si no puede
// registrar, lo avisa por consola y sigue. Los registros de más de 90 días se purgan, como mucho una vez por hora.

export const MAX_ARGUMENTOS_BYTES = 4096;
export const RETENCION_DIAS = 90;
export const PURGA_CADA_MS = 60 * 60_000;

/** Los argumentos tal cual si entran en 4 KB; si no, un resumen recortado. */
export function recortarArgumentos(args: unknown, maxBytes = MAX_ARGUMENTOS_BYTES): Prisma.InputJsonValue | undefined {
  if (args === undefined || args === null) return undefined;
  let texto: string;
  try {
    texto = JSON.stringify(args);
  } catch {
    return { _recortado: true, vista: "(argumentos no serializables)" };
  }
  if (texto === undefined) return undefined;
  if (Buffer.byteLength(texto, "utf8") <= maxBytes) return JSON.parse(texto) as Prisma.InputJsonValue;
  // Margen para el envoltorio del resumen.
  return { _recortado: true, vista: texto.slice(0, Math.max(0, Math.floor(maxBytes / 2) - 64)) };
}

/** true si pasó más de una hora desde la última purga. */
export const hayQuePurgar = (ultimaPurga: number, ahora: number, cadaMs = PURGA_CADA_MS): boolean => ahora - ultimaPurga >= cadaMs;

let ultimaPurga = 0;

export interface LlamadaRegistrada {
  tokenId: string;
  usuarioId: string;
  herramienta: string;
  argumentos?: unknown;
  ok: boolean;
  error?: string | null;
  duracionMs: number;
}

export async function registrarLlamada(l: LlamadaRegistrada): Promise<void> {
  try {
    await prisma.mcpRegistro.create({
      data: {
        token_id: l.tokenId,
        usuario_id: l.usuarioId,
        herramienta: l.herramienta,
        argumentos: recortarArgumentos(l.argumentos),
        ok: l.ok,
        error: l.error ? l.error.slice(0, 500) : null,
        duracion_ms: Math.max(0, Math.round(l.duracionMs)),
      },
    });
    const ahora = Date.now();
    if (hayQuePurgar(ultimaPurga, ahora)) {
      ultimaPurga = ahora;
      await prisma.mcpRegistro.deleteMany({ where: { creado_en: { lt: new Date(ahora - RETENCION_DIAS * 86_400_000) } } });
    }
  } catch (e) {
    console.error("[mcp] no se pudo registrar la llamada:", e instanceof Error ? e.message : e);
  }
}
