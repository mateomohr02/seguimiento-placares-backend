import { randomBytes } from "node:crypto";
import type { DocumentoPedidoTipo } from "@prisma/client";

// Tickets de subida de archivos por el MCP (diseño.md §22). Los archivos NO pasan por la conversación con el modelo:
// la herramienta `preparar_subida` crea un ticket y Claude Code sube el archivo con curl a
// POST /api/mcp/subidas/:ticket (con el mismo token). Un ticket es de un solo uso, vence a los 10 minutos y solo lo
// puede usar el token que lo creó. Se guardan en memoria: si el backend se reinicia, se pierden (se pide otro).

export type DestinoSubida =
  | { tipo: "DOCUMENTO"; pedidoId: string; documentoTipo: DocumentoPedidoTipo; nombre: string }
  | { tipo: "PLANO"; pedidoId: string; moduloId: string | null; nombre: string }
  | { tipo: "ESCENA"; pedidoId: string; nombre: string }
  | { tipo: "HOJA_CORTE"; ordenId: string; nombre: string };

export interface TicketSubida {
  id: string;
  tokenId: string;
  usuarioId: string;
  destino: DestinoSubida;
  vence: number; // epoch ms
}

export const TICKET_MINUTOS = 10;
const tickets = new Map<string, TicketSubida>();

function limpiarVencidos(ahora = Date.now()) {
  for (const [id, t] of tickets) if (t.vence <= ahora) tickets.delete(id);
}

export function crearTicketSubida(tokenId: string, usuarioId: string, destino: DestinoSubida): TicketSubida {
  limpiarVencidos();
  const t: TicketSubida = {
    id: randomBytes(24).toString("base64url"),
    tokenId,
    usuarioId,
    destino,
    vence: Date.now() + TICKET_MINUTOS * 60_000,
  };
  tickets.set(t.id, t);
  return t;
}

/** Consume el ticket (un solo uso). null si no existe, venció o es de otro token. */
export function consumirTicketSubida(id: string, tokenId: string): TicketSubida | null {
  limpiarVencidos();
  const t = tickets.get(id);
  if (!t || t.tokenId !== tokenId) return null;
  tickets.delete(id);
  return t;
}
