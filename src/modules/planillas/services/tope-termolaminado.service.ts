import { Prisma } from "@prisma/client";
import { prisma } from "../../../config/prisma";
import { AppError } from "../../../utils/AppError";
import { AREA_TERMOLAMINADO, type Estacion } from "../schemas/planilla.schema";
import { MSG_PEDIDO_NO_CARGADO, MSG_PEDIDO_SIN_TOPE, restanteDe, type InfoPedido } from "../tipo-registro";

// Tope de piezas por pedido en Termolaminado: cada planilla (Lijado, Encolado, PVC) tiene su propio contador, y su
// tope es el total de piezas a termolaminar del pedido (`modulo.termo_cantidad`, ver total-termolaminado.service.ts).

type Db = Prisma.TransactionClient | typeof prisma;

const upper = (s: string) => s.trim().toUpperCase();

/**
 * Para cada código (mayúsculas): si hay un pedido vigente cargado en la app (pedido y orden no eliminados) y su total
 * de termolaminado resuelto (misma regla que `totalTermolaminadoDePedido`, pero en una sola consulta).
 */
export async function infoPedidos(codigos: string[]): Promise<Map<string, InfoPedido>> {
  const unicos = [...new Set(codigos.map(upper).filter(Boolean))];
  const out = new Map<string, InfoPedido>();
  if (unicos.length === 0) return out;
  const pedidos = await prisma.pedido.findMany({
    where: { codigo_pedido: { in: unicos, mode: "insensitive" }, estado: { not: "ELIMINADO" }, orden: { estado: { not: "ELIMINADO" } } },
    select: {
      codigo_pedido: true,
      modulos: { where: { estado: { not: "ELIMINADO" } }, select: { termo_cantidad: true } },
      modulosTermoSinCorte: { where: { eliminado_en: null }, select: { termo_cantidad: true } },
    },
  });
  for (const p of pedidos) {
    const k = upper(p.codigo_pedido);
    const previo = out.get(k) ?? { existe: true, total: null as number | null };
    for (const m of [...p.modulos, ...p.modulosTermoSinCorte]) if (m.termo_cantidad !== null) previo.total = (previo.total ?? 0) + m.termo_cantidad;
    out.set(k, previo);
  }
  return out;
}

/**
 * Lo ya cargado por pedido en la planilla `estacion` (registros PEDIDO, sin borrado lógico, borradores y guardadas, de
 * todas las estaciones de trabajo y todos los días), sin contar las filas de `excluirPlanillaId`. ANTERIOR no cuenta.
 * `codigos` null = todos los pedidos.
 */
export async function cargadoPorPedido(db: Db, estacion: Estacion, codigos: string[] | null, excluirPlanillaId?: string | null): Promise<Map<string, number>> {
  const lista = codigos ? [...new Set(codigos.map(upper).filter(Boolean))] : null;
  if (lista && lista.length === 0) return new Map();
  const filtroCodigos = (col: Prisma.Sql) => (lista ? Prisma.sql`AND UPPER(${col}) = ANY(${lista}::text[])` : Prisma.empty);
  const excluir = excluirPlanillaId ? Prisma.sql`AND p."id" <> ${excluirPlanillaId}::uuid` : Prisma.empty;
  const filas =
    estacion === "PVC"
      ? await db.$queryRaw<{ codigo: string; cargado: number }[]>`
          SELECT UPPER(fp."pedido_codigo") AS codigo, COALESCE(SUM(fp."cantidad_piezas"), 0)::int AS cargado
          FROM "planilla_fila_pedido" fp
          JOIN "planilla_fila" f ON f."id" = fp."fila_id"
          JOIN "planilla_produccion" p ON p."id" = f."planilla_id"
          WHERE f."eliminado_en" IS NULL AND f."tipo" = 'PEDIDO' AND p."area" = ${AREA_TERMOLAMINADO} AND p."estacion"::text = 'PVC'
            ${excluir} ${filtroCodigos(Prisma.sql`fp."pedido_codigo"`)}
          GROUP BY 1`
      : await db.$queryRaw<{ codigo: string; cargado: number }[]>`
          SELECT UPPER(f."pedido_codigo") AS codigo, COALESCE(SUM(f."cantidad_piezas"), 0)::int AS cargado
          FROM "planilla_fila" f
          JOIN "planilla_produccion" p ON p."id" = f."planilla_id"
          WHERE f."eliminado_en" IS NULL AND f."tipo" = 'PEDIDO' AND p."area" = ${AREA_TERMOLAMINADO} AND p."estacion"::text = ${estacion}
            ${excluir} ${filtroCodigos(Prisma.sql`f."pedido_codigo"`)}
          GROUP BY 1`;
  return new Map(filas.map((x) => [x.codigo, x.cargado]));
}

/**
 * Serializa los guardados que tocan los mismos pedidos: lock de transacción por código, siempre en orden alfabético
 * (así dos transacciones con códigos en común no se bloquean entre sí en cruz). Se libera solo al terminar la transacción.
 */
