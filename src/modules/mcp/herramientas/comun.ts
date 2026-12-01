import { z } from "zod";
import type { Prisma } from "@prisma/client";
import { prisma } from "../../../config/prisma";
import { AppError } from "../../../utils/AppError";
import { PERMISOS, type Permiso } from "../../auth/permisos";
import type { UsuarioAutenticado } from "../../auth/auth.middleware";
import { parseFecha } from "../../planillas/schemas/planilla.schema";
import type { ContextoMcp } from "../herramienta";
import type { Lector } from "../../planificacion/planificacion.service";

// Piezas comunes de las herramientas del MCP: paginación, rangos de fechas, links a pantallas y resolución de
// órdenes/pedidos por código o id. Todo lo "puro" está acá para poder probarlo con `npm test`.

// ───────────────────────── Paginación ─────────────────────────

export const LIMITE_DEFECTO = 50;
export const LIMITE_MAX = 200;

/** Campos de entrada de paginación (se esparcen en la `entrada` de cada herramienta que lista). */
export const entradaPaginacion = {
  limite: z.number().int().min(1).max(LIMITE_MAX).optional().describe(`Cantidad de resultados por página (por defecto ${LIMITE_DEFECTO}, máximo ${LIMITE_MAX}).`),
  pagina: z.number().int().min(1).optional().describe("Número de página, empezando en 1 (por defecto 1)."),
};

export interface Paginacion {
  limite: number;
  pagina: number;
  skip: number;
}

export function resolverPaginacion(limite?: number, pagina?: number, defecto = LIMITE_DEFECTO, max = LIMITE_MAX): Paginacion {
  const l = Math.min(Math.max(Math.trunc(limite ?? defecto), 1), max);
  const p = Math.max(Math.trunc(pagina ?? 1), 1);
  return { limite: l, pagina: p, skip: (p - 1) * l };
}

export interface InfoPagina {
  total: number;
  pagina: number;
  limite: number;
  paginas: number;
  hay_mas: boolean;
}

export function infoPagina(total: number, pag: Paginacion): InfoPagina {
  const paginas = Math.max(1, Math.ceil(total / pag.limite));
  return { total, pagina: pag.pagina, limite: pag.limite, paginas, hay_mas: pag.pagina < paginas };
}

/** Pagina una lista en memoria. */
export function paginarLista<T>(items: T[], pag: Paginacion): { items: T[]; paginacion: InfoPagina } {
  return { items: items.slice(pag.skip, pag.skip + pag.limite), paginacion: infoPagina(items.length, pag) };
}

// ───────────────────────── Fechas ─────────────────────────

export const DIAS_DEFECTO = 90;
export const DIAS_MAX_RANGO = 400;
export const ZONA_HORARIA = "America/Argentina/Buenos_Aires";
const DIA_MS = 86_400_000;

/** Fecha de hoy (AAAA-MM-DD) en hora de la fábrica (Argentina, UTC-3 sin horario de verano). */
export function hoyISO(ahora: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: ZONA_HORARIA, year: "numeric", month: "2-digit", day: "2-digit" }).format(ahora);
}

export function sumarDias(iso: string, dias: number): string {
  return new Date(Date.parse(`${iso}T00:00:00.000Z`) + dias * DIA_MS).toISOString().slice(0, 10);
}

export const diasEntre = (desde: string, hasta: string) => Math.round((Date.parse(`${hasta}T00:00:00.000Z`) - Date.parse(`${desde}T00:00:00.000Z`)) / DIA_MS);

export interface RangoFechas {
  desde: string;
  hasta: string;
  /** true si no se pasó ni `desde` ni `hasta` (se usaron los últimos 90 días). */
  por_defecto: boolean;
}

export const entradaFechas = {
  desde: z.string().optional().describe(`Fecha inicial AAAA-MM-DD. Por defecto, ${DIAS_DEFECTO} días antes de «hasta».`),
  hasta: z.string().optional().describe("Fecha final AAAA-MM-DD, inclusive. Por defecto, hoy."),
};

/**
 * Rango de fechas de una consulta. Sin nada: los últimos 90 días hasta hoy. Con solo `hasta`: 90 días hacia atrás.
 * Con solo `desde`: hasta hoy. Máximo 400 días (mismo tope que las pantallas de planillas). Lanza AppError 400 si es inválido.
 */
export function rangoFechas(desdeRaw?: string, hastaRaw?: string, ahora: Date = new Date()): RangoFechas {
  const hoy = hoyISO(ahora);
  if (hastaRaw) parseFecha(hastaRaw, "La fecha 'hasta'");
  if (desdeRaw) parseFecha(desdeRaw, "La fecha 'desde'");
  const hasta = hastaRaw ?? hoy;
  const desde = desdeRaw ?? sumarDias(hasta, -DIAS_DEFECTO);
  if (desde > hasta) throw new AppError("La fecha 'desde' es posterior a 'hasta'.", 400);
  if (diasEntre(desde, hasta) > DIAS_MAX_RANGO) throw new AppError(`El rango no puede superar los ${DIAS_MAX_RANGO} días: acotá desde/hasta.`, 400);
  return { desde, hasta, por_defecto: !desdeRaw && !hastaRaw };
}

