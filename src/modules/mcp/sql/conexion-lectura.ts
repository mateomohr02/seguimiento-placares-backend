import { PrismaClient } from "@prisma/client";
import { env } from "../../../config/env";
import { AppError } from "../../../utils/AppError";

// Conexión de solo lectura a la base (rol `neostone_mcp`). Dos candados: el rol (solo SELECT por columna) y la
// transacción READ ONLY con tiempo máximo. El validador de SQL es solo una defensa extra.

let cliente: PrismaClient | null = null;

function clienteLectura(): PrismaClient {
  if (!env.MCP_DATABASE_URL) {
    throw new AppError("Las consultas SQL no están habilitadas en este servidor (falta configurar MCP_DATABASE_URL).", 503);
  }
  cliente ??= new PrismaClient({ datasourceUrl: env.MCP_DATABASE_URL });
  return cliente;
}

/** Pasa a algo serializable a JSON: BigInt, Decimal, Date, binarios. */
export function normalizarValor(v: unknown): unknown {
  if (v === null || v === undefined) return null;
  if (typeof v === "bigint") return v >= BigInt(Number.MIN_SAFE_INTEGER) && v <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(v) : v.toString();
  if (v instanceof Date) return Number.isNaN(v.getTime()) ? null : v.toISOString();
  if (v instanceof Uint8Array) return `<binario ${v.byteLength} bytes>`; // incluye Buffer
  if (Array.isArray(v)) return v.map(normalizarValor);
  if (typeof v === "object") {
    // Decimal de Prisma (decimal.js): se devuelve como texto para no perder precisión.
    if (typeof (v as { toFixed?: unknown }).toFixed === "function") return String(v);
    return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, normalizarValor(x)]));
  }
  return v;
}

export interface ResultadoLectura {
  columnas: string[];
  filas: Record<string, unknown>[];
  truncado: boolean;
}

/** Ejecuta un SELECT ya validado y devuelve hasta `limite` filas (pide una de más para saber si se truncó). */
export async function ejecutarLectura(sql: string, limite: number): Promise<ResultadoLectura> {
  const db = clienteLectura();
  const filas = await db.$transaction(
    async (tx) => {
      await tx.$executeRawUnsafe("SET TRANSACTION READ ONLY");
      await tx.$executeRawUnsafe("SET LOCAL statement_timeout = '15s'");
      return tx.$queryRawUnsafe<Record<string, unknown>[]>(`SELECT * FROM (${sql}) AS consulta LIMIT ${Math.trunc(limite) + 1}`);
    },
    { timeout: 20_000, maxWait: 5_000 },
  ).catch((e: unknown) => {
    if (e instanceof AppError) throw e;
    const msg = e instanceof Error ? e.message.split("\n").filter(Boolean).pop() ?? e.message : String(e);
    throw new AppError(`La base rechazó la consulta: ${msg}`, 400);
  });
  const truncado = filas.length > limite;
  const visibles = (truncado ? filas.slice(0, limite) : filas).map((f) => normalizarValor(f) as Record<string, unknown>);
  return { columnas: filas[0] ? Object.keys(filas[0]) : [], filas: visibles, truncado };
}
