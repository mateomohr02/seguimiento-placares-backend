import { prisma } from "../../../config/prisma";
import { AppError } from "../../../utils/AppError";
import { nombreCompleto } from "../../auth/auth.middleware";
import { fechaISO, parseFecha } from "../../planillas/schemas/planilla.schema";
import { pedidoVigente } from "./pedidos";

// Filas agregadas para el frontend (agrupar y filtrar lo hace él). La fecha es la del parte (diseño.md §23.7).

const MAX_DIAS = 400;
const DIA = 86_400_000;

/** Rango de fechas de indicadores y registros: por defecto, los últimos 30 días; máximo 400. */
export function rangoIndicadores(desdeStr?: string, hastaStr?: string) {
  const hoy = new Date(`${new Date().toISOString().slice(0, 10)}T00:00:00.000Z`);
  const hasta = hastaStr ? parseFecha(hastaStr, "«hasta»") : hoy;
  const desde = desdeStr ? parseFecha(desdeStr, "«desde»") : new Date(hasta.getTime() - 29 * DIA);
  if (desde > hasta) throw new AppError("«desde» no puede ser posterior a «hasta».", 400);
  if ((hasta.getTime() - desde.getTime()) / DIA + 1 > MAX_DIAS) throw new AppError(`El rango no puede superar ${MAX_DIAS} días.`, 400);
  return { desde, hasta };
}

export async function indicadores(desdeStr?: string, hastaStr?: string) {
  const { desde, hasta } = rangoIndicadores(desdeStr, hastaStr);
  const enRango = { fecha: { gte: desde, lte: hasta } };

  const [controles, terminados, reclamos] = await Promise.all([
    prisma.calidadControl.findMany({
      where: { cancelado_en: null, parte: enRango },
      select: { pedido_codigo: true, en_app: true, es_accesorio: true, catalogo: true, modelo: true, terminacion: true, tipo: true, parte: { select: { fecha: true } } },
    }),
    prisma.calidadPedidoTerminado.findMany({
      where: { anulado_en: null, parte: enRango },
      select: { pedido_codigo: true, cliente: true, confirmado_en: true, parte: { select: { fecha: true } } },
      orderBy: { confirmado_en: "asc" },
    }),
    prisma.calidadReclamo.findMany({ where: { eliminado_en: null, parte: enRango }, select: { id: true, codigo: true, modulos: true, pedido_original: true, observaciones: true, detalle: { select: { cantidad: true, tipo: true, acabado: true, modelo: true, motivo: { select: { nombre: true } } }, orderBy: { orden: "asc" } }, creador: { select: { nombre: true, apellido: true } }, parte: { select: { fecha: true } } }, orderBy: { creado_en: "asc" } }),
  ]);

  const agregados = new Map<string, { fila: { fecha: string } & Record<string, unknown>; cantidad: number }>();
  for (const c of controles) {
    const fila = {
      fecha: fechaISO(c.parte.fecha), catalogo: c.catalogo, modelo: c.modelo, terminacion: c.terminacion, tipo: c.tipo,
      pedido_codigo: c.pedido_codigo, en_app: c.en_app, es_accesorio: c.es_accesorio,
    };
    const k = JSON.stringify(Object.values(fila));
    const a = agregados.get(k);
    if (a) a.cantidad++;
    else agregados.set(k, { fila, cantidad: 1 });
  }

  // Enlace al detalle de cada pedido terminado que está en la app.
  // shortcut: una consulta por código distinto; alcanza para los pedidos de un período, revisar si pasan de unos cientos.
  const codigos = [...new Set(terminados.map((t) => t.pedido_codigo))];
  const ids = new Map(await Promise.all(codigos.map(async (c) => [c, (await pedidoVigente(c))?.id ?? null] as const)));

  return {
    desde: fechaISO(desde),
    hasta: fechaISO(hasta),
    controles: [...agregados.values()].map((a) => ({ ...a.fila, cantidad: a.cantidad })).sort((a, b) => a.fecha.localeCompare(b.fecha)),
    pedidos_terminados: terminados.map((t) => ({ fecha: fechaISO(t.parte.fecha), pedido_codigo: t.pedido_codigo, pedido_id: ids.get(t.pedido_codigo) ?? null, cliente: t.cliente, confirmado_en: t.confirmado_en.toISOString() })),
    reclamos: reclamos.map((r) => ({
      id: r.id, fecha: fechaISO(r.parte.fecha), codigo: r.codigo, modulos: r.modulos, pedido_recorte: r.pedido_original, observaciones: r.observaciones, creado_por: nombreCompleto(r.creador),
      detalle: r.detalle.map(({ motivo, ...d }) => ({ ...d, motivo: motivo?.nombre ?? null })),
    })),
  };
}