/** Límites [gte, lt) en instantes UTC de un rango de días de calendario de la fábrica (UTC-3). */
export function limitesDeRango(r: { desde: string; hasta: string }): { gte: Date; lt: Date } {
  return { gte: new Date(`${r.desde}T00:00:00-03:00`), lt: new Date(`${sumarDias(r.hasta, 1)}T00:00:00-03:00`) };
}

export const describirRango = (r: RangoFechas) => `del ${r.desde} al ${r.hasta}${r.por_defecto ? ` (últimos ${DIAS_DEFECTO} días, por defecto)` : ""}`;

// ───────────────────────── Textos y enlaces ─────────────────────────

export const AVISO_SOLO_CARGADO =
  "La app solo conoce lo que se cargó en ella (órdenes, documentación, planificación y planillas); no consulta TeoWin. Si el dato no aparece, puede que no se haya cargado.";

/** Describe los filtros usados ("clave=valor, ...") omitiendo los vacíos. */
export function describirFiltros(filtros: Record<string, unknown>): string {
  const partes = Object.entries(filtros)
    .filter(([, v]) => v !== undefined && v !== null && v !== "" && !(Array.isArray(v) && v.length === 0))
    .map(([k, v]) => `${k}=${Array.isArray(v) ? v.join("|") : String(v)}`);
  return partes.length > 0 ? partes.join(", ") : "sin filtros";
}

export const textoSinResultados = (que: string, filtros: Record<string, unknown>) =>
  `No se encontró ${que} con estos filtros (${describirFiltros(filtros)}). ${AVISO_SOLO_CARGADO}`;

/** Rutas reales del frontend (app/…): se completan con `ctx.appUrl`. */
export const rutas = {
  orden: (id: string) => `/ordenes/${id}`,
  hojasCorte: (ordenId: string) => `/ordenes/${ordenId}/hojas-corte`,
  hojaCorte: (ordenId: string, hojaId: string) => `/ordenes/${ordenId}/hojas-corte/${hojaId}`,
  pedido: (id: string) => `/pedidos/${id}`,
  documento: (pedidoId: string, docId: string) => `/pedidos/${pedidoId}/documentos/${docId}`,
  plano: (pedidoId: string, planoId: string) => `/pedidos/${pedidoId}/planos/${planoId}`,
  escena: (pedidoId: string, escenaId: string) => `/pedidos/${pedidoId}/escenas/${escenaId}`,
  modulo: (id: string) => `/modulos/${id}`,
  planilla: (id: string) => `/planillas/detalle/${id}`,
  registros: (desde: string, hasta: string) => `/planillas/registros?desde=${desde}&hasta=${hasta}`,
  indicadores: (desde: string, hasta: string) => `/planillas/indicadores?desde=${desde}&hasta=${hasta}`,
  trazabilidad: (pedido: string) => `/planillas/trazabilidad?pedido=${encodeURIComponent(pedido)}`,
  planificacion: (plantilla: string, semana: string, item?: string) =>
    `/planificacion?plantilla=${plantilla}&semana=${semana}${item ? `&item=${item}` : ""}`,
};

export const url = (ctx: Pick<ContextoMcp, "appUrl">, ruta: string) => `${ctx.appUrl.replace(/\/+$/, "")}${ruta}`;

// ───────────────────────── Permisos ─────────────────────────

export const tiene = (u: UsuarioAutenticado, p: Permiso) => u.permisos.includes(p);
export const puedeVerDocumentacion = (u: UsuarioAutenticado) => tiene(u, PERMISOS.DOCUMENTACION_VER);

export function exigirPermiso(u: UsuarioAutenticado, p: Permiso, mensaje: string) {
  if (!tiene(u, p)) throw new AppError(mensaje, 403);
}

// ───────────────────────── Resolución de órdenes y pedidos ─────────────────────────

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const esUuid = (s: string) => UUID_RE.test(s.trim());

const ordenSelect = { id: true, codigoOrdenFabricacion: true, numeroOrdenCustom: true, descripcion: true, estado: true, creado_en: true, archivada_en: true } satisfies Prisma.OrdenSelect;
export type OrdenResuelta = Prisma.OrdenGetPayload<{ select: typeof ordenSelect }>;

/** Filtro Prisma de una orden pedida por id, número de fabricación (9 dígitos) o número custom (ej. «264703»). */
export function filtroDeOrden(ref: string): Prisma.OrdenWhereInput {
  const r = ref.trim();
  if (esUuid(r)) return { id: r.toLowerCase() };
  if (/^\d+$/.test(r)) {
    const n = Number(r);
    return Number.isSafeInteger(n) && n <= 2_147_483_647
      ? { OR: [{ codigoOrdenFabricacion: n }, { numeroOrdenCustom: r }] }
      : { numeroOrdenCustom: r };
  }
  return { numeroOrdenCustom: { equals: r, mode: "insensitive" } };
}

const noEncontrado = (que: string, ref: string) =>
  new AppError(`No encontré ${que} «${ref}» entre lo cargado en la app. ${AVISO_SOLO_CARGADO}`, 404);