export async function bloquearPedidos(tx: Prisma.TransactionClient, codigos: string[]) {
  for (const c of [...new Set(codigos.map(upper).filter(Boolean))].sort()) {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${c}))`;
  }
}

// ───────────────────────── Consultas para el formulario ─────────────────────────

export interface PedidoTermo {
  codigo_pedido: string;
  referencia: string | null;
  /** Total a termolaminar del pedido (tope de cada planilla). */
  total: number;
  /** Ya cargado en esa planilla (registros PEDIDO, otras planillas; borradores incluidos). */
  cargado: number;
  /** total - cargado, nunca negativo. */
  restante: number;
}

/** Pedidos vigentes con total de termolaminado resuelto > 0 (agregados por código, sin distinguir mayúsculas). */
async function pedidosConTotal(filtro: { q?: string; codigo?: string; limite: number }) {
  const patron = filtro.q ? "%" + upper(filtro.q).replace(/[\\%_]/g, (c) => "\\" + c) + "%" : "";
  const cond = filtro.codigo
    ? Prisma.sql`AND UPPER(pe."codigo_pedido") = ${upper(filtro.codigo)}`
    : filtro.q
      ? Prisma.sql`AND UPPER(pe."codigo_pedido") LIKE ${patron}`
      : Prisma.empty;
  // Módulos de corte + módulos sin piezas de corte (modulo_termo_sin_corte): los dos suman al total del pedido.
  return prisma.$queryRaw<{ codigo: string; referencia: string | null; total: number }[]>`
    SELECT UPPER(t."codigo_pedido") AS codigo, MAX(t."referencia") AS referencia, SUM(t."cantidad")::int AS total
    FROM (
      SELECT pe."codigo_pedido", pe."referencia", m."termo_cantidad" AS cantidad
      FROM "modulo" m
      JOIN "pedido" pe ON pe."id" = m."pedido_id"
      JOIN "orden" o ON o."id" = pe."orden_id"
      WHERE m."estado" <> 'ELIMINADO' AND pe."estado" <> 'ELIMINADO' AND o."estado" <> 'ELIMINADO' AND m."termo_cantidad" IS NOT NULL
        ${cond}
      UNION ALL
      SELECT pe."codigo_pedido", pe."referencia", s."termo_cantidad" AS cantidad
      FROM "modulo_termo_sin_corte" s
      JOIN "pedido" pe ON pe."id" = s."pedido_id"
      JOIN "orden" o ON o."id" = pe."orden_id"
      WHERE s."eliminado_en" IS NULL AND pe."estado" <> 'ELIMINADO' AND o."estado" <> 'ELIMINADO'
        ${cond}
    ) t
    GROUP BY 1
    HAVING SUM(t."cantidad") > 0
    ORDER BY 1 DESC
    LIMIT ${filtro.limite}`;
}

/** Pedidos para elegir en un registro PEDIDO de esa planilla, con su restante. Primero los que todavía tienen restante. */
export async function listarPedidosTermolaminado(estacion: Estacion, planillaId: string | undefined, q: string | undefined, limite = 30): Promise<PedidoTermo[]> {
  const filas = await pedidosConTotal({ q: q?.trim() || undefined, limite: 300 });
  const cargados = await cargadoPorPedido(prisma, estacion, filas.map((f) => f.codigo), planillaId);
  const out = filas.map((f) => {
    const cargado = cargados.get(f.codigo) ?? 0;
    return { codigo_pedido: f.codigo, referencia: f.referencia, total: f.total, cargado, restante: restanteDe(f.total, cargado) };
  });
  out.sort((a, b) => Number(b.restante > 0) - Number(a.restante > 0));
  return out.slice(0, limite);
}

export async function getPedidoTermolaminado(codigo: string, estacion: Estacion, planillaId?: string): Promise<PedidoTermo> {
  const [f] = await pedidosConTotal({ codigo, limite: 1 });
  if (!f) throw new AppError(MSG_PEDIDO_SIN_TOPE, 404);
  const cargado = (await cargadoPorPedido(prisma, estacion, [f.codigo], planillaId)).get(f.codigo) ?? 0;
  return { codigo_pedido: f.codigo, referencia: f.referencia, total: f.total, cargado, restante: restanteDe(f.total, cargado) };
}

export interface PedidoVigente {
  codigo_pedido: string;
  referencia: string | null;
  /** Total a termolaminar resuelto; null si el pedido no tiene dato. */
  total_termolaminado: number | null;
}

/** Pedidos vigentes cargados en la app (para REPROCESO), exista o no termolaminado. */
export async function listarPedidosVigentes(q: string, limite = 15): Promise<PedidoVigente[]> {
  const t = q.trim().toUpperCase();
  if (t.length < 2) return [];
  const pedidos = await prisma.pedido.findMany({
    where: { codigo_pedido: { contains: t, mode: "insensitive" }, estado: { not: "ELIMINADO" }, orden: { estado: { not: "ELIMINADO" } } },
    select: { codigo_pedido: true, referencia: true },
    orderBy: { creado_en: "desc" },
    take: 100,
  });
  const vistos = new Map<string, string | null>();
  for (const p of pedidos) if (!vistos.has(upper(p.codigo_pedido))) vistos.set(upper(p.codigo_pedido), p.referencia);
  const codigos = [...vistos.keys()].slice(0, limite);
  const info = await infoPedidos(codigos);
  return codigos.map((c) => ({ codigo_pedido: c, referencia: vistos.get(c) ?? null, total_termolaminado: info.get(c)?.total ?? null }));
}

export async function getPedidoVigente(codigo: string): Promise<PedidoVigente> {
  const c = upper(codigo);
  const info = await infoPedidos([c]);
  if (!info.has(c)) throw new AppError(MSG_PEDIDO_NO_CARGADO, 404);
  const p = await prisma.pedido.findFirst({
    where: { codigo_pedido: { equals: c, mode: "insensitive" }, estado: { not: "ELIMINADO" }, orden: { estado: { not: "ELIMINADO" } } },
    select: { referencia: true },
    orderBy: { creado_en: "desc" },
  });
  return { codigo_pedido: c, referencia: p?.referencia ?? null, total_termolaminado: info.get(c)?.total ?? null };
}