export async function resolverOrden(ref: string): Promise<OrdenResuelta> {
  const r = ref.trim();
  if (!r) throw new AppError("Indicá la orden (número de orden o id).", 400);
  const ordenes = await prisma.orden.findMany({ where: { AND: [filtroDeOrden(r), { estado: { not: "ELIMINADO" } }] }, select: ordenSelect, take: 5 });
  if (ordenes.length === 0) throw noEncontrado("la orden", r);
  if (ordenes.length > 1) {
    throw new AppError(
      `«${r}» coincide con ${ordenes.length} órdenes (${ordenes.map((o) => `${o.codigoOrdenFabricacion} id=${o.id}`).join("; ")}). Repetí la consulta con el número de fabricación completo o el id.`,
      409,
    );
  }
  return ordenes[0];
}

const pedidoSelect = {
  id: true,
  codigo_pedido: true,
  referencia: true,
  nombreComercial: true,
  estado: true,
  orden_id: true,
  orden: { select: { id: true, codigoOrdenFabricacion: true, numeroOrdenCustom: true, descripcion: true } },
} satisfies Prisma.PedidoSelect;
export type PedidoResuelto = Prisma.PedidoGetPayload<{ select: typeof pedidoSelect }>;

/**
 * Pedido vigente (ni él ni su orden eliminados) pedido por id o por código. `ordenRef` desambigua cuando el mismo
 * código está en más de una orden. 409 si sigue siendo ambiguo.
 */
export async function resolverPedido(ref: string, ordenRef?: string): Promise<PedidoResuelto> {
  const r = ref.trim();
  if (!r) throw new AppError("Indicá el pedido (código o id).", 400);
  const porOrden: Prisma.PedidoWhereInput = ordenRef ? { orden: filtroDeOrden(ordenRef) } : {};
  const pedidos = await prisma.pedido.findMany({
    where: {
      AND: [
        esUuid(r) ? { id: r.toLowerCase() } : { codigo_pedido: { equals: r, mode: "insensitive" } },
        porOrden,
        { estado: { not: "ELIMINADO" }, orden: { estado: { not: "ELIMINADO" } } },
      ],
    },
    select: pedidoSelect,
    take: 10,
  });
  if (pedidos.length === 0) throw noEncontrado("el pedido", r);
  if (pedidos.length > 1) {
    throw new AppError(
      `El código «${r}» está en ${pedidos.length} pedidos (${pedidos.map((p) => `orden ${p.orden.numeroOrdenCustom} id=${p.id}`).join("; ")}). Repetí la consulta con el id del pedido.`,
      409,
    );
  }
  return pedidos[0];
}

/** Resuelve varios pedidos por código (o id): los que no existen se devuelven aparte; si un código está en varias órdenes, vienen todos. */
export async function resolverPedidosPorCodigo(refs: string[]): Promise<{ pedidos: PedidoResuelto[]; noEncontrados: string[] }> {
  const unicos = [...new Set(refs.map((r) => r.trim()).filter(Boolean))];
  const ids = unicos.filter(esUuid).map((s) => s.toLowerCase());
  const codigos = unicos.filter((s) => !esUuid(s));
  if (unicos.length === 0) return { pedidos: [], noEncontrados: [] };
  const pedidos = await prisma.pedido.findMany({
    where: {
      estado: { not: "ELIMINADO" },
      orden: { estado: { not: "ELIMINADO" } },
      OR: [
        ...(ids.length ? [{ id: { in: ids } }] : []),
        ...codigos.map((c) => ({ codigo_pedido: { equals: c, mode: "insensitive" as const } })),
      ],
    },
    select: pedidoSelect,
    orderBy: [{ codigo_pedido: "asc" }, { creado_en: "desc" }],
  });
  const encontrados = new Set<string>([...pedidos.map((p) => p.id), ...pedidos.map((p) => p.codigo_pedido.toUpperCase())]);
  const noEncontrados = unicos.filter((u) => !encontrados.has(esUuid(u) ? u.toLowerCase() : u.toUpperCase()));
  return { pedidos, noEncontrados };
}

/** Convierte un ZodError (u otro error de validación) en AppError 400 con un mensaje legible; null si no es uno. */
export function errorDeValidacion(err: unknown): AppError | null {
  if (err && typeof err === "object" && "issues" in err && Array.isArray((err as { issues: unknown }).issues)) {
    const issue = (err as { issues: { path: (string | number)[]; message: string }[] }).issues[0];
    const donde = issue?.path?.length ? `${issue.path.join(".")}: ` : "";
    return new AppError(`${donde}${issue?.message ?? "Datos inválidos."}`, 400);
  }
  return null;
}

// ───────────────────────── Planificación ─────────────────────────

/** Quien mira, en la forma que usa `planificacion.service.ts` (define qué planificaciones ve). */
export function lectorDe(u: UsuarioAutenticado): Lector {
  return { id: u.id, nombre: u.nombre_completo, rol: u.rol, puedeGestionar: tiene(u, PERMISOS.DOCUMENTACION_GESTIONAR) };
}
